// Mirrors the service's response types (src/domain.ts in the API).

export type LeadTier = 'hot' | 'warm' | 'cold';
export type LeadStatus = 'new' | 'contacted' | 'callback_scheduled' | 'qualified' | 'won' | 'lost';

export interface LeadNote {
  id: string;
  text: string;
  createdAt: string;
}

export interface Lead {
  id: string;
  tenantId: string;
  callId: string;
  callerPhone: string;
  durationSec: number;
  extracted: {
    name: string | null;
    email: string | null;
    phone: string | null;
    intent: string;
    urgency: 'low' | 'medium' | 'high';
    budgetMentioned: boolean;
    wantsAppointment: boolean;
    summary: string;
  };
  qualification: { score: number; tier: LeadTier; reasons: string[] };
  status: LeadStatus;
  callbackAt: string | null;
  notes: LeadNote[];
  createdAt: string;
  updatedAt: string;
}

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

export interface LeadStats {
  total: number;
  byTier: Record<LeadTier, number>;
  byStatus: Record<LeadStatus, number>;
  /** Next 5 scheduled callbacks, soonest first; overdue ones come first. */
  upcomingCallbacks: Lead[];
}

export interface LeadUpdate {
  status?: LeadStatus;
  callbackAt?: string | null;
  note?: string;
}
