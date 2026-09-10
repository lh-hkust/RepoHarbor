import { useState, useMemo, useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, DockListItem, TaskEvent, ChecksumMismatch, ChecksumAction, ReleaseSyncPreview } from '../domain';
import { RepositoryModal } from './RepositoryModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { InteractiveUrl } from './InteractiveUrl';
import { InteractivePath } from './InteractivePath';
import { formatSize, SIZE_RANGES } from '../utils/format';

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, repositories, syncItems, syncTasks, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, updateSyncItemState, docks } = useConfig();
  const [search, setSearch] = useState('');
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [taskProgress, setTaskProgress] = useState<Map<string, TaskEvent>>(new Map());
  const [activeTaskIds, setActiveTaskIds] = useState<Map<string, string>>(new Map());
  const eventSourceRefs = useRef<Map<string, EventSource>>(new Map());
  const [allSyncItems, setAllSyncItems] = useState<SyncItem[]>([]);
  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const [draggingRepoId, setDraggingRepoId] = useState<string | null>(null);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);
  const [checksumMismatches, setChecksumMismatches] = useState<ChecksumMismatch[] | null>(null);
  const [pendingMismatchItemId, setPendingMismatchItemId] = useState<string | null>(null);
  const [releasePreview, setReleasePreview] = useState<ReleaseSyncPreview | null>(null);
  const [releasePreviewId, setReleasePreviewId] = useState<string | null>(null);
  const [releasePreviewItemId, setReleasePreviewItemId] = useState<string | null>(null);
  const [repoSortBy, setRepoSortBy] = useState<'size' | 'name'>('size');
  const [repoSortOrder, setRepoSortOrder] = useState<'asc' | 'desc'>('desc');
  const [repoSizeRangeIndex, setRepoSizeRangeIndex] = useState(0);
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);

  const [searchParams] = useSearchParams();
  const filter = searchParams.get('filter');

  useEffect(() => {
    api.listSyncItems().then(setAllSyncItems).catch(() => {});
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

  const dockMap = useMemo(() => {
    const m = new Map<string, DockListItem>();
    docks.forEach(d => m.set(d.id, d));
    return m;
  }, [docks]);

  const repoDockNames = useMemo(() => {
    const m = new Map<string, string[]>();
    for (const si of allSyncItems) {
      const names = m.get(si.repo_id) || [];
      const dockName = dockMap.get(si.dock_id)?.name;
      if (dockName && !names.includes(dockName)) names.push(dockName);
      m.set(si.repo_id, names);
    }
    return m;
  }, [allSyncItems, dockMap]);

  const repoAggregatedStatus = useMemo(() => {
    const m = new Map<string, { status: string; label: string }>();
    for (const si of allSyncItems) {
      const existing = m.get(si.repo_id);
      const siStatus = si.last_status || 'never';
      if (!existing) {
        m.set(si.repo_id, { status: siStatus, label: siStatus });
      } else {
        if (existing.status === 'success' && siStatus === 'success') {
          m.set(si.repo_id, { status: 'success', label: 'synced' });
        } else if (existing.status === 'failed' || siStatus === 'failed') {
          m.set(si.repo_id, { status: 'failed', label: 'partial' });
        } else if (siStatus === 'never' && existing.status === 'never') {
          m.set(si.repo_id, { status: 'never', label: 'never' });
        } else {
          m.set(si.repo_id, { status: siStatus, label: 'partial' });
        }
      }
    }
    return m;
  }, [allSyncItems]);

  const getStatusLabel = (repoId: string) => {
    const agg = repoAggregatedStatus.get(repoId);
    if (!agg) return { dot: 'never', label: t('statusNotSynced') };
    if (agg.label === 'synced') return { dot: 'success', label: t('statusSynced') };
    if (agg.label === 'partial') return { dot: 'pending', label: t('statusPartial') };
    if (agg.label === 'failed') return { dot: 'failed', label: t('statusFailed') };
    return { dot: 'never', label: t('statusNotSynced') };
  };

  const filteredRepos = useMemo(() => {
    if (!search) return repositories;
    const q = search.toLowerCase();
    return repositories.filter(r =>
      r.repo.toLowerCase().includes(q) ||
      r.owner.toLowerCase().includes(q) ||
      r.url.toLowerCase().includes(q)
    );
  }, [repositories, search]);

  const selectedRepoObj = repositories.find(r => r.id === selectedRepo);

  const sortedFilteredRepos = useMemo(() => {
    const range = SIZE_RANGES[repoSizeRangeIndex];
    let result = filteredRepos.filter(r => {
      if (range.min !== undefined && r.total_size < range.min) return false;
      if (range.max !== undefined && r.total_size >= range.max) return false;
      return true;
    });
    result = [...result].sort((a, b) => {
      let cmp: number;
      if (repoSortBy === 'size') {
        cmp = a.total_size - b.total_size;
      } else {
        cmp = a.repo.localeCompare(b.repo);
      }
      return repoSortOrder === 'asc' ? cmp : -cmp;
    });
    return result;
  }, [filteredRepos, repoSortBy, repoSortOrder, repoSizeRangeIndex]);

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
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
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

  const [deleteItemId, setDeleteItemId] = useState<string | null>(null);

  const handleDeleteSyncItem = async (deleteFiles: boolean) => {
    if (!deleteItemId) return;
    try {
      await api.deleteSyncItem(deleteItemId, deleteFiles);
      setDeleteItemId(null);
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
        api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
        api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
    }
  };

  const handleReleasePreviewCancel = () => {
    setReleasePreview(null);
    setReleasePreviewId(null);
    if (selectedRepo) refreshSyncItems(selectedRepo);
    api.listSyncItems().then(setAllSyncItems).catch(() => {});
  };

  const handleDragStart = (e: React.DragEvent, repoId: string) => {
    setDraggingRepoId(repoId);
    e.dataTransfer.setData('text/repo-id', repoId);
    e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragEnd = () => {
    setDraggingRepoId(null);
  };

  return (
    <>
      <div className="main-header">
        <div className="search-bar">
          <svg className="search-icon" width="14" height="14" viewBox="0 0 16 16" fill="currentColor">
            <path d="M11.5 7a4.5 4.5 0 10-9 0 4.5 4.5 0 009 0zm-.82 4.74a6 6 0 111.06-1.06l3.04 3.04a.75.75 0 11-1.06 1.06l-3.04-3.04z" />
          </svg>
          <input className="search-input" placeholder={t('searchRepos')} value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="main-header-actions">
          <button className="btn btn-primary btn-sm" onClick={() => setShowRepoModal(true)}>+ {t('addRepo')}</button>
        </div>
      </div>

      <div className="main-body" style={{ padding: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative' }}>
        {filteredRepos.length === 0 ? (
          <div className="empty-state">
            <div className="empty-state-title">{t('noRepos')}</div>
            <div className="empty-state-hint">{t('noReposHint')}</div>
          </div>
        ) : (
          <>
          <div className="flex-row gap-2" style={{ padding: 'var(--space-2) var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              className="btn btn-sm"
              onClick={() => setRepoSortBy(repoSortBy === 'size' ? 'name' : 'size')}
            >
              {repoSortBy === 'size' ? t('sortBySize') : t('sortByName')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setRepoSortOrder(repoSortOrder === 'asc' ? 'desc' : 'asc')}
            >
              {repoSortOrder === 'asc' ? t('sortAsc') : t('sortDesc')}
            </button>
            <span className="text-tertiary text-xs">{t('sizeRange')}:</span>
            {SIZE_RANGES.map((range, idx) => (
              <button
                key={idx}
                className={`btn btn-sm ${repoSizeRangeIndex === idx ? 'btn-primary' : ''}`}
                onClick={() => setRepoSizeRangeIndex(idx)}
              >
                {idx === 0 ? t('allSizes') : range.label}
              </button>
            ))}
          </div>
          <table className="repo-table">
            <thead>
              <tr>
                <th>{t('repo')}</th>
                <th>{t('dock')}</th>
                <th>{t('syncStatus')}</th>
                <th>{t('size')}</th>
              </tr>
            </thead>
            <tbody>
              {sortedFilteredRepos.map(repo => {
                const dockNames = repoDockNames.get(repo.id) || [];
                const statusInfo = getStatusLabel(repo.id);
                return (
                  <tr
                    key={repo.id}
                    className={`${selectedRepo === repo.id ? 'selected' : ''} ${draggingRepoId === repo.id ? 'dragging' : ''}`}
                    draggable
                    onDragStart={e => handleDragStart(e, repo.id)}
                    onDragEnd={handleDragEnd}
                    onClick={() => setSelectedRepo(repo.id)}
                  >
                    <td>
                      <div className="repo-name">{repo.repo}</div>
                      <div className="repo-owner">{repo.owner}</div>
                    </td>
                    <td>
                      {dockNames.length > 0 ? (
                        <span className="text-sm">{dockNames.join(', ')}</span>
                      ) : (
                        <span className="text-tertiary text-xs">—</span>
                      )}
                    </td>
                    <td>
                      <span className="flex-row gap-1">
                        <span className={`status-dot ${statusInfo.dot}`} />
                        <span className="text-xs">{statusInfo.label}</span>
                      </span>
                    </td>
                    <td>
                      <span className="text-xs">{formatSize(repo.total_size)}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          </>
        )}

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
                            {item.item_type === 'repo' && <span className="text-sm text-mono">{item.branch}</span>}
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
            api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
            api.listSyncItems().then(setAllSyncItems).catch(() => {});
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
                  {checksumMismatches.map((m, i) => (
                    <tr key={i}>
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
