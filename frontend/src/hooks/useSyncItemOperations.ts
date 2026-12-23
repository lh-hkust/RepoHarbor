import { useState, useRef, useCallback, useEffect } from 'react';
import { api, ApiRequestError } from '../api';
import type { SyncItem, SyncItemState, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview, DockListItem, OperationProgressData, OperationCompletedData, SyncException, PreviewChange } from '../domain';
import { isTaskFailureEvent } from '../domain';
import type { TranslationKey } from '../i18n';
import type { TaskTerminalSink } from './useTaskSubscription';
import { useProgress } from '../context/ProgressContext';
import { useTaskSubscription, cancelPollSlotWait } from './useTaskSubscription';
import { triageDragMove409 } from './useDockDrop';
import { formatSyncException, getSyncItemFallbackName } from '../utils/syncExceptions';
import { SYNC_COMPLETED_TOAST_GROUP } from '../utils/toastAggregation';
import { logger } from '../utils/logger';
import { toastError, toastErrorItem } from '../utils/errorMapping';

/**
 * Terminal outcome of one handleSync invocation. Reported exactly once, when
 * the sync flow reaches its definitive end (task completed, failed, blocked
 * by exceptions, or handed over to the user via the release preview modal).
 * Submission alone never reports a terminal outcome.
 */
export interface SyncTerminalOutcome {
  ok: boolean;
  /** Failure reason for batch failure lists / toasts. */
  error?: string;
  /** True when the flow handed control to the user (release preview modal). */
  deferred?: boolean;
}

export type SyncTerminalSink = (outcome: SyncTerminalOutcome) => void;

/**
 * Per-invocation options for handleSync.
 * `autoExecute` skips the source-preview confirmation dialog (IN-08) so batch
 * flows keep their single-batch-progress UX; single-row invocations default
 * to the two-phase preview → confirm → execute contract like release sync.
 */
export interface HandleSyncOptions {
  autoExecute?: boolean;
}

/**
 * T2: the single source-confirm modal slot. The ref mirror exists because
 * handleSync's dependency array intentionally omits the slot state — SSE
 * completion closures capture render-time values, so the single-slot
 * concurrency guards must read the ref, which the guarded writers below
 * keep in sync with the state.
 */
interface SourceConfirmSlot {
  itemId: string;
  previewId: string;
  changes: PreviewChange[];
  /** U4a: preview-detected exceptions parked with the preview so the confirm dialog can render them. */
  exceptions?: SyncException[];
  /** U4a: weak attribution fallback (source path/branch) when no view-level lookup resolves the item. */
  itemName?: string;
}

/** T2: the single release-preview modal slot, ref-mirrored for the guards. */
interface ReleasePreviewSlot {
  preview: ReleaseSyncPreview;
  previewId: string;
  itemId: string;
}

interface UseSyncItemOperationsParams {
  refreshFn: () => Promise<void>;
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error'; action?: { label: string; route?: string }; group?: string }) => void;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  t: (key: TranslationKey) => string;
  docks: DockListItem[];
  registerActiveTask: (itemId: string, taskId: string) => void;
  unregisterActiveTask: (itemId: string) => void;
  onOperationProgress: (callback: (data: OperationProgressData) => void) => () => void;
  onOperationCompleted: (callback: (data: OperationCompletedData) => void) => () => void;
  acquirePollSlot?: () => boolean;
  releasePollSlot?: () => void;
  /**
   * T3: view-level name lookup for toast attribution. The views pass their
   * T2 resolver; when it misses and no fallback name is in scope the toast
   * falls back to the anonymous key honestly.
   */
  resolveItemName?: (itemId: string) => string | undefined;
}

