import type { ExtractedLead, Qualification } from '../domain.js';

interface Rule {
  points: number;
  reason: string;
  applies: (lead: ExtractedLead, durationSec: number) => boolean;
}

/**
 * Transparent, explainable scoring: every point comes with a reason a salesperson can read.
 * Kept as data so weights can later move to per-tenant configuration.
 */
const RULES: Rule[] = [
  { points: 25, reason: 'Asked for an appointment', applies: (l) => l.wantsAppointment },
  { points: 25, reason: 'High urgency', applies: (l) => l.urgency === 'high' },
  { points: 10, reason: 'Medium urgency', applies: (l) => l.urgency === 'medium' },
  { points: 15, reason: 'Mentioned a budget', applies: (l) => l.budgetMentioned },
  { points: 10, reason: 'Left an email', applies: (l) => l.email !== null },
  { points: 10, reason: 'Gave their name', applies: (l) => l.name !== null },
  { points: 10, reason: 'Engaged conversation (over 2 minutes)', applies: (_l, d) => d >= 120 },
  { points: -20, reason: 'Very short call (under 20 seconds)', applies: (_l, d) => d < 20 },
];

export const HOT_THRESHOLD = 60;
export const WARM_THRESHOLD = 30;

export function qualifyLead(lead: ExtractedLead, durationSec: number): Qualification {
  const matched = RULES.filter((rule) => rule.applies(lead, durationSec));
  const raw = matched.reduce((sum, rule) => sum + rule.points, 0);
  const score = Math.max(0, Math.min(100, raw));
  const tier = score >= HOT_THRESHOLD ? 'hot' : score >= WARM_THRESHOLD ? 'warm' : 'cold';
  return { score, tier, reasons: matched.map((rule) => rule.reason) };
}
