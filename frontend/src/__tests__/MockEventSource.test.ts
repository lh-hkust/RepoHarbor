import { describe, it, expect, vi } from 'vitest';
import { MockEventSource } from '../__mocks__/MockEventSource';

describe('MockEventSource', () => {
  it('calls onopen when mockOpen is called', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.onopen = handler;
    es.mockOpen();
    expect(handler).toHaveBeenCalledOnce();
  });

  it('calls onmessage with parsed data', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.onmessage = handler;
    es.mockMessage({ type: 'test', data: 'hello' });
    expect(handler).toHaveBeenCalledWith(expect.any(MessageEvent));
  });

  it('dispatches named events via addEventListener', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.addEventListener('service_pausing', handler);
    es.mockNamedEvent('service_pausing', { message: 'pausing' });
    expect(handler).toHaveBeenCalledWith(expect.any(MessageEvent));
  });

  it('tracks close() calls', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    es.close();
    expect(es.closed).toBe(true);
  });
});
