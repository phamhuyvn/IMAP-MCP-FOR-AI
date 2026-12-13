import { describe, expect, it, vi } from 'vitest';
import { ActivityRegistry, ConcurrencyGate, RateLimiter, ToolMetrics } from './limits';

describe('limits', () => {
  it('counts per window and bounds the number of keys', () => {
    vi.useFakeTimers();
    const limiter = new RateLimiter(1000, 2);
    expect([limiter.hit('a', 2), limiter.hit('a', 2), limiter.hit('a', 2)]).toEqual([true, true, false]);
    vi.advanceTimersByTime(1001);
    expect(limiter.hit('a', 2)).toBe(true);
    limiter.hit('b', 1);
    limiter.hit('c', 1);
    expect(limiter.hit('a', 1)).toBe(true);
    vi.useRealTimers();
  });

  it('rejects past the concurrency limit without leaking slots', () => {
    const gate = new ConcurrencyGate();
    const release = gate.enter([['g', 2], ['u', 1]]);
    expect(() => gate.enter([['g', 2], ['u', 1]])).toThrow('Too many');
    const other = gate.enter([['g', 2], ['v', 1]]);
    expect(() => gate.enter([['g', 2]])).toThrow();
    release();
    release();
    other();
    expect(() => gate.enter([['g', 2], ['u', 1]])).not.toThrow();
  });

  it('aggregates tool figures without labels and resets after reading', () => {
    const metrics = new ToolMetrics();
    expect(metrics.drain()).toBeNull();
    metrics.record(10, false);
    metrics.record(30, true);
    expect(metrics.drain()).toEqual({ calls: 2, errors: 1, avg_ms: 20, max_ms: 30 });
    expect(metrics.drain()).toBeNull();
  });

  it('aborts only the tagged work', () => {
    const registry = new ActivityRegistry();
    const a = registry.track(['key:1', 'user:1']);
    const b = registry.track(['key:2', 'user:1']);
    registry.abort('key:1');
    expect([a.signal.aborted, b.signal.aborted]).toEqual([true, false]);
    registry.abort('user:1');
    expect(b.signal.aborted).toBe(true);
  });
});
