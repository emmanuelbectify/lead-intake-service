# CLAUDE.md

Guidance for Claude Code when working in this repository. Read it fully before changing code.

## What this project is

Lead Intake Service: a full-stack TypeScript app that turns finished AI voice calls into qualified, tenant-isolated leads, plus a React dashboard where a sales team works them.

Flow: a voice platform sends a signed `call.ended` webhook → the API verifies it and answers `202` → a background queue extracts lead details from the transcript (Claude or offline rules) → scores the lead with explainable rules → stores it per tenant (Postgres with Row-Level Security) → sends a signed `lead.qualified` webhook to the tenant's system for hot leads. The dashboard (served by the same server) lets each tenant change status, schedule callbacks and add notes.

Code quality, honesty and clarity matter more than feature count. Keep it clean, readable and well tested. Never add fake data, fake history or claims that aren't true.

## Commands

Requires Node.js 22.9+ (`.nvmrc` pins 22; the npm scripts load `.env` with `--env-file-if-exists`). Run from the repo root unless noted.

| Task | Command |
| --- | --- |
| First-time setup | `npm run setup` (installs both projects, creates `.env` if missing, builds the dashboard) |
| Run API + dashboard | `npm run dev` → http://localhost:3000 (no Docker or database needed: storage defaults to memory) |
| Dashboard with hot reload | `npm run dev` + `npm run dev:web` (Vite on :5173, proxies `/v1`) |
| Demo data | `npm run seed` (server must be running; sign in with `dev-key-acme` or `dev-key-brightside`) |
| One signed test call | `npm run simulate` |
| Outgoing webhook receiver | `npm run receiver` (port 4000; set `TENANT_WEBHOOK_URLS` and `OUTBOUND_WEBHOOK_SECRET` in `.env`) |
| Everything CI runs | `npm run check` (lint + type check + backend tests + dashboard tests) |
| Backend tests only | `npm test` |
| Dashboard tests only | `npm run test:web` |
| Build | `npm run build` and `npm run build:web` |
| Postgres + app in Docker (optional) | `docker compose up --build` |

The Postgres integration test (`test/postgres.integration.test.ts`) starts a real embedded PostgreSQL, so the first run is slower. It needs no Docker.

**Before saying any task is done, run `npm run check` and make sure the dashboard still builds (`npm run build:web`).**

## Architecture map

```
src/
├── app.ts                      Fastify app: routes, raw-body JSON parser, error handler, auth hook, serves web/dist
├── server.ts                   Composition root: config → concrete classes → app; graceful shutdown
├── config.ts                   Zod-validated environment (fails fast)
├── domain.ts                   Zod schemas + types: CallEndedEvent, ExtractedLead, Lead, LeadUpdate
├── webhooks/signature.ts       HMAC-SHA256 sign/verify, used for incoming and outgoing webhooks
├── queue/jobQueue.ts           JobQueue interface + InMemoryQueue (concurrency, backoff with jitter, dead-letter)
├── pipeline/processCall.ts     Extract → qualify → saveIfNew → notify (only when newly created)
├── extraction/                 LeadExtractor interface; AnthropicExtractor, RuleBasedExtractor, FallbackExtractor
├── qualification/score.ts      Pure scoring rules with human-readable reasons (hot ≥ 60, warm ≥ 30)
├── leads/applyUpdate.ts        Pure workflow rules (status, callbacks, notes); throws LeadRuleError (422)
├── notifications/notifier.ts   LeadNotifier interface; WebhookNotifier (signed, queued, retried)
├── repository/                 LeadRepository interface; InMemoryLeadRepository, PostgresLeadRepository
└── auth/tenantAuth.ts          API key → tenant (SHA-256 hashes, constant-time compare)
db/migrations/                  Plain SQL, applied in filename order (001_, 002_, …)
scripts/                        setup, migrate, simulate-call, seed, webhook-receiver
test/                           Backend tests (Vitest)
web/src/                        React 19 + Vite + TanStack Query dashboard
├── lib/                        api.ts (typed client), types.ts (mirrors backend types), format.ts, storage.ts
├── components/                 Dashboard, LeadsTable, LeadDrawer, Filters, StatCards, UpcomingCallbacks, LoginScreen, ErrorBoundary
└── __tests__/                  Testing Library + jsdom tests
docs/decisions.md               Architecture decisions (ADR style): read before changing a design choice
```

Design style: interfaces + classes where an implementation can be swapped (storage, extractor, queue, notifier), injected from `server.ts`. Pure functions for stateless business rules (scoring, workflow, signatures). Keep it that way.

