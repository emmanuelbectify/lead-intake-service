import { describe, expect, it } from 'vitest';
import { qualifyLead } from '../src/qualification/score.js';
import { sampleExtracted } from './fixtures.js';

describe('qualifyLead', () => {
  it('scores an urgent caller who wants an appointment as hot, with readable reasons', () => {
    const result = qualifyLead(sampleExtracted, 190);
    expect(result.tier).toBe('hot');
    expect(result.score).toBe(80);
    expect(result.reasons).toEqual([
      'Asked for an appointment',
      'High urgency',
      'Left an email',
      'Gave their name',
      'Engaged conversation (over 2 minutes)',
    ]);
  });

  it('scores a low-intent caller as cold', () => {
    const lead = { ...sampleExtracted, name: null, email: null, urgency: 'low' as const, wantsAppointment: false };
    expect(qualifyLead(lead, 60).tier).toBe('cold');
  });

  it('never returns a score below 0', () => {
    const lead = { ...sampleExtracted, name: null, email: null, urgency: 'low' as const, wantsAppointment: false };
    expect(qualifyLead(lead, 5).score).toBe(0);
  });

  it('caps the score at 100', () => {
    const lead = { ...sampleExtracted, budgetMentioned: true };
    expect(qualifyLead(lead, 500).score).toBeLessThanOrEqual(100);
  });
});
