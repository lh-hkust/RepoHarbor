import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { ReactNode } from 'react';
import { useUrlState } from '../hooks/useUrlState';

/** Renders the hook inside a real router so URL reads/writes are observable. */
function renderUrlStateHook(
  defaults: { q?: string; status?: string; flag?: string },
  options?: { prefix?: string },
  initialEntry = '/list',
) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[initialEntry]}>{children}</MemoryRouter>
  );
  const result = renderHook(
    () => {
      const [state, update] = useUrlState(defaults, options);
      return { state, update, location: useLocation(), navigate: useNavigate() };
    },
    { wrapper },
  );
  return {
    ...result,
    getSearch: () => result.result.current.location.search,
  };
}

describe('useUrlState', () => {
  it('returns the defaults when the URL has no params', () => {
    const { result } = renderUrlStateHook({ q: '', status: 'all' });

    expect(result.current.state).toEqual({ q: '', status: 'all' });
  });

  it('reads the current values from the URL on entry', () => {
    const { result } = renderUrlStateHook({ q: '', status: 'all' }, undefined, '/list?q=abc&status=failed');

    expect(result.current.state).toEqual({ q: 'abc', status: 'failed' });
  });

  it('writes an updated value into the URL', () => {
    const { result, getSearch } = renderUrlStateHook({ q: '', status: 'all' });

    act(() => result.current.update({ q: 'hello' }));

    expect(result.current.state.q).toBe('hello');
    expect(getSearch()).toContain('q=hello');
  });

  it('removes the param when updated with an empty string', () => {
    const { result, getSearch } = renderUrlStateHook({ q: '' });

    act(() => result.current.update({ q: 'hello' }));
    act(() => result.current.update({ q: '' }));

    expect(result.current.state.q).toBe('');
    expect(getSearch()).not.toContain('q=');
  });

  it('follows URL changes made outside the hook (back/forward)', () => {
    const { result } = renderUrlStateHook({ q: '' });

    act(() => result.current.update({ q: 'hello' }));
    expect(result.current.state.q).toBe('hello');

    // Back navigation lands on the original param-less URL; the state follows.
    act(() => result.current.navigate(-1));
    expect(result.current.state.q).toBe('');
  });

  it('preserves unrelated params when writing its own keys', () => {
    const { result, getSearch } = renderUrlStateHook({ q: '' }, undefined, '/list?search=repo&open=drawer');

    act(() => result.current.update({ q: 'x' }));

    const search = getSearch();
    expect(search).toContain('q=x');
    expect(search).toContain('search=repo');
    expect(search).toContain('open=drawer');
  });

  it('pushes a new history entry per update by default', () => {
    const { result } = renderUrlStateHook({ q: '' });

    act(() => result.current.update({ q: 'a' }));
    act(() => result.current.update({ q: 'ab' }));

    // Back lands on the previous update's state (push semantics).
    act(() => result.current.navigate(-1));
    expect(result.current.state.q).toBe('a');
  });

  it('keeps a single history entry when updates use replace', () => {
    const { result } = renderUrlStateHook({ q: '' });

    act(() => result.current.update({ q: 'a' }));
    act(() => result.current.update({ q: 'ab' }, { replace: true }));
    act(() => result.current.update({ q: 'abc' }, { replace: true }));
    expect(result.current.state.q).toBe('abc');

    // Back lands on the pre-push entry, not an intermediate state: the two
    // replace updates never created history entries of their own.
    act(() => result.current.navigate(-1));
    expect(result.current.state.q).toBe('');
  });

  it('namespaces keys with the prefix option', () => {
    const { result, getSearch } = renderUrlStateHook({ status: 'all' }, { prefix: 'sync' });

    act(() => result.current.update({ status: 'failed' }));

    expect(result.current.state.status).toBe('failed');
    // Exact match: the unprefixed `status` key must not exist on its own.
    expect(getSearch()).toBe('?sync.status=failed');
  });
});
