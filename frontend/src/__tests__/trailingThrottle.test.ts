import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createTrailingThrottle, TERMINAL_REFRESH_WINDOW_MS } from '../utils/trailingThrottle';

describe('createTrailingThrottle (T17 refresh bus coalescing)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('runs a single scheduled flush after the window', async () => {
    const throttle = createTrailingThrottle(2000);
    const fn = vi.fn();
    throttle.schedule(fn);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1999);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('coalesces a burst of terminal events into one flush', async () => {
    const throttle = createTrailingThrottle(2000);
    const first = vi.fn();
    const second = vi.fn();
    throttle.schedule(first);
    await vi.advanceTimersByTimeAsync(1000);
    throttle.schedule(second); // still inside the first window
    await vi.advanceTimersByTimeAsync(999); // t=1999, deadline not reached
    // Window deadline is NOT pushed out by the second schedule: only the
    // last merged callback runs, exactly one flush happens.
    expect(first).not.toHaveBeenCalled();
    expect(second).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1); // t=2000, flush
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('opens a fresh window after a flush completed', async () => {
    const throttle = createTrailingThrottle(1000);
    const fn = vi.fn();
    throttle.schedule(fn);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(1);
    throttle.schedule(fn);
    await vi.advanceTimersByTimeAsync(1000);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('cancel drops the pending flush and closes the window', async () => {
    const throttle = createTrailingThrottle(1000);
    const fn = vi.fn();
    throttle.schedule(fn);
    throttle.cancel();
    await vi.advanceTimersByTimeAsync(5000);
    expect(fn).not.toHaveBeenCalled();
    // Window is closed: a new schedule starts a new full window.
    throttle.schedule(fn);
    await vi.advanceTimersByTimeAsync(999);
    expect(fn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('uses the documented refresh window by default', () => {
    expect(TERMINAL_REFRESH_WINDOW_MS).toBeGreaterThanOrEqual(2000);
    expect(TERMINAL_REFRESH_WINDOW_MS).toBeLessThanOrEqual(5000);
  });
});
