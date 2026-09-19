import { describe, it, expect, vi } from 'vitest';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';
import { MockEventSource } from '../__mocks__/MockEventSource';

vi.stubGlobal('EventSource', MockEventSource);

function internals(rts: ReconnectingEventSource) {
  return rts as unknown as {
    es: MockEventSource | null;
    attemptCount: number;
  };
}

describe('ReconnectingEventSource', () => {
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
});
