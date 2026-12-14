import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useDebouncedSearchValue } from '../hooks/useDebouncedSearchValue';
import { useUrlState } from '../hooks/useUrlState';

/**
 * Hook-level direct test for `useDebouncedSearchValue` (M2). Its two call
 * sites (SyncItemManagementView, SyncItemListView) already cover the wiring
 * through integration tests; this file pins the four behavior facets at the
 * hook boundary against a `vi.fn()` write spy — debounce coalescing, the
 * immediate empty-write, external-URL cancellation of a pending write, and
 * unmount dropping it. The router context is required by the `useUrlState`
 * composition in the external-URL case.
 */

const DELAY_MS = 300;

const wrapper = ({ children }: { children: ReactNode }) => (
  <MemoryRouter initialEntries={['/list']}>{children}</MemoryRouter>
);

async function advanceMs(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('useDebouncedSearchValue', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('coalesces keystrokes into one write after the debounce window', async () => {
    const write = vi.fn();
    const { result } = renderHook(
      () => useDebouncedSearchValue('', write, { delayMs: DELAY_MS }),
      { wrapper },
    );

    // Typing echoes locally without touching the URL.
    act(() => result.current[1]('r'));
    act(() => result.current[1]('re'));
    act(() => result.current[1]('repo'));
    expect(result.current[0]).toBe('repo');
    expect(write).not.toHaveBeenCalled();

    // Each keystroke restarts the timer: 299ms after the last one, still nothing.
    await advanceMs(DELAY_MS - 1);
    expect(write).not.toHaveBeenCalled();

    await advanceMs(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledWith('repo');
  });

  it('writes an empty value immediately instead of waiting out the window', async () => {
    const write = vi.fn();
    const { result } = renderHook(
      () => useDebouncedSearchValue('', write, { delayMs: DELAY_MS }),
      { wrapper },
    );

    act(() => result.current[1]('repo'));
    await advanceMs(DELAY_MS);
    expect(write).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenLastCalledWith('repo');

    // Clearing is a terminal state: the empty write is synchronous, and no
    // timer remains to fire afterwards.
    act(() => result.current[1](''));
    expect(write).toHaveBeenCalledTimes(2);
    expect(write).toHaveBeenLastCalledWith('');
    await advanceMs(DELAY_MS * 2);
    expect(write).toHaveBeenCalledTimes(2);
    expect(result.current[0]).toBe('');
  });

  it('drops a pending write when the URL changes externally (back/forward, deep links)', async () => {
    const write = vi.fn();
    const { result } = renderHook(
      () => {
        // Composed exactly like the two views, minus routing the write back
        // through setUrlFilters: the URL value comes from useUrlState (so a
        // real navigation re-syncs it), while the write stays observable.
        const [urlFilters] = useUrlState({ q: '' });
        const [input, setInput] = useDebouncedSearchValue(
          urlFilters.q,
          write,
          { delayMs: DELAY_MS },
        );
        return { q: urlFilters.q, input, setInput, navigate: useNavigate() };
      },
      { wrapper },
    );

    act(() => result.current.setInput('rep'));
    expect(result.current.input).toBe('rep');
    expect(write).not.toHaveBeenCalled();

    // A back/forward or deep-link navigation changes the URL's q param
    // outside this input; the pending keystrokes must not overwrite it.
    act(() => result.current.navigate('/list?q=deep-link'));
    expect(result.current.q).toBe('deep-link');
    expect(result.current.input).toBe('deep-link');

    await advanceMs(DELAY_MS * 2);
    expect(write).not.toHaveBeenCalled();
  });

  it('drops the pending write entirely on unmount', async () => {
    const write = vi.fn();
    const { result, unmount } = renderHook(
      () => useDebouncedSearchValue('', write, { delayMs: DELAY_MS }),
      { wrapper },
    );

    act(() => result.current[1]('repo'));
    unmount();

    await advanceMs(DELAY_MS * 2);
    expect(write).not.toHaveBeenCalled();
  });
});
