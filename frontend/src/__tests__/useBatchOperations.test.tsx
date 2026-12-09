import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useBatchOperations, createSyncBatchEntry } from '../hooks/useBatchOperations';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import type { SyncItem } from '../domain';

const t = (key: TranslationKey) => translations.en[key] ?? key;

function makeToastFn() {
  return vi.fn();
}

function makeDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('useBatchOperations', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('counts per-item successes and failures and toasts the real numbers', async () => {
    const onToast = makeToastFn();
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    const entries = [
      { id: 'a', name: 'A', run: vi.fn().mockResolvedValue(undefined) },
      { id: 'b', name: 'B', run: vi.fn().mockRejectedValue(new Error('boom')) },
      { id: 'c', name: 'C', run: vi.fn().mockResolvedValue(undefined) },
    ];

    let outcome: { succeeded: number; failed: number } | undefined;
    await act(async () => {
      outcome = await result.current.runBatch('Test batch', entries);
    });

    expect(outcome).toEqual({ succeeded: 2, failed: 1 });
    expect(result.current.batchProgress.completed).toBe(2);
    expect(result.current.batchProgress.failed).toHaveLength(1);
    expect(result.current.batchProgress.failed[0]).toMatchObject({ id: 'b', name: 'B', reason: 'boom' });
    // Failure list stays visible in the dialog (ER-09).
    expect(result.current.batchProgress.open).toBe(true);
    // Toast reports the real success count, not the request count.
    expect(onToast).toHaveBeenCalledWith({
      message: '2 succeeded, 1 failed',
      type: 'warning',
    });
  });

  it('toasts all-success with the success count and closes the dialog', async () => {
    const onToast = makeToastFn();
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    await act(async () => {
      await result.current.runBatch('Ok batch', [
        { id: 'a', name: 'A', run: vi.fn().mockResolvedValue(undefined) },
        { id: 'b', name: 'B', run: vi.fn().mockResolvedValue(undefined) },
      ]);
    });

    expect(result.current.batchProgress.open).toBe(false);
    expect(onToast).toHaveBeenCalledWith({
      message: 'All 2 operation(s) succeeded',
      type: 'success',
    });
  });

  it('retry re-runs only the failed entries and clears the failure list on success (ER-08)', async () => {
    const onToast = makeToastFn();
    const runA = vi.fn().mockResolvedValue(undefined);
    // First run fails, retry succeeds.
    const runB = vi.fn()
      .mockRejectedValueOnce(new Error('first attempt fails'))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    await act(async () => {
      await result.current.runBatch('Retry batch', [
        { id: 'a', name: 'A', run: runA },
        { id: 'b', name: 'B', run: runB },
      ]);
    });
    expect(runB).toHaveBeenCalledTimes(1);
    expect(result.current.batchProgress.failed).toHaveLength(1);

    await act(async () => {
      await result.current.retryBatchFailed();
    });

    // Only the failed entry is re-run.
    expect(runA).toHaveBeenCalledTimes(1);
    expect(runB).toHaveBeenCalledTimes(2);
    expect(result.current.batchProgress.completed).toBe(1);
    expect(result.current.batchProgress.failed).toHaveLength(0);
    expect(result.current.batchProgress.open).toBe(false);
  });

  it('keeps entries that fail again in the failure list after retry', async () => {
    const onToast = makeToastFn();
    const runA = vi.fn().mockRejectedValue(new Error('still broken'));
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    await act(async () => {
      await result.current.runBatch('Broken batch', [{ id: 'a', name: 'A', run: runA }]);
    });
    await act(async () => {
      await result.current.retryBatchFailed();
    });

    expect(runA).toHaveBeenCalledTimes(2);
    expect(result.current.batchProgress.failed[0]).toMatchObject({ id: 'a', reason: 'still broken' });
    expect(result.current.batchProgress.open).toBe(true);
  });

  it('refreshes data after the batch settles', async () => {
    const onToast = makeToastFn();
    const refresh = vi.fn().mockResolvedValue(undefined);
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    await act(async () => {
      await result.current.runBatch('Refresh batch', [
        { id: 'a', name: 'A', run: vi.fn().mockResolvedValue(undefined) },
      ], { refresh });
    });

    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe('createSyncBatchEntry', () => {
  const item = {
    id: 'item-1',
    branch: 'main',
    repo_id: 'repo-1',
  } as SyncItem;

  it('does not settle when handleSync only submits (submission is not completion, FB-07)', async () => {
    const handleSync = vi.fn(); // resolves immediately, never reports terminal
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    let settled = false;
    void entry.run().then(() => { settled = true; }, () => { settled = true; });
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 10));

    expect(settled).toBe(false);
    // IN-08: batch entries opt out of the source confirmation dialog.
    expect(handleSync).toHaveBeenCalledWith(item, expect.any(Function), { autoExecute: true });
  });

  it('resolves when the terminal outcome reports success', async () => {
    const handleSync = vi.fn((_item: SyncItem, onTerminal?: (o: { ok: boolean }) => void) => {
      setTimeout(() => onTerminal?.({ ok: true }), 0);
    });
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    await expect(entry.run()).resolves.toBeUndefined();
  });

  it('rejects with the failure reason when the terminal outcome reports failure (ER-10)', async () => {
    const handleSync = vi.fn((_item: SyncItem, onTerminal?: (o: { ok: boolean; error?: string }) => void) => {
      setTimeout(() => onTerminal?.({ ok: false, error: 'remote hung up' }), 0);
    });
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    await expect(entry.run()).rejects.toThrow('remote hung up');
  });

  it('reports the item identity for the failure list', () => {
    const handleSync = vi.fn();
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');
    expect(entry.id).toBe('item-1');
    expect(entry.name).toBe('octocat/repo (main)');
  });
});

describe('useBatchOperations dialog visibility', () => {
  it('opens the dialog immediately by default', async () => {
    const onToast = makeToastFn();
    const slow = makeDeferred<void>();
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    let batchPromise: Promise<unknown> | undefined;
    act(() => {
      batchPromise = result.current.runBatch('Slow batch', [{ id: 'a', name: 'A', run: () => slow.promise }]);
    });

    await waitFor(() => {
      expect(result.current.batchProgress.open).toBe(true);
    });

    await act(async () => {
      slow.resolve(undefined);
      await batchPromise;
    });
    expect(result.current.batchProgress.open).toBe(false);
  });

  it('keeps a quick batch on the snackbar (showDelayMs) without flashing the dialog', async () => {
    const onToast = makeToastFn();
    const { result } = renderHook(() => useBatchOperations({ onToast, t }));

    await act(async () => {
      await result.current.runBatch('Quick batch', [
        { id: 'a', name: 'A', run: vi.fn().mockResolvedValue(undefined) },
      ], { showDelayMs: 5000 });
    });

    expect(result.current.batchProgress.open).toBe(false);
    expect(result.current.batchRunning).toBe(false);
  });
});
