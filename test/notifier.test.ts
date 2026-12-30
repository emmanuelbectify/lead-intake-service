import { describe, expect, it, vi } from 'vitest';
import type { Lead, LeadTier } from '../src/domain.js';
import { WebhookNotifier } from '../src/notifications/notifier.js';
import { verifySignature } from '../src/webhooks/signature.js';
import { sampleExtracted } from './fixtures.js';

const SECRET = 'outbound-secret-1234567890';
const makeLead = (tier: LeadTier, tenantId = 'acme-law'): Lead => ({
  id: '22222222-2222-4222-8222-222222222222',
  tenantId,
  callId: 'call_1',
  callerPhone: '+19155550123',
  durationSec: 190,
  extracted: sampleExtracted,
  qualification: { score: 80, tier, reasons: [] },
  status: 'new',
  callbackAt: null,
  notes: [],
  createdAt: '2026-12-29T17:00:00.000Z',
  updatedAt: '2026-12-29T17:00:00.000Z',
});

const urls = new Map([['acme-law', 'https://crm.example.com/hooks/leads']]);

describe('WebhookNotifier', () => {
  it('sends a signed lead.qualified event for a hot lead', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl });

    notifier.leadCreated(makeLead('hot'));
    await notifier.drain();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://crm.example.com/hooks/leads');
    const body = JSON.parse(init.body);
    expect(body).toMatchObject({ type: 'lead.qualified', tenantId: 'acme-law', lead: { callId: 'call_1' } });
    expect(body.url).toBeUndefined();
    // The tenant can verify the event with the same scheme we use for incoming webhooks.
    expect(verifySignature(SECRET, init.body, init.headers['x-signature'])).toEqual({ valid: true });
  });

  it('does not notify for leads below the minimum tier', async () => {
    const fetchImpl = vi.fn();
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl });
    notifier.leadCreated(makeLead('warm'));
    await notifier.drain();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('does not notify tenants without a configured URL', async () => {
    const fetchImpl = vi.fn();
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl });
    notifier.leadCreated(makeLead('hot', 'brightside-realty'));
    await notifier.drain();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('retries failed deliveries and reports when it gives up', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    const onDeadLetter = vi.fn();
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl, onDeadLetter, retryBaseDelayMs: 1 });

    notifier.leadCreated(makeLead('hot'));
    await notifier.drain();

    expect(fetchImpl).toHaveBeenCalledTimes(5);
    expect(onDeadLetter).toHaveBeenCalledWith(expect.objectContaining({ type: 'lead.qualified' }), expect.any(Error));
  });

  it('does not retry when the tenant permanently rejects the event (4xx)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 410 }));
    const onDeadLetter = vi.fn();
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl, onDeadLetter, retryBaseDelayMs: 1 });

    notifier.leadCreated(makeLead('hot'));
    await notifier.drain();

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(onDeadLetter).toHaveBeenCalledTimes(1);
  });

  it('retries a rate-limited delivery (429) and succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 429 }))
      .mockResolvedValueOnce(new Response(null, { status: 200 }));
    const onDeadLetter = vi.fn();
    const notifier = new WebhookNotifier({ urlsByTenant: urls, secret: SECRET, fetchImpl, onDeadLetter, retryBaseDelayMs: 1 });

    notifier.leadCreated(makeLead('hot'));
    await notifier.drain();

    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(onDeadLetter).not.toHaveBeenCalled();
  });

  it('parses tenant URLs from configuration and rejects bad ones', () => {
    expect(WebhookNotifier.parseUrls('a=https://x.test/h,b=https://y.test/h').get('b')).toBe('https://y.test/h');
    expect(() => WebhookNotifier.parseUrls('a=not-a-url')).toThrow();
  });
});
