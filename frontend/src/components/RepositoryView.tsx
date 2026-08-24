import { useState, useMemo, useEffect, useRef } from 'react';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, Dock } from '../domain';
import { RepositoryModal } from './RepositoryModal';
import { AddSyncItemModal } from './AddSyncItemModal';

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'error' }) => void }) {
  const { t, repositories, syncItems, syncTasks, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, docks } = useConfig();
  const [search, setSearch] = useState('');
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [editSyncItem, setEditSyncItem] = useState<SyncItem | null>(null);
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [allSyncItems, setAllSyncItems] = useState<SyncItem[]>([]);
  const [showMoveMenu, setShowMoveMenu] = useState<string | null>(null);
  const [targetDockId, setTargetDockId] = useState('');
  const [moveMode, setMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const [draggingRepoId, setDraggingRepoId] = useState<string | null>(null);
  const moveMenuRef = useRef<HTMLDivElement | null>(null);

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

  const dockMap = useMemo(() => {
    const m = new Map<string, Dock>();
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

  const handleSync = async (item: SyncItem) => {
    setSyncingItemId(item.id);
    try {
      if (item.item_type === 'release') {
        await api.syncReleases(item.id);
      } else {
        const previews = await api.preview([item.id]);
        if (previews.length > 0 && previews[0].exceptions.length === 0) {
          await api.execute(previews[0].preview_id);
        } else if (previews.length > 0) {
          onToast({ message: t('syncPaused'), type: 'error' });
          return;
        }
      }
      onToast({ message: t('syncCompleted'), type: 'success' });
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
    }
    setSyncingItemId(null);
  };

  const handleDeleteSyncItem = async (itemId: string) => {
    if (!confirm(t('confirmDelete'))) return;
    try {
      await api.deleteSyncItem(itemId);
      if (selectedRepo) await refreshSyncItems(selectedRepo);
      api.listSyncItems().then(setAllSyncItems).catch(() => {});
      onToast({ message: t('syncCompleted'), type: 'success' });
    } catch (e) {
      onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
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
          <table className="repo-table">
            <thead>
              <tr>
                <th>{t('repo')}</th>
                <th>{t('dock')}</th>
                <th>{t('syncStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {filteredRepos.map(repo => {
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
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {selectedRepoObj && (
          <>
            <div className="drawer-backdrop" onClick={handleCloseDrawer} />
            <div className="drawer-overlay">
              <div className="drawer">
                <div className="drawer-header">
                  <div className="flex-col" style={{ gap: '2px' }}>
                    <span style={{ fontWeight: 600 }}>{selectedRepoObj.repo}</span>
                    <span className="text-tertiary text-xs text-mono">{selectedRepoObj.url}</span>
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
                    syncItems.map(item => (
                      <div key={item.id} className={`sync-item-card ${selectedSyncItem === item.id ? 'selected' : ''}`} onClick={() => setSelectedSyncItem(item.id)}>
                        <div className="sync-item-header">
                          <div className="flex-row gap-2">
                            <span className={`badge ${item.item_type === 'release' ? 'badge-warning' : 'badge-accent'}`}>
                              {item.item_type === 'release' ? t('releases') : t('source')}
                            </span>
                            {item.item_type === 'repo' && <span className="text-sm text-mono">{item.branch}</span>}
                          </div>
                          <div className="flex-row gap-1">
                            <button className="btn btn-primary btn-sm" disabled={syncingItemId !== null} onClick={e => { e.stopPropagation(); handleSync(item); }}>
                              {syncingItemId === item.id ? t('syncing') : t('syncNow')}
                            </button>
                            <button className="btn btn-sm" onClick={e => { e.stopPropagation(); setEditSyncItem(item); }}>
                              {t('edit')}
                            </button>
                            <button className="btn btn-sm" onClick={e => { e.stopPropagation(); setShowMoveMenu(showMoveMenu === item.id ? null : item.id); setTargetDockId(''); setMoveMode('item-only'); }}>
                              {t('moveToDock')}
                            </button>
                            <button className="btn btn-danger btn-sm" onClick={e => { e.stopPropagation(); handleDeleteSyncItem(item.id); }}>
                              {t('delete')}
                            </button>
                          </div>
                        </div>
                        <div className="sync-item-meta">
                          <span className="flex-row gap-1">
                            <span className={`status-dot ${item.last_status === 'success' ? 'success' : item.last_status === 'failed' ? 'failed' : 'never'}`} />
                            {item.last_status || t('notSynced')}
                          </span>
                          {item.last_synced_at && <span>{t('lastSynced')}: {new Date(item.last_synced_at).toLocaleString()}</span>}
                          {item.mirror && <span className="badge badge-neutral">{t('mirror')}</span>}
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
                    ))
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
    </>
  );
}
