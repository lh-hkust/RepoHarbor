import { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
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
  const [allSyncItems, setAllSyncItems] = useState<SyncItem[]>([]);
  const fetchIdRef = useRef(0);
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
    const fetchId = ++fetchIdRef.current;
    api.listSyncItems().then((data) => {
      if (fetchId === fetchIdRef.current) setAllSyncItems(data);
    }).catch(() => {});
  }, [repositories, syncItems]);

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
                        
                        if (execEvent.error) {
                          onToast({ message: `${t('syncFailed')}: ${execEvent.error}`, type: 'error' });
                        } else {
                          onToast({ message: t('syncCompleted'), type: 'success' });
                        }
                      }
                    }, () => {
                      eventSourceRefs.current.get(item.id)?.close();
                      eventSourceRefs.current.delete(item.id);
                      setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                      onToast({ message: t('syncFailed'), type: 'error' });
                    });
                    eventSourceRefs.current.set(item.id, execEs);
                  }).catch(() => {
                    onToast({ message: t('syncFailed'), type: 'error' });
                  });
                } else {
                  refreshRepositories();
                  
                  if (event.error) {
                    onToast({ message: `${t('syncFailed')}: ${event.error}`, type: 'error' });
                  } else {
                    onToast({ message: t('syncCompleted'), type: 'success' });
                  }
                }
              }
            }, () => {
              eventSourceRefs.current.get(item.id)?.close();
              eventSourceRefs.current.delete(item.id);
              setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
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
        eventSourceRefs.current.get(item.id)?.close();
        eventSourceRefs.current.delete(item.id);
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });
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
        for (let i = 0; i < 5; i++) {
          await new Promise(r => setTimeout(r, 500));
          await refreshSyncItems(selectedRepo);
        }
      }
      
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  };

  const getStateBadge = (item: SyncItem) => {
    switch (item.current_state) {
      case 'queued': return <span className="badge badge-queued">{t('statusPending')}</span>;
      case 'syncing': {
        const progress = taskProgress.get(item.id);
        if (progress?.type === 'phase_change') {
          return <span className="badge badge-syncing">{progress.phase} {progress.current}/{progress.total}</span>;
        }
        return <span className="badge badge-syncing">{t('syncing')}</span>;
      }
      case 'error': return <span className="badge badge-danger">{t('statusFailed')}</span>;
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
        eventSourceRefs.current.get(itemId)?.close();
        eventSourceRefs.current.delete(itemId);
        setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        onToast({ message: t('syncFailed'), type: 'error' });
        refreshAll();
      });
      eventSourceRefs.current.set(itemId || '', es);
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
    if (repo?.has_active_tasks !== undefined) return repo.has_active_tasks;
    const repoItemIds = new Set(allSyncItems.filter(i => i.repo_id === repoId).map(i => i.id));
    for (const itemId of activeTaskIds.keys()) {
      if (repoItemIds.has(itemId)) return true;
    }
    return false;
  };

  const getIsPaused = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    if (repo?.all_paused !== undefined) return repo.all_paused;
    const repoItems = allSyncItems.filter(i => i.repo_id === repoId);
    return repoItems.length > 0 && repoItems.every(i => i.paused);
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
      <div className="main-body" style={{ padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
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
            <div className="drawer-backdrop" onClick={handleCloseDrawer} />
            <div className="drawer-overlay">
              <div className="drawer">
                <div className="drawer-header">
                  <div className="flex-col" style={{ gap: '2px' }}>
                    <span style={{ fontWeight: 600 }}>{selectedRepoObj.repo}</span>
                    <InteractiveUrl url={selectedRepoObj.url} />
                  </div>
                  <div className="flex-row gap-2">
                    <button className="btn btn-sm" onClick={() => setShowAddSyncItem(true)}>+ {t('addSyncItem')}</button>
                    <button className="btn btn-sm btn-ghost" onClick={handleCloseDrawer}>✕</button>
                  </div>
                </div>

                <div className="drawer-body">
                  <div className="drawer-section">
                    <div className="drawer-section-title">{t('basicInfo')}</div>
                    <div className="drawer-info-grid">
                      <div className="drawer-info-row">
                        <span className="drawer-info-label">{t('platform')}</span>
                        <span className={`badge badge-platform platform-${selectedRepoObj.platform}`}>{selectedRepoObj.platform}</span>
                      </div>
                      <div className="drawer-info-row">
                        <span className="drawer-info-label">Owner</span>
                        <span>{selectedRepoObj.owner}</span>
                      </div>
                      <div className="drawer-info-row">
                        <span className="drawer-info-label">{t('syncItemsLabel')}</span>
                        <span>{syncItems.length}</span>
                      </div>
                      <div className="drawer-info-row">
                        <span className="drawer-info-label">{t('totalSize')}</span>
                        <span>{formatSize(selectedRepoObj.total_size)}</span>
                      </div>
                    </div>
                    {selectedRepoObj.dock_names && selectedRepoObj.dock_names.length > 0 && (
                      <div className="drawer-info-row">
                        <span className="drawer-info-label">{t('docks')}</span>
                        <span>{selectedRepoObj.dock_names.join(', ')}</span>
                      </div>
                    )}
                  </div>

                  {syncItems.length === 0 ? (
                    <div className="empty-state">
                      <div className="empty-state-title">{t('noSyncItems')}</div>
                      <div className="empty-state-hint">{t('noSyncItemsHint')}</div>
                    </div>
                  ) : (
                    <>
                    <div className="flex-row gap-2" style={{ padding: '0 var(--space-3) var(--space-2)', flexWrap: 'wrap', alignItems: 'center' }}>
                      <button
                        className="btn btn-sm"
                        onClick={() => setSyncSortBy(syncSortBy === 'size' ? 'name' : 'size')}
                      >
                        {syncSortBy === 'size' ? t('sortBySize') : t('sortByName')}
                      </button>
                      <button
                        className="btn btn-sm"
                        onClick={() => setSyncSortOrder(syncSortOrder === 'asc' ? 'desc' : 'asc')}
                      >
                        {syncSortOrder === 'asc' ? t('sortAsc') : t('sortDesc')}
                      </button>
                      <span className="text-tertiary text-xs">{t('sizeRange')}:</span>
                      {SIZE_RANGES.map((range, idx) => (
                        <button
                          key={idx}
                          className={`btn btn-sm ${syncSizeRangeIndex === idx ? 'btn-primary' : ''}`}
                          onClick={() => setSyncSizeRangeIndex(idx)}
                        >
                          {idx === 0 ? t('allSizes') : range.label}
                        </button>
                      ))}
                    </div>
                    {filteredItems.map(item => (
                      <div key={item.id} className={`sync-item-card ${selectedSyncItem === item.id ? 'selected' : ''}`} onClick={() => setSelectedSyncItem(item.id)}>
                        <div className="sync-item-header">
                          <div className="flex-row gap-2">
                            <span className={`badge ${item.item_type === 'release' ? 'badge-warning' : 'badge-accent'}`}>
                              {item.item_type === 'release' ? t('releases') : t('source')}
                            </span>
                            {item.item_type === 'source' && <span className="text-sm text-mono">{item.branch}</span>}
                          </div>
                          <div className="flex-row gap-1">
                            <button className="btn btn-primary btn-sm" disabled={item.current_state === 'syncing' || item.current_state === 'queued'} onClick={e => { e.stopPropagation(); handleSync(item); }}>
                              {item.current_state === 'syncing' || item.current_state === 'queued' ? t('syncing') : t('syncNow')}
                            </button>
                            {(item.current_state === 'syncing' || item.current_state === 'queued') && (
                              <button className="btn btn-sm btn-ghost" onClick={e => { e.stopPropagation(); handleCancel(item.id); }}>
                                {t('cancel')}
                              </button>
                            )}
                            <button className="btn btn-sm" onClick={e => { e.stopPropagation(); setEditSyncItem(item); }}>
                              {t('edit')}
                            </button>
                            <button className="btn btn-sm" onClick={e => { e.stopPropagation(); setShowMoveMenu(showMoveMenu === item.id ? null : item.id); setTargetDockId(''); setMoveMode('item-only'); }}>
                              {t('moveToDock')}
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={e => { e.stopPropagation(); setDeleteItemId(item.id); }}>
                              {t('delete')}
                            </button>
                          </div>
                        </div>
                        <div className="sync-item-meta">
                          <span className="flex-row gap-1">
                            <span className={`status-dot ${item.last_status === 'success' ? 'success' : item.last_status === 'failed' ? 'failed' : 'never'}`} />
                            {item.last_status || t('notSynced')}
                          </span>
                          {getStateBadge(item)}
                          <span>{formatSize(item.storage_size)}</span>
                          {item.source_path && <InteractivePath path={item.source_path} />}
                          {item.local_path_override && <InteractivePath path={item.local_path_override} />}
                          {item.last_synced_at && <span>{t('lastSynced')}: {new Date(item.last_synced_at).toLocaleString()}</span>}
                          {item.mirror && <span className="badge badge-neutral">{t('mirror')}</span>}
                          {item.dirty && <span className="badge badge-warning">{t('dirtyBadge')}</span>}
                        </div>
                        {showMoveMenu === item.id && (
                          <div className="move-menu" ref={moveMenuRef} onClick={e => e.stopPropagation()}>
                            <div className="move-options">
                              <label className="move-option">
                                <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'item-only'} onChange={() => setMoveMode('item-only')} />
                                <span>{t('moveItemOnly')}</span>
                              </label>
                              <span className="move-option-hint">{t('moveItemOnlyHint')}</span>
                              <label className="move-option">
                                <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'with-files'} onChange={() => setMoveMode('with-files')} />
                                <span>{t('moveWithFiles')}</span>
                              </label>
                              <span className="move-option-hint">{t('moveWithFilesHint')}</span>
                            </div>
                            <div className="flex-row gap-2">
                              <select className="select" value={targetDockId} onChange={e => setTargetDockId(e.target.value)}>
                                <option value="">{t('selectTargetDock')}</option>
                                {docks.filter(d => d.id !== item.dock_id).map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                              </select>
                              <button className="btn btn-primary btn-sm" disabled={!targetDockId} onClick={() => handleMoveItem(item.id)}>{t('move')}</button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                    </>
                  )}

                  {selectedSyncItem && syncTasks.length > 0 && (
                    <div className="mt-4" style={{ padding: '0 var(--space-4)' }}>
                      <div style={{ fontSize: 'var(--font-size-xs)', fontWeight: 600, color: 'var(--text-tertiary)', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: 'var(--space-2)' }}>
                        {t('taskHistory')}
                      </div>
                      {syncTasks.map(task => (
                        <div key={task.id} className="flex-row gap-2" style={{ fontSize: 'var(--font-size-xs)', padding: '4px 0' }}>
                          <span className={`status-dot ${task.status === 'success' ? 'success' : task.status === 'failed' ? 'failed' : 'pending'}`} />
                          <span className="text-tertiary">{new Date(task.started_at).toLocaleString()}</span>
                          {task.files_added > 0 && <span className="task-stat task-stat-add">+{task.files_added}</span>}
                          {task.files_modified > 0 && <span className="task-stat task-stat-mod">~{task.files_modified}</span>}
                          {task.files_deleted > 0 && <span className="task-stat task-stat-del">-{task.files_deleted}</span>}
                          {task.error_message && <span className="text-tertiary" style={{ maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{task.error_message}</span>}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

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
        <div className="modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) { setChecksumMismatches(null); setPendingMismatchItemId(null); } }}>
          <div className="modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '640px' }}>
            <h3 className="modal-title">{t('checksumMismatch')}</h3>
            <p className="text-secondary text-sm" style={{ marginBottom: 'var(--space-3)' }}>{t('checksumMismatchWarning')}</p>
            <div style={{ maxHeight: '300px', overflowY: 'auto', marginBottom: 'var(--space-3)' }}>
              <table className="repo-table" style={{ width: '100%' }}>
                <thead>
                  <tr>
                    <th>{t('source')}</th>
                    <th>{t('oldChecksum')}</th>
                    <th>{t('newChecksum')}</th>
                  </tr>
                </thead>
                <tbody>
                  {checksumMismatches.map((m) => (
                    <tr key={m.path}>
                      <td style={{ wordBreak: 'break-all' }}>{m.path}</td>
                      <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 'var(--font-size-xs)' }}>{m.old_checksum}</td>
                      <td style={{ fontFamily: 'var(--font-mono, monospace)', fontSize: 'var(--font-size-xs)' }}>{m.new_checksum}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex-col" style={{ gap: 'var(--space-2)', marginBottom: 'var(--space-3)' }}>
              <button className="btn btn-primary" onClick={() => handleChecksumAction('overwrite')}>
                {t('overwriteFiles')} — <span className="text-secondary text-xs">{t('overwriteFilesHint')}</span>
              </button>
              <button className="btn" onClick={() => handleChecksumAction('keep_existing')}>
                {t('keepExisting')} — <span className="text-secondary text-xs">{t('keepExistingHint')}</span>
              </button>
              <button className="btn" onClick={() => handleChecksumAction('skip_mismatched')}>
                {t('skipMismatched')} — <span className="text-secondary text-xs">{t('skipMismatchedHint')}</span>
              </button>
            </div>
            <div className="form-actions">
              <button className="btn" onClick={() => { setChecksumMismatches(null); setPendingMismatchItemId(null); }}>{t('cancel')}</button>
            </div>
          </div>
        </div>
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