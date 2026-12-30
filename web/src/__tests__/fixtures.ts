import type { Lead, LeadStats } from '../lib/types';

export function makeLead(overrides: Partial<Lead> = {}): Lead {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    tenantId: 'acme-law',
    callId: 'call_1',
    callerPhone: '+15551234567',
    durationSec: 190,
    extracted: {
      name: 'Maria Lopez',
      email: 'maria@example.com',
      phone: '+15551234567',
      intent: 'Car accident consultation',
      urgency: 'high',
      budgetMentioned: true,
      wantsAppointment: true,
      summary: 'Maria was rear-ended and wants a consultation this week.',
    },
    qualification: { score: 80, tier: 'hot', reasons: ['Asked for an appointment (+25)'] },
    status: 'new',
    callbackAt: null,
    notes: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    ...overrides,
  };
}

export const emptyStats: LeadStats = {
  total: 1,
  byTier: { hot: 1, warm: 0, cold: 0 },
  byStatus: { new: 1, contacted: 0, callback_scheduled: 0, qualified: 0, won: 0, lost: 0 },
  upcomingCallbacks: [],
};