export function useSyncItemOperations({
  refreshFn,
  onToast,
  updateSyncItemState,
  t,
  docks,
  registerActiveTask,
  unregisterActiveTask,
  onOperationProgress,
  onOperationCompleted,
  acquirePollSlot,
  releasePollSlot,
  resolveItemName,
}: UseSyncItemOperationsParams) {
  const {
    taskProgress,
    activeTaskIds,
    setEventSource,
    removeEventSource,
    getEventSource,
    hasEventSource,
    setPollInterval,
    removePollInterval,
    getPollInterval,
    updateTaskProgress,
    removeTaskProgress,
    setActiveTask,
    removeActiveTask,
    getActiveTaskId,
    cleanupAllEventSources,
  } = useProgress();

  const { startRestPolling, subscribeToTaskEvents, subscribeToTaskEventsTwoPhase } = useTaskSubscription({
    updateTaskProgress,
    removeTaskProgress,
    removeActiveTask,
    setActiveTask,
    setEventSource,
    removeEventSource,
    getEventSource,
    hasEventSource,
    setPollInterval,
    removePollInterval,
    getPollInterval,
    unregisterActiveTask,
    registerActiveTask,
    updateSyncItemState,
    onToast,
    t,
    refreshFn,
    acquirePollSlot,
    releasePollSlot,
    getItemName: resolveItemName,
    getActiveTaskId,
  });

  const [syncPhases, setSyncPhases] = useState<Map<string, 'preview' | 'execute'>>(new Map());

  const setSyncPhase = useCallback((itemId: string, phase: 'preview' | 'execute') => {
    setSyncPhases(prev => { const m = new Map(prev); m.set(itemId, phase); return m; });
  }, []);

  const clearSyncPhase = useCallback((itemId: string) => {
    setSyncPhases(prev => { const m = new Map(prev); m.delete(itemId); return m; });
  }, []);

  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const [checksumMismatches, setChecksumMismatches] = useState<ChecksumMismatch[] | null>(null);
  const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
  // T9: task id of the awaiting_confirmation conflict task, so an explicit
  // dialog cancel can mark the persisted decision point as cancelled.
  const [pendingMismatchTaskId, setPendingMismatchTaskId] = useState<string | null>(null);
  const [releasePreview, setReleasePreview] = useState<ReleaseSyncPreview | null>(null);
  const [releasePreviewId, setReleasePreviewId] = useState<string | null>(null);
  const [releasePreviewItemId, setReleasePreviewItemId] = useState<string | null>(null);
  /**
   * IN-08: source sync confirmation state. After a source preview completes,
   * the detected changes wait here for the user to execute or cancel instead
   * of being applied automatically.
   */
  const [sourceConfirm, setSourceConfirm] = useState<SourceConfirmSlot | null>(null);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [operationProgress, setOperationProgress] = useState<OperationProgressData | null>(null);

  // T2 (single-slot guard): ref mirrors of the two preview-modal slots. All
  // set/clear of sourceConfirm and the releasePreview triple route through
  // the guarded writers below, which update the ref synchronously next to
  // the state so closures created in earlier renders observe occupancy.
  const sourceConfirmRef = useRef<SourceConfirmSlot | null>(null);
  const releasePreviewRef = useRef<ReleasePreviewSlot | null>(null);
  const setSourceConfirmGuarded = useCallback((next: SourceConfirmSlot | null) => {
    sourceConfirmRef.current = next;
    setSourceConfirm(next);
  }, []);
  const setReleasePreviewSlot = useCallback((slot: ReleasePreviewSlot | null) => {
    releasePreviewRef.current = slot;
    setReleasePreview(slot ? slot.preview : null);
    setReleasePreviewId(slot ? slot.previewId : null);
    setReleasePreviewItemId(slot ? slot.itemId : null);
  }, []);

  useEffect(() => {
    if (!showMoveMenu) return;
    const handler = (e: MouseEvent) => {
      if (moveMenuRef.current && !moveMenuRef.current.contains(e.target as Node)) {
        setShowMoveMenu(null);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoveMenu]);

  /** U4a: delegates to the shared formatter so MassDeletion counts render everywhere. */
  const getExceptionMessage = useCallback((exception: SyncException): string => {
    return formatSyncException(exception, t);
  }, [t]);

  /**
   * T3: the shared shape of every sync success toast — attributed when a
   * name resolves (view lookup first, then the caller's fallback), always
   * tagged with the aggregation group so short-window bursts merge. A name
   * that resolves to nothing degrades to the anonymous key rather than an
   * invented label.
   */
  const syncCompletedToast = (itemId: string, fallbackName?: string): { message: string; type: 'success'; group: string } => {
    const name = resolveItemName?.(itemId) ?? fallbackName;
    return {
      message: name !== undefined ? t('syncCompletedItem').replace('{name}', name) : t('syncCompleted'),
      type: 'success',
      group: SYNC_COMPLETED_TOAST_GROUP,
    };
  };

  /**
   * F4: the failure-side twin of syncCompletedToast — the same
   * view-lookup-first name resolution, then the flow's fallback, wrapped in
   * the attributed toastErrorItem payload; a name that resolves to nothing
   * degrades to the anonymous toastError form (the T3 :213 precedent).
   */
  const syncFailedToast = (itemId: string, error: unknown, fallbackName?: string): { message: string; type: 'error' | 'warning' } => {
    const name = resolveItemName?.(itemId) ?? fallbackName;
    return name !== undefined ? toastErrorItem(t, error, name) : toastError(t, error, 'syncFailed');
  };

  const handleSync = useCallback(async (item: SyncItem, onTerminal?: SyncTerminalSink, options?: HandleSyncOptions) => {
    const refreshAll = async () => {
      await refreshFn();
    };

    // Terminal outcomes are reported exactly once per invocation so batch
    // callers can count real completions instead of submissions (FB-07).
    let settled = false;
    const settle = (outcome: SyncTerminalOutcome) => {
      if (settled) return;
      settled = true;
      // T1 (phase closure): every terminal outcome also drops the row phase,
      // so phase-driven busy state (dock center rows) can never outlive the
      // flow that set it — SSE terminals, REST-polling fallbacks and the
      // catch rollback all funnel through here exactly once.
      clearSyncPhase(item.id);
      onTerminal?.(outcome);
    };
    const settlePolling: TaskTerminalSink = (ok, detail) => {
      settle(ok ? { ok: true } : { ok: false, error: detail });
    };

    const subscribeToTask = (taskId: string, onCompleted: (event: TaskEvent) => void, onTerminalSink?: TaskTerminalSink) => {
      subscribeToTaskEvents(item.id, taskId, onCompleted, refreshAll, onTerminalSink);
    };

    const executeSourcePreview = async (previewId: string) => {
      setSyncPhase(item.id, 'execute');
      const execResult = await api.execute(previewId);
      setActiveTask(item.id, execResult.task_id);
      registerActiveTask(item.id, execResult.task_id);
      subscribeToTask(execResult.task_id, async (execEvent) => {
        clearSyncPhase(item.id);
        await refreshAll();
        if (isTaskFailureEvent(execEvent)) {
          onToast(toastErrorItem(t, { message: execEvent.error, errorCategory: execEvent.category }, getSyncItemFallbackName(item)));
          settle({ ok: false, error: execEvent.error });
        } else {
          onToast(syncCompletedToast(item.id, getSyncItemFallbackName(item)));
          settle({ ok: true });
        }
      }, settlePolling);
    };

    /**
     * FB-29: batch (autoExecute) release flows execute a finished preview
     * right away — the single release-preview modal slot is only correct for
     * one hand-over at a time, so routing N concurrent previews through it
     * silently dropped all but the last one.
     */
    const executeReleasePreview = async (previewId: string) => {
      setSyncPhase(item.id, 'execute');
      try {
        const execResult = await api.syncReleases(item.id, undefined, previewId);
        setActiveTask(item.id, execResult.task_id);
        registerActiveTask(item.id, execResult.task_id);
        subscribeToTask(execResult.task_id, async (execEvent) => {
          if (execEvent.checksum_mismatches && execEvent.checksum_mismatches.length > 0) {
            // V4: park the conflict for the existing checksum dialog and
            // settle the batch entry as a retryable failure with the honest
            // reason instead of a silent fake success.
            setChecksumMismatches(execEvent.checksum_mismatches);
            setPendingMismatchItemId(item.id);
            setPendingMismatchTaskId(execResult.task_id);
            settle({ ok: false, error: t('statusAwaitingConfirmation') });
            clearSyncPhase(item.id);
            await refreshAll();
            return;
          }
          clearSyncPhase(item.id);
          await refreshAll();
          if (isTaskFailureEvent(execEvent)) {
            onToast(toastErrorItem(t, { message: execEvent.error, errorCategory: execEvent.category }, getSyncItemFallbackName(item)));
            settle({ ok: false, error: execEvent.error });
          } else {
            onToast(syncCompletedToast(item.id, getSyncItemFallbackName(item)));
            settle({ ok: true });
          }
        }, settlePolling);
      } catch (e) {
        clearSyncPhase(item.id);
        onToast(toastErrorItem(t, e, getSyncItemFallbackName(item)));
        settle({ ok: false, error: e instanceof Error ? e.message : String(e) });
        await refreshAll();
      }
    };

    // T2 (entry guard): a pending preview modal owns the manual flow — a new
    // single-row sync while either slot is occupied is rejected up front
    // (no API call, no phase, no optimistic state) with the honest
    // "already pending" toast. autoExecute batch flows never touch the
    // slots and stay exempt (FB-29 routes them around the modal).
    if (!options?.autoExecute && (sourceConfirmRef.current || releasePreviewRef.current)) {
      onToast({ message: t('previewAlreadyPendingToast'), type: 'info' });
      settle({ ok: false, error: t('previewAlreadyPendingToast') });
      return;
    }

    try {
      if (item.item_type === 'release') {
        onToast({ message: t('previewStarted'), type: 'info' });
        setSyncPhase(item.id, 'preview');
        // T1 (裁决 A): optimistic "syncing" moves ahead of the POST so rows
        // show busy the instant the click lands, not after the round-trip;
        // the catch rollback below restores the click-time snapshot state.
        updateSyncItemState(item.id, 'syncing');
        const result = await api.previewReleaseSync(item.id);
        setActiveTask(item.id, result.task_id);
        registerActiveTask(item.id, result.task_id);
        subscribeToTask(result.task_id, async (event) => {
          if (isTaskFailureEvent(event)) {
            clearSyncPhase(item.id);
            onToast(toastErrorItem(t, { message: event.error, errorCategory: event.category }, getSyncItemFallbackName(item)));
            settle({ ok: false, error: event.error });
            await refreshAll();
            return;
          }
          const preview = event.preview as ReleaseSyncPreview | undefined;
          if (preview && event.preview_id) {
            if (options?.autoExecute) {
              await executeReleasePreview(event.preview_id);
            } else if (releasePreviewRef.current && releasePreviewRef.current.itemId !== item.id) {
              // T2 (handover guard): this preview finished while another
              // item's preview already owns the release modal slot. The
              // first one keeps the slot; this flow settles as an honest
              // failure — the row is no longer busy (the preview did
              // finish) and the rejected preview_id stays in the backend
              // cache for a manual re-trigger once the visible dialog is
              // resolved. No queue, no overwrite.
              clearSyncPhase(item.id);
              updateSyncItemState(item.id, 'idle');
              onToast({ message: t('previewAlreadyPendingToast'), type: 'info' });
              settle({ ok: false, error: t('previewAlreadyPendingToast') });
              return;
            } else {
              setReleasePreviewSlot({ preview, previewId: event.preview_id, itemId: item.id });
              settle({ ok: true, deferred: true });
            }
          } else {
            clearSyncPhase(item.id);
            await refreshAll();
            onToast(syncCompletedToast(item.id, getSyncItemFallbackName(item)));
            settle({ ok: true });
          }
        }, settlePolling);
      } else {
        onToast({ message: t('previewStarted'), type: 'info' });
        setSyncPhase(item.id, 'preview');
        // T1 (裁决 A): same optimistic move as the release branch above.
        updateSyncItemState(item.id, 'syncing');
        const results = await api.preview([item.id]);
        const taskId = results[0]?.task_id;
        if (!taskId) {
          clearSyncPhase(item.id);
          updateSyncItemState(item.id, item.current_state);
          onToast({ message: t('syncFailedItem').replace('{name}', getSyncItemFallbackName(item)), type: 'error' });
          settle({ ok: false, error: t('syncFailed') });
          return;
        }
        setActiveTask(item.id, taskId);
        registerActiveTask(item.id, taskId);
        subscribeToTask(taskId, async (event) => {
          if (isTaskFailureEvent(event)) {
            clearSyncPhase(item.id);
            onToast(toastErrorItem(t, { message: event.error, errorCategory: event.category }, getSyncItemFallbackName(item)));
            settle({ ok: false, error: event.error });
            await refreshAll();
            return;
          }
          const preview = event.preview;
          const exceptions = preview?.exceptions;
          if (exceptions && Array.isArray(exceptions) && exceptions.length > 0) {
            const exceptionDetails = exceptions.map(ex => getExceptionMessage(ex)).join('; ');
            if (!options?.autoExecute && event.preview_id) {
              if (sourceConfirmRef.current && sourceConfirmRef.current.itemId !== item.id) {
                // T2 (handover guard): another item's confirm dialog already
                // owns the slot — settle as an honest failure instead of
                // silently dropping the first preview's data.
                clearSyncPhase(item.id);
                updateSyncItemState(item.id, 'idle');
                onToast({ message: t('previewAlreadyPendingToast'), type: 'info' });
                settle({ ok: false, error: t('previewAlreadyPendingToast') });
                return;
              }
              // U4a: single-row manual syncs hand exceptions to the same
              // IN-08 confirm dialog as a normal preview — the user decides
              // whether the flagged changes are applied instead of losing
              // the preview (and its preview_id) behind an anonymous toast.
              clearSyncPhase(item.id);
              updateSyncItemState(item.id, 'idle');
              setSourceConfirmGuarded({
                itemId: item.id,
                previewId: event.preview_id,
                changes: preview?.changes ?? [],
                exceptions,
                itemName: getSyncItemFallbackName(item),
              });
              settle({ ok: true, deferred: true });
              onToast({ message: t('sourceSyncExceptionToast').replace('{count}', String(exceptions.length)), type: 'info' });
              return;
            }
            // IN-08: batch flows keep the batch progress dialog as the single
            // confirmation surface — settle failed, with the item attribution
            // and counts baked into the reason so no failure is anonymous.
            const attributed = `${getSyncItemFallbackName(item)}: ${exceptionDetails}`;
            clearSyncPhase(item.id);
            onToast({ message: `${t('syncExceptionsDetected').replace('{count}', String(exceptions.length))} — ${attributed}`, type: 'error' });
            settle({ ok: false, error: attributed });
            await refreshAll();
            return;
          }
          if (event.preview_id) {
            try {
              if (options?.autoExecute) {
                await executeSourcePreview(event.preview_id);
              } else if (sourceConfirmRef.current && sourceConfirmRef.current.itemId !== item.id) {
                // T2 (handover guard): same-slot rule as the release branch
                // above — the first preview keeps the slot, this flow settles
                // as an honest failure with the preview left in the backend
                // cache for a retry.
                clearSyncPhase(item.id);
                updateSyncItemState(item.id, 'idle');
                onToast({ message: t('previewAlreadyPendingToast'), type: 'info' });
                settle({ ok: false, error: t('previewAlreadyPendingToast') });
                return;
              } else {
                // IN-08: hand the preview over to the user — same two-phase
                // contract as release sync. The preview task is finished, so
                // drop the busy state while waiting for the decision.
                clearSyncPhase(item.id);
                updateSyncItemState(item.id, 'idle');
                setSourceConfirmGuarded({
                  itemId: item.id,
                  previewId: event.preview_id,
                  changes: preview?.changes ?? [],
                  itemName: getSyncItemFallbackName(item),
                });
                settle({ ok: true, deferred: true });
              }
            } catch (e) {
              clearSyncPhase(item.id);
              onToast(toastErrorItem(t, e, getSyncItemFallbackName(item)));
              settle({ ok: false, error: e instanceof Error ? e.message : String(e) });
              await refreshAll();
            }
          } else {
            clearSyncPhase(item.id);
            await refreshAll();
            onToast(syncCompletedToast(item.id, getSyncItemFallbackName(item)));
            settle({ ok: true });
          }
        }, settlePolling);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      clearSyncPhase(item.id);
      // T1 (裁决 A rollback): restore the click-time state snapshot — the
      // optimistic write above must not leave a fake "syncing" row when the
      // POST fails (409, network, ...); the refresh below then overlays the
      // server truth.
      updateSyncItemState(item.id, item.current_state);
      settle({ ok: false, error: msg });
      const isConflict = e instanceof ApiRequestError && e.errorCategory === 'conflict';
      if (isConflict || msg.includes('already running') || msg.includes('sync in progress')) {
        onToast({ message: t('syncInProgress'), type: 'error' });
      } else {
        onToast(toastErrorItem(t, e, getSyncItemFallbackName(item)));
      }
      await refreshAll();
    }
  }, [refreshFn, updateSyncItemState, onToast, t, resolveItemName, getExceptionMessage, registerActiveTask, subscribeToTaskEvents, setActiveTask, setSyncPhase, clearSyncPhase, setSourceConfirmGuarded, setReleasePreviewSlot]);

  const handleTogglePause = useCallback(async (item: SyncItem) => {
    const next = !item.paused;
    try {
      await api.updateSyncItem(item.id, { paused: next });
      updateSyncItemState(item.id, next ? 'paused' : 'idle');
      onToast({ message: next ? t('paused') : t('resumeSchedule'), type: 'success' });
      await refreshFn();
    } catch (e) {
      onToast(toastErrorItem(t, e, getSyncItemFallbackName(item)));
    }
  }, [updateSyncItemState, onToast, t, refreshFn]);

  const handleCancel = useCallback(async (itemId: string) => {
    let taskId = activeTaskIds.get(itemId);
    if (!taskId) {
      // FB-10: after a page refresh (or for scheduler-initiated syncs) the
      // in-memory task id is gone while the row still shows "syncing". Look
      // the running task up instead of silently returning.
      try {
        const resp = await api.listTasksFiltered({ item_id: itemId, status: 'running', limit: 5 });
        taskId = resp.tasks.find(task => task.sync_item_id === itemId)?.id;
      } catch (e) {
        logger.warn('ops: failed to look up running task for cancel:', e);
      }
      if (!taskId) {
        onToast({ message: t('cancelNoRunningTaskToast'), type: 'info' });
        return;
      }
      setActiveTask(itemId, taskId);
      registerActiveTask(itemId, taskId);
    }
    try {
      await api.cancelTask(taskId);
      getEventSource(itemId)?.();
      removeEventSource(itemId);
      // A task queued for a poll slot holds no interval: stop its waiter too.
      cancelPollSlotWait(itemId);
      const iv = getPollInterval(itemId);
      if (iv) { clearInterval(iv); removePollInterval(itemId); if (releasePollSlot) releasePollSlot(); }
      removeActiveTask(itemId);
      removeTaskProgress(itemId);
      unregisterActiveTask(itemId);
      // T1 (1.3A): the cancelled flow's phase dies with the stream — a
      // leaked "preview" would keep the row busy forever after cancel.
      clearSyncPhase(itemId);
      updateSyncItemState(itemId, 'idle');
      await refreshFn();
    } catch (e) {
      onToast(toastError(t, e, 'syncFailed'));
    }
  }, [activeTaskIds, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, refreshFn, updateSyncItemState, onToast, t, unregisterActiveTask, registerActiveTask, setActiveTask, releasePollSlot, getPollInterval, removePollInterval, clearSyncPhase]);

  const handleStopAll = useCallback(async () => {
    if (activeTaskIds.size === 0) {
      onToast({ message: t('noActiveTasks'), type: 'info' });
      return;
    }
    const entries = [...activeTaskIds.entries()];
    let successCount = 0;
    let failedCount = 0;
    await Promise.all(entries.map(async ([itemId, taskId]) => {
      try {
        await api.cancelTask(taskId);
        getEventSource(itemId)?.();
        removeEventSource(itemId);
        // A task queued for a poll slot holds no interval: stop its waiter too.
        cancelPollSlotWait(itemId);
        const iv = getPollInterval(itemId);
        if (iv) { clearInterval(iv); removePollInterval(itemId); if (releasePollSlot) releasePollSlot(); }
        removeActiveTask(itemId);
        unregisterActiveTask(itemId);
        removeTaskProgress(itemId);
        updateSyncItemState(itemId, 'idle');
        successCount++;
      } catch (e) {
        logger.error('stop all: cancel failed:', e);
        failedCount++;
      }
    }));
    await refreshFn();
    onToast({ message: t('stopAllResult').replace('{success}', String(successCount)).replace('{failed}', String(failedCount)), type: failedCount > 0 ? 'warning' : 'success' });
  }, [activeTaskIds, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, unregisterActiveTask, releasePollSlot, updateSyncItemState, refreshFn, onToast, t, getPollInterval, removePollInterval]);

  const handleDeleteSyncItem = useCallback(async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    const itemId = deleteItemId;
    try {
      const res = await api.deleteSyncItem(itemId, deleteFiles);
      setDeleteItemId(null);
      if (res.task_id) {
        onToast({ message: t('operationInProgress'), type: 'info' });
        let completed = false;
        const unsubP = onOperationProgress((data) => {
          if (data.task_id !== res.task_id || completed) return;
          setOperationProgress(data);
        });
        const unsubC = onOperationCompleted(async (data) => {
          if (data.task_id !== res.task_id || completed) return;
          completed = true;
          setOperationProgress(null);
          unsubP();
          unsubC();
          await refreshFn();
          if (data.success) {
            onToast({ message: t('repoDeleteItemSuccess'), type: 'success' });
          } else {
            const summary = data.summary as Record<string, unknown> | null;
            onToast(toastError(t, summary?.error, 'deleteFailed'));
          }
        });
      } else {
        await refreshFn();
        onToast({ message: t('repoDeleteItemSuccess'), type: 'success' });
      }
    } catch (e) {
      onToast(toastError(t, e, 'syncFailed'));
      setDeleteItemId(null);
    }
  }, [deleteItemId, refreshFn, onToast, t, onOperationProgress, onOperationCompleted]);

  const handleMoveItem = useCallback(async (itemId: string) => {
    if (!targetDockId) return;
    try {
      const res = await api.moveSyncItem(itemId, targetDockId, moveMode === 'with-files');
      if (res.task_id) {
        setShowMoveMenu(null);
        setTargetDockId('');
        onToast({ message: t('operationInProgress'), type: 'info' });
        let completed = false;
        const unsubP = onOperationProgress((data) => {
          if (data.task_id !== res.task_id || completed) return;
          setOperationProgress(data);
        });
        const unsubC = onOperationCompleted(async (data) => {
          if (data.task_id !== res.task_id || completed) return;
          completed = true;
          setOperationProgress(null);
          unsubP();
          unsubC();
          await refreshFn();
          if (data.success) {
            onToast({ message: t('moveSuccess'), type: 'success' });
          } else {
            const summary = data.summary as Record<string, unknown> | null;
            onToast(toastError(t, summary?.error, 'moveFailed'));
          }
        });
      } else {
        await refreshFn();
        onToast({ message: t('moveSuccess'), type: 'success' });
        setShowMoveMenu(null);
        setTargetDockId('');
      }
    } catch (e) {
      // ER-24: the row-menu move shares the drag flow's 409 triage — a dock
      // needing recovery, a running sync or a cross-dock overlap gets its
      // own honest toast instead of a generic move failure. A real file
      // conflict has no dialog on this path: the generic toast carries the
      // server's message.
      const targetDockName = docks.find(d => d.id === targetDockId)?.name ?? targetDockId;
      const triaged = triageDragMove409(e, targetDockId, targetDockName, t);
      if (triaged?.kind === 'toast') {
        onToast(triaged.toast);
        return;
      }
      onToast(toastError(t, e, 'moveFailed'));
    }
  }, [targetDockId, moveMode, docks, refreshFn, onToast, t, onOperationProgress, onOperationCompleted]);

  const handleEditSyncItem = useCallback((item: SyncItem) => {
    setEditSyncItem(item);
  }, []);

  const handleDeleteSyncItemClick = useCallback((itemId: string) => {
    setDeleteItemId(itemId);
  }, []);

  const handleToggleMoveMenu = useCallback((itemId: string) => {
    setShowMoveMenu(prev => prev === itemId ? null : itemId);
    setTargetDockId('');
    setMoveMode('item-only');
  }, []);

  const handleCopyUrl = useCallback((url: string) => {
    navigator.clipboard.writeText(url).then(() => {
      onToast({ message: t('copiedToClipboard'), type: 'success' });
    }).catch(() => {
      onToast({ message: t('copyFailed'), type: 'error' });
    });
  }, [onToast, t]);

  const handleChecksumAction = useCallback(async (action: ChecksumAction) => {
    if (!pendingMismatchItemId) return;
    const itemId = pendingMismatchItemId;
    setChecksumMismatches(null);
    setPendingMismatchItemId(null);
    setPendingMismatchTaskId(null);
    try {
      const result = await api.syncReleases(itemId, action);
      updateSyncItemState(itemId, 'syncing');
      setActiveTask(itemId, result.task_id);
      registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        await refreshFn();
      };
      subscribeToTaskEvents(itemId, result.task_id, (event) => {
        refreshAll();
        if (isTaskFailureEvent(event)) {
          onToast(syncFailedToast(itemId, { message: event.error, errorCategory: event.category }));
        } else {
          onToast(syncCompletedToast(itemId));
        }
      }, refreshAll);
    } catch (e) {
      onToast(syncFailedToast(itemId, e));
    }
  }, [pendingMismatchItemId, refreshFn, updateSyncItemState, onToast, t, resolveItemName, registerActiveTask, setActiveTask, subscribeToTaskEvents]);

  const handleReleasePreviewConfirm = useCallback(async (previewId: string) => {
    const itemId = releasePreviewItemId;
    setReleasePreviewSlot(null);
    if (!itemId) return;
    try {
      // T1 (1.3A): the confirmed execution re-busies the row with the
      // execute phase, so phase-driven rows say "syncing" (not "previewing")
      // for the whole apply; terminal clears mirror handleSourceConfirmExecute.
      setSyncPhase(itemId, 'execute');
      const result = await api.syncReleases(itemId, undefined, previewId);
      updateSyncItemState(itemId, 'syncing');
      setActiveTask(itemId, result.task_id);
      registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        await refreshFn();
      };
      subscribeToTaskEvents(itemId, result.task_id, (event) => {
        clearSyncPhase(itemId);
        refreshAll();
        if (event.checksum_mismatches && event.checksum_mismatches.length > 0) {
          setChecksumMismatches(event.checksum_mismatches);
          setPendingMismatchItemId(itemId);
          setPendingMismatchTaskId(result.task_id);
          return;
        }
        if (isTaskFailureEvent(event)) {
          onToast(syncFailedToast(itemId, { message: event.error, errorCategory: event.category }));
        } else {
          onToast(syncCompletedToast(itemId));
        }
      }, refreshAll, () => clearSyncPhase(itemId));
    } catch (e) {
      clearSyncPhase(itemId);
      onToast(syncFailedToast(itemId, e));
      await refreshFn();
    }
  }, [releasePreviewItemId, refreshFn, updateSyncItemState, onToast, t, resolveItemName, registerActiveTask, setActiveTask, subscribeToTaskEvents, setSyncPhase, clearSyncPhase, setReleasePreviewSlot]);

  const handleReleasePreviewCancel = useCallback(() => {
    const itemId = releasePreviewItemId;
    setReleasePreviewSlot(null);
    // T1 (1.3A exception path): the modal decision ends this flow — the
    // phase dies here even when the deferred settle already cleared it.
    if (itemId) clearSyncPhase(itemId);
    refreshFn();
  }, [releasePreviewItemId, refreshFn, clearSyncPhase, setReleasePreviewSlot]);

  /** IN-08: user confirmed the source preview — execute it now. */
  const handleSourceConfirmExecute = useCallback(async () => {
    if (!sourceConfirm) return;
    const { itemId, previewId, exceptions, itemName } = sourceConfirm;
    setSourceConfirmGuarded(null);
    updateSyncItemState(itemId, 'syncing');
    try {
      setSyncPhase(itemId, 'execute');
      // U4: exception-confirmed syncs must ride the force channel, or the
      // mass-deletion guard aborts the confirmed execution and parks the
      // item again instead of applying the user-approved changes.
      const execResult = await api.execute(previewId, exceptions ? true : undefined);
      setActiveTask(itemId, execResult.task_id);
      registerActiveTask(itemId, execResult.task_id);
      subscribeToTaskEvents(itemId, execResult.task_id, async (event) => {
        clearSyncPhase(itemId);
        await refreshFn();
        if (isTaskFailureEvent(event)) {
          onToast(syncFailedToast(itemId, { message: event.error, errorCategory: event.category }, itemName));
        } else {
          onToast(syncCompletedToast(itemId, itemName));
        }
      }, undefined, () => clearSyncPhase(itemId));
    } catch (e) {
      clearSyncPhase(itemId);
      onToast(syncFailedToast(itemId, e, itemName));
      await refreshFn();
    }
  }, [sourceConfirm, updateSyncItemState, onToast, t, resolveItemName, refreshFn, registerActiveTask, setActiveTask, subscribeToTaskEvents, setSyncPhase, clearSyncPhase, setSourceConfirmGuarded]);

  /** IN-08: user cancelled — nothing is applied, say so honestly. */
  const handleSourceConfirmCancel = useCallback(() => {
    setSourceConfirmGuarded(null);
    onToast({ message: t('sourceSyncCancelledToast'), type: 'info' });
    refreshFn();
  }, [onToast, t, refreshFn, setSourceConfirmGuarded]);

  const clearEditSyncItem = useCallback(() => {
    setEditSyncItem(null);
  }, []);

  const clearDeleteItem = useCallback(() => {
    setDeleteItemId(null);
  }, []);

  const updateTargetDockId = useCallback((v: string) => {
    setTargetDockId(v);
  }, []);

  const updateMoveMode = useCallback((v: 'item-only' | 'with-files') => {
    setMoveMode(v);
  }, []);

  const clearChecksumMismatches = useCallback(() => {
    setChecksumMismatches(null);
  }, []);

  const clearPendingMismatchItemId = useCallback(() => {
    setPendingMismatchItemId(null);
  }, []);

  /**
   * T9: explicit cancel of the checksum conflict dialog. The persisted
   * awaiting_confirmation task is marked cancelled through the backend
   * cancel endpoint (falling back to the T5 honest toast when no task id is
   * known), so the decision point no longer lingers as a fake success.
   */
  const cancelChecksumConflict = useCallback(async () => {
    const taskId = pendingMismatchTaskId;
    setChecksumMismatches(null);
    setPendingMismatchItemId(null);
    setPendingMismatchTaskId(null);
    if (taskId) {
      try {
        await api.cancelTask(taskId);
      } catch (e) {
        onToast(toastError(t, e, 'checksumConflictCancelFailed'));
        return;
      }
    }
    onToast({ message: t('checksumConflictCancelledToast'), type: 'warning' });
  }, [pendingMismatchTaskId, onToast, t]);

  return {
    taskProgress,
    updateTaskProgress,
    removeTaskProgress,
    activeTaskIds,
    setActiveTask,
    removeActiveTask,
    getEventSource,
    removeEventSource,
    hasEventSource,
    getPollInterval,
    removePollInterval,
    startRestPolling,
    subscribeToTaskEventsTwoPhase,
    syncPhases,
    setSyncPhase,
    clearSyncPhase,
    showMoveMenu,
    targetDockId,
    moveMode,
    checksumMismatches,
    releasePreview,
    releasePreviewId,
    releasePreviewItemId,
    sourceConfirm,
    deleteItemId,
    editSyncItem,
    operationProgress,
    moveMenuRef,
    handleSync,
    handleCancel,
    handleTogglePause,
    handleStopAll,
    handleDeleteSyncItem,
    handleMoveItem,
    handleChecksumAction,
    handleReleasePreviewConfirm,
    handleReleasePreviewCancel,
    handleSourceConfirmExecute,
    handleSourceConfirmCancel,
    handleEditSyncItem,
    handleDeleteSyncItemClick,
    handleToggleMoveMenu,
    handleCopyUrl,
    clearEditSyncItem,
    clearDeleteItem,
    updateTargetDockId,
    updateMoveMode,
    clearChecksumMismatches,
    clearPendingMismatchItemId,
    cancelChecksumConflict,
    releasePollSlot,
    cancelPollSlotWait,
    cleanupAllEventSources,
  };
}
