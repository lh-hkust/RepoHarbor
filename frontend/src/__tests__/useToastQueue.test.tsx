import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useToastQueue } from '../hooks/useToastQueue';
import { SYNC_COMPLETED_TOAST_GROUP } from '../utils/toastAggregation';
import { setupFakeTimers, advanceTimersByMs } from './helpers/timerHelpers';
import type { TranslationKey } from '../i18n';

/**
 * T3 hook-level aggregation tests: the queue hook with a templates-based
 * translator (real replacement semantics), driven with the two-layer fake
 * timer pattern so Date.now() advances deterministically between addToast
 * calls. The App's original contract (append, five-toast cap with errors
 * pinned on top) is exercised through the same addToast surface.
 */

/** Real replacement semantics so merged-message assertions see actual counts. */
const templates: Record<string, string> = {
  syncCompletedItem: '{name}: Sync completed',
  syncCompletedCount: '{count} sync item(s) completed',
  viewNotifications: 'View notifications',
};
const t = (key: TranslationKey) => templates[key] ?? key;

setupFakeTimers();

const attributedSuccess = (message: string) => ({ message, type: 'success' as const, group: SYNC_COMPLETED_TOAST_GROUP });

describe('useToastQueue short-window aggregation (T3)', () => {
  it('merges same-group successes within the window into one counted toast', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    await act(async () => {
      result.current.addToast(attributedSuccess('octocat/hello-world (main): Sync completed'));
      await advanceTimersByMs(500);
      result.current.addToast(attributedSuccess('octocat/other-repo (main): Sync completed'));
    });
    expect(result.current.toasts).toHaveLength(1);
    expect(result.current.toasts[0].count).toBe(2);
    expect(result.current.toasts[0].message).toBe('{count} sync item(s) completed'.replace('{count}', '2'));
    expect(result.current.toasts[0].message).toBe('2 sync item(s) completed');
  });

  it('opens a second toast once the burst window has elapsed', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    await act(async () => {
      result.current.addToast(attributedSuccess('first: Sync completed'));
      await advanceTimersByMs(2001);
      result.current.addToast(attributedSuccess('second: Sync completed'));
    });
    expect(result.current.toasts).toHaveLength(2);
    expect(result.current.toasts[0].count).toBe(1);
    expect(result.current.toasts[1].count).toBe(1);
    expect(result.current.toasts[1].message).toBe('second: Sync completed');
  });

  it('keeps the toast identity across merges', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    let firstId = 0;
    await act(async () => {
      result.current.addToast(attributedSuccess('a: Sync completed'));
    });
    firstId = result.current.toasts[0].id;
    await act(async () => {
      result.current.addToast(attributedSuccess('b: Sync completed'));
      await advanceTimersByMs(100);
    });
    expect(result.current.toasts).toHaveLength(1);
    // The id never changes on a merge: the queue entry keeps its identity,
    // so the Snackbar key stays stable, the component never remounts and
    // its auto-hide countdown never restarts (mechanism chain closed; the
    // timing behavior itself is covered by Toast.retryCountdown.test.tsx).
    expect(result.current.toasts[0].id).toBe(firstId);
    expect(result.current.toasts[0].count).toBe(2);
  });

  it('caps the queue at five non-error toasts after aggregation', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    await act(async () => {
      // Two groupless successes are already queued when a same-group pair
      // merges into one entry; three more groupless successes follow, so the
      // cap sees six entries and drops the oldest non-error one (moved).
      result.current.addToast({ message: 'moved', type: 'success' });
      result.current.addToast({ message: 'copied', type: 'success' });
      result.current.addToast(attributedSuccess('a: Sync completed'));
      result.current.addToast(attributedSuccess('b: Sync completed'));
      result.current.addToast({ message: 'paused', type: 'success' });
      result.current.addToast({ message: 'kept', type: 'success' });
      result.current.addToast({ message: 'stopped', type: 'success' });
    });
    expect(result.current.toasts).toHaveLength(5);
    // The merged entry survives the cap with its count intact.
    const merged = result.current.toasts.find(item => item.group === 'sync-completed');
    expect(merged?.count).toBe(2);
    expect(merged?.message).toBe('2 sync item(s) completed');
    // The oldest groupless entry was dropped.
    expect(result.current.toasts.map(item => item.message)).not.toContain('moved');
    expect(result.current.toasts.map(item => item.id)).toHaveLength(new Set(result.current.toasts.map(item => item.id)).size);
  });

  it('does not merge plain successes that carry no group', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    await act(async () => {
      result.current.addToast({ message: 'moveSuccess', type: 'success' });
      result.current.addToast({ message: 'moveSuccess', type: 'success' });
    });
    expect(result.current.toasts).toHaveLength(2);
    expect(result.current.toasts.every(item => item.count === undefined)).toBe(true);
  });

  it('exposes the notification center action only in the aggregated state', async () => {
    const { result } = renderHook(() => useToastQueue(t));
    await act(async () => {
      result.current.addToast(attributedSuccess('a: Sync completed'));
    });
    // A single-toast burst is an ordinary success toast: no action.
    expect(result.current.toasts[0].count).toBe(1);
    expect(result.current.toasts[0].action).toBeUndefined();
    await act(async () => {
      result.current.addToast(attributedSuccess('b: Sync completed'));
    });
    // The merged entry (N >= 2) rides the existing action channel with the
    // notification-center entry; rendering stays the plain Toast action.
    const action = result.current.toasts[0].action;
    expect(action).toBeDefined();
    expect(action?.label).toBe(templates.viewNotifications);
    expect(action?.route).toBe('/notifications');
  });
});
