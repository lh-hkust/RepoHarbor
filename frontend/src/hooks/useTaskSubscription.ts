import { useCallback } from 'react';
import { api } from '../api';
import type { TaskEvent, SyncItemState } from '../domain';
import type { TranslationKey } from '../i18n';

interface UseTaskSubscriptionParams {
  updateTaskProgress: (itemId: string, event: TaskEvent) => void;
  removeTaskProgress: (itemId: string) => void;
  removeActiveTask: (itemId: string) => void;
  setActiveTask: (itemId: string, taskId: string) => void;
  setEventSource: (itemId: string, cleanup: () => void) => void;
  removeEventSource: (itemId: string) => void;
  getEventSource: (itemId: string) => (() => void) | undefined;
  hasEventSource: (itemId: string) => boolean;
  pollIntervalRef: React.MutableRefObject<Map<string, ReturnType<typeof setInterval>>>;
  unregisterActiveTask: (itemId: string) => void;
  registerActiveTask: (itemId: string, taskId: string) => void;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  t: (key: TranslationKey) => string;
  refreshFn: () => Promise<void>;
  acquirePollSlot?: () => boolean;
  releasePollSlot?: () => void;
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
  pollIntervalRef,
  unregisterActiveTask,
  registerActiveTask,
  updateSyncItemState,
  onToast,
  t,
  refreshFn,
  acquirePollSlot,
  releasePollSlot,
}: UseTaskSubscriptionParams) {
  const startRestPolling = useCallback((itemId: string, taskId: string) => {
    const existing = pollIntervalRef.current.get(itemId);
    if (existing) clearInterval(existing);

    if (acquirePollSlot && !acquirePollSlot()) {
      onToast({ message: t('pollSlotExhausted'), type: 'warning' });
      return;
    }

    let pollCount = 0;
    const MAX_POLLS = 100;
    const TERMINAL_STATES = ['success', 'failed', 'cancelled', 'interrupted'];

    const interval = setInterval(async () => {
      pollCount++;
      if (pollCount >= MAX_POLLS) {
        clearInterval(interval);
        pollIntervalRef.current.delete(itemId);
        if (releasePollSlot) releasePollSlot();
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        onToast({ message: t('taskStatusTimeout'), type: 'error' });
        return;
      }
      try {
        const status = await api.getTaskStatus(taskId);
        if (TERMINAL_STATES.includes(status.state)) {
          clearInterval(interval);
          pollIntervalRef.current.delete(itemId);
          if (releasePollSlot) releasePollSlot();
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          await refreshFn();
          if (status.state === 'success') {
            onToast({ message: t('syncCompleted'), type: 'success' });
          } else {
            onToast({ message: `${t('syncFailed')}: ${status.state}`, type: 'error' });
          }
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        if (msg.includes('404')) {
          clearInterval(interval);
          pollIntervalRef.current.delete(itemId);
          if (releasePollSlot) releasePollSlot();
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          onToast({ message: t('taskInterrupted'), type: 'error' });
        }
      }
    }, 3000);
    pollIntervalRef.current.set(itemId, interval);
  }, [acquirePollSlot, releasePollSlot, unregisterActiveTask, onToast, t, refreshFn, pollIntervalRef]);

  const subscribeToTaskEvents = useCallback((
    itemId: string,
    taskId: string,
    onCompleted: (event: TaskEvent) => void,
    refreshAll?: () => Promise<void>,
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
        startRestPolling(itemId, taskId);
      } else {
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        updateSyncItemState(itemId, 'idle');
        onToast({ message: t('syncFailed'), type: 'error' });
        if (refreshAll) refreshAll();
      }
    });
    setEventSource(itemId, es);
  }, [acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t]);

  const subscribeToTaskEventsTwoPhase = useCallback((
    itemId: string,
    previewTaskId: string,
    onCompleted: (event: TaskEvent) => void,
    refreshAll?: () => Promise<void>,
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
              onToast({ message: t('syncFailed'), type: 'error' });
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
          startRestPolling(itemId, taskId);
        } else {
          removeActiveTask(itemId);
          removeTaskProgress(itemId);
          unregisterActiveTask(itemId);
          updateSyncItemState(itemId, 'idle');
          onToast({ message: t('syncFailed'), type: 'error' });
          if (refreshAll) refreshAll();
        }
      });
      setEventSource(itemId, es);
    };

    subscribePhase(previewTaskId, true);
  }, [acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, unregisterActiveTask, onToast, t]);

  return { startRestPolling, subscribeToTaskEvents, subscribeToTaskEventsTwoPhase, pollIntervalRef };
}
