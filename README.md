# Lead Intake Service

A full-stack service that turns finished AI voice calls into **qualified, tenant-isolated leads**, plus a dashboard where a sales team works them: change status, schedule callbacks, add notes.

When a voice agent finishes a call, the voice platform sends a `call.ended` webhook. The service verifies it, answers in milliseconds, and then, in the background:

1. extracts the lead's details from the transcript (with Claude, or an offline rule-based extractor),
2. scores how qualified the lead is, with a reason for every point,
3. stores it so each business only ever sees its own leads,
4. sends a signed `lead.qualified` webhook to the business's own system when a hot lead comes in.

```
Caller ──▶ Voice platform ──webhook──▶ Lead Intake Service ──▶ Dashboard (React)
                                        verify · queue · extract  ──▶ Tenant's CRM (signed webhook)
                                        qualify · store · notify
```

![Dashboard](docs/dashboard.png)

**Backend:** TypeScript · Node.js 22 · Fastify · Zod · PostgreSQL (Row-Level Security) · Vitest
**Frontend:** React 19 · Vite · TanStack Query · Testing Library
**Delivery:** Docker (multi-stage) · docker compose · GitHub Actions

---

## What it shows

| Concern | How it's handled |
| --- | --- |
| **Incoming webhook security** | HMAC-SHA256 over the raw body, constant-time comparison, 5-minute replay window |
| **Fast acknowledgement** | Validates and queues the call, returns `202` immediately; slow work runs after |
| **Reliability** | Queue with concurrency limit, retries with exponential backoff and jitter, dead-letter hook |
| **Idempotency** | Unique `(tenant_id, call_id)`; a retried webhook never creates a duplicate lead or a duplicate notification |
| **Tenant isolation** | Tenant comes from the API key, never the request; every repository call is tenant-scoped; **Postgres Row-Level Security** enforces it again in the database |
| **Outgoing webhooks** | Hot leads are pushed to the tenant's URL, signed the same way, with retries and a dead-letter hook |
| **Lead workflow** | Status (new → contacted → callback scheduled → qualified → won/lost), callbacks that must be in the future, append-only notes; business rules enforced in code **and** by a database constraint |
| **Fallbacks** | If Claude fails (timeout, outage, bad output), the offline rules extract the lead instead; the dashboard shows a recovery screen instead of a blank page if it crashes |
| **LLM safety** | Forced tool use for structured output, Zod validation of the model's JSON, transcript treated as data (prompt-injection aware) |
| **Explainable scoring** | Every point in the lead score comes with a human-readable reason |
| **Least privilege** | The app connects as `app_user`: it can read and insert leads, update only the workflow columns, and never delete |
| **Operability** | Structured logs with secrets redacted, health check, graceful shutdown, config validated at startup |

## Architecture

```mermaid
flowchart LR
    VP[Voice platform] -- "POST /webhooks/call-ended<br/>(signed)" --> API[Fastify API]
    API -- 202 Accepted --> VP
    API --> Q[(Job queue)]
    Q --> P[processCall]
    P --> X{LeadExtractor}
    X -- EXTRACTOR=anthropic --> C[Claude API<br/>forced tool use]
    X -- EXTRACTOR=rules --> R[Rule-based<br/>offline]
    P --> S[qualifyLead<br/>score + reasons]
    P --> DB[(PostgreSQL<br/>Row-Level Security)]
    P -- "hot lead, first time only" --> N[WebhookNotifier<br/>signed, retried]
    N --> CRM[Tenant's system]
    UI[React dashboard] -- "/v1/* · Bearer API key" --> API
    API --> DB
```

