import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate, Link as RouterLink } from 'react-router-dom';
import { Box, Typography, Button, TextField, InputAdornment, IconButton, Skeleton, Chip, Breadcrumbs, Link as MuiLink } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import RefreshIcon from '@mui/icons-material/Refresh';
import StopIcon from '@mui/icons-material/Stop';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { logger } from '../utils/logger';
import { PageHeader } from './shared';
import { RepoTable } from './RepoTable';
import { SyncItemRow } from './SyncItemRow';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { BatchToolbar } from './BatchToolbar';
import { BatchAddReposModal } from './BatchAddReposModal';
import { BatchDeleteConfirmModal } from './BatchDeleteConfirmModal';
import { BatchEditPropertiesModal } from './BatchEditPropertiesModal';
import { SIZE_RANGES, formatSize } from '../utils/format';
import type { SyncItem, TaskEvent, RepositoryListItem, ItemPatch } from '../domain';

export function DockCenterView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { dockId } = useParams<{ dockId: string }>();
  const navigate = useNavigate();
  const { t, docks, repositories, refreshRepositories, updateSyncItemState } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot } = useNotifications();

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size'>('size');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [dockSyncItems, setDockSyncItems] = useState<SyncItem[]>([]);
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, EventSource>>(new Map());
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);

  const [loading, setLoading] = useState(true);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [selectedSyncItemIds, setSelectedSyncItemIds] = useState<string[]>([]);
  const [expandedSyncItemId, setExpandedSyncItemId] = useState<string | null>(null);
  const [movingItemId, setMovingItemId] = useState<string | null>(null);
  const [sizeRangeFilter, setSizeRangeFilter] = useState<'all' | 'lt1gb' | '1to10gb' | 'gt10gb'>('all');
  const [showBatchAddRepos, setShowBatchAddRepos] = useState(false);
  const [batchDeleteRepos, setBatchDeleteRepos] = useState<RepositoryListItem[]>([]);
  const [showBatchEdit, setShowBatchEdit] = useState(false);

  const dock = docks.find(d => d.id === dockId);

  const refreshDockSyncItems = useCallback(async () => {
    if (!dockId) return;
    setLoading(true);
    try {
      const items = await api.listSyncItems({ dock_id: dockId });
      setDockSyncItems(items);
      setLastRefresh(new Date());
    } finally {
      setLoading(false);
    }
  }, [dockId]);

  useEffect(() => {
    refreshDockSyncItems();
  }, [refreshDockSyncItems]);

  useEffect(() => {
    return () => {
      eventSourceRefs.current.forEach(es => es.close());
      pollIntervalRef.current.forEach(interval => clearInterval(interval));
    };
  }, []);

  const startRestPolling = (itemId: string, taskId: string) => {
    const existing = pollIntervalRef.current.get(itemId);
    if (existing) clearInterval(existing);

    if (!acquirePollSlot()) {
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
          refreshRepositories();
          refreshDockSyncItems();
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

  const dockRepos = useMemo(() => {
    if (!dockId) return [];
    const dockName = docks.find(d => d.id === dockId)?.name;
    if (!dockName) return [];
    return repositories.filter(r => (r.dock_names || []).includes(dockName));
  }, [repositories, docks, dockId]);

  const filteredRepos = useMemo(() => {
    if (!searchQuery) return dockRepos;
    const q = searchQuery.toLowerCase();
    return dockRepos.filter(r =>
      r.repo.toLowerCase().includes(q) ||
      r.owner.toLowerCase().includes(q) ||
      r.url.toLowerCase().includes(q) ||
      r.platform.toLowerCase().includes(q)
    );
  }, [dockRepos, searchQuery]);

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

  const sizeRangeFilteredRepos = useMemo(() => {
    if (sizeRangeFilter === 'all') return sortedRepos;
    const ONE_GB = 1_073_741_824;
    const TEN_GB = 10_737_418_240;
    return sortedRepos.filter(r => {
      switch (sizeRangeFilter) {
        case 'lt1gb': return r.total_size < ONE_GB;
        case '1to10gb': return r.total_size >= ONE_GB && r.total_size < TEN_GB;
        case 'gt10gb': return r.total_size >= TEN_GB;
        default: return true;
      }
    });
  }, [sortedRepos, sizeRangeFilter]);

  const totalStorageSize = useMemo(() => {
    return dockRepos.reduce((sum, r) => sum + r.total_size, 0);
  }, [dockRepos]);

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
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          const sourceItems = items.filter(i => i.item_type === 'source');
          if (sourceItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'error' });
            return;
          }
          onToast({ message: t('repoActionImpact').replace('{count}', String(sourceItems.length)), type: 'info' });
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
                        refreshDockSyncItems();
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
                  refreshDockSyncItems();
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
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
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
              const iv = pollIntervalRef.current.get(itemId);
              if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); releasePollSlot(); }
              setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
              unregisterActiveTask(itemId);
              setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
              updateSyncItemState(itemId, 'idle');
            })
          ));
          await refreshRepositories();
          onToast({ message: t('cancelSuccess'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'pause': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
          await Promise.all(items.map(async i => {
            await api.updateSyncItem(i.id, { paused: true });
            updateSyncItemState(i.id, 'paused');
          }));
          await refreshRepositories();
          onToast({ message: t('paused'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'resume': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
          await Promise.all(items.map(async i => {
            await api.updateSyncItem(i.id, { paused: false });
            updateSyncItemState(i.id, 'idle');
          }));
          await refreshRepositories();
          onToast({ message: t('resumeSchedule'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'delete':
        setBatchDeleteRepos([repo]);
        break;
    }
  };

  const handleSync = useCallback(async (item: SyncItem) => {
    const refreshAll = async () => {
      await refreshDockSyncItems();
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
        onToast({ message: t('previewStarted'), type: 'info' });
        updateSyncItemState(item.id, 'syncing');
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
        registerActiveTask(item.id, result.task_id);
        subscribeToTask(result.task_id, async (event) => {
          if (event.error) {
            onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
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
      } else {
        const results = await api.preview([item.id]);
        onToast({ message: t('previewStarted'), type: 'info' });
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
            onToast({ message: t('syncExceptionsDetected').replace('{count}', String(exceptions.length)), type: 'error' });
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
  }, [refreshDockSyncItems, updateSyncItemState, onToast, t]);

  const handleCancel = useCallback(async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.close();
      eventSourceRefs.current.delete(itemId);
      const iv = pollIntervalRef.current.get(itemId);
      if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); releasePollSlot(); }
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      unregisterActiveTask(itemId);
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      updateSyncItemState(itemId, 'idle');
      await refreshDockSyncItems();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [activeTaskIds, refreshDockSyncItems, updateSyncItemState, onToast, t, releasePollSlot, unregisterActiveTask]);

  const handleDeleteSyncItem = async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    try {
      await api.deleteSyncItem(deleteItemId, deleteFiles);
      setDeleteItemId(null);
      await refreshDockSyncItems();
      onToast({ message: t('itemDeleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setDeleteItemId(null);
    }
  };

  const handleMoveItem = useCallback(async (itemId: string) => {
    if (!targetDockId) return;
    setMovingItemId(itemId);
    try {
      await api.moveSyncItem(itemId, targetDockId, moveMode === 'with-files');
      await refreshDockSyncItems();
      onToast({ message: t('moveSuccess'), type: 'success' });
      setShowMoveMenu(null);
      setTargetDockId('');
    } catch (e) {
      onToast({ message: `${t('moveFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    } finally {
      setMovingItemId(null);
    }
  }, [targetDockId, moveMode, refreshDockSyncItems, onToast, t]);

  const handleToggleMoveMenu = useCallback((itemId: string) => {
    setShowMoveMenu(prev => prev === itemId ? null : itemId);
    setTargetDockId('');
    setMoveMode('item-only');
  }, []);

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItemIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }, []);

  const handleSelectRepo = useCallback((repoId: string) => {
    setSelectedRepoIds(prev => prev.includes(repoId) ? prev.filter(id => id !== repoId) : [...prev, repoId]);
  }, []);

  const handleSelectAllRepos = useCallback(() => {
    setSelectedRepoIds(prev =>
      prev.length === sizeRangeFilteredRepos.length
        ? []
        : sizeRangeFilteredRepos.map(r => r.id)
    );
  }, [sizeRangeFilteredRepos]);

  const handleEditSyncItem = useCallback((item: SyncItem) => {
    setEditSyncItem(item);
  }, []);

  const handleDeleteSyncItemClick = useCallback((itemId: string) => {
    setDeleteItemId(itemId);
  }, []);

  const getHasActiveTasks = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.has_active_tasks ?? false;
  };

  const getIsPaused = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.all_paused ?? false;
  };

  const sortedFilteredSyncItems = useMemo(() => {
    const range = SIZE_RANGES[syncSizeRangeIndex];
    let result = dockSyncItems.filter(item => {
      if (range.min !== undefined && item.storage_size < range.min) return false;
      if (range.max !== undefined && item.storage_size >= range.max) return false;
      return true;
    });
    result = [...result].sort((a, b) => {
      let cmp: number;
      if (syncSortBy === 'size') {
        cmp = a.storage_size - b.storage_size;
      } else {
        cmp = a.branch.localeCompare(b.branch);
      }
      return syncSortOrder === 'asc' ? cmp : -cmp;
    });
    return result;
  }, [dockSyncItems, syncSortBy, syncSortOrder, syncSizeRangeIndex]);

  const handleStopAll = useCallback(async () => {
    if (activeTaskIds.size === 0) {
      onToast({ message: t('noActiveTasks'), type: 'info' });
      return;
    }
    const entries = [...activeTaskIds.entries()];
    await Promise.all(entries.map(async ([itemId, taskId]) => {
      try {
        await api.cancelTask(taskId);
        eventSourceRefs.current.get(itemId)?.close();
        eventSourceRefs.current.delete(itemId);
        const iv = pollIntervalRef.current.get(itemId);
        if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); releasePollSlot(); }
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        unregisterActiveTask(itemId);
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        updateSyncItemState(itemId, 'idle');
      } catch (e) {
        logger.error('stop all: cancel failed:', e);
      }
    }));
    await refreshRepositories();
    await refreshDockSyncItems();
    onToast({ message: t('stopAllTasks'), type: 'success' });
  }, [activeTaskIds, unregisterActiveTask, releasePollSlot, updateSyncItemState, refreshRepositories, refreshDockSyncItems, onToast, t]);

  const handleBatchSyncRepos = useCallback(async () => {
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    await Promise.allSettled(repos.map(repo => handleAction('sync', repo)));
    setSelectedRepoIds([]);
  }, [dockRepos, selectedRepoIds, handleAction]);

  const handleBatchPauseRepos = useCallback(async () => {
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    await Promise.allSettled(repos.map(repo => handleAction('pause', repo)));
    setSelectedRepoIds([]);
  }, [dockRepos, selectedRepoIds, handleAction]);

  const handleBatchResumeRepos = useCallback(async () => {
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    await Promise.allSettled(repos.map(repo => handleAction('resume', repo)));
    setSelectedRepoIds([]);
  }, [dockRepos, selectedRepoIds, handleAction]);

  const handleBatchRemoveFromDock = useCallback(async () => {
    if (!dockId) return;
    try {
      await Promise.allSettled(selectedRepoIds.map(repoId => api.removeRepoFromDock(dockId, repoId)));
      setSelectedRepoIds([]);
      await refreshRepositories();
      onToast({ message: t('removeFromDockSuccess'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('removeFromDockFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [dockId, selectedRepoIds, refreshRepositories, onToast, t]);

  const handleBatchDeleteRepos = useCallback(() => {
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    setBatchDeleteRepos(repos);
  }, [dockRepos, selectedRepoIds]);

  const handleBatchDeleteReposConfirm = useCallback(async () => {
    try {
      const deletableRepos = batchDeleteRepos.filter(r => !r.has_active_tasks);
      const results = await Promise.allSettled(deletableRepos.map(repo => api.deleteRepository(repo.id, true)));
      const failed = results.filter(r => r.status === 'rejected').length;
      setBatchDeleteRepos([]);
      setSelectedRepoIds([]);
      await refreshRepositories();
      if (failed > 0) {
        onToast({ message: `${t('deleteRepoFailed')}: ${failed}`, type: 'warning' });
      } else {
        onToast({ message: t('deleteRepoSuccess'), type: 'success' });
      }
    } catch (e) {
      onToast({ message: `${t('deleteRepoFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [batchDeleteRepos, refreshRepositories, onToast, t]);

  const handleBatchPauseSyncItems = useCallback(async () => {
    try {
      await Promise.allSettled(selectedSyncItemIds.map(async id => {
        await api.updateSyncItem(id, { paused: true });
        updateSyncItemState(id, 'paused');
      }));
      setSelectedSyncItemIds([]);
      onToast({ message: t('paused'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [selectedSyncItemIds, updateSyncItemState, onToast, t]);

  const handleBatchResumeSyncItems = useCallback(async () => {
    try {
      await Promise.allSettled(selectedSyncItemIds.map(async id => {
        await api.updateSyncItem(id, { paused: false });
        updateSyncItemState(id, 'idle');
      }));
      setSelectedSyncItemIds([]);
      onToast({ message: t('resumeSchedule'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [selectedSyncItemIds, updateSyncItemState, onToast, t]);

  const handleBatchSyncSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    items.forEach(item => handleSync(item));
  }, [sortedFilteredSyncItems, selectedSyncItemIds, handleSync]);

  const handleBatchDeleteSyncItems = useCallback(async () => {
    try {
      await Promise.allSettled(selectedSyncItemIds.map(id => api.deleteSyncItem(id, false)));
      setSelectedSyncItemIds([]);
      await refreshDockSyncItems();
      onToast({ message: t('itemDeleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [selectedSyncItemIds, refreshDockSyncItems, onToast, t]);

  const handleBatchEditApply = useCallback(async (updates: Partial<{ frequency: string; priority: number; proxy: string }>) => {
    try {
      const patch: ItemPatch = {};
      if (updates.frequency !== undefined) patch.sync_frequency = updates.frequency;
      if (updates.priority !== undefined) patch.priority = updates.priority;
      if (updates.proxy !== undefined) patch.proxy = updates.proxy;
      await Promise.allSettled(selectedSyncItemIds.map(id => api.updateSyncItem(id, patch)));
      setShowBatchEdit(false);
      setSelectedSyncItemIds([]);
      await refreshDockSyncItems();
      onToast({ message: t('configChanged'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [selectedSyncItemIds, refreshDockSyncItems, onToast, t]);

  if (!dockId || !dock) {
    return (
      <Box sx={{ p: 3 }}>
        <Typography variant="h6">{t('dockNotFound')}</Typography>
        <Button onClick={() => navigate(-1)}>{t('backToRepositories')}</Button>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <Breadcrumbs sx={{ mb: 1 }}>
          <MuiLink component={RouterLink} to="/repositories" underline="hover" color="inherit">
            {t('breadcrumbDocks')}
          </MuiLink>
          {dock.group_name && (
            <Typography color="text.primary">{dock.group_name}</Typography>
          )}
          <Typography color="text.primary">{dock.name}</Typography>
        </Breadcrumbs>
        <PageHeader
          title={dock.name}
          subtitle={dock.root_path}
          actions={
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <IconButton onClick={() => navigate(-1)} aria-label={t('close')}>
                <ArrowBackIcon />
              </IconButton>
<IconButton onClick={() => refreshDockSyncItems()} aria-label={t('refreshNow')}>
                <RefreshIcon />
              </IconButton>
              {lastRefresh && (
                <Typography variant="caption" color="text.secondary">
                  {t('lastRefreshLabel')}: {lastRefresh.toLocaleTimeString()}
                </Typography>
              )}
              <Button size="small" variant="outlined" color="error" startIcon={<StopIcon />} onClick={handleStopAll} disabled={activeTaskIds.size === 0}>
                {t('stopAllTasks')}
              </Button>
              <Button size="small" variant="outlined" onClick={() => setShowBatchAddRepos(true)}>
                {t('batchAddRepos')}
              </Button>
              <Button size="small" variant="contained" startIcon={<AddOutlined />} onClick={() => setShowAddSyncItem(true)}>
                {t('addSyncItem')}
              </Button>
            </Box>
          }
        />
      </Box>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', px: 2, py: 1 }}>
        <Chip size="small" label={`${t('dockInfoNamingStrategy')}: ${dock.naming_strategy}`} />
        <Chip size="small" label={`${t('dockInfoStorageSize')}: ${formatSize(totalStorageSize)}`} />
        <Chip size="small" label={`${t('dockInfoRepoCount')}: ${sortedRepos.length}`} />
        <Chip size="small" label={`${t('dockInfoSyncItems')}: ${sortedFilteredSyncItems.length}`} />
        <Chip size="small" label={`${t('dockInfoScheduler')}: ${dock.scheduler_enabled ? t('schedulerRunning') : t('schedulerPaused')}`} />
      </Box>

      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', px: 2, py: 1.5, flexWrap: 'wrap' }}>
        <TextField
          size="small"
          placeholder={t('searchRepos')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          sx={{ flex: 1, minWidth: 200 }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
          aria-label={t('searchRepos')}
        />
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto', px: 2 }}>
        <Typography variant="overline" sx={{ color: 'text.disabled', display: 'block', mb: 1 }}>
          {t('navRepositories')} ({sortedRepos.length})
        </Typography>

        {loading ? (
          <Box>
            <Skeleton variant="rectangular" width="100%" height={48} sx={{ mb: 1 }} />
            <Skeleton variant="rectangular" width="100%" height={56} />
            <Skeleton variant="rectangular" width="100%" height={56} />
            <Skeleton variant="rectangular" width="100%" height={56} />
          </Box>
        ) : (
          <>
            {selectedRepoIds.length > 0 && (
              <BatchToolbar
                selectedCount={selectedRepoIds.length}
                itemType="repo"
                onClearSelection={() => setSelectedRepoIds([])}
                onSyncRepos={handleBatchSyncRepos}
                onPauseRepos={handleBatchPauseRepos}
                onResumeRepos={handleBatchResumeRepos}
                onRemoveFromDock={handleBatchRemoveFromDock}
                onDeleteRepos={handleBatchDeleteRepos}
              />
            )}
            <RepoTable
              repos={sizeRangeFilteredRepos}
              sortBy={sortBy}
              sortOrder={sortOrder}
              onSort={handleSort}
              onOpenDrawer={() => {}}
              onAction={handleAction}
              getHasActiveTasks={getHasActiveTasks}
              getIsPaused={getIsPaused}
              selectedRepoIds={selectedRepoIds}
              onSelectRepo={handleSelectRepo}
              onSelectAllRepos={handleSelectAllRepos}
              sizeRangeFilter={sizeRangeFilter}
              onSizeRangeChange={setSizeRangeFilter}
            />
          </>
        )}

        <Typography variant="overline" sx={{ color: 'text.disabled', display: 'block', mt: 3, mb: 1 }}>
          {t('syncItemsLabel')} ({sortedFilteredSyncItems.length})
        </Typography>

        {loading ? (
          <Box>
            <Skeleton variant="rectangular" width="100%" height={80} sx={{ mb: 1 }} />
            <Skeleton variant="rectangular" width="100%" height={80} sx={{ mb: 1 }} />
            <Skeleton variant="rectangular" width="100%" height={80} />
          </Box>
        ) : sortedFilteredSyncItems.length === 0 ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 4 }}>
            <Typography variant="body1">{t('noSyncItems')}</Typography>
            <Typography variant="body2" color="text.secondary">{t('noSyncItemsHint')}</Typography>
          </Box>
        ) : (
          <>
            {selectedSyncItemIds.length > 0 && (
              <BatchToolbar
                selectedCount={selectedSyncItemIds.length}
                itemType="syncItem"
                onClearSelection={() => setSelectedSyncItemIds([])}
                onSyncSyncItems={handleBatchSyncSyncItems}
                onPauseSyncItems={handleBatchPauseSyncItems}
                onResumeSyncItems={handleBatchResumeSyncItems}
                onDeleteSyncItems={handleBatchDeleteSyncItems}
              />
            )}
            {selectedSyncItemIds.length > 0 && (
              <Box sx={{ px: 1, pb: 1 }}>
                <Button size="small" variant="outlined" onClick={() => setShowBatchEdit(true)}>
                  {t('edit')}
                </Button>
              </Box>
            )}
            <Box sx={{ display: 'flex', gap: 1, pb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button
                size="small"
                variant="outlined"
                onClick={() => setSyncSortBy(syncSortBy === 'size' ? 'name' : 'size')}
              >
                {syncSortBy === 'size' ? t('sortBySize') : t('sortByName')}
              </Button>
              <Button
                size="small"
                variant="outlined"
                onClick={() => setSyncSortOrder(syncSortOrder === 'asc' ? 'desc' : 'asc')}
              >
                {syncSortOrder === 'asc' ? t('sortAsc') : t('sortDesc')}
              </Button>
              <Typography component="span" variant="caption" color="text.disabled">{t('sizeRange')}:</Typography>
              {SIZE_RANGES.map((range, idx) => (
                <Button
                  key={idx}
                  size="small"
                  variant={syncSizeRangeIndex === idx ? 'contained' : 'outlined'}
                  onClick={() => setSyncSizeRangeIndex(idx)}
                >
                  {idx === 0 ? t('allSizes') : range.label}
                </Button>
              ))}
            </Box>
            {sortedFilteredSyncItems.map(item => (
              <SyncItemRow
                key={item.id}
                item={item}
                isSelected={selectedSyncItemIds.includes(item.id)}
                isMoveMenuOpen={showMoveMenu === item.id}
                taskProgress={taskProgress.get(item.id)}
                docks={docks}
                targetDockId={targetDockId}
                moveMode={moveMode}
                moveMenuRef={moveMenuRef}
                expanded={expandedSyncItemId === item.id}
                moving={movingItemId === item.id}
                onSelect={handleSelectSyncItem}
                onSync={handleSync}
                onCancel={handleCancel}
                onEdit={handleEditSyncItem}
                onToggleMoveMenu={handleToggleMoveMenu}
                onSetTargetDockId={setTargetDockId}
                onSetMoveMode={setMoveMode}
                onMoveItem={handleMoveItem}
                onDelete={handleDeleteSyncItemClick}
                onToggleExpand={() => setExpandedSyncItemId(prev => prev === item.id ? null : item.id)}
              />
            ))}
          </>
        )}
      </Box>

      {showAddSyncItem && (
        <AddSyncItemModal
          repoId=""
          owner=""
          repo=""
          docks={docks}
          defaultDockId={dockId}
          onClose={() => setShowAddSyncItem(false)}
          onToast={onToast}
          onCreated={async () => {
            await refreshDockSyncItems();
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
            await refreshDockSyncItems();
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
      {showBatchAddRepos && (
        <BatchAddReposModal
          open={showBatchAddRepos}
          onClose={() => setShowBatchAddRepos(false)}
          dockId={dockId}
          onAdded={async () => {
            await refreshRepositories();
            await refreshDockSyncItems();
          }}
        />
      )}
      {batchDeleteRepos.length > 0 && (
        <BatchDeleteConfirmModal
          open={batchDeleteRepos.length > 0}
          onClose={() => setBatchDeleteRepos([])}
          repos={batchDeleteRepos}
          onConfirm={handleBatchDeleteReposConfirm}
        />
      )}
      {showBatchEdit && (
        <BatchEditPropertiesModal
          open={showBatchEdit}
          onClose={() => setShowBatchEdit(false)}
          syncItemIds={selectedSyncItemIds}
          onApply={handleBatchEditApply}
        />
      )}
    </Box>
  );
}
