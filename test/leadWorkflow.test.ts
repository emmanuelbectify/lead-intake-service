import { describe, expect, it } from 'vitest';
import type { Lead } from '../src/domain.js';
import { applyLeadUpdate, LeadRuleError } from '../src/leads/applyUpdate.js';
import { sampleExtracted } from './fixtures.js';

const now = new Date('2026-12-29T18:00:00.000Z');
const lead: Lead = {
  id: '11111111-1111-4111-8111-111111111111',
  tenantId: 'acme-law',
  callId: 'call_1',
  callerPhone: '+19155550123',
  durationSec: 190,
  extracted: sampleExtracted,
  qualification: { score: 80, tier: 'hot', reasons: [] },
  status: 'new',
  callbackAt: null,
  notes: [],
  createdAt: '2026-12-29T17:00:00.000Z',
  updatedAt: '2026-12-29T17:00:00.000Z',
};

describe('applyLeadUpdate', () => {
  it('schedules a callback in the future', () => {
    const changes = applyLeadUpdate(lead, { status: 'callback_scheduled', callbackAt: '2026-12-30T16:00:00.000Z' }, now);
    expect(changes).toMatchObject({ status: 'callback_scheduled', callbackAt: '2026-12-30T16:00:00.000Z' });
  });

  it('treats a callback time on its own as scheduling a callback', () => {
    const changes = applyLeadUpdate(lead, { callbackAt: '2026-12-30T16:00:00.000Z' }, now);
    expect(changes.status).toBe('callback_scheduled');
  });

  it('rejects a callback without a time', () => {
    expect(() => applyLeadUpdate(lead, { status: 'callback_scheduled' }, now)).toThrow(LeadRuleError);
  });

  it('still allows notes and status changes after a scheduled callback becomes overdue', () => {
    const overdue: Lead = { ...lead, status: 'callback_scheduled', callbackAt: '2026-12-29T17:00:00.000Z' };
    expect(applyLeadUpdate(overdue, { note: 'Called, no answer' }, now)).toMatchObject({
      status: 'callback_scheduled',
      callbackAt: '2026-12-29T17:00:00.000Z',
    });
    expect(applyLeadUpdate(overdue, { status: 'contacted' }, now)).toMatchObject({ status: 'contacted', callbackAt: null });
    expect(() => applyLeadUpdate(overdue, { callbackAt: '2026-12-29T17:30:00.000Z' }, now)).toThrow('must be in the future');
  });

  it('rejects a callback in the past', () => {
    expect(() => applyLeadUpdate(lead, { callbackAt: '2026-12-29T17:59:00.000Z' }, now)).toThrow('must be in the future');
  });

  it('clears the callback when the lead moves to another status', () => {
    const scheduled = { ...lead, status: 'callback_scheduled' as const, callbackAt: '2026-12-30T16:00:00.000Z' };
    expect(applyLeadUpdate(scheduled, { status: 'won' }, now)).toMatchObject({ status: 'won', callbackAt: null });
  });

  it('appends notes without losing earlier ones', () => {
    const first = applyLeadUpdate(lead, { note: 'Left a voicemail' }, now);
    const second = applyLeadUpdate({ ...lead, ...first }, { note: 'Called back, booked consult' }, now);
    expect(second.notes.map((n) => n.text)).toEqual(['Left a voicemail', 'Called back, booked consult']);
    expect(second.status).toBe('new');
  });
});
