import { describe, expect, it, vi } from 'vitest';
import { InMemoryQueue } from '../src/queue/jobQueue.js';

describe('InMemoryQueue', () => {
  it('retries a failing job and succeeds on a later attempt', async () => {
    let attempts = 0;
    const handler = vi.fn(async () => {
      attempts++;
      if (attempts < 3) throw new Error('temporary failure');
    });
    const queue = new InMemoryQueue<string>(handler, { maxAttempts: 3, baseDelayMs: 1 });

    queue.enqueue('job');
    await queue.drain();

    expect(handler).toHaveBeenCalledTimes(3);
  });

  it('sends a job to the dead-letter callback after the last attempt', async () => {
    const onDeadLetter = vi.fn();
    const queue = new InMemoryQueue<string>(async () => { throw new Error('always fails'); }, {
      maxAttempts: 2,
      baseDelayMs: 1,
      onDeadLetter,
    });

    queue.enqueue('job-1');
    await queue.drain();

    expect(onDeadLetter).toHaveBeenCalledWith('job-1', expect.any(Error));
  });

  it('never runs more jobs at once than the concurrency limit', async () => {
    let active = 0;
    let maxActive = 0;
    const queue = new InMemoryQueue<number>(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
    }, { concurrency: 2 });

    for (let i = 0; i < 6; i++) queue.enqueue(i);
    await queue.drain();

    expect(maxActive).toBe(2);
  });
});
