import type { Lead, LeadTier } from '../domain.js';
import { InMemoryQueue, type JobQueue } from '../queue/jobQueue.js';
import { signPayload } from '../webhooks/signature.js';

/** Tells something outside this service that a lead needs attention. */
export interface LeadNotifier {
  leadCreated(lead: Lead): void;
}

export const noopNotifier: LeadNotifier = { leadCreated: () => {} };

export interface WebhookNotifierOptions {
  /** Where each tenant wants to receive events, e.g. their CRM or a Zapier hook. */
  urlsByTenant: Map<string, string>;
  /** Used to sign outgoing events, so tenants can verify they came from us. */
  secret: string;
  /** Only leads at or above this tier trigger a notification. */
  minTier?: LeadTier;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  onDeadLetter?: (event: OutgoingEvent, error: unknown) => void;
  /** Overrides retry timing (tests). */
  retryBaseDelayMs?: number;
}

export interface OutgoingEvent {
  id: string;
  type: 'lead.qualified';
  tenantId: string;
  url: string;
  createdAt: string;
  lead: Lead;
}

const TIER_RANK: Record<LeadTier, number> = { cold: 0, warm: 1, hot: 2 };

/**
 * Sends a signed `lead.qualified` event to the tenant's URL when a hot lead arrives, using
 * the same signature format we require on incoming webhooks. Deliveries go through a queue
 * with retries, so a slow or failing tenant endpoint never blocks lead processing.
 */
export class WebhookNotifier implements LeadNotifier {
  private readonly queue: JobQueue<OutgoingEvent>;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: WebhookNotifierOptions) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.queue = new InMemoryQueue<OutgoingEvent>((event) => this.deliver(event), {
      concurrency: 4,
      maxAttempts: 5,
      baseDelayMs: options.retryBaseDelayMs ?? 1000,
      onDeadLetter: options.onDeadLetter,
    });
  }

  /** Parses `tenantA=https://...,tenantB=https://...`. */
  static parseUrls(value: string | undefined): Map<string, string> {
    const map = new Map<string, string>();
    for (const pair of (value ?? '').split(',').map((p) => p.trim()).filter(Boolean)) {
      const index = pair.indexOf('=');
      const tenantId = pair.slice(0, index);
      const url = pair.slice(index + 1);
      if (index < 1 || !URL.canParse(url)) throw new Error(`Invalid TENANT_WEBHOOK_URLS entry: "${pair}"`);
      map.set(tenantId, url);
    }
    return map;
  }

  leadCreated(lead: Lead): void {
    const url = this.options.urlsByTenant.get(lead.tenantId);
    const minRank = TIER_RANK[this.options.minTier ?? 'hot'];
    if (!url || TIER_RANK[lead.qualification.tier] < minRank) return;
    this.queue.enqueue({
      id: `evt_${lead.id}`,
      type: 'lead.qualified',
      tenantId: lead.tenantId,
      url,
      createdAt: new Date().toISOString(),
      lead,
    });
  }

  /** Waits for pending deliveries (graceful shutdown, tests). */
  drain(): Promise<void> {
    return this.queue.drain();
  }

  private async deliver(event: OutgoingEvent): Promise<void> {
    const { url, ...payload } = event;
    const body = JSON.stringify(payload);
    const response = await this.fetchImpl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-signature': signPayload(this.options.secret, body, Math.floor(Date.now() / 1000)),
        'x-event-id': event.id,
      },
      body,
      signal: AbortSignal.timeout(this.options.timeoutMs ?? 5000),
    });
    if (response.ok) return;
    const error = new Error(`Webhook delivery to ${url} failed with ${response.status}`);
    // A 4xx (other than timeout or rate limit) means the tenant rejected the event: retrying won't help,
    // so report it straight away. 5xx, 408, 429 and network errors throw and are retried with backoff.
    const permanent = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
    if (permanent) {
      this.options.onDeadLetter?.(event, error);
      return;
    }
    throw error;
  }
}
