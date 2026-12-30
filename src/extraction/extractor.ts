import type { ExtractedLead, TranscriptTurn } from '../domain.js';

/**
 * Turns a call transcript into structured lead data. Implementations can be swapped
 * (LLM provider, rules, a fake in tests) without touching the pipeline.
 */
export interface LeadExtractor {
  extract(transcript: TranscriptTurn[]): Promise<ExtractedLead>;
}

/** Renders the transcript as plain text, e.g. for an LLM prompt. */
export function formatTranscript(transcript: TranscriptTurn[]): string {
  return transcript.map((t) => `${t.speaker.toUpperCase()}: ${t.text}`).join('\n');
}
