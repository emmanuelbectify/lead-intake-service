import { randomUUID } from 'node:crypto';
import type { Lead, LeadUpdate } from '../domain.js';

export class LeadRuleError extends Error {
  readonly statusCode = 422;
  readonly code = 'lead_rule_violation';
}

export type LeadChanges = Pick<Lead, 'status' | 'callbackAt' | 'notes' | 'updatedAt'>;

/**
 * Business rules for changing a lead, kept free of HTTP and storage so they're easy to test:
 * - Scheduling a callback needs a time in the future (an existing, overdue one can stay while notes are added).
 * - Moving to any other status clears the callback, so the "upcoming callbacks" list stays honest.
 * - Notes are append-only, like an activity log.
 */
export function applyLeadUpdate(lead: Lead, update: LeadUpdate, now: Date = new Date()): LeadChanges {
  let status = update.status ?? lead.status;
  let callbackAt = update.callbackAt !== undefined ? update.callbackAt : lead.callbackAt;

  // Setting only a callback time implies scheduling it.
  if (update.callbackAt && !update.status) status = 'callback_scheduled';

  if (status === 'callback_scheduled') {
    if (!callbackAt) throw new LeadRuleError('A callback needs a date and time (callbackAt)');
    // Only a new time must be in the future: an overdue callback must not block adding notes.
    const timeChanged = update.callbackAt !== undefined || lead.status !== 'callback_scheduled';
    if (timeChanged && Date.parse(callbackAt) <= now.getTime()) {
      throw new LeadRuleError('The callback time must be in the future');
    }
  } else {
    callbackAt = null;
  }

  const notes = update.note
    ? [...lead.notes, { id: randomUUID(), text: update.note, createdAt: now.toISOString() }]
    : lead.notes;

  return { status, callbackAt, notes, updatedAt: now.toISOString() };
}
