import type { ExtractedLead, TranscriptTurn } from '../domain.js';
import type { LeadExtractor } from './extractor.js';

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PHONE = /(\+?\d[\d\s().-]{8,}\d)/;
// Lead-in phrases are case-insensitive; the name itself must be capitalized.
const NAME = /\b(?:[Mm]y name is|[Tt]his is|I am|I'm)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const HIGH_URGENCY = ['urgent', 'emergency', 'asap', 'as soon as possible', 'today', 'right away'];
const MEDIUM_URGENCY = ['this week', 'soon', 'next few days', 'tomorrow'];
const APPOINTMENT = ['appointment', 'consultation', 'schedule', 'book', 'meet with', 'call back'];
const BUDGET = ['budget', '$', 'afford', 'price range', 'pre-approved'];

/**
 * Deterministic extractor with no external calls. Used for local development, CI and as a
 * fallback when the LLM provider is unavailable. Less accurate than an LLM by design.
 */
export class RuleBasedExtractor implements LeadExtractor {
  async extract(transcript: TranscriptTurn[]): Promise<ExtractedLead> {
    const callerText = transcript
      .filter((t) => t.speaker === 'caller')
      .map((t) => t.text)
      .join(' ');
    const lower = callerText.toLowerCase();
    // A signal must start a word ("booking" counts, "Facebook" doesn't). Symbols like "$" match anywhere.
    const has = (words: string[]) =>
      words.some((w) => (/^\w/.test(w) ? new RegExp(`\\b${escapeRegExp(w)}`).test(lower) : lower.includes(w)));

    const name = callerText.match(NAME)?.[1] ?? null;
    const email = callerText.match(EMAIL)?.[0]?.toLowerCase() ?? null;
    const phone = callerText.match(PHONE)?.[1]?.trim() ?? null;
    const urgency = has(HIGH_URGENCY) ? 'high' : has(MEDIUM_URGENCY) ? 'medium' : 'low';
    const wantsAppointment = has(APPOINTMENT);
    const budgetMentioned = has(BUDGET);

    const firstCallerTurn = transcript.find((t) => t.speaker === 'caller')?.text ?? 'Unknown';
    const intent = firstCallerTurn.length > 140 ? `${firstCallerTurn.slice(0, 137)}...` : firstCallerTurn;

    const summary = [
      name ? `${name} called` : 'A caller called',
      `about: "${intent.replace(/[.!?]+$/, '')}".`,
      `Urgency: ${urgency}.`,
      wantsAppointment ? 'Wants an appointment.' : 'No appointment requested.',
    ].join(' ');

    return { name, email, phone, intent, urgency, budgetMentioned, wantsAppointment, summary };
  }
}
