import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { Box, Typography, Button, TextField, InputAdornment, IconButton } from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { PageHeader } from './shared';
import { RepoTable } from './RepoTable';
import { SyncItemRow } from './SyncItemRow';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { SIZE_RANGES } from '../utils/format';
import type { SyncItem, TaskEvent, RepositoryListItem } from '../domain';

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
  const [selectedSyncItem, setSelectedSyncItem] = useState<string | null>(null);
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);

  const dock = docks.find(d => d.id === dockId);

  const refreshDockSyncItems = useCallback(async () => {
    if (!dockId) return;
    const items = await api.listSyncItems({ dock_id: dockId });
    setDockSyncItems(items);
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
              if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); }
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
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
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
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          await Promise.all(items.map(i => api.updateSyncItem(i.id, { paused: false })));
          await refreshRepositories();
          onToast({ message: t('resumeSchedule'), type: 'success' });
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'delete':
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
  }, [refreshDockSyncItems, updateSyncItemState, onToast, t]);

  const handleCancel = useCallback(async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.close();
      eventSourceRefs.current.delete(itemId);
      const iv = pollIntervalRef.current.get(itemId);
      if (iv) { clearInterval(iv); pollIntervalRef.current.delete(itemId); }
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      unregisterActiveTask(itemId);
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      updateSyncItemState(itemId, 'idle');
      await refreshDockSyncItems();
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [activeTaskIds, refreshDockSyncItems, updateSyncItemState, onToast, t]);

  const handleDeleteSyncItem = async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    try {
      await api.deleteSyncItem(deleteItemId, deleteFiles);
      setDeleteItemId(null);
      await refreshDockSyncItems();
      onToast({ message: t('syncCompleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setDeleteItemId(null);
    }
  };

  const handleMoveItem = useCallback(async (itemId: string) => {
    if (!targetDockId) return;
    try {
      await api.moveSyncItem(itemId, targetDockId, moveMode === 'with-files');
      await refreshDockSyncItems();
      onToast({ message: t('moveSuccess'), type: 'success' });
      setShowMoveMenu(null);
      setTargetDockId('');
    } catch (e) {
      onToast({ message: `${t('moveFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [targetDockId, moveMode, refreshDockSyncItems, onToast, t]);

  const handleToggleMoveMenu = useCallback((itemId: string) => {
    setShowMoveMenu(prev => prev === itemId ? null : itemId);
    setTargetDockId('');
    setMoveMode('item-only');
  }, []);

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItem(id);
  }, []);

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

  if (!dockId || !dock) {
    return (
      <Box sx={{ p: 3 }}>
        <Typography variant="h6">{t('dockNotFound')}</Typography>
        <Button onClick={() => navigate('/repositories')}>{t('backToRepositories')}</Button>
      </Box>
    );
  }

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'hidden' }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <PageHeader
          title={dock.name}
          subtitle={dock.root_path}
          actions={
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <IconButton onClick={() => navigate('/repositories')} aria-label={t('close')}>
                <ArrowBackIcon />
              </IconButton>
              <Button size="small" variant="contained" startIcon={<AddOutlined />} onClick={() => setShowAddSyncItem(true)}>
                {t('addSyncItem')}
              </Button>
            </Box>
          }
        />
      </Box>

      <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', px: 2, py: 1.5, flexWrap: 'wrap' }}>
        <TextField
          size="small"
          placeholder={t('searchRepos')}
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          sx={{ flex: 1, minWidth: 200 }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchIcon /></InputAdornment> } }}
        />
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto', px: 2 }}>
        <Typography variant="overline" sx={{ color: 'text.disabled', display: 'block', mb: 1 }}>
          {t('navRepositories')} ({sortedRepos.length})
        </Typography>
        <RepoTable
          repos={sortedRepos}
          sortBy={sortBy}
          sortOrder={sortOrder}
          onSort={handleSort}
          onOpenDrawer={() => {}}
          onAction={handleAction}
          getHasActiveTasks={getHasActiveTasks}
          getIsPaused={getIsPaused}
        />

        <Typography variant="overline" sx={{ color: 'text.disabled', display: 'block', mt: 3, mb: 1 }}>
          {t('syncItemsLabel')} ({sortedFilteredSyncItems.length})
        </Typography>

        {sortedFilteredSyncItems.length === 0 ? (
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 4 }}>
            <Typography variant="body1">{t('noSyncItems')}</Typography>
            <Typography variant="body2" color="text.secondary">{t('noSyncItemsHint')}</Typography>
          </Box>
        ) : (
          <>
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
                isSelected={selectedSyncItem === item.id}
                isMoveMenuOpen={showMoveMenu === item.id}
                taskProgress={taskProgress.get(item.id)}
                docks={docks}
                targetDockId={targetDockId}
                moveMode={moveMode}
                moveMenuRef={moveMenuRef}
                onSelect={handleSelectSyncItem}
                onSync={handleSync}
                onCancel={handleCancel}
                onEdit={handleEditSyncItem}
                onToggleMoveMenu={handleToggleMoveMenu}
                onSetTargetDockId={setTargetDockId}
                onSetMoveMode={setMoveMode}
                onMoveItem={handleMoveItem}
                onDelete={handleDeleteSyncItemClick}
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
    </Box>
  );
}
