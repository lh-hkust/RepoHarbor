import { useCallback } from 'react';
import { api, isNotFoundError } from '../api';
import type { TaskEvent, SyncItemState, TaskStatusResponse } from '../domain';
import { TASK_TERMINAL_STATES, TASK_PARKED_STATUSES } from '../domain';
import type { TranslationKey } from '../i18n';
import { SYNC_COMPLETED_TOAST_GROUP } from '../utils/toastAggregation';
import { logger } from '../utils/logger';
import { toastError, toastErrorItem } from '../utils/errorMapping';

/** Interval of the REST status poll that replaces a dead task event stream. */
const POLL_INTERVAL_MS = 3000;
/** ER-22: polling stops after this many status reads without a terminal state. */
const MAX_POLLS = 100;
/**
 * ER-21: a task that finds every poll slot taken queues for one instead of
 * pretending to poll. It retries this often and gives up after this many
 * attempts, i.e. it waits for a slot for at most one minute.
 */
const SLOT_WAIT_RETRY_MS = 3000;
const SLOT_WAIT_MAX_ATTEMPTS = 20;
const TASK_HISTORY_ROUTE = '/tasks';

interface UseTaskSubscriptionParams {
  updateTaskProgress: (itemId: string, event: TaskEvent) => void;
  removeTaskProgress: (itemId: string) => void;
  removeActiveTask: (itemId: string) => void;
  setActiveTask: (itemId: string, taskId: string) => void;
  setEventSource: (itemId: string, cleanup: () => void) => void;
  removeEventSource: (itemId: string) => void;
  getEventSource: (itemId: string) => (() => void) | undefined;
  hasEventSource: (itemId: string) => boolean;
  setPollInterval: (itemId: string, interval: ReturnType<typeof setInterval>) => void;
  removePollInterval: (itemId: string) => void;
  getPollInterval: (itemId: string) => ReturnType<typeof setInterval> | undefined;
  unregisterActiveTask: (itemId: string) => void;
  registerActiveTask: (itemId: string, taskId: string) => void;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  onToast: (t: {
    message: string;
    type: 'success' | 'info' | 'warning' | 'error';
    action?: { label: string; route?: string };
    group?: string;
  }) => void;
  t: (key: TranslationKey) => string;
  refreshFn: () => Promise<void>;
  acquirePollSlot?: () => boolean;
  releasePollSlot?: () => void;
  /**
   * Task currently tracked for an item, if any. Lets a task queued for a poll
   * slot notice that it was cancelled or replaced while it was waiting.
   */
  getActiveTaskId?: (itemId: string) => string | undefined;
  /**
   * T3: view-level name lookup forwarded by useSyncItemOperations so the
   * polling fallback's success toast carries the same attribution as the
   * SSE path. A miss degrades to the anonymous key.
   */
  getItemName?: (itemId: string) => string | undefined;
}

/**
 * Optional sink notified exactly once when REST-polling observes a terminal
 * outcome for the task (or gives up tracking it). Lets batch callers count
 * real completions when the SSE subscription died and polling took over.
 */
export type TaskTerminalSink = (ok: boolean, detail?: string) => void;

/**
 * ER-21: tasks waiting for a poll slot, by item (their cancel functions).
 * Module-level on purpose: like a running poll, a queued task has to outlive
 * the view that started it, because routes change while tasks keep running.
 * The entries are deliberately not kept in the poll-interval registry: a
 * waiter holds no slot, so the paths that clear a poller (cancel, stop all)
 * must not clear it as one — they would release a slot that was never taken.
 */
const slotWaiters = new Map<string, () => void>();

/**
 * ER-21: stops a task queued for a poll slot right away. The cancel and
 * stop-all paths call it, so a waiter never outlives the cancel it belongs to
 * and can never take a slot for a task that was just cancelled.
 */
export function cancelPollSlotWait(itemId: string): void {
  slotWaiters.get(itemId)?.();
}

