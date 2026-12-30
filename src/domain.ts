import { z } from 'zod';

/** One utterance in a call transcript, as sent by the voice provider. */
export const transcriptTurnSchema = z.object({
  speaker: z.enum(['agent', 'caller']),
  text: z.string().min(1),
  startMs: z.number().int().nonnegative(),
});

/** Payload of the `call.ended` webhook. Everything from outside is validated before use. */
export const callEndedEventSchema = z.object({
  eventId: z.string().min(1),
  type: z.literal('call.ended'),
  tenantId: z.string().min(1),
  call: z.object({
    id: z.string().min(1),
    direction: z.enum(['inbound', 'outbound']),
    from: z.string().min(1),
    to: z.string().min(1),
    startedAt: z.iso.datetime(),
    endedAt: z.iso.datetime(),
    transcript: z.array(transcriptTurnSchema).min(1),
  }),
});

export type TranscriptTurn = z.infer<typeof transcriptTurnSchema>;
export type CallEndedEvent = z.infer<typeof callEndedEventSchema>;

/** Structured information the extractor pulls out of a conversation. */
export const extractedLeadSchema = z.object({
  name: z.string().nullable(),
  email: z.email().nullable(),
  phone: z.string().nullable(),
  intent: z.string().min(1),
  urgency: z.enum(['low', 'medium', 'high']),
  budgetMentioned: z.boolean(),
  wantsAppointment: z.boolean(),
  summary: z.string().min(1),
});

export type ExtractedLead = z.infer<typeof extractedLeadSchema>;

export const LEAD_TIERS = ['hot', 'warm', 'cold'] as const;
export type LeadTier = (typeof LEAD_TIERS)[number];

/** Where the sales team is with a lead. */
export const LEAD_STATUSES = ['new', 'contacted', 'callback_scheduled', 'qualified', 'won', 'lost'] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export interface LeadNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface Qualification {
  score: number;
  tier: LeadTier;
  reasons: string[];
}

export interface Lead {
  id: string;
  tenantId: string;
  callId: string;
  callerPhone: string;
  durationSec: number;
  extracted: ExtractedLead;
  qualification: Qualification;
  status: LeadStatus;
  /** When the sales team plans to call the lead back. Only set while status is `callback_scheduled`. */
  callbackAt: string | null;
  notes: LeadNote[];
  createdAt: string;
  updatedAt: string;
}

/** Body of PATCH /v1/leads/:id. Every field is optional; at least one is required. */
export const leadUpdateSchema = z
  .object({
    status: z.enum(LEAD_STATUSES).optional(),
    callbackAt: z.iso.datetime().nullable().optional(),
    note: z.string().trim().min(1).max(2000).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one of status, callbackAt or note' });

export type LeadUpdate = z.infer<typeof leadUpdateSchema>;
