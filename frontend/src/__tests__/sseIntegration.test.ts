import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';
import { MockEventSource } from '../__mocks__/MockEventSource';

function internals(rts: ReconnectingEventSource) {
  return rts as unknown as {
    es: MockEventSource | null;
    attemptCount: number;
    isServicePausing: boolean;
    portScanTriggered: boolean;
  };
}

describe('SSE Integration', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('full reconnection cycle: error → reconnecting → open → stable reset', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const states: string[] = [];
    rts.on('open', () => states.push('open'));
    rts.on('reconnecting', () => states.push('reconnecting'));

    internals(rts).es?.mockOpen();
    expect(states).toEqual(['open']);

    internals(rts).es?.mockError();
    expect(states).toEqual(['open', 'reconnecting']);
    expect(internals(rts).attemptCount).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    internals(rts).es?.mockOpen();
    expect(states).toEqual(['open', 'reconnecting', 'open']);

    await vi.advanceTimersByTimeAsync(5000);
    expect(internals(rts).attemptCount).toBe(0);

    rts.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('service_pausing cycle: pause → 10s reconnect → open', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const pausingHandler = vi.fn();
    const reconnectingHandler = vi.fn();
    rts.on('service_pausing', pausingHandler);
    rts.on('reconnecting', reconnectingHandler);

    internals(rts).es?.mockOpen();

    internals(rts).es?.mockNamedEvent('service_pausing', { message: 'pausing' });
    expect(pausingHandler).toHaveBeenCalledOnce();
    expect(reconnectingHandler).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(10000);
    expect(internals(rts).es).not.toBeNull();

    internals(rts).es?.mockOpen();

    rts.cleanup();
    vi.useRealTimers();
  });

  it('multiple errors with increasing backoff intervals', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const fetchSpy = vi.fn().mockRejectedValue(new Error('no server'));
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const reconnectingHandler = vi.fn();
    rts.on('reconnecting', reconnectingHandler);

    internals(rts).es?.mockError();
    expect(reconnectingHandler).toHaveBeenCalledTimes(1);
    expect(internals(rts).attemptCount).toBe(1);

    await vi.advanceTimersByTimeAsync(1000);
    internals(rts).es?.mockError();
    expect(reconnectingHandler).toHaveBeenCalledTimes(2);
    expect(internals(rts).attemptCount).toBe(2);

    await vi.advanceTimersByTimeAsync(2000);
    internals(rts).es?.mockError();
    expect(reconnectingHandler).toHaveBeenCalledTimes(3);
    expect(internals(rts).attemptCount).toBe(3);

    rts.cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
});
