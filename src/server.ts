import { resolve } from 'node:path';
import pg from 'pg';
import { buildApp } from './app.js';
import { TenantAuthenticator } from './auth/tenantAuth.js';
import { loadConfig } from './config.js';
import type { CallEndedEvent } from './domain.js';
import { AnthropicExtractor } from './extraction/anthropicExtractor.js';
import { FallbackExtractor } from './extraction/fallbackExtractor.js';
import type { LeadExtractor } from './extraction/extractor.js';
import { RuleBasedExtractor } from './extraction/ruleBasedExtractor.js';
import { processCall } from './pipeline/processCall.js';
import { noopNotifier, WebhookNotifier, type LeadNotifier } from './notifications/notifier.js';
import { InMemoryQueue } from './queue/jobQueue.js';
import { InMemoryLeadRepository } from './repository/inMemoryLeadRepository.js';
import type { LeadRepository } from './repository/leadRepository.js';
import { PostgresLeadRepository } from './repository/postgresLeadRepository.js';

const config = loadConfig();

const pool = config.STORAGE === 'postgres' ? new pg.Pool({ connectionString: config.DATABASE_URL, max: 10 }) : null;
const repository: LeadRepository = pool ? new PostgresLeadRepository(pool) : new InMemoryLeadRepository();

// With Claude enabled, the offline rules are the fallback: if the API fails, the lead is still created.
const extractor: LeadExtractor =
  config.EXTRACTOR === 'anthropic'
    ? new FallbackExtractor(
        new AnthropicExtractor({ apiKey: config.ANTHROPIC_API_KEY!, model: config.ANTHROPIC_MODEL! }),
        new RuleBasedExtractor(),
        { onFallback: (error) => app.log.warn({ err: error }, 'Claude extraction failed, used rule-based fallback') },
      )
    : new RuleBasedExtractor();

const webhookUrls = WebhookNotifier.parseUrls(config.TENANT_WEBHOOK_URLS);
const notifier: LeadNotifier =
  webhookUrls.size > 0
    ? new WebhookNotifier({
        urlsByTenant: webhookUrls,
        secret: config.OUTBOUND_WEBHOOK_SECRET!,
        onDeadLetter: (event, error) => app.log.error({ err: error, eventId: event.id }, 'Outgoing webhook failed after all retries'),
      })
    : noopNotifier;

// eslint-disable-next-line prefer-const -- assigned after the app exists so the queue can use its logger
let app: ReturnType<typeof buildApp>;

const queue = new InMemoryQueue<CallEndedEvent>(
  async (event) => {
    const { lead, created } = await processCall(event, { extractor, repository, notifier });
    app.log.info({ callId: lead.callId, tenantId: lead.tenantId, tier: lead.qualification.tier, created }, 'Lead processed');
  },
  {
    concurrency: 4,
    maxAttempts: 3,
    onDeadLetter: (event, error) =>
      app.log.error({ err: error, eventId: event.eventId, callId: event.call.id }, 'Call failed after all retries'),
  },
);

app = buildApp({
  webhookSecret: config.WEBHOOK_SECRET,
  auth: TenantAuthenticator.fromConfig(config.TENANT_API_KEYS),
  repository,
  queue,
  logLevel: config.LOG_LEVEL,
  webDistDir: resolve(config.WEB_DIST_DIR),
});

// Graceful shutdown: stop taking requests, finish in-flight jobs, close the database pool.
// A crash still shuts down cleanly but exits with 1, so Docker or another supervisor sees the failure.
const shutdown = async (signal: string, exitCode = 0) => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await queue.drain();
  if (notifier instanceof WebhookNotifier) await notifier.drain();
  await pool?.end();
  process.exit(exitCode);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

// Last line of defence: log anything that escaped every other handler instead of failing silently.
process.on('unhandledRejection', (reason) => app.log.error({ err: reason }, 'Unhandled promise rejection'));
process.on('uncaughtException', (error) => {
  app.log.fatal({ err: error }, 'Uncaught exception, shutting down');
  void shutdown('uncaughtException', 1);
});

await app.listen({ port: config.PORT, host: '0.0.0.0' });
