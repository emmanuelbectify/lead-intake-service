export type JobHandler<T> = (payload: T) => Promise<void>;

export interface JobQueue<T> {
  enqueue(payload: T): void;
  /** Resolves when every queued and running job has finished. Used for graceful shutdown and tests. */
  drain(): Promise<void>;
}

export interface InMemoryQueueOptions<T> {
  concurrency?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  /** Called after the last failed attempt: the place to alert or move the job to a dead-letter store. */
  onDeadLetter?: (payload: T, error: unknown) => void;
}

/**
 * Small in-process queue with concurrency limits and retries with exponential backoff.
 * It lets the webhook respond immediately while slow work (LLM calls, writes) happens after.
 * In production this would be SQS or similar, so jobs survive restarts; the interface stays the same.
 */
export class InMemoryQueue<T> implements JobQueue<T> {
  private readonly pending: Array<{ payload: T; attempt: number }> = [];
  private running = 0;
  private waiters: Array<() => void> = [];
  private readonly concurrency: number;
  private readonly maxAttempts: number;
  private readonly baseDelayMs: number;
  private timers = 0;

  constructor(
    private readonly handler: JobHandler<T>,
    private readonly options: InMemoryQueueOptions<T> = {},
  ) {
    this.concurrency = options.concurrency ?? 4;
    this.maxAttempts = options.maxAttempts ?? 3;
    this.baseDelayMs = options.baseDelayMs ?? 500;
  }

  enqueue(payload: T): void {
    this.pending.push({ payload, attempt: 1 });
    this.pump();
  }

  drain(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  private isIdle(): boolean {
    return this.pending.length === 0 && this.running === 0 && this.timers === 0;
  }

  private pump(): void {
    while (this.running < this.concurrency && this.pending.length > 0) {
      const job = this.pending.shift()!;
      this.running++;
      void this.run(job);
    }
    if (this.isIdle()) {
      const waiters = this.waiters;
      this.waiters = [];
      waiters.forEach((resolve) => resolve());
    }
  }

  private async run(job: { payload: T; attempt: number }): Promise<void> {
    try {
      await this.handler(job.payload);
    } catch (error) {
      if (job.attempt < this.maxAttempts) {
        const delay = this.baseDelayMs * 2 ** (job.attempt - 1) + Math.random() * this.baseDelayMs;
        this.timers++;
        setTimeout(() => {
          this.timers--;
          this.pending.push({ payload: job.payload, attempt: job.attempt + 1 });
          this.pump();
        }, delay);
      } else {
        this.options.onDeadLetter?.(job.payload, error);
      }
    } finally {
      this.running--;
      this.pump();
    }
  }
}
