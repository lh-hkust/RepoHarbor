import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useSortPreference } from '../hooks/useSortPreference';

describe('useSortPreference', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('returns the defaults when storage is empty', () => {
    const { result } = renderHook(() =>
      useSortPreference<'created_at'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    expect(result.current[0]).toEqual({ by: 'created_at', order: 'desc' });
  });

  it('persists a new sort preference to localStorage', () => {
    const { result } = renderHook(() =>
      useSortPreference<'created_at' | 'name'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    act(() => {
      result.current[1]({ by: 'name', order: 'asc' });
    });
    expect(result.current[0]).toEqual({ by: 'name', order: 'asc' });
    const raw = window.localStorage.getItem('repoharbor:repoListSort');
    expect(raw).not.toBeNull();
    expect(JSON.parse(raw!)).toEqual({ by: 'name', order: 'asc' });
  });

  it('restores a previously stored preference', () => {
    window.localStorage.setItem(
      'repoharbor:repoListSort',
      JSON.stringify({ by: 'size', order: 'asc' }),
    );
    const { result } = renderHook(() =>
      useSortPreference<'created_at' | 'size'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    expect(result.current[0]).toEqual({ by: 'size', order: 'asc' });
  });

  it('falls back to defaults when the stored JSON is malformed', () => {
    window.localStorage.setItem('repoharbor:repoListSort', '{not json');
    const { result } = renderHook(() =>
      useSortPreference<'created_at'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    expect(result.current[0]).toEqual({ by: 'created_at', order: 'desc' });
  });

  it('falls back to defaults when the stored shape is invalid', () => {
    window.localStorage.setItem(
      'repoharbor:repoListSort',
      JSON.stringify({ by: 'name', order: 'sideways' }),
    );
    const { result } = renderHook(() =>
      useSortPreference<'created_at' | 'name'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    expect(result.current[0]).toEqual({ by: 'created_at', order: 'desc' });
  });

  it('accepts a function updater', () => {
    const { result } = renderHook(() =>
      useSortPreference<'name' | 'size'>('repoharbor:repoListSort', 'size', 'desc'),
    );
    act(() => {
      result.current[1]((prev) => ({ by: 'name', order: prev.order === 'asc' ? 'desc' : 'asc' }));
    });
    expect(result.current[0]).toEqual({ by: 'name', order: 'asc' });
  });

  it('keeps separate keys independent', () => {
    const { result: a } = renderHook(() =>
      useSortPreference<'created_at' | 'name'>('repoharbor:repoListSort', 'created_at', 'desc'),
    );
    const { result: b } = renderHook(() =>
      useSortPreference<'last_synced_at'>('repoharbor:syncItemListSort', 'last_synced_at', 'desc'),
    );
    act(() => {
      a.current[1]({ by: 'name', order: 'asc' });
    });
    expect(b.current[0]).toEqual({ by: 'last_synced_at', order: 'desc' });
  });
});
