import { useCallback, useEffect, useRef, useState } from 'react';
import type { BatchFailedItem } from '../components/BatchProgressDialog';
import type { TranslationKey } from '../i18n';
import type { SyncItem } from '../domain';
import type { SyncTerminalOutcome, SyncTerminalSink, HandleSyncOptions } from './useSyncItemOperations';

export type BatchToastFn = (toast: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
export type TranslateFn = (key: TranslationKey) => string;

/** Default maximum entries running at once. */
export const DEFAULT_BATCH_CONCURRENCY = 3;
/**
 * How long a cancelled run waits for its in-flight entries to settle. They are
 * aborted, and a well-behaved entry answers an abort at once; the bound only
 * makes sure a run never stays open because an entry ignored its signal.
 */
export const BATCH_CANCEL_GRACE_MS = 3000;

/** One batch operation unit: identifies the entity and how to (re)run it. */
export interface BatchRunEntry {
  /** Stable id of the operated entity; used to match failed items on retry. */
  id: string;
  /** Human-readable name shown in the progress dialog's failure list. */
  name: string;
  /**
   * Runs the operation once. The signal is aborted when the batch is
   * cancelled; entries that can should stop and reject. Must resolve only on
   * the operation's real terminal success and reject with an Error carrying a
   * user-facing reason on failure, so partial failures stay visible and
   * retryable (ER-09).
   */
  run: (signal?: AbortSignal) => Promise<void>;
}

export interface BatchProgressState {
  open: boolean;
  title: string;
  total: number;
  completed: number;
  failed: BatchFailedItem[];
}

interface RunBatchOptions {
  /**
   * Delay before the progress dialog replaces the lightweight snackbar.
   * Quick batches finish without ever showing the dialog. Defaults to 0
   * (dialog opens immediately).
   */
  showDelayMs?: number;
  /** Called after every entry has settled, with real result counts. */
  refresh?: () => Promise<void> | void;
  /**
   * i18n key for the all-success toast. `{count}` is replaced with the
   * success count. Defaults to the generic batchCompletedAll key.
   */
  successKey?: TranslationKey;
  /** Maximum entries running at once. Defaults to 3. */
  concurrency?: number;
}

export interface BatchResult {
  succeeded: number;
  failed: number;
  /** True when the run was cancelled before every entry settled. */
  cancelled: boolean;
}

/**
 * Shared batch operation runner for the sync item / repository views.
 *
 * Provides real per-item result accounting (ER-09), a retry that actually
 * re-runs failed entries (ER-08), a summary toast that reports the real
 * success count instead of the request count, a bounded concurrency worker
 * pool so a large batch does not fire every request at once, and a cancel
 * that aborts in-flight entries and drops the rest.
 */
export function useBatchOperations({ onToast, t }: { onToast: BatchToastFn; t: TranslateFn }) {
  const [batchProgress, setBatchProgress] = useState<BatchProgressState>({
    open: false, title: '', total: 0, completed: 0, failed: [],
  });
  const [batchRunning, setBatchRunning] = useState(false);

  /** Entries of the last run, kept so retry can re-run failed items. */
  const entriesRef = useRef<Map<string, BatchRunEntry>>(new Map());
  const runningRef = useRef(false);
  const refreshRef = useRef<RunBatchOptions['refresh']>();
  const successKeyRef = useRef<TranslationKey>('batchCompletedAll');
  const titleRef = useRef('');
  const concurrencyRef = useRef<number>(DEFAULT_BATCH_CONCURRENCY);
  /** Stops the run in progress; null while the batch is idle. Its argument ends the run at once when true. */
  const stopRef = useRef<((immediate: boolean) => void) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRef.current?.(true);
    };
  }, []);

  const executeBatch = useCallback(async (
    entries: BatchRunEntry[],
    opts: RunBatchOptions,
    isRetry: boolean,
  ): Promise<BatchResult> => {
    runningRef.current = true;
    setBatchRunning(true);
    refreshRef.current = opts.refresh;
    successKeyRef.current = opts.successKey ?? 'batchCompletedAll';
    concurrencyRef.current = opts.concurrency ?? DEFAULT_BATCH_CONCURRENCY;

    const concurrencyLimit = Math.max(1, Math.min(concurrencyRef.current, entries.length));

    const opensImmediately = isRetry || !opts.showDelayMs;
    if (mountedRef.current) {
      setBatchProgress({ open: opensImmediately, title: titleRef.current, total: entries.length, completed: 0, failed: [] });
    }
    let upgradeTimer: ReturnType<typeof setTimeout> | undefined;
    if (!opensImmediately && opts.showDelayMs) {
      upgradeTimer = setTimeout(() => {
        if (!mountedRef.current) return;
        setBatchProgress(prev => (prev.completed + prev.failed.length >= prev.total ? prev : { ...prev, open: true }));
      }, opts.showDelayMs);
    }

    return new Promise<BatchResult>((resolve) => {
      const controller = new AbortController();
      /** Entries not started yet, in order. */
      const waiting = [...entries];
      let completed = 0;
      const failed: BatchFailedItem[] = [];
      let inFlight = 0;
      let stopped = false;
      let settled = false;
      let graceTimer: ReturnType<typeof setTimeout> | undefined;

      const finish = () => {
        if (settled) return;
        settled = true;
        if (graceTimer) clearTimeout(graceTimer);
        if (upgradeTimer) clearTimeout(upgradeTimer);
        runningRef.current = false;
        stopRef.current = null;
        const cancelled = stopped;
        const allDone = failed.length === 0 && !cancelled;
        if (mountedRef.current) {
          setBatchRunning(false);
          setBatchProgress(prev => ({ ...prev, completed, failed: [...failed], open: cancelled ? false : !allDone }));
        }

        const runSettled = async () => {
          await opts.refresh?.();
          if (mountedRef.current) {
            if (allDone && completed > 0) {
              onToast({ message: t(successKeyRef.current).replace('{count}', String(completed)), type: 'success' });
            } else if (!cancelled && completed + failed.length > 0) {
              onToast({
                message: t('batchCompletedPartial').replace('{success}', String(completed)).replace('{failed}', String(failed.length)),
                type: 'warning',
              });
            }
          }
          resolve({ succeeded: completed, failed: failed.length, cancelled });
        };
        void runSettled();
      };

      /** Sends the next entries while the pool may, and ends the run when nothing is left. */
      const pump = () => {
        if (settled) return;
        if (stopped) {
          if (inFlight === 0) finish();
          return;
        }
        while (inFlight < concurrencyLimit && waiting.length > 0) {
          // `waiting` is the only source, so the entry exists.
          launch(waiting.shift() as BatchRunEntry);
        }
        if (inFlight === 0 && waiting.length === 0) {
          finish();
        }
      };

      const launch = (entry: BatchRunEntry) => {
        inFlight += 1;
        let attempt: Promise<void>;
        try {
          attempt = Promise.resolve(entry.run(controller.signal));
        } catch (error) {
          attempt = Promise.reject(error);
        }
        attempt
          .then(
            () => {
              if (settled) return;
              completed += 1;
              if (mountedRef.current) {
                setBatchProgress(prev => ({ ...prev, completed, failed: [...failed] }));
              }
            },
            (error: unknown) => {
              if (settled) return;
              // Aborted by cancel: nothing is known about the entry, so it is
              // neither completed nor failed — it stays for a later retry.
              if (stopped) return;
              failed.push({ id: entry.id, name: entry.name, reason: error instanceof Error ? error.message : String(error) });
              if (mountedRef.current) {
                setBatchProgress(prev => ({ ...prev, completed, failed: [...failed] }));
              }
            },
          )
          .finally(() => {
            inFlight -= 1;
            pump();
          });
      };

      stopRef.current = (immediate: boolean) => {
        if (settled) return;
        stopped = true;
        waiting.length = 0;
        controller.abort();
        if (upgradeTimer) clearTimeout(upgradeTimer);
        if (immediate || inFlight === 0) {
          finish();
          return;
        }
        // The run ends once the aborted entries have answered. An entry that
        // ignored its signal must not keep it open.
        graceTimer = setTimeout(() => finish(), BATCH_CANCEL_GRACE_MS);
      };

      pump();
    });
  }, [onToast, t]);

  const runBatch = useCallback(async (title: string, entries: BatchRunEntry[], opts: RunBatchOptions = {}) => {
    if (runningRef.current) return { succeeded: 0, failed: 0, cancelled: false };
    if (entries.length === 0) return { succeeded: 0, failed: 0, cancelled: false };
    titleRef.current = title;
    entriesRef.current = new Map(entries.map(entry => [entry.id, entry]));
    return executeBatch(entries, opts, false);
  }, [executeBatch]);

  const retryBatchFailed = useCallback(async () => {
    if (runningRef.current) return;
    const failedItems = batchProgress.failed;
    if (failedItems.length === 0) return;
    const retryEntries = failedItems
      .map(f => entriesRef.current.get(f.id))
      .filter((entry): entry is BatchRunEntry => entry !== undefined);
    if (retryEntries.length === 0) return;
    await executeBatch(retryEntries, {
      refresh: refreshRef.current,
      successKey: successKeyRef.current,
      concurrency: concurrencyRef.current,
    }, true);
  }, [batchProgress.failed, executeBatch]);

  const closeBatchProgress = useCallback(() => {
    setBatchProgress(prev => ({ ...prev, open: false }));
  }, []);

  const cancel = useCallback(() => {
    stopRef.current?.(false);
  }, []);

  return {
    batchProgress,
    batchRunning,
    runBatch,
    retryBatchFailed,
    closeBatchProgress,
    cancel,
  };
}

/**
 * Builds a batch entry for one sync item whose `run` promise settles only on
 * the sync's real terminal outcome (submission is not completion, FB-07) and
 * rejects into the failed list when the sync fails (ER-10). The AbortSignal
 * lets a cancelled batch reject the pending promise at once.
 */
export function createSyncBatchEntry(
  item: SyncItem,
  handleSync: (item: SyncItem, onTerminal?: SyncTerminalSink, options?: HandleSyncOptions) => void | Promise<void>,
  name: string,
  fallbackReason: string,
): BatchRunEntry {
  return {
    id: item.id,
    name,
    run: (signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('Aborted'));
        return;
      }
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        reject(new Error('Aborted'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      // IN-08: batch flows skip the per-item source confirmation dialog —
      // the batch progress dialog is the single confirmation surface.
      handleSync(item, (outcome: SyncTerminalOutcome) => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        if (outcome.ok) {
          resolve();
        } else {
          reject(new Error(outcome.error || fallbackReason));
        }
      }, { autoExecute: true });
    }),
  };
}