export function useTaskSubscription({
  updateTaskProgress,
  removeTaskProgress,
  removeActiveTask,
  setActiveTask,
  setEventSource,
  removeEventSource,
  getEventSource,
  hasEventSource,
  setPollInterval, removePollInterval, getPollInterval,
  unregisterActiveTask,
  registerActiveTask,
  updateSyncItemState,
  onToast,
  t,
  refreshFn,
  acquirePollSlot,
  releasePollSlot,
  getActiveTaskId,
  getItemName,
}: UseTaskSubscriptionParams) {
  const startRestPolling = useCallback((itemId: string, taskId: string, onTerminal?: TaskTerminalSink) => {
    const existing = getPollInterval(itemId);
    if (existing) clearInterval(existing);
    slotWaiters.get(itemId)?.();

    const stopFollowing = () => {
      removeActiveTask(itemId);
      removeTaskProgress(itemId);
      unregisterActiveTask(itemId);
      // Drop the "syncing" look at once; the refresh that follows then
      // replaces it with whatever the service reports for the item.
      updateSyncItemState(itemId, 'idle');
    };
    /**
     * Runs the list refresh and always resolves: a failed refresh is logged
     * with the entity ids and must not break the end of the tracking.
     */
    const refreshQuietly = async () => {
      try {
        await refreshFn();
      } catch (e) {
        logger.warn('task-subscription: refresh after polling ended failed', { task_id: taskId, item_id: itemId, error: e });
      }
    };
    /** The outcome can no longer be observed from here: drop the tracking and say so. */
    const giveUp = () => {
      stopFollowing();
      void refreshQuietly();
      const message = t('pollTrackingStopped');
      onToast({
        message,
        type: 'warning',
        action: { label: t('pollTrackingStoppedAction'), route: `${TASK_HISTORY_ROUTE}?task_id=${encodeURIComponent(taskId)}` },
      });
      onTerminal?.(false, message);
    };
    const stopPolling = (interval: ReturnType<typeof setInterval>) => {
      clearInterval(interval);
      removePollInterval(itemId);
      if (releasePollSlot) releasePollSlot();
    };

    /** Reads the task status until a terminal state; owns one poll slot. */
    const pollStatus = (pollCount: number) => {
      const interval = setInterval(async () => {
        pollCount++;
        if (pollCount >= MAX_POLLS) {
          stopPolling(interval);
          giveUp();
          return;
        }
        let status: TaskStatusResponse;
        try {
          status = await api.getTaskStatus(taskId);
        } catch (e) {
          // Anything but "task not found" is a transient failure (network,
          // 5xx during a restart): keep the slot and try again on the next tick.
          if (!isNotFoundError(e)) return;
          stopPolling(interval);
          // ER-22: a task the service no longer knows has ended.
          stopFollowing();
          void refreshQuietly();
          onToast({ message: t('taskInterrupted'), type: 'error' });
          onTerminal?.(false, t('taskInterrupted'));
          return;
        }
        // T17 (ER-35): the six-value terminal table shared with
        // NotificationContext's poller recovery through TASK_TERMINAL_STATES.
        // awaiting_confirmation and partial are terminal for tracking — the
        // task is not running anymore, only its decision state persists.
        if (!TASK_TERMINAL_STATES.includes(status.state)) return;
        stopPolling(interval);
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        await refreshQuietly();
        if (status.state === 'success') {
          onTerminal?.(true);
          const name = getItemName?.(itemId);
          onToast({
            message: name !== undefined ? t('syncCompletedItem').replace('{name}', name) : t('syncCompleted'),
            type: 'success',
            group: SYNC_COMPLETED_TOAST_GROUP,
          });
        } else if (status.state === 'awaiting_confirmation') {
          onTerminal?.(false, status.state);
          // F4 (P2): the category-aware payload lets the parked statuses
          // localize through the F3 park vocabulary (license_type_change
          // toasts as warning) while the awaiting/partial fallback keys
          // stay the empty-message degradation.
          onToast(toastError(t, { message: status.error_message || t('statusAwaitingToast'), errorCategory: status.error_category }));
        } else if (status.state === 'partial') {
          onTerminal?.(true);
          onToast(toastError(t, { message: status.error_message || t('statusPartialToast'), errorCategory: status.error_category }));
        } else {
          onTerminal?.(false, status.error_message || status.state);
          // F4: the polling failure toast carries the item attribution
          // (T3 :185 precedent) with the localized category copy and the
          // raw text as the parenthesized detail — the raw
          // "中文前缀 + 英文正文" concatenation is gone.
          const name = getItemName?.(itemId);
          const failure = { message: status.error_message || status.state, errorCategory: status.error_category };
          onToast(name !== undefined ? toastErrorItem(t, failure, name) : toastError(t, failure));
        }
      }, POLL_INTERVAL_MS);
      setPollInterval(itemId, interval);
    };

    if (acquirePollSlot && !acquirePollSlot()) {
      // ER-21: every poll slot is taken. Queue for one instead of claiming a
      // fallback that never starts, and give up honestly when none frees up.
      const trackedAtStart = getActiveTaskId?.(itemId) === taskId;
      let attempts = 0;
      const timer = setInterval(() => {
        if (trackedAtStart && getActiveTaskId?.(itemId) !== taskId) {
          // Cancelled or replaced by another task while queued.
          stopWaiting();
          return;
        }
        attempts++;
        if (acquirePollSlot()) {
          stopWaiting();
          pollStatus(0);
          return;
        }
        if (attempts >= SLOT_WAIT_MAX_ATTEMPTS) {
          stopWaiting();
          giveUp();
        }
      }, SLOT_WAIT_RETRY_MS);
      const stopWaiting = () => {
        clearInterval(timer);
        if (slotWaiters.get(itemId) === stopWaiting) slotWaiters.delete(itemId);
      };
      slotWaiters.set(itemId, stopWaiting);
      return;
    }
    pollStatus(0);
  }, [acquirePollSlot, releasePollSlot, removeActiveTask, removeTaskProgress, unregisterActiveTask, updateSyncItemState, onToast, t, getItemName, refreshFn, setPollInterval, removePollInterval, getPollInterval, getActiveTaskId]);

  const subscribeToTaskEvents = useCallback((
    itemId: string,
    taskId: string,
    onCompleted: (event: TaskEvent) => void,
    refreshAll?: () => Promise<void>,
    onTerminal?: TaskTerminalSink,
  ) => {
    getEventSource(itemId)?.();
    const es = api.subscribeTaskEvents(taskId, (event) => {
      if (event.type === 'task_started' || event.type === 'phase_change' || event.type === 'clone_progress') {
        updateTaskProgress(itemId, event);
      } else if (event.type === 'task_completed') {
        getEventSource(itemId)?.();
        removeEventSource(itemId);
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        onCompleted(event);
      }
    }, () => {
      if (!hasEventSource(itemId)) return;
      getEventSource(itemId)?.();
      removeEventSource(itemId);
      if (acquirePollSlot && releasePollSlot) {
        startRestPolling(itemId, taskId, onTerminal);
      } else {
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        updateSyncItemState(itemId, 'idle');
        const name = getItemName?.(itemId);
        onToast({ message: name !== undefined ? t('syncFailedItem').replace('{name}', name) : t('syncFailed'), type: 'error' });
        onTerminal?.(false, t('syncFailed'));
        if (refreshAll) void refreshAll().catch(e => logger.error('refreshAll failed:', e));
      }
    });
    setEventSource(itemId, es);
  }, [updateTaskProgress, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, hasEventSource, setEventSource, acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t, getItemName]);

  const subscribeToTaskEventsTwoPhase = useCallback((
    itemId: string,
    previewTaskId: string,
    onCompleted: (event: TaskEvent) => void,
    refreshAll?: () => Promise<void>,
    onTerminal?: TaskTerminalSink,
  ) => {
    const subscribePhase = (taskId: string, isPreview: boolean) => {
      getEventSource(itemId)?.();
      const es = api.subscribeTaskEvents(taskId, (event) => {
        if (event.type === 'task_started' || event.type === 'phase_change' || event.type === 'clone_progress') {
          updateTaskProgress(itemId, event);
        } else if (event.type === 'task_completed') {
          getEventSource(itemId)?.();
          removeEventSource(itemId);
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);

          // F1: a parked preview (awaiting_confirmation) is a decision point,
          // not a completed preview — the two-phase auto-execute must not
          // run it behind the user's back. The caller decides (confirm or
          // cancel) through the completed event we forward below.
          if (isPreview && event.preview_id && !TASK_PARKED_STATUSES.includes(event.status ?? '')) {
            api.execute(event.preview_id).then(execResult => {
              setActiveTask(itemId, execResult.task_id);
              registerActiveTask(itemId, execResult.task_id);
              subscribePhase(execResult.task_id, false);
            }).catch(() => {
              removeActiveTask(itemId);
              removeTaskProgress(itemId);
              unregisterActiveTask(itemId);
              updateSyncItemState(itemId, 'idle');
              const name = getItemName?.(itemId);
              onToast({ message: name !== undefined ? t('syncFailedItem').replace('{name}', name) : t('syncFailed'), type: 'error' });
              onTerminal?.(false, t('syncFailed'));
              if (refreshAll) void refreshAll().catch(e => logger.error('refreshAll failed:', e));
            });
          } else {
            onCompleted(event);
          }
        }
      }, () => {
        if (!hasEventSource(itemId)) return;
        getEventSource(itemId)?.();
        removeEventSource(itemId);
        if (acquirePollSlot && releasePollSlot) {
          startRestPolling(itemId, taskId, onTerminal);
        } else {
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          updateSyncItemState(itemId, 'idle');
          const name = getItemName?.(itemId);
          onToast({ message: name !== undefined ? t('syncFailedItem').replace('{name}', name) : t('syncFailed'), type: 'error' });
          onTerminal?.(false, t('syncFailed'));
          if (refreshAll) void refreshAll().catch(e => logger.error('refreshAll failed:', e));
        }
      });
      setEventSource(itemId, es);
    };

    subscribePhase(previewTaskId, true);
  }, [updateTaskProgress, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, hasEventSource, setEventSource, setActiveTask, registerActiveTask, acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t, getItemName]);

  return { startRestPolling, subscribeToTaskEvents, subscribeToTaskEventsTwoPhase };
}
