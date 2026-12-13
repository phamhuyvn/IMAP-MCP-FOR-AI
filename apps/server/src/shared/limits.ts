import { AppError } from './errors';

const busy = () => new AppError('RATE_LIMITED', 'Too many requests, retry later');

/** Fixed-window counter. Memory is bounded: the oldest keys are dropped past maxKeys. */
export class RateLimiter {
  private readonly windows = new Map<string, { resetAt: number; count: number }>();

  constructor(
    private readonly windowMs: number,
    private readonly maxKeys = 10_000,
  ) {}

  hit(key: string, limit: number): boolean {
    const now = Date.now();
    let window = this.windows.get(key);
    if (!window || window.resetAt <= now) {
      this.windows.delete(key);
      window = { resetAt: now + this.windowMs, count: 0 };
      this.windows.set(key, window);
      if (this.windows.size > this.maxKeys) {
        const oldest = this.windows.keys().next().value;
        if (oldest !== undefined) this.windows.delete(oldest);
      }
    }
    window.count += 1;
    return window.count <= limit;
  }

  consume(key: string, limit: number): void {
    if (!this.hit(key, limit)) throw busy();
  }
}

/** Counts running work per key and rejects overload instead of queueing it. */
export class ConcurrencyGate {
  private readonly active = new Map<string, number>();

  running(key: string): number {
    return this.active.get(key) ?? 0;
  }

  enter(slots: ReadonlyArray<readonly [key: string, limit: number]>): () => void {
    for (const [key, limit] of slots) {
      if ((this.active.get(key) ?? 0) >= limit) throw busy();
    }
    for (const [key] of slots) this.active.set(key, (this.active.get(key) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      for (const [key] of slots) {
        const next = (this.active.get(key) ?? 1) - 1;
        if (next <= 0) this.active.delete(key);
        else this.active.set(key, next);
      }
    };
  }
}

/** In-flight work that must stop when a key is revoked or a user is locked. */
export class ActivityRegistry {
  private readonly controllers = new Map<string, Set<AbortController>>();

  track(tags: string[]): { signal: AbortSignal; done: () => void } {
    const controller = new AbortController();
    for (const tag of tags) {
      const set = this.controllers.get(tag) ?? new Set();
      set.add(controller);
      this.controllers.set(tag, set);
    }
    return {
      signal: controller.signal,
      done: () => {
        for (const tag of tags) {
          const set = this.controllers.get(tag);
          set?.delete(controller);
          if (set && set.size === 0) this.controllers.delete(tag);
        }
      },
    };
  }

  abort(tag: string): void {
    for (const controller of this.controllers.get(tag) ?? []) controller.abort();
  }
}

/** Aggregate tool figures for the operator log. No user, account or mail labels. */
export class ToolMetrics {
  private calls = 0;
  private errors = 0;
  private totalMs = 0;
  private maxMs = 0;

  record(durationMs: number, failed: boolean): void {
    this.calls += 1;
    if (failed) this.errors += 1;
    this.totalMs += durationMs;
    this.maxMs = Math.max(this.maxMs, durationMs);
  }

  /** Returns the figures since the previous drain, or null when nothing ran. */
  drain() {
    if (this.calls === 0) return null;
    const figures = { calls: this.calls, errors: this.errors, avg_ms: Math.round(this.totalMs / this.calls), max_ms: this.maxMs };
    this.calls = this.errors = this.totalMs = this.maxMs = 0;
    return figures;
  }
}
