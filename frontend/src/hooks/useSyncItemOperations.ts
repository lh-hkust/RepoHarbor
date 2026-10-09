import { useState, useRef, useCallback, useEffect } from 'react';
import { api } from '../api';
import type { SyncItem, SyncItemState, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview, DockListItem, OperationProgressData, OperationCompletedData } from '../domain';
import type { TranslationKey } from '../i18n';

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
}: UseSyncItemOperationsParams) {
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, () => void>>(new Map());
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

  const cleanupAllEventSources = useCallback(() => {
    eventSourceRefs.current.forEach(es => es());
    eventSourceRefs.current.clear();
    setActiveTaskIds(new Map());
    setTaskProgress(new Map());
  }, []);

  useEffect(() => {
    return () => {
      cleanupAllEventSources();
    };
  }, [cleanupAllEventSources]);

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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
        setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; }); unregisterActiveTask(item.id);
        updateSyncItemState(item.id, 'idle');
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
      });
      eventSourceRefs.current.set(item.id, es);
    };

    try {
      if (item.item_type === 'release') {
        const result = await api.previewReleaseSync(item.id);
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; }); registerActiveTask(item.id, result.task_id);
        subscribeToTask(result.task_id, async (event) => {
          if (event.error) {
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
            await refreshAll();
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        });
      } else {
        const results = await api.preview([item.id]);
        const taskId = results[0]?.task_id;
        if (!taskId) {
          onToast({ message: t('syncFailed'), type: 'error' });
          return;
        }
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, taskId); return m; }); registerActiveTask(item.id, taskId);
        subscribeToTask(taskId, async (event) => {
          if (event.error) {
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
            await refreshAll();
            return;
          }
          const preview = event.preview;
          const exceptions = preview?.exceptions;
          if (exceptions && Array.isArray(exceptions) && exceptions.length > 0) {
            onToast({ message: t('syncPaused'), type: 'error' });
            await refreshAll();
            return;
          }
          if (event.preview_id) {
            try {
              const execResult = await api.execute(event.preview_id);
              setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; }); registerActiveTask(item.id, execResult.task_id);
              subscribeToTask(execResult.task_id, async (execEvent) => {
                await refreshAll();
                if (execEvent.error) {
                  onToast({ message: `${t('syncFailed')}: ${execEvent.error}`, type: 'error' });
                } else {
                  onToast({ message: t('syncCompleted'), type: 'success' });
                }
              });
            } catch (e) {
              onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
              await refreshAll();
            }
          } else {
            await refreshAll();
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        });
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (msg.includes('正在同步中') || msg.includes('already running')) {
        onToast({ message: t('syncInProgress'), type: 'error' });
      } else {
        onToast({ message: `${t('syncFailed')}: ${msg}`, type: 'error' });
      }
      await refreshAll();
    }
  }, [refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask]);

  const handleCancel = useCallback(async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.();
      eventSourceRefs.current.delete(itemId);
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
      updateSyncItemState(itemId, 'idle');
      await refreshFn();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [activeTaskIds, refreshFn, updateSyncItemState, onToast, t, unregisterActiveTask]);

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
        });
        const unsubC = onOperationCompleted(async (data) => {
          if (data.task_id !== res.task_id || completed) return;
          completed = true;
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
        });
        const unsubC = onOperationCompleted(async (data) => {
          if (data.task_id !== res.task_id || completed) return;
          completed = true;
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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [pendingMismatchItemId, refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask]);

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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; }); unregisterActiveTask(itemId);
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      await refreshFn();
    }
  }, [releasePreviewItemId, refreshFn, updateSyncItemState, onToast, t, registerActiveTask, unregisterActiveTask]);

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
    showMoveMenu,
    targetDockId,
    moveMode,
    checksumMismatches,
    releasePreview,
    releasePreviewId,
    releasePreviewItemId,
    deleteItemId,
    editSyncItem,
    moveMenuRef,
    handleSync,
    handleCancel,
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