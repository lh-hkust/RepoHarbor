import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';

// RTL 16's asyncWrapper drains microtasks through a setTimeout(0) that fake
// timers freeze, and it releases that timer only through
// jest.advanceTimersByTime(0) gated on a jest global, which vitest does not
// define (its sinon-based fakes do satisfy RTL's clock detection). Without
// this minimal shim every async userEvent API hangs once vi.useFakeTimers()
// is active. The guard defers to a real jest environment and prevents
// double definition.
const globalWithJest = globalThis as typeof globalThis & {
  jest?: { advanceTimersByTime: (ms: number) => void };
};
if (typeof globalWithJest.jest === 'undefined') {
  globalWithJest.jest = {
    advanceTimersByTime: (ms: number) => vi.advanceTimersByTime(ms),
  };
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});
