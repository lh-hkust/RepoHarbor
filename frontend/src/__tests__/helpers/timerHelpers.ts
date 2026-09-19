import { vi, afterEach, beforeEach } from 'vitest';

export function setupFakeTimers() {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

export async function advanceTimersByMs(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
}
