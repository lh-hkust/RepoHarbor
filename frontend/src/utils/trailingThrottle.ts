/**
 * T17 (H13/FB-26): trailing-throttle used by the global terminal-state
 * refresh bus.
 *
 * Semantics: the first `schedule()` within a quiet period opens a window of
 * `windowMs`; further schedules inside the window replace the pending
 * callback but never push the deadline out, so a burst of terminal events
 * coalesces into exactly one trailing flush, and the flush latency is
 * bounded by the window. Pure and timer-injectable via the host clock, so
 * the merging behavior is unit-tested directly.
 */

export const TERMINAL_REFRESH_WINDOW_MS = 3000;

export interface TrailingThrottle {
  /** Merge `fn` into the pending flush; opens a window if none is open. */
  schedule: (fn: () => void) => void;
  /** Drop the pending flush and close any open window. */
  cancel: () => void;
}

export function createTrailingThrottle(windowMs: number = TERMINAL_REFRESH_WINDOW_MS): TrailingThrottle {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: (() => void) | null = null;
  return {
    schedule(fn: () => void) {
      pending = fn;
      if (timer === null) {
        timer = setTimeout(() => {
          timer = null;
          const run = pending;
          pending = null;
          run?.();
        }, windowMs);
      }
    },
    cancel() {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
    },
  };
}
