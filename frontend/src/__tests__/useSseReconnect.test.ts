import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSseReconnect } from '../hooks/useSseReconnect';
import { MockEventSource } from '../__mocks__/MockEventSource';

vi.stubGlobal('EventSource', MockEventSource);

describe('useSseReconnect', () => {
  it('starts in reconnecting state', () => {
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    expect(result.current.connectionState).toBe('reconnecting');
  });

  it('transitions to connected on first message', () => {
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    act(() => {
      result.current.__internal?.es?.mockOpen();
    });
    expect(result.current.connectionState).toBe('reconnecting');
    act(() => {
      result.current.__internal?.es?.mockMessage({ type: 'test' });
    });
    expect(result.current.connectionState).toBe('connected');
  });

  it('calls onMessage callback when message arrives', () => {
    const onMessage = vi.fn();
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', onMessage)
    );
    act(() => {
      result.current.__internal?.es?.mockMessage({ type: 'test' });
    });
    expect(onMessage).toHaveBeenCalledWith({ type: 'test' });
  });

  it('transitions to lost after max attempts', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    for (let i = 0; i < 60; i++) {
      act(() => {
        result.current.__internal?.es?.mockError();
      });
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(result.current.connectionState).toBe('lost');
    vi.useRealTimers();
  });
});
