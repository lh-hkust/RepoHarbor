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

    let outcome: { succeeded: number; failed: number; cancelled: boolean } | undefined;
    await act(async () => {
      outcome = await result.current.runBatch('Test batch', entries);
    });

    expect(outcome).toEqual({ succeeded: 2, failed: 1, cancelled: false });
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

  describe('concurrency limit', () => {
    it('runs at most `concurrency` entries at once (10 entries, concurrency 3)', async () => {
      const onToast = makeToastFn();
      const { result } = renderHook(() => useBatchOperations({ onToast, t }));

      let active = 0;
      let maxActive = 0;
      const started: string[] = [];

      const makeEntry = (id: string) => ({
        id,
        name: id,
        run: vi.fn().mockImplementation(() => {
          active += 1;
          started.push(id);
          maxActive = Math.max(maxActive, active);
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              active -= 1;
              resolve();
            }, 20);
          });
        }),
      });

      const entries = Array.from({ length: 10 }, (_, i) => makeEntry(`e${i}`));

      await act(async () => {
        await result.current.runBatch('Concurrent batch', entries, { concurrency: 3 });
      });

      expect(maxActive).toBeLessThanOrEqual(3);
      // All 10 entries ran.
      expect(started).toHaveLength(10);
      expect(result.current.batchProgress.completed).toBe(10);
      expect(result.current.batchProgress.failed).toHaveLength(0);
    });

    it('respects the default concurrency of 3 when opts.concurrency is omitted', async () => {
      const onToast = makeToastFn();
      const { result } = renderHook(() => useBatchOperations({ onToast, t }));

      let active = 0;
      let maxActive = 0;
      const makeEntry = (id: string) => ({
        id,
        name: id,
        run: vi.fn().mockImplementation(() => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              active -= 1;
              resolve();
            }, 20);
          });
        }),
      });

      const entries = Array.from({ length: 8 }, (_, i) => makeEntry(`e${i}`));

      await act(async () => {
        await result.current.runBatch('Default concurrency', entries);
      });

      expect(maxActive).toBeLessThanOrEqual(3);
    });
  });

  describe('cancel', () => {
    it('aborts in-flight entries and prevents not-started entries from running', async () => {
      const onToast = makeToastFn();
      const { result } = renderHook(() => useBatchOperations({ onToast, t }));

      const deferreds = Array.from({ length: 10 }, () => makeDeferred<void>());
      const started: string[] = [];
      const entries = deferreds.map((d, i) => ({
        id: `e${i}`,
        name: `e${i}`,
        run: vi.fn().mockImplementation((signal: AbortSignal) => {
          started.push(`e${i}`);
          return new Promise<void>((resolve, reject) => {
            if (signal.aborted) {
              reject(new Error('Aborted'));
              return;
            }
            signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
            d.resolve = resolve;
            d.reject = reject;
          });
        }),
      }));

      let outcome: { succeeded: number; failed: number; cancelled: boolean } | undefined;
      let batchPromise: Promise<{ succeeded: number; failed: number; cancelled: boolean }> | undefined;
      act(() => {
        batchPromise = result.current.runBatch('Cancellable', entries, { concurrency: 3 });
      });

      // Wait for the first 3 to start.
      await waitFor(() => {
        expect(started).toHaveLength(3);
      });

      act(() => {
        result.current.cancel();
      });

      await act(async () => {
        outcome = await batchPromise;
      });

      expect(outcome).toMatchObject({ cancelled: true });
      // Only the first 3 started; the remaining 7 never ran.
      expect(started).toHaveLength(3);
      // The dialog and running flag are cleared.
      expect(result.current.batchProgress.open).toBe(false);
      expect(result.current.batchRunning).toBe(false);
    });

    it('does not toast a warning when cancelled', async () => {
      const onToast = makeToastFn();
      const { result } = renderHook(() => useBatchOperations({ onToast, t }));

      const deferred = makeDeferred<void>();
      const entries = [{
        id: 'a',
        name: 'A',
        run: vi.fn().mockImplementation((signal: AbortSignal) => new Promise<void>((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
          deferred.reject = reject;
        })),
      }];

      let batchPromise: Promise<{ succeeded: number; failed: number; cancelled: boolean }> | undefined;
      act(() => {
        batchPromise = result.current.runBatch('No toast on cancel', entries);
      });

      await waitFor(() => {
        expect(result.current.batchRunning).toBe(true);
      });

      act(() => {
        result.current.cancel();
      });

      await act(async () => {
        await batchPromise;
      });

      // No warning or success toast on cancel.
      expect(onToast).not.toHaveBeenCalled();
    });
  });

  describe('retry with concurrency', () => {
    it('retry only re-runs failed entries and respects concurrency', async () => {
      const onToast = makeToastFn();
      const { result } = renderHook(() => useBatchOperations({ onToast, t }));

      let active = 0;
      let maxActive = 0;
      const makeEntry = (id: string, fail: boolean) => ({
        id,
        name: id,
        run: vi.fn().mockImplementation(() => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          return new Promise<void>((resolve, reject) => {
            setTimeout(() => {
              active -= 1;
              if (fail) reject(new Error(`${id} failed`));
              else resolve();
            }, 20);
          });
        }),
      });

      // 6 entries: 3 succeed, 3 fail.
      const entries = [
        makeEntry('a', false),
        makeEntry('b', true),
        makeEntry('c', false),
        makeEntry('d', true),
        makeEntry('e', false),
        makeEntry('f', true),
      ];

      await act(async () => {
        await result.current.runBatch('Mixed batch', entries, { concurrency: 2 });
      });

      expect(result.current.batchProgress.failed).toHaveLength(3);
      expect(result.current.batchProgress.completed).toBe(3);

      // Reset maxActive for the retry run.
      maxActive = 0;
      // Make previously-failing entries succeed on retry.
      entries.forEach((e) => {
        e.run.mockImplementation(() => {
          active += 1;
          maxActive = Math.max(maxActive, active);
          return new Promise<void>((resolve) => {
            setTimeout(() => {
              active -= 1;
              resolve();
            }, 20);
          });
        });
      });

      await act(async () => {
        await result.current.retryBatchFailed();
      });

      // Only the 3 failed entries were re-run.
      expect(result.current.batchProgress.completed).toBe(3);
      expect(result.current.batchProgress.failed).toHaveLength(0);
      expect(maxActive).toBeLessThanOrEqual(2);
    });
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
    void entry.run(new AbortController().signal).then(() => { settled = true; }, () => { settled = true; });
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

    await expect(entry.run(new AbortController().signal)).resolves.toBeUndefined();
  });

  it('rejects with the failure reason when the terminal outcome reports failure (ER-10)', async () => {
    const handleSync = vi.fn((_item: SyncItem, onTerminal?: (o: { ok: boolean; error?: string }) => void) => {
      setTimeout(() => onTerminal?.({ ok: false, error: 'remote hung up' }), 0);
    });
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    await expect(entry.run(new AbortController().signal)).rejects.toThrow('remote hung up');
  });

  it('rejects when the abort signal fires before terminal (cancel in-flight)', async () => {
    const handleSync = vi.fn(); // never reports terminal — simulates a long-running sync
    const controller = new AbortController();
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    const promise = entry.run(controller.signal);
    // Abort after a tick — the entry should reject.
    setTimeout(() => controller.abort(), 5);

    await expect(promise).rejects.toThrow('Aborted');
  });

  it('rejects immediately when the signal is already aborted', async () => {
    const handleSync = vi.fn();
    const controller = new AbortController();
    controller.abort();
    const entry = createSyncBatchEntry(item, handleSync, 'octocat/repo (main)', 'failed');

    await expect(entry.run(controller.signal)).rejects.toThrow('Aborted');
    // handleSync was never called because the signal was already aborted.
    expect(handleSync).not.toHaveBeenCalled();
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

    let batchPromise: Promise<{ succeeded: number; failed: number; cancelled: boolean }> | undefined;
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