```
src/
├── app.ts                      HTTP routes, raw-body parsing, error format, auth hook, serves the dashboard
├── server.ts                   Wiring, configuration, graceful shutdown
├── config.ts                   Environment validation (fails fast on bad config)
├── domain.ts                   Zod schemas and types: webhook payload, lead, lead update
├── webhooks/signature.ts       HMAC signing and verification (used both ways)
├── queue/jobQueue.ts           In-process queue with retries and backoff
├── pipeline/processCall.ts     Extract → qualify → store (idempotent) → notify
├── extraction/                 LeadExtractor interface; Claude, rule-based and fallback implementations
├── qualification/score.ts      Transparent scoring rules
├── leads/applyUpdate.ts        Workflow rules: status changes, callbacks, notes
├── notifications/notifier.ts   Signed outgoing webhooks for hot leads
├── repository/                 Tenant-scoped repository: in-memory and Postgres
└── auth/tenantAuth.ts          API key → tenant (hashed, constant-time)
web/src/
├── lib/                        Typed API client, shared types, formatting
└── components/                 Login, stats, leads table, filters, callbacks, lead drawer
db/migrations/                  Schema, indexes, RLS policies, constraints, least-privilege role
scripts/                        Migrate, simulate a call, seed demo data, demo webhook receiver
docs/decisions.md               Architecture decisions and trade-offs
```

## Run it

**Requirements:** Node.js 22.9+ (the repo has an `.nvmrc`, so `nvm use` picks the right version). No Docker, no database: by default leads are kept in memory.

```bash
npm run setup         # installs dependencies, creates .env, builds the dashboard
npm run dev           # API + dashboard on http://localhost:3000
```

In a second terminal, load realistic demo calls for two businesses:

```bash
npm run seed
```

Open http://localhost:3000 and sign in with `dev-key-acme` (a law firm) or `dev-key-brightside` (a real estate agency). Each one only sees its own leads.

**Working on the dashboard with hot reload:** keep `npm run dev` running and start `npm run dev:web` (Vite on port 5173, proxying `/v1` to the API).

**See the outgoing webhooks:** set `TENANT_WEBHOOK_URLS=acme-law=http://localhost:4000/hooks` and `OUTBOUND_WEBHOOK_SECRET` in `.env`, run `npm run receiver` in another terminal, then `npm run seed`. The receiver verifies each signature and prints every hot lead it receives.

**Optional, with PostgreSQL in Docker** (closest to production; not needed to try the app):

```bash
docker compose up --build
npm run seed
```

**With Claude for extraction:** set `EXTRACTOR=anthropic`, `ANTHROPIC_API_KEY` and `ANTHROPIC_MODEL` in `.env`.

## API

All errors use one shape: `{ "error": { "code": "invalid_signature", "message": "..." } }`.

### `POST /webhooks/call-ended`

Header `x-signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`.

```json
{
  "eventId": "evt_123",
  "type": "call.ended",
  "tenantId": "acme-law",
  "call": {
    "id": "call_123",
    "direction": "inbound",
    "from": "+19155550123",
    "to": "+19155550999",
    "startedAt": "2026-12-29T17:00:00.000Z",
    "endedAt": "2026-12-29T17:03:10.000Z",
    "transcript": [
      { "speaker": "agent", "text": "Thanks for calling Acme Law, how can I help?", "startMs": 0 },
      { "speaker": "caller", "text": "I was in a car accident and need a lawyer.", "startMs": 2500 }
    ]
  }
}
```

Responses: `202` accepted · `400` invalid JSON or payload · `401` invalid signature.

### Tenant API (`/v1`, header `Authorization: Bearer <tenant API key>`)

| Route | What it does |
| --- | --- |
| `GET /v1/me` | Which tenant this key belongs to |
| `GET /v1/leads?limit=25&cursor=…&tier=hot&status=new` | The tenant's leads, newest first, keyset pagination, optional filters |
| `GET /v1/leads/:id` | One lead; `404` if it doesn't exist **or belongs to another tenant** |
| `PATCH /v1/leads/:id` | Change `status`, schedule a callback (`callbackAt`), add a `note` |
| `GET /v1/stats` | Totals by tier and status, plus the next 5 callbacks |

A lead looks like this:

```json
{
  "id": "ef3014c2-...",
  "tenantId": "acme-law",
  "callId": "call_123",
  "callerPhone": "+19155550123",
  "durationSec": 190,
  "extracted": {
    "name": "Maria Lopez",
    "email": "maria.lopez@example.com",
    "phone": null,
    "intent": "I was in a car accident yesterday and I need a lawyer.",
    "urgency": "high",
    "budgetMentioned": false,
    "wantsAppointment": true,
    "summary": "Maria Lopez called about: ..."
  },
  "qualification": {
    "score": 80,
    "tier": "hot",
    "reasons": ["Asked for an appointment", "High urgency", "Left an email", "Gave their name", "Engaged conversation (over 2 minutes)"]
  },
  "status": "callback_scheduled",
  "callbackAt": "2026-12-31T16:00:00.000Z",
  "notes": [{ "id": "…", "text": "Call her mobile first", "createdAt": "…" }],
  "createdAt": "2026-12-29T17:03:11.000Z",
  "updatedAt": "2026-12-29T17:10:42.000Z"
}
```

Workflow rules for `PATCH`:

- Sending only `callbackAt` schedules a callback (status becomes `callback_scheduled`).
- A callback must be in the future, otherwise `422 lead_rule_violation`.
- Moving to any other status clears the callback. To cancel a scheduled callback, change the status; `callbackAt: null` alone on a scheduled lead returns `422`.
- Notes are append-only. Unknown fields or an empty body return `400`.

### Outgoing webhook: `lead.qualified`

Sent to the tenant's URL when a new lead scores **hot**, once per lead, signed with `OUTBOUND_WEBHOOK_SECRET` in the same `x-signature` format, with an `x-event-id` header for de-duplication. Failed deliveries are retried with backoff (5 attempts) and then reported to a dead-letter hook.

## Tests

```bash
npm test           # backend: 87 tests (unit, API, real-Postgres integration)
npm run test:web   # dashboard: 8 tests
npm run check      # lint + type check + all tests (same as CI)
```

- **Unit:** signatures (tampering, replay, wrong secret), scoring, extraction, Claude response validation, queue retries and concurrency, workflow rules, outgoing webhook signing and retries.
- **API:** the full webhook → queue → lead flow, idempotent retries, a notification sent only once, validation errors, auth, pagination, filters, callbacks, stats and tenant isolation.
- **Integration (real PostgreSQL):** starts an embedded Postgres, applies the real migrations and connects as `app_user`. It shows that a query **with no `WHERE` clause** still only returns the current tenant's rows, that nothing is visible when no tenant is set (fail closed), that writing another tenant's row is rejected, that the app can't change a lead's score or delete data, and that the database rejects a `callback_scheduled` lead without a callback time.
- **Dashboard:** sign-in (valid and invalid key), the key sent as a bearer token, scheduling a callback from the drawer, server errors shown to the user, and the formatting helpers.

CI (GitHub Actions) runs the backend and dashboard checks in parallel on every push and pull request, then builds the Docker image.

## Design decisions

The main decisions and their trade-offs are in [docs/decisions.md](docs/decisions.md). In short:

- **Two layers of tenant isolation**: the repository and Postgres RLS.
- **Acknowledge first, process later**, with idempotent storage so retries are harmless.
- **In-process queue by choice**, behind an interface so it can be swapped for SQS.
- **Rules over a model for scoring**, because a sales team needs to understand and tune the score.
- **The dashboard is served by the API**, so one container runs the whole product.

## What I'd add next

- SQS (or another durable queue) with a dead-letter queue and alarms
- Server-sent events instead of polling for live dashboard updates
- Per-tenant scoring configuration and vertical-specific extraction schemas
- CRM sync (for example, HubSpot or Salesforce) with idempotent upserts
- An evaluation set of real transcripts to measure extraction accuracy before changing prompts or models
- OpenTelemetry traces and metrics: time to process, extraction failures, cost per call
- API keys stored hashed in the database, with rotation, scopes and user logins

## License

MIT
