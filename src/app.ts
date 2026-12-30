import { existsSync } from 'node:fs';
import fastifyStatic from '@fastify/static';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z } from 'zod';
import type { TenantAuthenticator } from './auth/tenantAuth.js';
import { callEndedEventSchema, LEAD_STATUSES, LEAD_TIERS, leadUpdateSchema, type CallEndedEvent } from './domain.js';
import { applyLeadUpdate } from './leads/applyUpdate.js';
import type { JobQueue } from './queue/jobQueue.js';
import { decodeCursor, type LeadRepository } from './repository/leadRepository.js';
import { verifySignature } from './webhooks/signature.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: string;
    /** Set by the auth hook on tenant routes; always derived from the API key. */
    tenantId: string;
  }
}

export interface AppDeps {
  webhookSecret: string;
  auth: TenantAuthenticator;
  repository: LeadRepository;
  queue: JobQueue<CallEndedEvent>;
  logLevel?: string;
  /** Folder with the built dashboard; served at / when present. */
  webDistDir?: string;
  now?: () => Date;
}

const listQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  // A cursor must be one we issued; anything else is a client error, not a silent first page.
  cursor: z.string().refine((value) => decodeCursor(value) !== null, 'Invalid cursor').optional(),
  tier: z.enum(LEAD_TIERS).optional(),
  status: z.enum(LEAD_STATUSES).optional(),
});

const idParamsSchema = z.object({ id: z.uuid() });

const sendError = (reply: FastifyReply, status: number, code: string, message: string, details?: unknown) =>
  reply.code(status).send({ error: { code, message, ...(details ? { details } : {}) } });

export function buildApp(deps: AppDeps): FastifyInstance {
  const now = deps.now ?? (() => new Date());
  const app = Fastify({
    logger: {
      level: deps.logLevel ?? 'info',
      // Never write credentials to logs.
      redact: ['req.headers.authorization', 'req.headers["x-signature"]'],
    },
    bodyLimit: 1_048_576,
  });

  // Keep the exact bytes we received: the HMAC is computed over the raw body, not re-serialized JSON.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    req.rawBody = body as string;
    try {
      done(null, JSON.parse(body as string));
    } catch {
      const err = Object.assign(new Error('Body is not valid JSON'), { statusCode: 400, code: 'invalid_json' });
      done(err, undefined);
    }
  });

  app.setErrorHandler((error: Error & { statusCode?: number; code?: string }, request, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) {
      // Log the details, but never send them: codes like ECONNREFUSED or 22P02 describe our internals.
      request.log.error({ err: error }, 'Unhandled error');
      return sendError(reply, status, 'internal_error', 'Internal server error');
    }
    return sendError(reply, status, error.code ?? 'request_error', error.message);
  });

  app.get('/healthz', async () => ({ status: 'ok' }));

  /**
   * Called by the voice platform when a call ends. Verifies the signature, validates the payload,
   * queues the work and answers 202 within milliseconds, so the provider never times out and retries.
   * The secret belongs to the one trusted voice platform, so a correctly signed payload's tenantId is trusted.
   */
  app.post('/webhooks/call-ended', async (request, reply) => {
    const signature = verifySignature(deps.webhookSecret, request.rawBody ?? '', request.headers['x-signature'] as string | undefined);
    if (!signature.valid) {
      request.log.warn({ reason: signature.reason }, 'Rejected webhook signature');
      return sendError(reply, 401, 'invalid_signature', 'Webhook signature is invalid');
    }

    const parsed = callEndedEventSchema.safeParse(request.body);
    if (!parsed.success) {
      return sendError(reply, 400, 'invalid_payload', 'Payload does not match the call.ended schema', z.treeifyError(parsed.error));
    }

    deps.queue.enqueue(parsed.data);
    request.log.info({ eventId: parsed.data.eventId, callId: parsed.data.call.id, tenantId: parsed.data.tenantId }, 'Call queued');
    return reply.code(202).send({ accepted: true, eventId: parsed.data.eventId });
  });

  // Tenant API. The tenant always comes from the API key, never from the URL or body.
  app.register(
    async (api) => {
      api.decorateRequest('tenantId', '');
      api.addHook('onRequest', async (request, reply) => {
        const tenantId = deps.auth.authenticate(request.headers.authorization);
        if (!tenantId) return sendError(reply, 401, 'unauthorized', 'Missing or invalid API key');
        request.tenantId = tenantId;
      });

      api.get('/me', async (request) => ({ tenantId: request.tenantId }));

      api.get('/leads', async (request, reply) => {
        const query = listQuerySchema.safeParse(request.query);
        if (!query.success) return sendError(reply, 400, 'invalid_query', 'Invalid query parameters', z.treeifyError(query.error));
        return deps.repository.listByTenant(request.tenantId, { ...query.data, cursor: query.data.cursor ?? null });
      });

      api.get('/leads/:id', async (request, reply) => {
        const params = idParamsSchema.safeParse(request.params);
        // 404 for malformed ids and for other tenants' leads alike: never confirm another tenant's data exists.
        const lead = params.success ? await deps.repository.findById(request.tenantId, params.data.id) : null;
        if (!lead) return sendError(reply, 404, 'not_found', 'Lead not found');
        return lead;
      });

      /** Sales workflow: change status, schedule a callback, add a note. */
      api.patch('/leads/:id', async (request, reply) => {
        const params = idParamsSchema.safeParse(request.params);
        if (!params.success) return sendError(reply, 404, 'not_found', 'Lead not found');
        const body = leadUpdateSchema.safeParse(request.body);
        if (!body.success) return sendError(reply, 400, 'invalid_body', 'Invalid lead update', z.treeifyError(body.error));

        // Read and write happen atomically in the repository; applyLeadUpdate throws LeadRuleError (422) on rule violations.
        const updated = await deps.repository.update(request.tenantId, params.data.id, (lead) => applyLeadUpdate(lead, body.data, now()));
        if (!updated) return sendError(reply, 404, 'not_found', 'Lead not found');
        return updated;
      });

      api.get('/stats', async (request) => deps.repository.stats(request.tenantId));
    },
    { prefix: '/v1' },
  );

  // Serve the built dashboard (single-page app) from the same origin as the API.
  if (deps.webDistDir && existsSync(deps.webDistDir)) {
    app.register(fastifyStatic, { root: deps.webDistDir, wildcard: false });
    app.setNotFoundHandler((request, reply) => {
      if (request.method === 'GET' && !request.url.startsWith('/v1') && !request.url.startsWith('/webhooks')) {
        return reply.sendFile('index.html');
      }
      return sendError(reply, 404, 'not_found', 'Route not found');
    });
  } else {
    app.setNotFoundHandler((_request, reply) => sendError(reply, 404, 'not_found', 'Route not found'));
  }

  return app;
}
