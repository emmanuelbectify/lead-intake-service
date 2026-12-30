import type { CallEndedEvent, ExtractedLead } from '../src/domain.js';

export function makeCallEvent(overrides: { tenantId?: string; callId?: string; eventId?: string } = {}): CallEndedEvent {
  const callId = overrides.callId ?? 'call_123';
  return {
    eventId: overrides.eventId ?? `evt_${callId}`,
    type: 'call.ended',
    tenantId: overrides.tenantId ?? 'acme-law',
    call: {
      id: callId,
      direction: 'inbound',
      from: '+19155550123',
      to: '+19155550999',
      startedAt: '2026-12-29T17:00:00.000Z',
      endedAt: '2026-12-29T17:03:10.000Z',
      transcript: [
        { speaker: 'agent', text: 'Thanks for calling Acme Law, how can I help?', startMs: 0 },
        { speaker: 'caller', text: 'I was in a car accident yesterday and I need a lawyer.', startMs: 2500 },
        { speaker: 'agent', text: 'I am sorry to hear that. Can I get your name and email?', startMs: 7000 },
        { speaker: 'caller', text: 'My name is Maria Lopez, my email is maria.lopez@example.com.', startMs: 9500 },
        { speaker: 'caller', text: 'It is urgent, can I book a consultation today?', startMs: 15000 },
      ],
    },
  };
}

export const sampleExtracted: ExtractedLead = {
  name: 'Maria Lopez',
  email: 'maria.lopez@example.com',
  phone: null,
  intent: 'Needs a lawyer after a car accident',
  urgency: 'high',
  budgetMentioned: false,
  wantsAppointment: true,
  summary: 'Maria was in a car accident and wants a consultation today.',
};
