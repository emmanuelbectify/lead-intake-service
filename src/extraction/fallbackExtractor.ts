import type { ExtractedLead, TranscriptTurn } from '../domain.js';
import type { LeadExtractor } from './extractor.js';

export interface FallbackExtractorOptions {
  /** Called when the primary extractor fails and the fallback is used: the place to log or count it. */
  onFallback?: (error: unknown) => void;
}

/**
 * Tries the primary extractor (e.g. Claude) and, if it fails for any reason (timeout, rate limit,
 * outage, invalid output), uses the fallback (e.g. the offline rules) so the lead is never lost.
 * If the fallback fails too, the error is thrown and the queue retries the job.
 */
export class FallbackExtractor implements LeadExtractor {
  constructor(
    private readonly primary: LeadExtractor,
    private readonly fallback: LeadExtractor,
    private readonly options: FallbackExtractorOptions = {},
  ) {}

  async extract(transcript: TranscriptTurn[]): Promise<ExtractedLead> {
    try {
      return await this.primary.extract(transcript);
    } catch (error) {
      this.options.onFallback?.(error);
      return this.fallback.extract(transcript);
    }
  }
}
