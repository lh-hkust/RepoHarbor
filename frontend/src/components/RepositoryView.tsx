import { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Typography, Button, IconButton, Chip, Select, MenuItem, Dialog, DialogTitle, DialogContent, TableContainer, Table, TableHead, TableBody, TableRow, TableCell } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview, RepositoryListItem } from '../domain';
import { RepositoryModal } from './RepositoryModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { RepoToolbar } from './RepoToolbar';
import { RepoTable } from './RepoTable';
import { RepoDeleteModal } from './RepoDeleteModal';
import { InteractiveUrl } from './InteractiveUrl';
import { InteractivePath } from './InteractivePath';
import { formatSize, SIZE_RANGES } from '../utils/format';

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, repositories, syncItems, syncTasks, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, refreshRepositories, updateSyncItemState, docks } = useConfig();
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
  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const [checksumMismatches, setChecksumMismatches] = useState<ChecksumMismatch[] | null>(null);
  const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
  const [releasePreview, setReleasePreview] = useState<ReleaseSyncPreview | null>(null);
  const [releasePreviewId, setReleasePreviewId] = useState<string | null>(null);
  const [releasePreviewItemId, setReleasePreviewItemId] = useState<string | null>(null);
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);
  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);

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
    if (!selectedRepo) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedRepo(null);
        setSelectedSyncItem(null);
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [selectedRepo, setSelectedRepo, setSelectedSyncItem]);

  useEffect(() => {
    return () => {
      eventSourceRefs.current.forEach(es => es.close());
    };
  }, []);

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

            const es = api.subscribeTaskEvents(result.task_id, (event) => {
              if (event.type === 'phase_change') {
                setTaskProgress(prev => { const m = new Map(prev); m.set(item.id, event); return m; });
              } else if (event.type === 'task_completed') {
                eventSourceRefs.current.get(item.id)?.close();
                eventSourceRefs.current.delete(item.id);
                setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });

                if (event.preview_id) {
                  api.execute(event.preview_id).then(execResult => {
                    setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; });
                    const execEs = api.subscribeTaskEvents(execResult.task_id, (execEvent) => {
                      if (execEvent.type === 'task_completed') {
                        eventSourceRefs.current.get(item.id)?.close();
                        eventSourceRefs.current.delete(item.id);
                        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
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
                      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                      updateSyncItemState(item.id, 'idle');
                      onToast({ message: t('syncFailed'), type: 'error' });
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
              setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
              updateSyncItemState(item.id, 'idle');
              onToast({ message: t('syncFailed'), type: 'error' });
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
            onToast({ message: 'No active tasks', type: 'error' });
            return;
          }

          await Promise.all(tasksToCancel.map(({ itemId, taskId }) =>
            api.cancelTask(taskId).then(() => {
              eventSourceRefs.current.get(itemId)?.close();
              eventSourceRefs.current.delete(itemId);
              setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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

  const sortedFilteredSyncItems = useMemo(() => {
    const range = SIZE_RANGES[syncSizeRangeIndex];
    let result = syncItems.filter(item => {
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
  }, [syncItems, syncSortBy, syncSortOrder, syncSizeRangeIndex]);

  const filteredItems = filter === 'failed'
    ? sortedFilteredSyncItems.filter(item => item.last_status === 'failed')
    : sortedFilteredSyncItems;

  const handleSync = async (item: SyncItem) => {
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
          setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });
          onCompleted(event);
        }
      }, () => {
        if (!eventSourceRefs.current.has(item.id)) return;
        eventSourceRefs.current.get(item.id)?.close();
        eventSourceRefs.current.delete(item.id);
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });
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
        setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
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
  };

  const handleCancel = async (itemId: string) => {
    const taskId = activeTaskIds.get(itemId);
    if (!taskId) return;
    try {
      await api.cancelTask(taskId);
      eventSourceRefs.current.get(itemId)?.close();
      eventSourceRefs.current.delete(itemId);
      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
      updateSyncItemState(itemId, 'idle');
      if (selectedRepo) {
        await refreshSyncItems(selectedRepo);
      }
      
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const getStateBadge = (item: SyncItem) => {
    switch (item.current_state) {
      case 'queued': return <Chip size="small" color="warning" label={t('statusPending')} />;
      case 'syncing': {
        const progress = taskProgress.get(item.id);
        if (progress?.type === 'phase_change') {
          return <Chip size="small" color="info" label={`${progress.phase} ${progress.current}/${progress.total}`} />;
        }
        return <Chip size="small" color="info" label={t('syncing')} />;
      }
      case 'error': return <Chip size="small" color="error" label={t('statusFailed')} />;
      default: return null;
    }
  };

  const handleDeleteSyncItem = async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    try {
      await api.deleteSyncItem(deleteItemId, deleteFiles);
      setDeleteItemId(null);
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      
      onToast({ message: t('syncCompleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setDeleteItemId(null);
    }
  };

  const handleMoveItem = async (itemId: string) => {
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
  };

  const handleCloseDrawer = () => {
    setSelectedRepo(null);
    setSelectedSyncItem(null);
  };

  const handleChecksumAction = async (action: ChecksumAction) => {
    if (!pendingMismatchItemId) return;
    const itemId = pendingMismatchItemId;
    setChecksumMismatches(null);
    setPendingMismatchItemId(null);
    try {
      const result = await api.syncReleases(itemId, action);
      updateSyncItemState(itemId, 'syncing');
      setActiveTaskIds(prev => { const m = new Map(prev); m.set(itemId, result.task_id); return m; });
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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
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
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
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

        {selectedRepoObj && (
          <>
            <Box onClick={handleCloseDrawer} sx={{ position: 'fixed', inset: 0, bgcolor: 'rgba(0,0,0,0.5)', zIndex: 1200 }} />
            <Box sx={{ position: 'fixed', top: 0, right: 0, bottom: 0, width: { xs: '100%', sm: 480 }, bgcolor: 'background.paper', boxShadow: 3, display: 'flex', flexDirection: 'column', zIndex: 1200 }} role="dialog" aria-modal="true" aria-label={selectedRepoObj.repo}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', p: 2, borderBottom: 1, borderColor: 'divider' }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <Typography sx={{ fontWeight: 600 }}>{selectedRepoObj.repo}</Typography>
                  <InteractiveUrl url={selectedRepoObj.url} />
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Button size="small" variant="outlined" onClick={() => setShowAddSyncItem(true)}>+ {t('addSyncItem')}</Button>
                  <IconButton size="small" onClick={handleCloseDrawer} aria-label={t('close')}><CloseIcon /></IconButton>
                </Box>
              </Box>

              <Box sx={{ flex: 1, overflowY: 'auto', p: 2 }}>
                <Box sx={{ mb: 2 }}>
                  <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('basicInfo')}</Typography>
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('platform')}</Typography>
                      <Chip size="small" label={selectedRepoObj.platform} variant="outlined" />
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">Owner</Typography>
                      <Typography variant="body2">{selectedRepoObj.owner}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('syncItemsLabel')}</Typography>
                      <Typography variant="body2">{syncItems.length}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary">{t('totalSize')}</Typography>
                      <Typography variant="body2">{formatSize(selectedRepoObj.total_size)}</Typography>
                    </Box>
                    {selectedRepoObj.dock_names && selectedRepoObj.dock_names.length > 0 && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary">{t('docks')}</Typography>
                        <Typography variant="body2">{selectedRepoObj.dock_names.join(', ')}</Typography>
                      </Box>
                    )}
                  </Box>
                </Box>

                {syncItems.length === 0 ? (
                  <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1, py: 4 }}>
                    <Typography variant="body1">{t('noSyncItems')}</Typography>
                    <Typography variant="body2" color="text.secondary">{t('noSyncItemsHint')}</Typography>
                  </Box>
                ) : (
                  <>
                  <Box sx={{ display: 'flex', gap: 1, px: 2, pb: 1, flexWrap: 'wrap', alignItems: 'center' }}>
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
                  {filteredItems.map(item => (
                    <Box key={item.id} sx={{ p: 1.5, borderRadius: 1, border: 1, borderColor: 'divider', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, ...(selectedSyncItem === item.id ? { bgcolor: 'action.selected' } : {}) }} onClick={() => setSelectedSyncItem(item.id)}>
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                          <Chip size="small" color={item.item_type === 'release' ? 'warning' : 'primary'} label={item.item_type === 'release' ? t('releases') : t('source')} />
                          {item.item_type === 'source' && <Typography component="span" variant="body2" sx={{ fontFamily: 'monospace' }}>{item.branch}</Typography>}
                        </Box>
                        <Box sx={{ display: 'flex', gap: 0.5 }}>
                          <Button size="small" variant="contained" disabled={item.current_state === 'syncing' || item.current_state === 'queued'} onClick={e => { e.stopPropagation(); handleSync(item); }}>
                            {item.current_state === 'syncing' || item.current_state === 'queued' ? t('syncing') : t('syncNow')}
                          </Button>
                          {(item.current_state === 'syncing' || item.current_state === 'queued') && (
                            <Button size="small" onClick={e => { e.stopPropagation(); handleCancel(item.id); }}>
                              {t('cancel')}
                            </Button>
                          )}
                          <Button size="small" variant="outlined" onClick={e => { e.stopPropagation(); setEditSyncItem(item); }}>
                            {t('edit')}
                          </Button>
                          <Button size="small" variant="outlined" onClick={e => { e.stopPropagation(); setShowMoveMenu(showMoveMenu === item.id ? null : item.id); setTargetDockId(''); setMoveMode('item-only'); }}>
                            {t('moveToDock')}
                          </Button>
                          <Button size="small" variant="contained" color="error" onClick={e => { e.stopPropagation(); setDeleteItemId(item.id); }}>
                            {t('delete')}
                          </Button>
                        </Box>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                        <Box component="span" sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                          <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: item.last_status === 'success' ? 'success.main' : item.last_status === 'failed' ? 'error.main' : 'text.disabled' }} />
                          <Typography component="span" variant="body2">{item.last_status || t('notSynced')}</Typography>
                        </Box>
                        {getStateBadge(item)}
                        <Typography component="span" variant="body2">{formatSize(item.storage_size)}</Typography>
                        {item.source_path && <InteractivePath path={item.source_path} />}
                        {item.local_path_override && <InteractivePath path={item.local_path_override} />}
                        {item.last_synced_at && <Typography component="span" variant="body2">{t('lastSynced')}: {new Date(item.last_synced_at).toLocaleString()}</Typography>}
                        {item.mirror && <Chip size="small" label={t('mirror')} />}
                        {item.dirty && <Chip size="small" color="warning" label={t('dirtyBadge')} />}
                      </Box>
                      {showMoveMenu === item.id && (
                        <Box sx={{ mt: 1, p: 1.5, borderRadius: 1, bgcolor: 'background.default', border: 1, borderColor: 'divider' }} ref={moveMenuRef} onClick={e => e.stopPropagation()}>
                          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 1 }}>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                              <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'item-only'} onChange={() => setMoveMode('item-only')} />
                              <Typography variant="body2">{t('moveItemOnly')}</Typography>
                            </Box>
                            <Typography variant="caption" color="text.secondary">{t('moveItemOnlyHint')}</Typography>
                            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                              <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'with-files'} onChange={() => setMoveMode('with-files')} />
                              <Typography variant="body2">{t('moveWithFiles')}</Typography>
                            </Box>
                            <Typography variant="caption" color="text.secondary">{t('moveWithFilesHint')}</Typography>
                          </Box>
                          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                            <Select size="small" value={targetDockId} onChange={e => setTargetDockId(e.target.value)}>
                              <MenuItem value="">{t('selectTargetDock')}</MenuItem>
                              {docks.filter(d => d.id !== item.dock_id).map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
                            </Select>
                            <Button size="small" variant="contained" disabled={!targetDockId} onClick={() => handleMoveItem(item.id)}>{t('move')}</Button>
                          </Box>
                        </Box>
                      )}
                    </Box>
                  ))}
                  </>
                )}

                {selectedSyncItem && syncTasks.length > 0 && (
                  <Box sx={{ mt: 2, px: 2 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.disabled', textTransform: 'uppercase', letterSpacing: '0.04em', mb: 0.5, display: 'block' }}>
                      {t('taskHistory')}
                    </Typography>
                    {syncTasks.map(task => (
                      <Box key={task.id} sx={{ display: 'flex', gap: 1, alignItems: 'center', py: '4px' }}>
                        <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: task.status === 'success' ? 'success.main' : task.status === 'failed' ? 'error.main' : 'text.disabled' }} />
                        <Typography component="span" variant="caption" color="text.disabled">{new Date(task.started_at).toLocaleString()}</Typography>
                        {task.files_added > 0 && <Typography component="span" variant="caption" color="success.main">+{task.files_added}</Typography>}
                        {task.files_modified > 0 && <Typography component="span" variant="caption" color="warning.main">~{task.files_modified}</Typography>}
                        {task.files_deleted > 0 && <Typography component="span" variant="caption" color="error.main">-{task.files_deleted}</Typography>}
                        {task.error_message && <Typography component="span" variant="caption" color="text.disabled" sx={{ maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.error_message}</Typography>}
                      </Box>
                    ))}
                  </Box>
                )}
              </Box>
            </Box>
          </>
        )}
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
            onToast({ message: 'Deleted', type: 'success' });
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
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{m.old_checksum}</TableCell>
                      <TableCell sx={{ fontFamily: 'monospace', fontSize: '0.75rem' }}>{m.new_checksum}</TableCell>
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