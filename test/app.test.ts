import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { TenantAuthenticator } from '../src/auth/tenantAuth.js';
import type { CallEndedEvent } from '../src/domain.js';
import { RuleBasedExtractor } from '../src/extraction/ruleBasedExtractor.js';
import { processCall } from '../src/pipeline/processCall.js';
import { InMemoryQueue } from '../src/queue/jobQueue.js';
import { InMemoryLeadRepository } from '../src/repository/inMemoryLeadRepository.js';
import { signPayload } from '../src/webhooks/signature.js';
import { makeCallEvent } from './fixtures.js';

const SECRET = 'test-webhook-secret-123456';

describe('HTTP API', () => {
  let app: FastifyInstance;
  let queue: InMemoryQueue<CallEndedEvent>;

  beforeEach(async () => {
    const repository = new InMemoryLeadRepository();
    queue = new InMemoryQueue(async (event) => {
      await processCall(event, { extractor: new RuleBasedExtractor(), repository });
    });
    app = buildApp({
      webhookSecret: SECRET,
      auth: TenantAuthenticator.fromConfig('acme-law:key-acme,brightside-realty:key-brightside'),
      repository,
      queue,
      logLevel: 'silent',
    });
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  const sendWebhook = (event: unknown, signature?: string) => {
    const body = JSON.stringify(event);
    return app.inject({
      method: 'POST',
      url: '/webhooks/call-ended',
      headers: {
        'content-type': 'application/json',
        'x-signature': signature ?? signPayload(SECRET, body, Math.floor(Date.now() / 1000)),
      },
      payload: body,
    });
  };

  const listLeads = (apiKey: string) =>
    app.inject({ method: 'GET', url: '/v1/leads', headers: { authorization: `Bearer ${apiKey}` } });

  describe('POST /webhooks/call-ended', () => {
    it('accepts a signed call, then produces a qualified lead', async () => {
      const res = await sendWebhook(makeCallEvent());
      expect(res.statusCode).toBe(202);

      await queue.drain();
      const leads = (await listLeads('key-acme')).json().items;
      expect(leads).toHaveLength(1);
      expect(leads[0]).toMatchObject({
        tenantId: 'acme-law',
        callId: 'call_123',
        callerPhone: '+19155550123',
        durationSec: 190,
        extracted: { name: 'Maria Lopez', urgency: 'high', wantsAppointment: true },
        qualification: { tier: 'hot' },
      });
    });

    it('rejects an unsigned request', async () => {
      const res = await sendWebhook(makeCallEvent(), 't=1,v1=' + '0'.repeat(64));
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('invalid_signature');
    });

    it('rejects a payload that does not match the schema', async () => {
      const res = await sendWebhook({ ...makeCallEvent(), type: 'call.started' });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('invalid_payload');
    });

    it('rejects a body that is not JSON', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/webhooks/call-ended',
        headers: { 'content-type': 'application/json' },
        payload: '{not json',
      });
      expect(res.statusCode).toBe(400);
    });

    it('is idempotent: a retried webhook for the same call creates only one lead', async () => {
      await sendWebhook(makeCallEvent());
      await sendWebhook(makeCallEvent());
      await queue.drain();

      expect((await listLeads('key-acme')).json().items).toHaveLength(1);
    });
  });

  describe('tenant isolation', () => {
    it("never shows one tenant's leads to another", async () => {
      await sendWebhook(makeCallEvent({ tenantId: 'acme-law', callId: 'call_a' }));
      await sendWebhook(makeCallEvent({ tenantId: 'brightside-realty', callId: 'call_b' }));
      await queue.drain();

      const acme = (await listLeads('key-acme')).json().items;
      const brightside = (await listLeads('key-brightside')).json().items;
      expect(acme.map((l: { callId: string }) => l.callId)).toEqual(['call_a']);
      expect(brightside.map((l: { callId: string }) => l.callId)).toEqual(['call_b']);
    });

    it("returns 404 when a tenant asks for another tenant's lead by id", async () => {
      await sendWebhook(makeCallEvent({ tenantId: 'acme-law', callId: 'call_a' }));
      await queue.drain();
      const acmeLeadId = (await listLeads('key-acme')).json().items[0].id;

      const asOwner = await app.inject({ method: 'GET', url: `/v1/leads/${acmeLeadId}`, headers: { authorization: 'Bearer key-acme' } });
      const asOther = await app.inject({ method: 'GET', url: `/v1/leads/${acmeLeadId}`, headers: { authorization: 'Bearer key-brightside' } });
      expect(asOwner.statusCode).toBe(200);
      expect(asOther.statusCode).toBe(404);
    });

    it('requires a valid API key', async () => {
      expect((await app.inject({ method: 'GET', url: '/v1/leads' })).statusCode).toBe(401);
      expect((await listLeads('wrong-key')).statusCode).toBe(401);
    });
  });

  describe('GET /leads pagination', () => {
    it('pages through leads newest first without skipping or repeating', async () => {
      for (let i = 1; i <= 5; i++) {
        await sendWebhook(makeCallEvent({ callId: `call_${i}` }));
        await queue.drain();
        await new Promise((r) => setTimeout(r, 2)); // distinct createdAt values
      }

      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const url: string = `/v1/leads?limit=2${cursor ? `&cursor=${cursor}` : ''}`;
        const page = (await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer key-acme' } })).json();
        seen.push(...page.items.map((l: { callId: string }) => l.callId));
        cursor = page.nextCursor;
      } while (cursor);

      expect(seen).toEqual(['call_5', 'call_4', 'call_3', 'call_2', 'call_1']);
    });

    it('validates the limit parameter', async () => {
      const res = await app.inject({ method: 'GET', url: '/v1/leads?limit=500', headers: { authorization: 'Bearer key-acme' } });
      expect(res.statusCode).toBe(400);
    });

    it.each([
      ['not a cursor at all', 'zzz'],
      // Decodes to a valid date but an id that isn't a UUID: Postgres would fail to cast it (500).
      ['a cursor with a non-UUID id', Buffer.from('2026-12-29T17:00:00.000Z|not-a-uuid').toString('base64url')],
    ])('rejects %s with 400 instead of ignoring it', async (_label, cursor) => {
      const res = await app.inject({ method: 'GET', url: `/v1/leads?cursor=${cursor}`, headers: { authorization: 'Bearer key-acme' } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('invalid_query');
    });
  });
});

describe('lead workflow API', () => {
  let app: FastifyInstance;
  let queue: InMemoryQueue<CallEndedEvent>;
  const fixedNow = new Date('2026-12-29T18:00:00.000Z');

  beforeEach(async () => {
    const repository = new InMemoryLeadRepository();
    queue = new InMemoryQueue(async (event) => {
      await processCall(event, { extractor: new RuleBasedExtractor(), repository, now: () => fixedNow });
    });
    app = buildApp({
      webhookSecret: SECRET,
      auth: TenantAuthenticator.fromConfig('acme-law:key-acme,brightside-realty:key-brightside'),
      repository,
      queue,
      logLevel: 'silent',
      now: () => fixedNow,
    });
    await app.ready();
    queue.enqueue(makeCallEvent({ callId: 'call_1' }));
    await queue.drain();
  });

  afterEach(async () => {
    await app.close();
  });

  const auth = (key = 'key-acme') => ({ authorization: `Bearer ${key}` });
  const firstLeadId = async () => (await app.inject({ method: 'GET', url: '/v1/leads', headers: auth() })).json().items[0].id as string;
  const patch = (id: string, payload: unknown, key = 'key-acme') =>
    app.inject({ method: 'PATCH', url: `/v1/leads/${id}`, headers: { ...auth(key), 'content-type': 'application/json' }, payload: JSON.stringify(payload) });

  it('keeps an overdue callback visible and still accepts notes on it', async () => {
    const id = await firstLeadId();
    expect((await patch(id, { callbackAt: '2026-12-29T19:00:00.000Z' })).statusCode).toBe(200);

    // Two hours later the callback is overdue.
    fixedNow.setUTCHours(21);
    try {
      const noted = await patch(id, { note: 'Called, no answer' });
      expect(noted.statusCode).toBe(200);
      expect(noted.json().notes).toHaveLength(1);
      const stats = (await app.inject({ method: 'GET', url: '/v1/stats', headers: auth() })).json();
      expect(stats.upcomingCallbacks.map((l: { id: string }) => l.id)).toEqual([id]);
    } finally {
      fixedNow.setUTCHours(18);
    }
  });

  it('schedules a callback and shows it in stats', async () => {
    const id = await firstLeadId();
    const res = await patch(id, { callbackAt: '2026-12-30T16:00:00.000Z', note: 'Wants to talk after work' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'callback_scheduled', callbackAt: '2026-12-30T16:00:00.000Z' });
    expect(res.json().notes[0].text).toBe('Wants to talk after work');

    const stats = (await app.inject({ method: 'GET', url: '/v1/stats', headers: auth() })).json();
    expect(stats.total).toBe(1);
    expect(stats.byStatus.callback_scheduled).toBe(1);
    expect(stats.upcomingCallbacks.map((l: { id: string }) => l.id)).toEqual([id]);
  });

  it('returns 422 for a callback in the past', async () => {
    const res = await patch(await firstLeadId(), { callbackAt: '2026-12-01T10:00:00.000Z' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('lead_rule_violation');
  });

  it('returns 400 for unknown fields or an empty update', async () => {
    const id = await firstLeadId();
    expect((await patch(id, { score: 100 })).statusCode).toBe(400);
    expect((await patch(id, {})).statusCode).toBe(400);
  });

  it("cannot update another tenant's lead", async () => {
    const res = await patch(await firstLeadId(), { status: 'lost' }, 'key-brightside');
    expect(res.statusCode).toBe(404);
  });

  it('filters leads by status and tier', async () => {
    const id = await firstLeadId();
    await patch(id, { status: 'contacted' });
    const contacted = (await app.inject({ method: 'GET', url: '/v1/leads?status=contacted', headers: auth() })).json();
    const won = (await app.inject({ method: 'GET', url: '/v1/leads?status=won', headers: auth() })).json();
    const hot = (await app.inject({ method: 'GET', url: '/v1/leads?tier=hot', headers: auth() })).json();
    expect(contacted.items).toHaveLength(1);
    expect(won.items).toHaveLength(0);
    expect(hot.items).toHaveLength(1);
  });

  it('identifies the tenant behind an API key', async () => {
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: auth('key-brightside') })).json()).toEqual({ tenantId: 'brightside-realty' });
  });
});

