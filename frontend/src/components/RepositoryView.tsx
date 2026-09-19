import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Typography, Button, IconButton, Chip, Dialog, DialogTitle, DialogContent, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Drawer, Tabs, Tab, CircularProgress, FormControl, InputLabel, Select, MenuItem, TextField, Divider } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import type { SyncItem, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview, RepositoryListItem, RepositoryDetail, SyncTask } from '../domain';
import { RepositoryModal } from './RepositoryModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { RepoToolbar } from './RepoToolbar';
import { RepoTable } from './RepoTable';
import { RepoDeleteModal } from './RepoDeleteModal';
import { SyncItemListView } from './SyncItemListView';
import { EmptyState } from './shared';
import { InteractiveUrl } from './InteractiveUrl';
import { formatSize } from '../utils/format';

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, repositories, syncItems, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, refreshRepositories, updateSyncItemState, docks } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot } = useNotifications();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDock, setSelectedDock] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size'>('size');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [deleteRepo, setDeleteRepo] = useState<RepositoryListItem | null>(null);
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, EventSource>>(new Map());
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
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
  const [activeTab, setActiveTab] = useState(0);
  const [taskHistory, setTaskHistory] = useState<SyncTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [repoDetail, setRepoDetail] = useState<RepositoryDetail | null>(null);
  const [scheduleFrequency, setScheduleFrequency] = useState<string>('manual');
  const [scheduleTime, setScheduleTime] = useState<string>('');
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState<string>('1');
  const [scheduleSaving, setScheduleSaving] = useState(false);

  const [searchParams] = useSearchParams();
  const filter = searchParams.get('filter');

  useEffect(() => {
    if (!showMoveMenu) return;
    const handler = (e: MouseEvent) => {
      if (moveMenuRef.current && !moveMenuRef.current.contains(e.target as Node)) {
        setShowMoveMenu(null);
        setTargetDockId('');
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showMoveMenu]);

  useEffect(() => {
    return () => {
      eventSourceRefs.current.forEach(es => es.close());
      pollIntervalRef.current.forEach(interval => clearInterval(interval));
    };
  }, []);

  const startRestPolling = (itemId: string, taskId: string) => {
    const existing = pollIntervalRef.current.get(itemId);
    if (existing) clearInterval(existing);

    if (!acquirePollSlot()) return;

    let pollCount = 0;
    const MAX_POLLS = 100;
    const TERMINAL_STATES = ['success', 'failed', 'cancelled', 'interrupted'];

    const interval = setInterval(async () => {
      pollCount++;
      if (pollCount >= MAX_POLLS) {
        clearInterval(interval);
        pollIntervalRef.current.delete(itemId);
        releasePollSlot();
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
          releasePollSlot();
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          if (selectedRepo) refreshSyncItems(selectedRepo);
          refreshRepositories();
          if (status.state === 'success') {
            onToast({ message: t('syncCompleted'), type: 'success' });
          } else {
            onToast({ message: `${t('syncFailed')}: ${status.state}`, type: 'error' });
          }
        }
      } catch (e: any) {
        if (e.message?.includes('404') || e.status === 404) {
          clearInterval(interval);
          pollIntervalRef.current.delete(itemId);
          releasePollSlot();
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          onToast({ message: t('taskInterrupted'), type: 'error' });
        }
      }
    }, 3000);
    pollIntervalRef.current.set(itemId, interval);
  };

  useEffect(() => {
    if (!selectedRepo) {
      setTaskHistory([]);
      setActiveTab(0);
      setRepoDetail(null);
      return;
    }
    let cancelled = false;
    setTasksLoading(true);
    api.listTasksFiltered({ repo_id: selectedRepo, limit: 20 })
      .then(res => {
        if (!cancelled) setTaskHistory(res.tasks);
      })
      .catch(() => {
        if (!cancelled) setTaskHistory([]);
      })
      .finally(() => {
        if (!cancelled) setTasksLoading(false);
      });
    api.getRepository(selectedRepo)
      .then(detail => {
        if (!cancelled) setRepoDetail(detail);
      })
      .catch(() => {
        if (!cancelled) setRepoDetail(null);
      });
    return () => { cancelled = true; };
  }, [selectedRepo]);

  useEffect(() => {
    if (!selectedRepo || syncItems.length === 0) {
      setScheduleFrequency('manual');
      setScheduleTime('');
      setScheduleDayOfWeek('1');
      return;
    }
    const firstItem = syncItems[0];
    const freq = firstItem?.sync_frequency;
    if (!freq || freq === 'manual') {
      setScheduleFrequency('manual');
      setScheduleTime('');
      setScheduleDayOfWeek('1');
    } else if (freq === 'hourly') {
      setScheduleFrequency('hourly');
      setScheduleTime('');
      setScheduleDayOfWeek('1');
    } else if (freq.startsWith('daily')) {
      const parts = freq.split(':');
      setScheduleFrequency('daily');
      setScheduleTime(parts[1] || '');
      setScheduleDayOfWeek('1');
    } else if (freq.startsWith('weekly')) {
      const parts = freq.split(':');
      setScheduleFrequency('weekly');
      setScheduleDayOfWeek(parts[1] || '1');
      setScheduleTime(parts[2] || '');
    } else {
      setScheduleFrequency('manual');
      setScheduleTime('');
      setScheduleDayOfWeek('1');
    }
  }, [selectedRepo, syncItems]);

  const filteredRepos = useMemo(() => {
    let result = repositories;

    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(r =>
        r.repo.toLowerCase().includes(q) ||
        r.owner.toLowerCase().includes(q) ||
        r.url.toLowerCase().includes(q) ||
        r.platform.toLowerCase().includes(q) ||
        (r.dock_names || []).some(n => n.toLowerCase().includes(q))
      );
    }

    if (selectedDock) {
      const dockName = docks.find(d => d.id === selectedDock)?.name;
      if (dockName) {
        result = result.filter(r => (r.dock_names || []).includes(dockName));
      }
    }

    return result;
  }, [repositories, searchQuery, selectedDock, docks]);

  const statusPriority: Record<string, number> = { synced: 0, partial: 1, failed: 2, not_synced: 3 };

  const sortedRepos = useMemo(() => {
    return [...filteredRepos].sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'name': cmp = a.repo.localeCompare(b.repo); break;
        case 'dock': cmp = (a.dock_names[0] || '').localeCompare(b.dock_names[0] || ''); break;
        case 'status': cmp = (statusPriority[a.aggregated_status] ?? 4) - (statusPriority[b.aggregated_status] ?? 4); break;
        case 'size': cmp = a.total_size - b.total_size; break;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filteredRepos, sortBy, sortOrder]);

  const handleSort = (column: 'name' | 'dock' | 'status' | 'size') => {
    if (sortBy === column) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder('desc');
    }
  };

  const handleAction = async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
    switch (action) {
      case 'delete':
        setDeleteRepo(repo);
        break;
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          const sourceItems = items.filter(i => i.item_type === 'source');
          if (sourceItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'error' });
            return;
          }
          const itemIds = sourceItems.map(i => i.id);
          const results = await api.preview(itemIds);

          results.forEach((result, idx) => {
            const item = sourceItems[idx];
            updateSyncItemState(item.id, 'syncing');
            eventSourceRefs.current.get(item.id)?.close();
            setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
            registerActiveTask(item.id, result.task_id);

            const es = api.subscribeTaskEvents(result.task_id, (event) => {
              if (event.type === 'phase_change') {
                setTaskProgress(prev => { const m = new Map(prev); m.set(item.id, event); return m; });
              } else if (event.type === 'task_completed') {
                eventSourceRefs.current.get(item.id)?.close();
                eventSourceRefs.current.delete(item.id);
                setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                unregisterActiveTask(item.id);
                setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });

                if (event.preview_id) {
                  api.execute(event.preview_id).then(execResult => {
                    setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; });
                    registerActiveTask(item.id, execResult.task_id);
                    const execEs = api.subscribeTaskEvents(execResult.task_id, (execEvent) => {
                      if (execEvent.type === 'task_completed') {
                        eventSourceRefs.current.get(item.id)?.close();
                        eventSourceRefs.current.delete(item.id);
                        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                        unregisterActiveTask(item.id);
                        refreshRepositories();
                        if (selectedRepo) refreshSyncItems(selectedRepo);

                        if (execEvent.error) {
                          onToast({ message: `${t('syncFailed')}: ${execEvent.error}`, type: 'error' });
                        } else {
                          onToast({ message: t('syncCompleted'), type: 'success' });
                        }
                      }
                    }, () => {
                      if (!eventSourceRefs.current.has(item.id)) return;
                      eventSourceRefs.current.get(item.id)?.close();
                      eventSourceRefs.current.delete(item.id);
                      startRestPolling(item.id, execResult.task_id);
                    });
                    eventSourceRefs.current.set(item.id, execEs);
                  }).catch(() => {
                    onToast({ message: t('syncFailed'), type: 'error' });
                  });
                } else {
                  refreshRepositories();
                  if (selectedRepo) refreshSyncItems(selectedRepo);
                  
                  if (event.error) {
                    onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
                  } else {
                    onToast({ message: t('syncCompleted'), type: 'success' });
                  }
                }
              }
            }, () => {
              if (!eventSourceRefs.current.has(item.id)) return;
              eventSourceRefs.current.get(item.id)?.close();
              eventSourceRefs.current.delete(item.id);
              startRestPolling(item.id, result.task_id);
            });
            eventSourceRefs.current.set(item.id, es);
          });

          onToast({ message: t('syncing'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'stop': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          const repoItemIds = new Set(items.map(i => i.id));

          const tasksToCancel: { itemId: string; taskId: string }[] = [];
          activeTaskIds.forEach((taskId, itemId) => {
            if (repoItemIds.has(itemId)) {
              tasksToCancel.push({ itemId, taskId });
            }
          });

          if (tasksToCancel.length === 0) {
            onToast({ message: t('noActiveTasks'), type: 'error' });
            return;
          }

          await Promise.all(tasksToCancel.map(({ itemId, taskId }) =>
            api.cancelTask(taskId).then(() => {
              eventSourceRefs.current.get(itemId)?.close();
              eventSourceRefs.current.delete(itemId);
              setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
              unregisterActiveTask(itemId);
              setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
              updateSyncItemState(itemId, 'idle');
            })
          ));

          await refreshRepositories();
          
          onToast({ message: t('cancel') + ' ✓', type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'pause': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          await Promise.all(items.map(i => api.updateSyncItem(i.id, { paused: true })));
          await refreshRepositories();
          
          onToast({ message: t('paused'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'resume': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          await Promise.all(items.map(i => api.updateSyncItem(i.id, { paused: false })));
          await refreshRepositories();
          
          onToast({ message: t('resumeSchedule'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
    }
  };

  const selectedRepoObj = repositories.find(r => r.id === selectedRepo);

  const handleSync = useCallback(async (item: SyncItem) => {
    const refreshAll = async () => {
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      
    };

    const subscribeToTask = (taskId: string, onCompleted: (event: TaskEvent) => void) => {
      const es = api.subscribeTaskEvents(taskId, (event) => {
        if (event.type === 'phase_change') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(item.id, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(item.id)?.close();
          eventSourceRefs.current.delete(item.id);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
          unregisterActiveTask(item.id);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });
          onCompleted(event);
        }
      }, () => {
        if (!eventSourceRefs.current.has(item.id)) return;
        eventSourceRefs.current.get(item.id)?.close();
        eventSourceRefs.current.delete(item.id);
        startRestPolling(item.id, taskId);
      });
      eventSourceRefs.current.set(item.id, es);
    };

    try {
      if (item.item_type === 'release') {
        const result = await api.previewReleaseSync(item.id);
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
        registerActiveTask(item.id, result.task_id);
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
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, taskId); return m; });
        registerActiveTask(item.id, taskId);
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
              setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; });
              registerActiveTask(item.id, execResult.task_id);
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
  }, [selectedRepo, refreshSyncItems, updateSyncItemState, onToast, t]);

  const handleCancel = useCallback(async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.close();
      eventSourceRefs.current.delete(itemId);
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      unregisterActiveTask(itemId);
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      updateSyncItemState(itemId, 'idle');
      if (selectedRepo) {
        await refreshSyncItems(selectedRepo);
      }
      
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [activeTaskIds, selectedRepo, refreshSyncItems, updateSyncItemState, onToast, t]);

  const handleDeleteSyncItem = async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    try {
      await api.deleteSyncItem(deleteItemId, deleteFiles);
      setDeleteItemId(null);
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      
      onToast({ message: t('repoDeleteItemSuccess'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setDeleteItemId(null);
    }
  };

  const handleMoveItem = useCallback(async (itemId: string) => {
    if (!targetDockId) return;
    try {
      await api.moveSyncItem(itemId, targetDockId, moveMode === 'with-files');
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      
      onToast({ message: t('moveSuccess'), type: 'success' });
      setShowMoveMenu(null);
      setTargetDockId('');
    } catch (e) {
      onToast({ message: `${t('moveFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [targetDockId, moveMode, selectedRepo, refreshSyncItems, onToast, t]);

  const handleCloseDrawer = () => {
    setSelectedRepo(null);
    setSelectedSyncItem(null);
  };

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItem(id);
  }, [setSelectedSyncItem]);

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
  }, [onToast]);

  const handleChecksumAction = async (action: ChecksumAction) => {
    if (!pendingMismatchItemId) return;
    const itemId = pendingMismatchItemId;
    setChecksumMismatches(null);
    setPendingMismatchItemId(null);
    try {
      const result = await api.syncReleases(itemId, action);
      updateSyncItemState(itemId, 'syncing');
      setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
      registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        if (selectedRepo) await refreshSyncItems(selectedRepo);
        
      };
      const es = api.subscribeTaskEvents(result.task_id, (event) => {
        if (event.type === 'phase_change') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(itemId, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(itemId)?.close();
          eventSourceRefs.current.delete(itemId);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          refreshAll();
          if (event.error) {
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
          } else {
            onToast({ message: t('syncCompleted'), type: 'success' });
          }
        }
      }, () => {
        if (!eventSourceRefs.current.has(itemId)) return;
        eventSourceRefs.current.get(itemId)?.close();
        eventSourceRefs.current.delete(itemId);
        startRestPolling(itemId, result.task_id);
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const handleReleasePreviewConfirm = async (previewId: string) => {
    const itemId = releasePreviewItemId;
    setReleasePreview(null);
    setReleasePreviewId(null);
    setReleasePreviewItemId(null);
    if (!itemId) return;
    try {
      const result = await api.syncReleases(itemId, undefined, previewId);
      updateSyncItemState(itemId, 'syncing');
      setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
      registerActiveTask(itemId, result.task_id);
      const refreshAll = async () => {
        if (selectedRepo) await refreshSyncItems(selectedRepo);
        
      };
      const es = api.subscribeTaskEvents(result.task_id, (event) => {
        if (event.type === 'phase_change') {
          setTaskProgress(prev => { const m = new Map(prev); m.set(itemId, event); return m; });
        } else if (event.type === 'task_completed') {
          eventSourceRefs.current.get(itemId)?.close();
          eventSourceRefs.current.delete(itemId);
          setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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
        eventSourceRefs.current.get(itemId)?.close();
        eventSourceRefs.current.delete(itemId);
        startRestPolling(itemId, result.task_id);
      });
      eventSourceRefs.current.set(itemId, es);
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      await refreshSyncItems(selectedRepo || '');
      
    }
  };

  const handleReleasePreviewCancel = () => {
    setReleasePreview(null);
    setReleasePreviewId(null);
    if (selectedRepo) refreshSyncItems(selectedRepo);
    
  };

  const handleSaveSchedule = async () => {
    if (!selectedRepo || syncItems.length === 0) return;
    let freqValue: string | null = null;
    if (scheduleFrequency === 'manual') {
      freqValue = null;
    } else if (scheduleFrequency === 'hourly') {
      freqValue = 'hourly';
    } else if (scheduleFrequency === 'daily') {
      freqValue = scheduleTime ? `daily:${scheduleTime}` : 'daily';
    } else if (scheduleFrequency === 'weekly') {
      freqValue = scheduleDayOfWeek && scheduleTime ? `weekly:${scheduleDayOfWeek}:${scheduleTime}` : 'weekly';
    }
    setScheduleSaving(true);
    try {
      await Promise.all(syncItems.map(item => api.updateSyncItem(item.id, { sync_frequency: freqValue })));
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      onToast({ message: t('scheduleSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('scheduleSaveFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setScheduleSaving(false);
    }
  };

  const handleDragStart = (e: React.DragEvent, repoId: string) => {
    e.dataTransfer.setData('text/repo-id', repoId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {};

  const getHasActiveTasks = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.has_active_tasks ?? false;
  };

  const getIsPaused = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.all_paused ?? false;
  };

  const handleRowDragStart = (repoId: string) => (e: React.DragEvent<HTMLTableRowElement>) => {
    handleDragStart(e, repoId);
  };

  return (
    <>
      <RepoToolbar
        docks={docks}
        selectedDock={selectedDock}
        searchQuery={searchQuery}
        onDockChange={setSelectedDock}
        onSearchChange={setSearchQuery}
        onAddRepo={() => setShowRepoModal(true)}
      />
      <Box sx={{ p: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative', flex: 1 }}>
        <RepoTable
          repos={sortedRepos}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSort={handleSort}
          onOpenDrawer={setSelectedRepo}
          onAction={handleAction}
          getHasActiveTasks={getHasActiveTasks}
          getIsPaused={getIsPaused}
          onDragStart={handleRowDragStart}
          onDragEnd={handleDragEnd}
        />

        <Drawer
          open={!!selectedRepoObj}
          onClose={handleCloseDrawer}
          anchor="right"
          slotProps={{ paper: { 'aria-label': selectedRepoObj?.repo } }}
          sx={{
            '& .MuiDrawer-paper': {
              width: { xs: '100%', sm: 680, md: 760, lg: 820 },
              display: 'flex',
              flexDirection: 'column',
            },
          }}
        >
          {selectedRepoObj && (
            <>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 4, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  <Typography variant="h4">{selectedRepoObj.repo}</Typography>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <InteractiveUrl url={selectedRepoObj.url} />
                    <IconButton size="small" onClick={() => handleCopyUrl(selectedRepoObj.url)} aria-label="Copy URL">
                      <ContentCopyIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Button size="small" variant="outlined" onClick={() => setShowAddSyncItem(true)}>+ {t('addSyncItem')}</Button>
                  <IconButton size="small" onClick={handleCloseDrawer} aria-label={t('close')}><CloseIcon /></IconButton>
                </Box>
              </Box>

              <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 4 }}>
                <Tabs value={activeTab} onChange={(_, v: number) => setActiveTab(v)}>
                  <Tab label={t('repoTabOverview')} />
                  <Tab label={t('repoTabSyncItems')} />
                  <Tab label={t('repoTabTasks')} />
                </Tabs>
              </Box>

              <Box sx={{ flex: 1, overflowY: 'auto', p: 4 }}>
                {activeTab === 0 && (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('repoFieldUrl')}</Typography>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <InteractiveUrl url={selectedRepoObj.url} />
                        <IconButton size="small" onClick={() => handleCopyUrl(selectedRepoObj.url)} aria-label="Copy URL">
                          <ContentCopyIcon fontSize="small" />
                        </IconButton>
                      </Box>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('platform')}</Typography>
                      <Chip size="small" label={selectedRepoObj.platform} variant="outlined" />
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('owner')}</Typography>
                      <Typography variant="body2">{selectedRepoObj.owner}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('docks')}</Typography>
                      <Typography variant="body2">{selectedRepoObj.dock_names?.join(', ') || '—'}</Typography>
                    </Box>
                    {selectedRepoObj.dock_names && selectedRepoObj.dock_names.length > 0 && (
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1 }}>
                        {selectedRepoObj.dock_names.map(name => {
                          const dock = docks.find(d => d.name === name);
                          return (
                            <Box key={name} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Typography variant="body2" color="text.secondary">{name}</Typography>
                              <Typography variant="body2">{dock ? formatSize(dock.total_size) : '—'}</Typography>
                            </Box>
                          );
                        })}
                      </Box>
                    )}
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('status')}</Typography>
                      <Chip size="small" label={selectedRepoObj.aggregated_status} variant="outlined" />
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('totalSize')}</Typography>
                      <Typography variant="body2">{formatSize(selectedRepoObj.total_size)}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('syncItemsLabel')}</Typography>
                      <Typography variant="body2">{selectedRepoObj.sync_item_count}</Typography>
                    </Box>
                    {repoDetail?.license && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary">{t('license')}</Typography>
                        <Chip size="small" label={repoDetail.license} variant="outlined" />
                      </Box>
                    )}
                    {repoDetail?.default_branch && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary">{t('defaultBranch')}</Typography>
                        <Typography variant="body2">{repoDetail.default_branch}</Typography>
                      </Box>
                    )}
                    {repoDetail?.description && (
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                        <Typography variant="body2" color="text.secondary">{t('description')}</Typography>
                        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{repoDetail.description}</Typography>
                      </Box>
                    )}
                    {taskHistory.length > 0 && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary">{t('lastSync')}</Typography>
                        <Typography variant="body2">{new Date(taskHistory[0].started_at).toLocaleString()}</Typography>
                      </Box>
                    )}
                    <Divider sx={{ my: 1 }} />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <Typography variant="subtitle2">{t('schedule')}</Typography>
                      <FormControl size="small" fullWidth>
                        <InputLabel>{t('frequency')}</InputLabel>
                        <Select
                          value={scheduleFrequency}
                          label={t('frequency')}
                          onChange={(e) => setScheduleFrequency(e.target.value as string)}
                        >
                          <MenuItem value="manual">{t('manual')}</MenuItem>
                          <MenuItem value="hourly">{t('hourly')}</MenuItem>
                          <MenuItem value="daily">{t('daily')}</MenuItem>
                          <MenuItem value="weekly">{t('weekly')}</MenuItem>
                        </Select>
                      </FormControl>
                      {(scheduleFrequency === 'daily' || scheduleFrequency === 'weekly') && (
                        <TextField
                          size="small"
                          label={t('preferredTime')}
                          value={scheduleTime}
                          onChange={(e) => setScheduleTime(e.target.value)}
                          placeholder="09:00"
                        />
                      )}
                      {scheduleFrequency === 'weekly' && (
                        <FormControl size="small" fullWidth>
                          <InputLabel>{t('dayOfWeek')}</InputLabel>
                          <Select
                            value={scheduleDayOfWeek}
                            label={t('dayOfWeek')}
                            onChange={(e) => setScheduleDayOfWeek(e.target.value as string)}
                          >
                            <MenuItem value="1">{t('monday')}</MenuItem>
                            <MenuItem value="2">{t('tuesday')}</MenuItem>
                            <MenuItem value="3">{t('wednesday')}</MenuItem>
                            <MenuItem value="4">{t('thursday')}</MenuItem>
                            <MenuItem value="5">{t('friday')}</MenuItem>
                            <MenuItem value="6">{t('saturday')}</MenuItem>
                            <MenuItem value="7">{t('sunday')}</MenuItem>
                          </Select>
                        </FormControl>
                      )}
                      <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
                        <Button
                          variant="contained"
                          size="small"
                          onClick={handleSaveSchedule}
                          disabled={scheduleSaving}
                        >
                          {scheduleSaving ? <CircularProgress size={20} /> : t('saveSchedule')}
                        </Button>
                      </Box>
                      {(() => {
                        const firstItem = syncItems[0];
                        const freq = firstItem?.sync_frequency;
                        const lastSynced = firstItem?.last_synced_at;
                        if (!freq || freq === 'manual') {
                          return (
                            <Typography variant="body2" color="text.secondary">
                              {t('currentScheduleManual')}
                            </Typography>
                          );
                        }
                        const scheduleLabel = freq === 'hourly'
                          ? 'Every hour'
                          : freq.startsWith('daily')
                            ? `Daily at ${freq.split(':')[1] || '—'}`
                            : freq.startsWith('weekly')
                              ? `Weekly on ${['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][parseInt(freq.split(':')[1] || '1', 10)] || 'Mon'} at ${freq.split(':')[2] || '—'}`
                              : freq;
                        return (
                          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                            <Typography variant="body2" color="text.secondary">
                              {t('currentSchedule')} {scheduleLabel}
                            </Typography>
                            {lastSynced && (
                              <Typography variant="body2" color="text.secondary">
                                {t('lastSyncedLabel')} {new Date(lastSynced).toLocaleString()}
                              </Typography>
                            )}
                          </Box>
                        );
                      })()}
                    </Box>
                  </Box>
                )}

                {activeTab === 1 && (
                  <SyncItemListView
                    syncItems={syncItems}
                    selectedSyncItem={selectedSyncItem}
                    taskProgress={taskProgress}
                    activeTaskIds={activeTaskIds}
                    onSync={handleSync}
                    onCancel={handleCancel}
                    onEdit={handleEditSyncItem}
                    onDelete={handleDeleteSyncItemClick}
                    onMove={handleMoveItem}
                    onSelect={handleSelectSyncItem}
                    onToast={onToast}
                    showMoveMenu={showMoveMenu}
                    targetDockId={targetDockId}
                    setTargetDockId={setTargetDockId}
                    moveMode={moveMode}
                    setMoveMode={setMoveMode}
                    onToggleMoveMenu={handleToggleMoveMenu}
                    onMoveItem={handleMoveItem}
                    moveMenuRef={moveMenuRef}
                    docks={docks}
                    filter={filter}
                  />
                )}

                {activeTab === 2 && (
                  tasksLoading ? (
                    <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
                      <CircularProgress />
                    </Box>
                  ) : taskHistory.length === 0 ? (
                    <EmptyState title={t('noTasks')} description={t('noRecentTaskHistory')} />
                  ) : (
                    <TableContainer>
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>{t('status')}</TableCell>
                            <TableCell>{t('date')}</TableCell>
                            <TableCell>{t('duration')}</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {taskHistory.map(task => {
                            const duration = task.finished_at
                              ? Math.round((new Date(task.finished_at).getTime() - new Date(task.started_at).getTime()) / 1000)
                              : null;
                            return (
                              <TableRow key={task.id}>
                                <TableCell>
                                  <Chip size="small" label={task.status} variant="outlined" />
                                </TableCell>
                                <TableCell>{new Date(task.started_at).toLocaleString()}</TableCell>
                                <TableCell>
                                  {duration !== null ? `${duration}s` : '—'}
                                </TableCell>
                              </TableRow>
                            );
                          })}
                        </TableBody>
                      </Table>
                    </TableContainer>
                  )
                )}
              </Box>
            </>
          )}
        </Drawer>
      </Box>

      {showRepoModal && <RepositoryModal onClose={() => setShowRepoModal(false)} onToast={onToast} />}
      {showAddSyncItem && selectedRepo && (
        <AddSyncItemModal
          repoId={selectedRepo}
          owner={repositories.find(r => r.id === selectedRepo)?.owner || ''}
          repo={repositories.find(r => r.id === selectedRepo)?.repo || ''}
          docks={docks}
          defaultDockId={syncItems.find(si => si.repo_id === selectedRepo)?.dock_id}
          onClose={() => setShowAddSyncItem(false)}
          onToast={onToast}
          onCreated={async () => {
            if (selectedRepo) await refreshSyncItems(selectedRepo);
            
          }}
        />
      )}
      {editSyncItem && (
        <AddSyncItemModal
          repoId={editSyncItem.repo_id}
          owner={repositories.find(r => r.id === editSyncItem.repo_id)?.owner || ''}
          repo={repositories.find(r => r.id === editSyncItem.repo_id)?.repo || ''}
          docks={docks}
          editItem={editSyncItem}
          onClose={() => setEditSyncItem(null)}
          onToast={onToast}
          onCreated={async () => {
            if (selectedRepo) await refreshSyncItems(selectedRepo);
            
          }}
        />
      )}
      {deleteItemId && (
        <ConfirmDeleteModal
          type="item"
          id={deleteItemId}
          onConfirm={handleDeleteSyncItem}
          onClose={() => setDeleteItemId(null)}
        />
      )}
      {deleteRepo && (
        <RepoDeleteModal
          repo={deleteRepo}
          onClose={() => setDeleteRepo(null)}
          onDeleted={async () => {
            setDeleteRepo(null);
            await refreshRepositories();
            onToast({ message: t('repoDeleted'), type: 'success' });
          }}
        />
      )}
      {checksumMismatches && (
        <Dialog open={!!checksumMismatches} onClose={() => { setChecksumMismatches(null); setPendingMismatchItemId(null); }} maxWidth="sm" fullWidth>
          <DialogTitle>{t('checksumMismatch')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('checksumMismatchWarning')}</Typography>
            <TableContainer sx={{ maxHeight: 300, mb: 2 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t('source')}</TableCell>
                    <TableCell>{t('oldChecksum')}</TableCell>
                    <TableCell>{t('newChecksum')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {checksumMismatches.map((m) => (
                    <TableRow key={m.path}>
                      <TableCell sx={{ wordBreak: 'break-all' }}>{m.path}</TableCell>
                      <TableCell><Typography variant="fontMono" sx={{ fontSize: '0.75rem' }}>{m.old_checksum}</Typography></TableCell>
                      <TableCell><Typography variant="fontMono" sx={{ fontSize: '0.75rem' }}>{m.new_checksum}</Typography></TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 2 }}>
              <Button variant="contained" onClick={() => handleChecksumAction('overwrite')}>
                {t('overwriteFiles')} — <Typography component="span" variant="caption" color="text.secondary">{t('overwriteFilesHint')}</Typography>
              </Button>
              <Button variant="outlined" onClick={() => handleChecksumAction('keep_existing')}>
                {t('keepExisting')} — <Typography component="span" variant="caption" color="text.secondary">{t('keepExistingHint')}</Typography>
              </Button>
              <Button variant="outlined" onClick={() => handleChecksumAction('skip_mismatched')}>
                {t('skipMismatched')} — <Typography component="span" variant="caption" color="text.secondary">{t('skipMismatchedHint')}</Typography>
              </Button>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button onClick={() => { setChecksumMismatches(null); setPendingMismatchItemId(null); }}>{t('cancel')}</Button>
            </Box>
          </DialogContent>
        </Dialog>
      )}
      {releasePreview && releasePreviewId && (
        <ReleaseSyncPreviewModal
          preview={releasePreview}
          previewId={releasePreviewId}
          onConfirm={handleReleasePreviewConfirm}
          onCancel={handleReleasePreviewCancel}
        />
      )}
    </>
  );
}