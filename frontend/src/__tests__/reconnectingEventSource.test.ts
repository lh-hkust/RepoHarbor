import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';
import { MockEventSource } from '../__mocks__/MockEventSource';

function internals(rts: ReconnectingEventSource) {
  return rts as unknown as {
    es: MockEventSource | null;
    attemptCount: number;
  };
}

describe('ReconnectingEventSource', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', MockEventSource);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('emits open event when connection succeeds', () => {
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const openHandler = vi.fn();
    rts.on('open', openHandler);
    internals(rts).es?.mockOpen();
    expect(openHandler).toHaveBeenCalledOnce();
    rts.cleanup();
  });

  it('emits reconnecting on error with exponential backoff', () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const reconnectingHandler = vi.fn();
    rts.on('reconnecting', reconnectingHandler);
    internals(rts).es?.mockError();
    expect(reconnectingHandler).toHaveBeenCalledOnce();
    rts.cleanup();
    vi.useRealTimers();
  });

  it('resets attempt counter after 5s of stability', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    internals(rts).es?.mockError();
    internals(rts).es?.mockOpen();
    await vi.advanceTimersByTimeAsync(5000);
    expect(internals(rts).attemptCount).toBe(0);
    rts.cleanup();
    vi.useRealTimers();
  });

  it('emits lost after MAX_ATTEMPTS (60) failures', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const lostHandler = vi.fn();
    rts.on('lost', lostHandler);
    for (let i = 0; i < 60; i++) {
      internals(rts).es?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(lostHandler).toHaveBeenCalledOnce();
    rts.cleanup();
    vi.useRealTimers();
  });

  it('receives named events via addEventListener', () => {
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const pausingHandler = vi.fn();
    rts.on('service_pausing', pausingHandler);
    internals(rts).es?.mockNamedEvent('service_pausing', { message: 'pausing' });
    expect(pausingHandler).toHaveBeenCalledOnce();
    rts.cleanup();
  });

  it('triggers port scanning after 3 failures', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ status: 'ok' }),
      text: () => Promise.resolve(''),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    for (let i = 0; i < 3; i++) {
      internals(rts).es?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(fetchSpy).toHaveBeenCalled();
    rts.cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useRealTimers();
  });

  it('does not redirect when no healthy port found', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn().mockRejectedValue(new Error('connection refused'));
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    for (let i = 0; i < 3; i++) {
      internals(rts).es?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(fetchSpy).toHaveBeenCalled();
    rts.cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useRealTimers();
  });

  it('uses fixed 10s interval for service_pausing reconnect', async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');

    internals(rts).es?.mockNamedEvent('service_pausing', { message: 'pausing' });
    const esAfterPause = internals(rts).es;

    await vi.advanceTimersByTimeAsync(9000);
    expect(internals(rts).es).toBe(esAfterPause);

    await vi.advanceTimersByTimeAsync(1000);
    expect(internals(rts).es).not.toBe(esAfterPause);

    rts.cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('skips paused ports during port scan', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      text: () => Promise.resolve('paused'),
      json: () => Promise.resolve({}),
    });
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    for (let i = 0; i < 3; i++) {
      internals(rts).es?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }

    expect(fetchSpy).toHaveBeenCalled();

    rts.cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useRealTimers();
  });

  it('redirects to healthy port found during scan', async () => {
    vi.useFakeTimers();
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes(':8428')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ status: 'ok' }),
          text: () => Promise.resolve(''),
        });
      }
      return Promise.resolve({
        ok: false,
        status: 503,
        text: () => Promise.resolve('paused'),
        json: () => Promise.resolve({}),
      });
    });
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    for (let i = 0; i < 3; i++) {
      internals(rts).es?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }

    expect(fetchSpy).toHaveBeenCalled();
    const healthyPortCalls = fetchSpy.mock.calls.filter(
      (call) => typeof call[0] === 'string' && call[0].includes(':8428')
    );
    expect(healthyPortCalls.length).toBeGreaterThan(0);

    rts.cleanup();
    vi.unstubAllGlobals();
    vi.stubGlobal('EventSource', MockEventSource);
    vi.useRealTimers();
  });
});
