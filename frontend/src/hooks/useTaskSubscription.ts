import { useRef, useCallback, useEffect } from 'react';
import { api } from '../api';
import type { TaskEvent, SyncItemState } from '../domain';
import type { TranslationKey } from '../i18n';

interface UseTaskSubscriptionParams {
  updateTaskProgress: (itemId: string, event: TaskEvent) => void;
  removeTaskProgress: (itemId: string) => void;
  setActiveTask: (itemId: string, taskId: string) => void;
  removeActiveTask: (itemId: string) => void;
  eventSourceRefs: React.MutableRefObject<Map<string, () => void>>;
  unregisterActiveTask: (itemId: string) => void;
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
  setActiveTask,
  removeActiveTask,
  eventSourceRefs,
  unregisterActiveTask,
  updateSyncItemState,
  onToast,
  t,
  refreshFn,
  acquirePollSlot,
  releasePollSlot,
}: UseTaskSubscriptionParams) {
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());

  useEffect(() => {
    const intervals = pollIntervalRef.current;
    return () => {
      intervals.forEach(interval => clearInterval(interval));
    };
  }, []);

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
  }, [acquirePollSlot, releasePollSlot, removeActiveTask, removeTaskProgress, unregisterActiveTask, onToast, t, refreshFn]);

  const subscribeToTaskEvents = useCallback((
    itemId: string,
    taskId: string,
    onCompleted: (event: TaskEvent) => void,
    refreshAll?: () => Promise<void>,
  ) => {
    eventSourceRefs.current.get(itemId)?.();
    const es = api.subscribeTaskEvents(taskId, (event) => {
      if (event.type === 'task_started' || event.type === 'phase_change' || event.type === 'clone_progress') {
        updateTaskProgress(itemId, event);
      } else if (event.type === 'task_completed') {
        eventSourceRefs.current.get(itemId)?.();
        eventSourceRefs.current.delete(itemId);
        removeActiveTask(itemId);
        removeTaskProgress(itemId);
        unregisterActiveTask(itemId);
        onCompleted(event);
      }
    }, () => {
      if (!eventSourceRefs.current.has(itemId)) return;
      eventSourceRefs.current.get(itemId)?.();
      eventSourceRefs.current.delete(itemId);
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
    eventSourceRefs.current.set(itemId, es);
  }, [updateTaskProgress, removeActiveTask, removeTaskProgress, unregisterActiveTask, eventSourceRefs, acquirePollSlot, releasePollSlot, startRestPolling, updateSyncItemState, onToast, t]);

  return { startRestPolling, subscribeToTaskEvents, pollIntervalRef };
}