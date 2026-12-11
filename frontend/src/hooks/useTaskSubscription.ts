import { useCallback } from 'react';
import { api } from '../api';
import type { TaskEvent, SyncItemState } from '../domain';
import { TASK_TERMINAL_STATES } from '../domain';
import type { TranslationKey } from '../i18n';
import { logger } from '../utils/logger';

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
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  t: (key: TranslationKey) => string;
  refreshFn: () => Promise<void>;
  acquirePollSlot?: () => boolean;
  releasePollSlot?: () => void;
}

/**
 * Optional sink notified exactly once when REST-polling observes a terminal
 * outcome for the task (or gives up tracking it). Lets batch callers count
 * real completions when the SSE subscription died and polling took over.
 */
export type TaskTerminalSink = (ok: boolean, detail?: string) => void;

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
}: UseTaskSubscriptionParams) {
  const startRestPolling = useCallback((itemId: string, taskId: string, onTerminal?: TaskTerminalSink) => {
    const existing = getPollInterval(itemId);
    if (existing) clearInterval(existing);

    if (acquirePollSlot && !acquirePollSlot()) {
      onToast({ message: t('pollSlotExhausted'), type: 'warning' });
      onTerminal?.(false, t('taskStatusTimeout'));
      return;
    }

    let pollCount = 0;
    const MAX_POLLS = 100;
    // T17 (ER-35): same six-value terminal table as NotificationContext's
    // poller recovery — shared via TASK_TERMINAL_STATES so the two sets can
    // never drift apart again. awaiting_confirmation (parked checksum
    // conflict) and partial (conflict resolved by keeping local files) are
    // terminal for tracking — the task is not running anymore, only its
    // decision state persists.
    const TERMINAL_STATES = TASK_TERMINAL_STATES;

    const interval = setInterval(async () => {
      pollCount++;
      if (pollCount >= MAX_POLLS) {
        clearInterval(interval);
        removePollInterval(itemId);
        if (releasePollSlot) releasePollSlot();
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        onToast({ message: t('taskStatusTimeout'), type: 'error' });
        onTerminal?.(false, t('taskStatusTimeout'));
        return;
      }
      try {
        const status = await api.getTaskStatus(taskId);
        if (TERMINAL_STATES.includes(status.state)) {
          clearInterval(interval);
          removePollInterval(itemId);
          if (releasePollSlot) releasePollSlot();
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          await refreshFn();
          if (status.state === 'success') {
            onTerminal?.(true);
            onToast({ message: t('syncCompleted'), type: 'success' });
          } else if (status.state === 'awaiting_confirmation') {
            onTerminal?.(false, status.state);
            onToast({ message: status.error_message || t('statusAwaitingToast'), type: 'warning' });
          } else if (status.state === 'partial') {
            onTerminal?.(true);
            onToast({ message: status.error_message || t('statusPartialToast'), type: 'info' });
          } else {
            onTerminal?.(false, status.error_message || status.state);
            onToast({ message: `${t('syncFailed')}: ${status.error_message || status.state}`, type: 'error' });
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('404')) {
          clearInterval(interval);
          removePollInterval(itemId);
          if (releasePollSlot) releasePollSlot();
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          onToast({ message: t('taskInterrupted'), type: 'error' });
          onTerminal?.(false, t('taskInterrupted'));
        }
      }
    }, 3000);
    setPollInterval(itemId, interval);
  }, [acquirePollSlot, releasePollSlot, removeActiveTask, removeTaskProgress, unregisterActiveTask, onToast, t, refreshFn, setPollInterval, removePollInterval, getPollInterval]);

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
        onToast({ message: t('syncFailed'), type: 'error' });
        onTerminal?.(false, t('syncFailed'));
        if (refreshAll) void refreshAll().catch(e => logger.error('refreshAll failed:', e));
      }
    });
    setEventSource(itemId, es);
  }, [updateTaskProgress, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, hasEventSource, setEventSource, acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t]);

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

          if (isPreview && event.preview_id) {
            api.execute(event.preview_id).then(execResult => {
              setActiveTask(itemId, execResult.task_id);
              registerActiveTask(itemId, execResult.task_id);
              subscribePhase(execResult.task_id, false);
            }).catch(() => {
              removeActiveTask(itemId);
              removeTaskProgress(itemId);
              unregisterActiveTask(itemId);
              updateSyncItemState(itemId, 'idle');
              onToast({ message: t('syncFailed'), type: 'error' });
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
          onToast({ message: t('syncFailed'), type: 'error' });
          onTerminal?.(false, t('syncFailed'));
          if (refreshAll) void refreshAll().catch(e => logger.error('refreshAll failed:', e));
        }
      });
      setEventSource(itemId, es);
    };

    subscribePhase(previewTaskId, true);
  }, [updateTaskProgress, getEventSource, removeEventSource, removeActiveTask, removeTaskProgress, hasEventSource, setEventSource, setActiveTask, registerActiveTask, acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t]);

  return { startRestPolling, subscribeToTaskEvents, subscribeToTaskEventsTwoPhase };
}