## Rules that must not be broken

These are the core guarantees of the project. Any change that weakens one is a bug.

1. **Tenant isolation.**
   - The tenant always comes from the API key (`request.tenantId`), never from the URL, query or body of tenant API calls.
   - Every `LeadRepository` method takes `tenantId` explicitly.
   - Postgres queries run inside `withTenant()`, which sets `app.tenant_id` for RLS. Never query the pool directly.
   - Another tenant's lead returns `404`, never `403`.
   - The app connects as `app_user` (no owner rights, no DELETE, column-limited UPDATE). New writable columns need an explicit `GRANT` in a migration.
2. **Webhook signatures** are verified over the raw request body (`request.rawBody`), with constant-time comparison and a 5-minute replay window. Don't re-serialize the JSON before verifying.
3. **Idempotency.** `UNIQUE (tenant_id, call_id)` + `ON CONFLICT DO NOTHING`. Notifications fire only when a lead is newly created.
4. **Atomic updates.** `repository.update(tenantId, id, mutate)` reads, applies `mutate` and writes in one transaction with `SELECT … FOR UPDATE`. Don't go back to "find, then update" in separate calls: that caused lost updates (see the concurrency test).
5. **Workflow invariant.** `status = 'callback_scheduled'` exactly when `callback_at` is set. It is enforced in `applyLeadUpdate` and by a database `CHECK` constraint. Only a new callback time must be in the future.
6. **Validate everything from outside** with Zod: webhook payloads, query strings, request bodies, environment variables and LLM output.
7. **One error shape:** `{ "error": { "code": string, "message": string, "details"?: unknown } }`. Never leak internal error messages on 5xx.
8. **Secrets.** Never log `authorization` or `x-signature` (already redacted). Never commit `.env`. Never hardcode a Claude model name: it comes from `ANTHROPIC_MODEL`.
9. **The webhook route stays fast:** verify, validate, enqueue, return `202`. Slow work belongs in the queue.

## Conventions

- TypeScript strict mode with `noUncheckedIndexedAccess`. No `any`; prefer `unknown` + Zod.
- ES modules: backend imports use the `.js` extension (`import { x } from './file.js'`).
- Comments explain *why*, not *what*. Keep the existing tone: short, plain English.
- Small files with one responsibility. If `app.ts` grows much more, split routes into modules (e.g. `routes/leads.ts`).
- Frontend types in `web/src/lib/types.ts` mirror backend types. When you change `Lead` or `LeadStats` on the backend, update them in the same change.
- Database changes: add a new numbered migration (`003_…sql`). Never edit an applied migration. Update both repository implementations and the integration test.
- New behavior needs tests: unit tests for pure logic, `app.inject` API tests for routes, the Postgres integration test for anything touching SQL, RLS or grants, and Testing Library tests for UI behavior.
- When a bug is found, first write a test that fails, then fix it.
- Update `README.md` (and `docs/decisions.md` for design changes) whenever behavior, commands or test counts change.
- Commit messages: imperative and specific, e.g. `Add SQS-backed job queue behind JobQueue interface`.

## Current state

- All checks pass: 81 backend tests and 8 dashboard tests, plus lint, type check and both builds.
- Verified end to end locally: seed → dashboard → callbacks and notes → signed outgoing webhooks → tenant isolation.
- GitHub Actions passes all three jobs (backend, dashboard, Docker image build) on `main`.
- `test/npmScripts.test.ts` guards that the npm scripts read `.env`; `test/setup.test.ts` covers `npm run setup`.

## Known limitations (good next steps)

- The queue is in-process: jobs are lost on crash and can't scale across instances. The planned next feature is an SQS-backed `JobQueue` (keep `InMemoryQueue` for dev and tests, choose by config).
- The dashboard loads the first 50 leads; there is no "load more" button yet, though the API supports cursors.
- The dashboard polls every 5 seconds; server-sent events would be better.
- API keys come from env config and the dashboard keeps the key in localStorage. A real product would store hashed keys in the database and use user sessions.
- Lead types are duplicated between backend and frontend; a shared package would remove that.

## How to work in this repo

- For any non-trivial change, plan first: say which files change and which tests you'll add, then implement in small steps, running tests as you go.
- Don't add dependencies without a clear reason; prefer the platform (`fetch`, `node:crypto`).
- Don't over-engineer: every addition should be easy for a reviewer to read in a few minutes.
- If something in these instructions conflicts with what you find in the code, point it out instead of guessing.
