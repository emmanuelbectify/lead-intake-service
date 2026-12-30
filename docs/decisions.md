# Architecture decisions

Short records of the main decisions in this project: the context, what was chosen, and what it costs.

---

## 1. Acknowledge webhooks first, process them later

**Context.** Voice platforms expect a webhook to be answered within a few seconds and retry when it isn't. Extracting a lead with an LLM can take several seconds and sometimes fails.

**Decision.** The webhook route only verifies the signature, validates the payload and puts a job on a queue, then answers `202 Accepted`. Extraction, scoring, storage and notification run in the background with retries.

**Consequences.** Responses stay fast and the platform's retries don't pile up. Because a retried webhook can arrive after the first one succeeded, storage must be idempotent (see 3). The caller doesn't get the lead back in the response; the dashboard and the outgoing webhook deliver it instead.

## 2. In-process queue behind an interface

**Context.** A durable queue (SQS, RabbitMQ) is the production answer, but it makes the project harder to run and review.

**Decision.** An in-memory queue with a concurrency limit, exponential backoff with jitter and a dead-letter callback, behind a `JobQueue` interface. Shutdown drains the queue before the process exits.

**Consequences.** Easy to run with `npm run dev`. Jobs in flight are lost if the process crashes, and work can't be spread across several instances. Moving to SQS means a new `JobQueue` implementation; the pipeline doesn't change.

## 3. Idempotency through a database constraint

**Decision.** `UNIQUE (tenant_id, call_id)` and `INSERT … ON CONFLICT DO NOTHING`. The pipeline learns whether the lead was new and sends the `lead.qualified` webhook only in that case.

**Consequences.** Duplicate webhooks and job retries never create duplicate leads or duplicate notifications, even with several workers racing, because the database decides.

## 4. Two layers of tenant isolation

**Context.** In a multi-tenant product, one missing `WHERE tenant_id = …` leaks one customer's leads to another.

**Decision.**
- The tenant comes from the API key, never from the request body or URL.
- Every repository method requires a tenant.
- PostgreSQL Row-Level Security enforces it again. Each transaction sets `app.tenant_id`, the policy compares against it, `FORCE ROW LEVEL SECURITY` applies it to the table owner too, and with no tenant set no rows are visible (fail closed).
- The app connects as `app_user`, which can't bypass RLS, can update only the workflow columns, and can't delete.
- Another tenant's lead returns `404`, not `403`, so the API never confirms it exists.

**Consequences.** A bug in application code alone can't leak data across tenants; the integration tests prove it with a query that has no `WHERE` clause. The cost is a transaction per request and a little more setup in migrations.

## 5. Pluggable lead extraction, structured output from the model

**Decision.** A `LeadExtractor` interface with two implementations: Claude (forced tool use with a JSON schema, then Zod validation of the result) and an offline rule-based extractor. The model name comes from configuration.

When Claude is enabled, a `FallbackExtractor` wraps it with the rule-based extractor: if the API times out, is down or returns invalid output, the lead is still created from the rules and the fallback is logged.

**Consequences.** Development and CI run with no API key and no cost. An LLM outage lowers extraction quality for a while instead of losing leads. Bad model output fails Zod validation, so it is never stored: the lead comes from the rules instead, and the fallback is logged. The transcript is passed as data, which limits prompt injection from what a caller says.

## 6. Transparent rules for scoring

**Decision.** Each signal (asked for an appointment, high urgency, mentioned a budget, left an email…) adds or removes points, and every point comes with a readable reason. Hot is 60 or more, warm 30 or more.

**Consequences.** A sales team can see why a lead is hot and the rules are easy to tune per customer. They are less flexible than a learned model; a model could be added later as one more signal.

## 7. Workflow rules in code and in the database

**Decision.** Status changes, callbacks and notes go through one function, `applyLeadUpdate`, which returns `422` when a rule is broken (for example, a callback in the past). The most important rule, "a lead is `callback_scheduled` exactly when it has a callback time", is also a `CHECK` constraint. Notes are append-only.

**Consequences.** The API gives clear errors, and the data stays consistent even if another writer skips the code path.

## 8. Signed outgoing webhooks for hot leads

**Decision.** When a new lead is hot, the service posts a `lead.qualified` event to the tenant's URL, signed with the same HMAC scheme as incoming webhooks, with an `x-event-id` for de-duplication. Delivery goes through its own queue with retries and a dead-letter hook.

**Consequences.** A business learns about a hot lead in seconds, without polling. Receivers have to verify the signature and de-duplicate by event id, because delivery is at least once.

## 9. Keyset pagination

**Decision.** Cursors encode `(created_at, id)`, backed by an index on `(tenant_id, created_at DESC, id DESC)`.

**Consequences.** Pages stay stable while new leads arrive, and stay fast on large tables, unlike `OFFSET`. Jumping to an arbitrary page number isn't supported.

## 10. One container serves the API and the dashboard

**Decision.** The React dashboard is a static Vite build served by Fastify, with a fallback to `index.html` for client-side routes. API routes live under `/v1` so they never collide with dashboard paths. The dashboard polls every 5 seconds with TanStack Query.

**Consequences.** One image and one deployment run the whole product, with no CORS setup. Polling is simple and good enough at this scale; server-sent events would cut requests and latency later. The API key is kept in the browser's local storage for the demo; a real product would use user logins and short-lived sessions.
