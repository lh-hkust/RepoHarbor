import { useCallback, useRef, useState } from 'react';
import type { BatchFailedItem } from '../components/BatchProgressDialog';
import type { TranslationKey } from '../i18n';
import type { SyncItem } from '../domain';
import type { SyncTerminalOutcome, SyncTerminalSink, HandleSyncOptions } from './useSyncItemOperations';

export type BatchToastFn = (toast: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
export type TranslateFn = (key: TranslationKey) => string;

/** One batch operation unit: identifies the entity and how to (re)run it. */
export interface BatchRunEntry {
  /** Stable id of the operated entity; used to match failed items on retry. */
  id: string;
  /** Human-readable name shown in the progress dialog's failure list. */
  name: string;
  /**
   * Runs the operation once. Must resolve only on the operation's real
   * terminal success and reject with an Error carrying a user-facing reason
   * on failure, so partial failures stay visible and retryable (ER-09).
   */
  run: () => Promise<void>;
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
}

export interface BatchResult {
  succeeded: number;
  failed: number;
}

/**
 * Shared batch operation runner for the sync item / repository views.
 *
 * Provides real per-item result accounting (ER-09), a retry that actually
 * re-runs failed entries (ER-08) and a summary toast that reports the real
 * success count instead of the request count.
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

  const executeBatch = useCallback(async (
    entries: BatchRunEntry[],
    opts: RunBatchOptions,
    isRetry: boolean,
  ): Promise<BatchResult> => {
    runningRef.current = true;
    setBatchRunning(true);
    refreshRef.current = opts.refresh;
    successKeyRef.current = opts.successKey ?? 'batchCompletedAll';

    const opensImmediately = isRetry || !opts.showDelayMs;
    setBatchProgress({ open: opensImmediately, title: titleRef.current, total: entries.length, completed: 0, failed: [] });
    let upgradeTimer: ReturnType<typeof setTimeout> | undefined;
    if (!opensImmediately && opts.showDelayMs) {
      upgradeTimer = setTimeout(() => {
        setBatchProgress(prev => (prev.completed + prev.failed.length >= prev.total ? prev : { ...prev, open: true }));
      }, opts.showDelayMs);
    }

    let completed = 0;
    const failed: BatchFailedItem[] = [];
    await Promise.allSettled(entries.map(async (entry) => {
      try {
        await entry.run();
        completed += 1;
      } catch (e) {
        failed.push({ id: entry.id, name: entry.name, reason: e instanceof Error ? e.message : String(e) });
      }
      setBatchProgress(prev => ({ ...prev, completed, failed: [...failed] }));
    }));

    if (upgradeTimer) clearTimeout(upgradeTimer);
    runningRef.current = false;
    setBatchRunning(false);
    const done = failed.length === 0;
    setBatchProgress(prev => ({ ...prev, completed, failed: [...failed], open: !done }));

    await opts.refresh?.();
    if (done && completed > 0) {
      onToast({ message: t(successKeyRef.current).replace('{count}', String(completed)), type: 'success' });
    } else if (completed + failed.length > 0) {
      onToast({
        message: t('batchCompletedPartial').replace('{success}', String(completed)).replace('{failed}', String(failed.length)),
        type: 'warning',
      });
    }
    return { succeeded: completed, failed: failed.length };
  }, [onToast, t]);

  const runBatch = useCallback(async (title: string, entries: BatchRunEntry[], opts: RunBatchOptions = {}) => {
    if (runningRef.current) return { succeeded: 0, failed: 0 };
    if (entries.length === 0) return { succeeded: 0, failed: 0 };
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
    await executeBatch(retryEntries, { refresh: refreshRef.current, successKey: successKeyRef.current }, true);
  }, [batchProgress.failed, executeBatch]);

  const closeBatchProgress = useCallback(() => {
    setBatchProgress(prev => ({ ...prev, open: false }));
  }, []);

  return {
    batchProgress,
    batchRunning,
    runBatch,
    retryBatchFailed,
    closeBatchProgress,
  };
}

/**
 * Builds a batch entry for one sync item whose `run` promise settles only on
 * the sync's real terminal outcome (submission is not completion, FB-07) and
 * rejects into the failed list when the sync fails (ER-10).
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
    run: () => new Promise<void>((resolve, reject) => {
      let settled = false;
      // IN-08: batch flows skip the per-item source confirmation dialog —
      // the batch progress dialog is the single confirmation surface.
      handleSync(item, (outcome: SyncTerminalOutcome) => {
        if (settled) return;
        settled = true;
        if (outcome.ok) {
          resolve();
        } else {
          reject(new Error(outcome.error || fallbackReason));
        }
      }, { autoExecute: true });
    }),
  };
}
