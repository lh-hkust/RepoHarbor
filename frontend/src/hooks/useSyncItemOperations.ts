import { useState, useRef, useCallback, useEffect } from 'react';
import { api, ApiRequestError } from '../api';
import type { SyncItem, SyncItemState, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview, DockListItem, OperationProgressData, OperationCompletedData } from '../domain';
import type { TranslationKey } from '../i18n';
import { useProgress } from '../context/ProgressContext';
import { logger } from '../utils/logger';

interface UseSyncItemOperationsParams {
  refreshFn: () => Promise<void>;
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  updateSyncItemState: (itemId: string, currentState: SyncItemState) => void;
  t: (key: TranslationKey) => string;
  docks: DockListItem[];
  registerActiveTask: (itemId: string, taskId: string) => void;
  unregisterActiveTask: (itemId: string) => void;
  onOperationProgress: (callback: (data: OperationProgressData) => void) => () => void;
  onOperationCompleted: (callback: (data: OperationCompletedData) => void) => () => void;
  acquirePollSlot?: () => boolean;
  releasePollSlot?: () => void;
}

export function useSyncItemOperations({
  refreshFn,
  onToast,
  updateSyncItemState,
  t,
  registerActiveTask,
  unregisterActiveTask,
  onOperationProgress,
  onOperationCompleted,
  acquirePollSlot,
  releasePollSlot,
}: UseSyncItemOperationsParams) {
  const { taskProgress, setTaskProgress, activeTaskIds, setActiveTaskIds, eventSourceRefs, cleanupAllEventSources } = useProgress();
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const [syncPhases, setSyncPhases] = useState<Map<string, 'preview' | 'execute'>>(new Map());
  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const [checksumMismatches, setChecksumMismatches] = useState<ChecksumMismatch[] | null>(null);
  const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
  const [releasePreview, setReleasePreview] = useState<ReleaseSyncPreview | null>(null);
  const [releasePreviewId, setReleasePreviewId] = useState<string | null>(null);
  const [releasePreviewItemId, setReleasePreviewItemId] = useState<string | null>(null);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [operationProgress, setOperationProgress] = useState<OperationProgressData | null>(null);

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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          onToast({ message: t('taskInterrupted'), type: 'error' });
        }
      }
    }, 3000);
    pollIntervalRef.current.set(itemId, interval);
  }, [acquirePollSlot, releasePollSlot, setActiveTaskIds, setTaskProgress, unregisterActiveTask, onToast, t, refreshFn]);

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

  const handleSync = useCallback(async (item: SyncItem) => {
    const refreshAll = async () => {
      await refreshFn();
    };

    const subscribeToTask = (taskId: string, onCompleted: (event: TaskEvent) => void) => {
      const es = api.subscribeTaskEvents(taskId, (event) => {
        if (event.type === 'phase_change' || event.type === 'clone_progress') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(item.id, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(item.id)?.();
          eventSourceRefs.current.delete(item.id);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
          onCompleted(event);
        }
      }, () => {
        if (!eventSourceRefs.current.has(item.id)) return;
        eventSourceRefs.current.get(item.id)?.();
        eventSourceRefs.current.delete(item.id);
        if (acquirePollSlot && releasePollSlot) {
          startRestPolling(item.id, taskId);
        } else {
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
          updateSyncItemState(item.id, 'idle');
          onToast({ message: t('syncFailed'), type: 'error' });
          refreshAll();
        }
      });
      eventSourceRefs.current.set(item.id, es);
    };

    try {
      if (item.item_type === 'release') {
        onToast({ message: t('previewStarted'), type: 'info' });
        setSyncPhases(prev => { const m = new Map(prev); m.set(item.id, 'preview'); return m; });
        const result = await api.previewReleaseSync(item.id);
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; }); registerActiveTask(item.id, result.task_id);
        subscribeToTask(result.task_id, async (event) => {
          if (event.error) {
            setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
            await refreshAll();
            return;
          }
          const preview = event.preview as ReleaseSyncPreview | undefined;
          if (preview && event.preview_id) {
            setReleasePreview(preview);
            setReleasePreviewId(event.preview_id);
            setReleasePreviewItemId(item.id);
          } else {
            setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
            await refreshAll();
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        });
      } else {
        onToast({ message: t('previewStarted'), type: 'info' });
        setSyncPhases(prev => { const m = new Map(prev); m.set(item.id, 'preview'); return m; });
        const results = await api.preview([item.id]);
        const taskId = results[0]?.task_id;
        if (!taskId) {
          setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
          onToast({ message: t('syncFailed'), type: 'error' });
          return;
        }
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, taskId); return m; }); registerActiveTask(item.id, taskId);
        subscribeToTask(taskId, async (event) => {
          if (event.error) {
            setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
            await refreshAll();
            return;
          }
          const preview = event.preview;
          const exceptions = preview?.exceptions;
          if (exceptions && Array.isArray(exceptions) && exceptions.length > 0) {
            setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
            onToast({ message: t('syncPaused'), type: 'error' });
            await refreshAll();
            return;
          }
          if (event.preview_id) {
            try {
              setSyncPhases(prev => { const m = new Map(prev); m.set(item.id, 'execute'); return m; });
              const execResult = await api.execute(event.preview_id);
              setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; }); registerActiveTask(item.id, execResult.task_id);
              subscribeToTask(execResult.task_id, async (execEvent) => {
                setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                await refreshAll();
                if (execEvent.error) {
                  onToast({ message: `${t('syncFailed')}: ${execEvent.error}`, type: 'error' });
                } else {
                  onToast({ message: t('syncCompleted'), type: 'success' });
                }
              });
            } catch (e) {
              setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
              onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
              await refreshAll();
            }
          } else {
            setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
            await refreshAll();
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setSyncPhases(prev => { const m = new Map(prev); m.delete(item.id); return m; });
      const isConflict = e instanceof ApiRequestError && e.errorCategory === 'conflict';
      if (isConflict || msg.includes('already running') || msg.includes('sync in progress')) {
        onToast({ message: t('syncInProgress'), type: 'error' });
      } else {
        onToast({ message: `${t('syncFailed')}: ${msg}`, type: 'error' });
      }
      await refreshAll();
    }
  }, [refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask, setActiveTaskIds, setTaskProgress, eventSourceRefs, startRestPolling, acquirePollSlot, releasePollSlot, setSyncPhases]);

  const handleCancel = useCallback(async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.();
      eventSourceRefs.current.delete(itemId);
      const iv = pollIntervalRef.current.get(itemId);
      if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); if (releasePollSlot) releasePollSlot(); }
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
      updateSyncItemState(itemId, 'idle');
      await refreshFn();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [activeTaskIds, refreshFn, updateSyncItemState, onToast, t, unregisterActiveTask, setActiveTaskIds, setTaskProgress, eventSourceRefs, releasePollSlot]);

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
        eventSourceRefs.current.get(itemId)?.();
        eventSourceRefs.current.delete(itemId);
        const iv = pollIntervalRef.current.get(itemId);
        if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); if (releasePollSlot) releasePollSlot(); }
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        unregisterActiveTask(itemId);
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        updateSyncItemState(itemId, 'idle');
        successCount++;
      } catch (e) {
        logger.error('stop all: cancel failed:', e);
        failedCount++;
      }
    }));
    await refreshFn();
    onToast({ message: t('stopAllResult').replace('{success}', String(successCount)).replace('{failed}', String(failedCount)), type: failedCount > 0 ? 'warning' : 'success' });
  }, [activeTaskIds, unregisterActiveTask, releasePollSlot, updateSyncItemState, refreshFn, onToast, t, setActiveTaskIds, setTaskProgress, eventSourceRefs]);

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
            onToast({ message: `${t('deleteFailed')}: ${summary?.error ?? ''}`, type: 'error' });
          }
        });
      } else {
        await refreshFn();
        onToast({ message: t('repoDeleteItemSuccess'), type: 'success' });
      }
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
            onToast({ message: `${t('moveFailed')}: ${summary?.error ?? ''}`, type: 'error' });
          }
        });
      } else {
        await refreshFn();
        onToast({ message: t('moveSuccess'), type: 'success' });
        setShowMoveMenu(null);
        setTargetDockId('');
      }
    } catch (e) {
      onToast({ message: `${t('moveFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [targetDockId, moveMode, refreshFn, onToast, t, onOperationProgress, onOperationCompleted]);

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
    try {
      const result = await api.syncReleases(itemId, action);
      updateSyncItemState(itemId, 'syncing');
      setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; }); registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        await refreshFn();
      };
      const es = api.subscribeTaskEvents(result.task_id, (event) => {
        if (event.type === 'phase_change' || event.type === 'clone_progress') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(itemId, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(itemId)?.();
          eventSourceRefs.current.delete(itemId);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          refreshAll();
          if (event.error) {
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
          } else {
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        }
      }, () => {
        if (!eventSourceRefs.current.has(itemId)) return;
        eventSourceRefs.current.get(itemId)?.();
        eventSourceRefs.current.delete(itemId);
        if (acquirePollSlot && releasePollSlot) {
          startRestPolling(itemId, result.task_id);
        } else {
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          onToast({ message: t('syncFailed'), type: 'error' });
          refreshAll();
        }
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [pendingMismatchItemId, refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask, setActiveTaskIds, setTaskProgress, eventSourceRefs, startRestPolling, acquirePollSlot, releasePollSlot]);

  const handleReleasePreviewConfirm = useCallback(async (previewId: string) => {
    const itemId = releasePreviewItemId;
    setReleasePreview(null);
    setReleasePreviewId(null);
    setReleasePreviewItemId(null);
    if (!itemId) return;
    try {
      const result = await api.syncReleases(itemId, undefined, previewId);
      updateSyncItemState(itemId, 'syncing');
      setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; }); registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        await refreshFn();
      };
      const es = api.subscribeTaskEvents(result.task_id, (event) => {
        if (event.type === 'phase_change' || event.type === 'clone_progress') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(itemId, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(itemId)?.();
          eventSourceRefs.current.delete(itemId);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          refreshAll();
          if (event.checksum_mismatches && event.checksum_mismatches.length > 0) {
            setChecksumMismatches(event.checksum_mismatches);
            setPendingMismatchItemId(itemId);
            return;
          }
          if (event.error) {
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
          } else {
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        }
      }, () => {
        if (!eventSourceRefs.current.has(itemId)) return;
        eventSourceRefs.current.get(itemId)?.();
        eventSourceRefs.current.delete(itemId);
        if (acquirePollSlot && releasePollSlot) {
          startRestPolling(itemId, result.task_id);
        } else {
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
          onToast({ message: t('syncFailed'), type: 'error' });
          refreshAll();
        }
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      await refreshFn();
    }
  }, [releasePreviewItemId, refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask, setActiveTaskIds, setTaskProgress, eventSourceRefs, startRestPolling, acquirePollSlot, releasePollSlot]);

  const handleReleasePreviewCancel = useCallback(() => {
    setReleasePreview(null);
    setReleasePreviewId(null);
    setReleasePreviewItemId(null);
    refreshFn();
  }, [refreshFn]);

  return {
    taskProgress,
    setTaskProgress,
    activeTaskIds,
    setActiveTaskIds,
    eventSourceRefs,
    startRestPolling,
    syncPhases,
    showMoveMenu,
    targetDockId,
    moveMode,
    checksumMismatches,
    releasePreview,
    releasePreviewId,
    releasePreviewItemId,
    deleteItemId,
    editSyncItem,
    operationProgress,
    moveMenuRef,
    handleSync,
    handleCancel,
    handleStopAll,
    handleDeleteSyncItem,
    handleMoveItem,
    handleChecksumAction,
    handleReleasePreviewConfirm,
    handleReleasePreviewCancel,
    handleEditSyncItem,
    handleDeleteSyncItemClick,
    handleToggleMoveMenu,
    handleCopyUrl,
    setEditSyncItem,
    setDeleteItemId,
    setShowMoveMenu,
    setTargetDockId,
    setMoveMode,
    setChecksumMismatches,
    setPendingMismatchItemId,
    cleanupAllEventSources,
  };
}