describe('outgoing notifications from the pipeline', () => {
  it('notifies once per new lead, not again on a retried webhook', async () => {
    const repository = new InMemoryLeadRepository();
    const notifier = { leadCreated: vi.fn() };
    const event = makeCallEvent();
    await processCall(event, { extractor: new RuleBasedExtractor(), repository, notifier });
    await processCall(event, { extractor: new RuleBasedExtractor(), repository, notifier });
    expect(notifier.leadCreated).toHaveBeenCalledTimes(1);
  });
});

describe('server errors', () => {
  it('never exposes internal error codes or messages on a 500', async () => {
    const repository = new InMemoryLeadRepository();
    // A database driver error carries its own code (e.g. ECONNREFUSED, 22P02): an internal detail.
    vi.spyOn(repository, 'stats').mockRejectedValue(Object.assign(new Error('connect ECONNREFUSED 10.0.0.5:5432'), { code: 'ECONNREFUSED' }));
    const app = buildApp({
      webhookSecret: SECRET,
      auth: TenantAuthenticator.fromConfig('acme-law:key-acme'),
      repository,
      queue: new InMemoryQueue(async () => {}),
      logLevel: 'silent',
    });

    const res = await app.inject({ method: 'GET', url: '/v1/stats', headers: { authorization: 'Bearer key-acme' } });
    await app.close();

    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Internal server error' } });
  });
});
