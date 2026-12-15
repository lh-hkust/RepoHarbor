import { describe, it, expect } from 'vitest';
import { translations } from '../i18n';
import { applyToastAggregation, SYNC_COMPLETED_TOAST_GROUP, TOAST_AGGREGATION_WINDOW_MS } from '../utils/toastAggregation';
import type { ToastItem } from '../components/Toast';

/**
 * T3 pure-function tests for the short-window aggregation: the window math
 * is driven with explicit `nowMs` values (no timers), so the strict
 * less-than boundary and the merge/append decisions are pinned exactly.
 */

const formatCount = (count: number) => translations.en.syncCompletedCount.replace('{count}', String(count));

/** The first toast of a burst, as addToast appends it. */
function burstEntry(id: number, burstStartedAt: number, message = 'octocat/hello-world (main): Sync completed'): ToastItem {
  return { id, message, type: 'success', group: SYNC_COMPLETED_TOAST_GROUP, count: 1, burstStartedAt };
}

const sameGroupSuccess = (id: number, message: string) => ({
  id, message, type: 'success' as const, group: SYNC_COMPLETED_TOAST_GROUP,
});

describe('applyToastAggregation short-window merging (T3)', () => {
  it('merges a same-group success inside the window into the burst entry', () => {
    const t0 = 10_000;
    const queue = [burstEntry(1, t0)];
    const next = applyToastAggregation(queue, sameGroupSuccess(2, 'octocat/other-repo (main): Sync completed'), t0 + 1500, formatCount);
    // The queue length is unchanged: the second toast joined the first entry.
    expect(next).toHaveLength(1);
    expect(next[0].id).toBe(1);
    expect(next[0].count).toBe(2);
    expect(next[0].burstStartedAt).toBe(t0);
    expect(next[0].message).toBe(formatCount(2));
    expect(next[0].message).toBe('2 sync item(s) completed');
    // The call is pure: the input queue is untouched.
    expect(queue[0].count).toBe(1);
    expect(queue[0].message).toBe('octocat/hello-world (main): Sync completed');
  });

  it('opens a new toast after the window elapsed', () => {
    const t0 = 10_000;
    const queue = [burstEntry(1, t0)];
    const next = applyToastAggregation(queue, sameGroupSuccess(2, 'octocat/other-repo (main): Sync completed'), t0 + 2001, formatCount);
    // Outside the window: a fresh entry with the count reset to one.
    expect(next).toHaveLength(2);
    expect(next[0].count).toBe(1);
    expect(next[0].message).toBe('octocat/hello-world (main): Sync completed');
    expect(next[1].id).toBe(2);
    expect(next[1].count).toBe(1);
    expect(next[1].burstStartedAt).toBe(t0 + 2001);
  });

  it('treats the window edge as outside: a toast at t0 + W opens a new burst', () => {
    const t0 = 10_000;
    const queue = [burstEntry(1, t0)];
    const next = applyToastAggregation(queue, sameGroupSuccess(2, 'second: Sync completed'), t0 + TOAST_AGGREGATION_WINDOW_MS, formatCount);
    expect(next).toHaveLength(2);
    expect(next[0].count).toBe(1);
    expect(next[1].count).toBe(1);
  });

  it('never merges errors, groupless successes or different groups', () => {
    const t0 = 10_000;
    const queue = [burstEntry(1, t0)];

    // A same-group error keeps its own entry even at t0 + 100.
    const withError = applyToastAggregation(queue, { id: 2, message: 'sync failed', type: 'error', group: SYNC_COMPLETED_TOAST_GROUP }, t0 + 100, formatCount);
    expect(withError).toHaveLength(2);
    expect(withError[0].count).toBe(1);
    expect(withError[1].type).toBe('error');

    // A success without a group never joins a burst (e.g. moveSuccess).
    const groupless = applyToastAggregation(queue, { id: 2, message: 'moved', type: 'success' }, t0 + 100, formatCount);
    expect(groupless).toHaveLength(2);
    expect(groupless[0].count).toBe(1);
    expect(groupless[1].group).toBeUndefined();

    // A different group aggregates on its own, never across groups.
    const otherGroup = applyToastAggregation(queue, { id: 2, message: 'done', type: 'success', group: 'other-group' }, t0 + 100, formatCount);
    expect(otherGroup).toHaveLength(2);
    expect(otherGroup[0].count).toBe(1);
    expect(otherGroup[1].group).toBe('other-group');
    expect(otherGroup[1].count).toBe(1);
  });
});

describe('i18n templates', () => {
  it('keeps the attribution and aggregation templates complete in both languages', () => {
    // Attributed single-item message with real replacement semantics.
    expect(translations.en.syncCompletedItem).toBe('{name}: Sync completed');
    expect(translations.en.syncCompletedItem.replace('{name}', 'x')).toBe('x: Sync completed');
    expect(translations.zh.syncCompletedItem).toBe('{name}：同步完成');
    // Merged-count message carries the count placeholder in both languages.
    expect(translations.en.syncCompletedCount).toContain('{count}');
    expect(translations.en.syncCompletedCount.replace('{count}', '3')).toBe('3 sync item(s) completed');
    expect(translations.zh.syncCompletedCount).toBe('{count} 个同步项已完成');
    // The aggregated entry's action label is a plain pair, no placeholders.
    expect(translations.en.viewNotifications).toBe('View notifications');
    expect(translations.zh.viewNotifications).toBe('查看通知');
    expect(translations.en.viewNotifications).not.toMatch(/\{/);
    expect(translations.zh.viewNotifications).not.toMatch(/\{/);
  });
});
