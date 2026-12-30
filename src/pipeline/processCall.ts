import { randomUUID } from 'node:crypto';
import type { CallEndedEvent, Lead } from '../domain.js';
import type { LeadExtractor } from '../extraction/extractor.js';
import { noopNotifier, type LeadNotifier } from '../notifications/notifier.js';
import { qualifyLead } from '../qualification/score.js';
import type { LeadRepository } from '../repository/leadRepository.js';

export interface ProcessCallDeps {
  extractor: LeadExtractor;
  repository: LeadRepository;
  notifier?: LeadNotifier;
  now?: () => Date;
}

/** Extract → qualify → store → notify. Safe to run more than once for the same call (idempotent). */
export async function processCall(event: CallEndedEvent, deps: ProcessCallDeps): Promise<{ lead: Lead; created: boolean }> {
  const { call, tenantId } = event;
  const durationSec = Math.max(0, Math.round((Date.parse(call.endedAt) - Date.parse(call.startedAt)) / 1000));

  const extracted = await deps.extractor.extract(call.transcript);
  const qualification = qualifyLead(extracted, durationSec);
  const now = (deps.now?.() ?? new Date()).toISOString();

  const lead: Lead = {
    id: randomUUID(),
    tenantId,
    callId: call.id,
    callerPhone: call.direction === 'inbound' ? call.from : call.to,
    durationSec,
    extracted,
    qualification,
    status: 'new',
    callbackAt: null,
    notes: [],
    createdAt: now,
    updatedAt: now,
  };

  const { created } = await deps.repository.saveIfNew(lead);
  // Notify only on first creation, so a retried webhook doesn't alert the sales team twice.
  if (created) (deps.notifier ?? noopNotifier).leadCreated(lead);
  return { lead, created };
}
