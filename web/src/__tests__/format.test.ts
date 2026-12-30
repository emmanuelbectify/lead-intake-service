import { describe, expect, it } from 'vitest';
import { formatDuration, timeAgo, timeUntil } from '../lib/format';

const now = new Date('2026-12-29T18:00:00Z');

describe('format helpers', () => {
  it('describes how long ago a lead arrived', () => {
    expect(timeAgo('2026-12-29T17:59:30Z', now)).toBe('just now');
    expect(timeAgo('2026-12-29T17:45:00Z', now)).toBe('15 min ago');
    expect(timeAgo('2026-12-29T15:00:00Z', now)).toBe('3 h ago');
    expect(timeAgo('2026-12-27T18:00:00Z', now)).toBe('2 d ago');
  });

  it('describes how soon a callback is due', () => {
    expect(timeUntil('2026-12-29T18:30:00Z', now)).toBe('in 30 min');
    expect(timeUntil('2026-12-29T21:00:00Z', now)).toBe('in 3 h');
    expect(timeUntil('2026-12-29T17:00:00Z', now)).toBe('overdue');
  });

  it('formats call duration as m:ss', () => {
    expect(formatDuration(190)).toBe('3:10');
    expect(formatDuration(5)).toBe('0:05');
  });
});
