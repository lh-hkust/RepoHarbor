import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, Link as RouterLink, useNavigate } from 'react-router-dom';
import { Box, Typography, Button, IconButton, Chip, Dialog, DialogTitle, DialogContent, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Drawer, Tabs, Tab, CircularProgress, FormControl, InputLabel, Select, MenuItem, TextField, Divider } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import type { RepositoryListItem, RepositoryDetail, SyncTask } from '../domain';
import type { TranslationKey } from '../i18n';
import { RepositoryModal } from './RepositoryModal';
import { BatchAddReposModal } from './BatchAddReposModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { RepoToolbar } from './RepoToolbar';
import { RepoTable } from './RepoTable';
import { RepoDeleteModal } from './RepoDeleteModal';
import { SyncItemListView } from './SyncItemListView';
import { EmptyState } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageContainer } from './shared/PageContainer';
import { InteractiveUrl } from './InteractiveUrl';
import { StatusCell } from './StatusCell';
import { FileChangesCell } from './FileChangesCell';
import { ErrorCell } from './ErrorCell';
import { formatSize } from '../utils/format';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { logger } from '../utils/logger';
import { RepoLabel } from './RepoLabel';

function parseFrequencyDuration(freq: string): number | null {
  const trimmed = freq.trim();
  if (!trimmed) return null;
  let totalMs = 0;
  let remaining = trimmed;
  while (remaining) {
    const digitMatch = remaining.match(/^\d+/);
    if (!digitMatch) return null;
    const value = parseInt(digitMatch[0], 10);
    if (value <= 0) return null;
    remaining = remaining.slice(digitMatch[0].length);
    const unitMatch = remaining.match(/^[a-zA-Z]+/);
    if (!unitMatch) return null;
    const unit = unitMatch[0];
    remaining = remaining.slice(unit.length);
    switch (unit) {
      case 'd': totalMs += value * 86400000; break;
      case 'h': totalMs += value * 3600000; break;
      case 'm': totalMs += value * 60000; break;
      default: return null;
    }
  }
  return totalMs > 0 ? totalMs : null;
}

const STATUS_PRIORITY: Record<string, number> = { synced: 0, partial: 1, failed: 2, not_synced: 3 };

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, repositories, syncItems, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, refreshAllSyncItems, refreshRepositories, updateSyncItemState, docks } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot } = useNotifications();
  const pollIntervalRef = useRef<Map<string, ReturnType<typeof setInterval>>>(new Map());
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') ?? '');
  const [selectedDock, setSelectedDock] = useState<string | null>(null);
  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size'>('size');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [sizeRangeFilter, setSizeRangeFilter] = useState<'all' | 'lt1gb' | '1to10gb' | 'gt10gb'>('all');
  const [deleteRepo, setDeleteRepo] = useState<RepositoryListItem | null>(null);
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showBatchAddRepos, setShowBatchAddRepos] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [taskHistory, setTaskHistory] = useState<SyncTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [repoDetail, setRepoDetail] = useState<RepositoryDetail | null>(null);
  const [scheduleFrequency, setScheduleFrequency] = useState<string>('manual');
  const [scheduleTime, setScheduleTime] = useState<string>('');
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState<string>('1');
  const [scheduleSaving, setScheduleSaving] = useState(false);

  const filter = searchParams.get('filter');

  const refreshFn = useCallback(async () => {
    if (selectedRepo) await refreshSyncItems(selectedRepo);
    await refreshAllSyncItems();
  }, [selectedRepo, refreshSyncItems, refreshAllSyncItems]);

  const ops = useSyncItemOperations({
    refreshFn,
    onToast,
    updateSyncItemState,
    t,
    docks,
    registerActiveTask,
    unregisterActiveTask,
  });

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
        ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
        ops.setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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
          ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          ops.setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          if (selectedRepo) refreshSyncItems(selectedRepo);
          refreshRepositories();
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
          releasePollSlot();
          ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          ops.setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
          unregisterActiveTask(itemId);
          onToast({ message: t('taskInterrupted'), type: 'error' });
        }
      }
    }, 3000);
    pollIntervalRef.current.set(itemId, interval);
  };

  useEffect(() => {
    const intervals = pollIntervalRef.current;
    return () => {
      intervals.forEach(interval => clearInterval(interval));
    };
  }, []);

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
      .catch((e: unknown) => {
        if (!cancelled) {
          logger.error('repository: task history fetch failed:', e);
          setTaskHistory([]);
        }
      })
      .finally(() => {
        if (!cancelled) setTasksLoading(false);
      });
    api.getRepository(selectedRepo)
      .then(detail => {
        if (!cancelled) setRepoDetail(detail);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          logger.error('repository: repo detail fetch failed:', e);
          setRepoDetail(null);
        }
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

    if (filter === 'failed') {
      result = result.filter(r => r.aggregated_status === 'failed');
    } else if (filter === 'synced') {
      result = result.filter(r => r.aggregated_status === 'synced');
    }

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

    if (sizeRangeFilter !== 'all') {
      const GB = 1073741824;
      result = result.filter(r => {
        const size = r.total_size;
        if (sizeRangeFilter === 'lt1gb') return size < GB;
        if (sizeRangeFilter === '1to10gb') return size >= GB && size < 10 * GB;
        if (sizeRangeFilter === 'gt10gb') return size >= 10 * GB;
        return true;
      });
    }

    return result;
  }, [repositories, searchQuery, selectedDock, docks, filter, sizeRangeFilter]);

  const sortedRepos = useMemo(() => {
    return [...filteredRepos].sort((a, b) => {
      let cmp = 0;
      switch (sortBy) {
        case 'name': cmp = a.repo.localeCompare(b.repo); break;
        case 'dock': cmp = (a.dock_names[0] || '').localeCompare(b.dock_names[0] || ''); break;
        case 'status': cmp = (STATUS_PRIORITY[a.aggregated_status] ?? 4) - (STATUS_PRIORITY[b.aggregated_status] ?? 4); break;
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

  const handleSelectRepo = useCallback((repoId: string) => {
    setSelectedRepoIds(prev =>
      prev.includes(repoId) ? prev.filter(id => id !== repoId) : [...prev, repoId]
    );
  }, []);

  const handleSelectAllRepos = useCallback(() => {
    setSelectedRepoIds(prev =>
      prev.length === sortedRepos.length ? [] : sortedRepos.map(r => r.id)
    );
  }, [sortedRepos]);

  const handleAction = async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
    switch (action) {
      case 'delete':
        setDeleteRepo(repo);
        break;
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          const syncableItems = items.filter(i => i.item_type === 'source' || i.item_type === 'release');
          if (syncableItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'info' });
            return;
          }
          const itemIds = syncableItems.map(i => i.id);
          const results = await api.preview(itemIds);

          results.forEach((result, idx) => {
            const item = syncableItems[idx];
            updateSyncItemState(item.id, 'syncing');
            ops.eventSourceRefs.current.get(item.id)?.();
            ops.setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, result.task_id); return m; });
            registerActiveTask(item.id, result.task_id);

            const es = api.subscribeTaskEvents(result.task_id, (event) => {
              if (event.type === 'phase_change') {
                ops.setTaskProgress(prev => { const m = new Map(prev); m.set(item.id, event); return m; });
              } else if (event.type === 'task_completed') {
                ops.eventSourceRefs.current.get(item.id)?.();
                ops.eventSourceRefs.current.delete(item.id);
                ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
                unregisterActiveTask(item.id);
                ops.setTaskProgress(prev => { const m = new Map(prev); m.delete(item.id); return m; });

                if (event.preview_id) {
                  api.execute(event.preview_id).then(execResult => {
                    ops.setActiveTaskIds(prev => { const m = new Map(prev); m.set(item.id, execResult.task_id); return m; });
                    registerActiveTask(item.id, execResult.task_id);
                    const execEs = api.subscribeTaskEvents(execResult.task_id, (execEvent) => {
                      if (execEvent.type === 'task_completed') {
                        ops.eventSourceRefs.current.get(item.id)?.();
                        ops.eventSourceRefs.current.delete(item.id);
                        ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(item.id); return m; });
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
                      if (!ops.eventSourceRefs.current.has(item.id)) return;
                      ops.eventSourceRefs.current.get(item.id)?.();
                      ops.eventSourceRefs.current.delete(item.id);
                      startRestPolling(item.id, execResult.task_id);
                    });
                    ops.eventSourceRefs.current.set(item.id, execEs);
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
              if (!ops.eventSourceRefs.current.has(item.id)) return;
              ops.eventSourceRefs.current.get(item.id)?.();
              ops.eventSourceRefs.current.delete(item.id);
              startRestPolling(item.id, result.task_id);
            });
            ops.eventSourceRefs.current.set(item.id, es);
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
          ops.activeTaskIds.forEach((taskId, itemId) => {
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
              ops.eventSourceRefs.current.get(itemId)?.();
              ops.eventSourceRefs.current.delete(itemId);
              ops.setActiveTaskIds(prev => { const m = new Map(prev); m.delete(itemId); return m; });
              unregisterActiveTask(itemId);
              ops.setTaskProgress(prev => { const m = new Map(prev); m.delete(itemId); return m; });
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

  const handleCloseDrawer = () => {
    setSelectedRepo(null);
    setSelectedSyncItem(null);
  };

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItem(id);
  }, [setSelectedSyncItem]);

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

  const getHasActiveTasks = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.has_active_tasks ?? false;
  };

  const getIsPaused = (repoId: string) => {
    const repo = repositories.find(r => r.id === repoId);
    return repo?.all_paused ?? false;
  };

  return (
    <>
      <PageContainer>
        <Breadcrumbs items={[{ label: t('breadcrumbDashboard'), href: '/dashboard' }, { label: t('navRepositories') }]} />
      </PageContainer>
      <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }} sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', px: 0 }}>
        <RepoToolbar
        docks={docks}
        selectedDock={selectedDock}
        searchQuery={searchQuery}
        onDockChange={setSelectedDock}
        onSearchChange={setSearchQuery}
        onAddRepo={() => setShowRepoModal(true)}
        onBatchAddRepo={() => {
          if (!selectedDock) {
            onToast({ message: t('selectDockFirst'), type: 'warning' });
            return;
          }
          setShowBatchAddRepos(true);
        }}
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
selectedRepoIds={selectedRepoIds}
          onSelectRepo={handleSelectRepo}
          onSelectAllRepos={handleSelectAllRepos}
          sizeRangeFilter={sizeRangeFilter}
          onSizeRangeChange={setSizeRangeFilter}
          draggable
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
                  <RepoLabel
                    owner={selectedRepoObj.owner}
                    repo={selectedRepoObj.repo}
                    platform={selectedRepoObj.platform}
                    url={selectedRepoObj.url}
                    showHostname
                  />
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                    <InteractiveUrl url={selectedRepoObj.url} />
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Button size="small" variant="outlined" startIcon={<AddOutlined />} onClick={() => setShowAddSyncItem(true)}>{t('addSyncItem')}</Button>
                  <IconButton size="small" onClick={handleCloseDrawer} aria-label={t('close')}><CloseIcon /></IconButton>
                </Box>
              </Box>

              <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 4 }}>
                <Tabs value={activeTab} onChange={(_, v: number) => setActiveTab(v)} variant="fullWidth">
                  <Tab label={t('repoTabOverview')} />
                  <Tab label={t('repoTabSyncItems')} />
                  <Tab label={t('repoTabTasks')} />
                </Tabs>
              </Box>

              <Box sx={{ flex: 1, overflowY: 'auto', p: 4 }}>
                {activeTab === 0 && (
                  <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('repoFieldUrl')}</Typography>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                        <InteractiveUrl url={selectedRepoObj.url} />
                      </Box>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('platform')}</Typography>
                      <Chip size="small" label={selectedRepoObj.platform} variant="outlined" />
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('owner')}</Typography>
                      <Typography variant="body2">{selectedRepoObj.owner}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('docks')}</Typography>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        {selectedRepoObj.dock_names?.map(name => {
                          const dock = docks.find(d => d.name === name);
                          return dock ? (
                            <RouterLink key={name} to={`/docks/${encodeURIComponent(dock.id)}`} style={{ color: 'inherit', textDecoration: 'none' }}>
                              <Chip size="small" label={name} variant="outlined" clickable />
                            </RouterLink>
                          ) : (
                            <Chip key={name} size="small" label={name} variant="outlined" />
                          );
                        }) || <Typography variant="body2">—</Typography>}
                      </Box>
                    </Box>
                    {selectedRepoObj.dock_names && selectedRepoObj.dock_names.length > 0 && (
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 1 }}>
                        {selectedRepoObj.dock_names.map(name => {
                          const dock = docks.find(d => d.name === name);
                          return (
                            <Box key={name} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Typography variant="body2" color="text.secondary" sx={dock ? { cursor: 'pointer', '&:hover': { color: 'primary.main' } } : undefined} component={dock ? RouterLink : 'p'} to={dock ? `/docks/${encodeURIComponent(dock.id)}` : undefined}>{name}</Typography>
                              <Typography variant="body2">{dock ? formatSize(dock.total_size) : '—'}</Typography>
                            </Box>
                          );
                        })}
                      </Box>
                    )}
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('status')}</Typography>
                      <Chip size="small" label={selectedRepoObj.aggregated_status} variant="outlined" />
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('totalSize')}</Typography>
                      <Typography variant="body2">{formatSize(selectedRepoObj.total_size)}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('syncItemsLabel')}</Typography>
                      <Typography variant="body2">{selectedRepoObj.sync_item_count}</Typography>
                    </Box>
                    {repoDetail?.license && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('license')}</Typography>
                        <Chip size="small" label={repoDetail.license} variant="outlined" />
                      </Box>
                    )}
                    {repoDetail?.default_branch && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('defaultBranch')}</Typography>
                        <Typography variant="body2">{repoDetail.default_branch}</Typography>
                      </Box>
                    )}
                    {repoDetail?.description && (
                      <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('description')}</Typography>
                        <Typography variant="body2" sx={{ wordBreak: 'break-word' }}>{repoDetail.description}</Typography>
                      </Box>
                    )}
                    {taskHistory.length > 0 && (
                      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('lastSync')}</Typography>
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
                            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                              {t('currentScheduleManual')}
                            </Typography>
                          );
                        }
                        const dayKeyMap: Record<number, TranslationKey> = { 1: 'dayMon', 2: 'dayTue', 3: 'dayWed', 4: 'dayThu', 5: 'dayFri', 6: 'daySat', 7: 'daySun' };
                        const scheduleLabel = freq === 'hourly'
                          ? t('scheduleHourly')
                          : freq.startsWith('daily')
                            ? t('scheduleDailyAt').replace('{time}', freq.split(':')[1] || '—')
                            : freq.startsWith('weekly')
                              ? t('scheduleWeeklyOn').replace('{day}', t(dayKeyMap[parseInt(freq.split(':')[1] || '1', 10)] ?? 'dayMon')).replace('{time}', freq.split(':')[2] || '—')
                              : freq;
                        return (
                          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                              {t('currentSchedule')} {scheduleLabel}
                            </Typography>
                            {lastSynced && (
                              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                                {t('lastSyncedLabel')} {new Date(lastSynced).toLocaleString()}
                              </Typography>
                            )}
                            {lastSynced && freq && freq !== 'manual' && (() => {
                              const last = new Date(lastSynced);
                              const next = new Date(last);
                              let parsed = false;
                              if (freq === 'hourly') {
                                next.setHours(next.getHours() + 1);
                                parsed = true;
                              } else if (freq === 'daily' || freq.startsWith('daily:')) {
                                next.setDate(next.getDate() + 1);
                                parsed = true;
                              } else if (freq === 'weekly' || freq.startsWith('weekly:')) {
                                next.setDate(next.getDate() + 7);
                                parsed = true;
                              } else {
                                const duration = parseFrequencyDuration(freq);
                                if (duration) {
                                  next.setTime(next.getTime() + duration);
                                  parsed = true;
                                }
                              }
                              if (!parsed) return null;
                              return (
                                <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>
                                  {t('nextRun')} {next.toLocaleString()}
                                </Typography>
                              );
                            })()}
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
                    taskProgress={ops.taskProgress}
                    onSync={ops.handleSync}
                    onCancel={ops.handleCancel}
                    onEdit={ops.handleEditSyncItem}
                    onDelete={ops.handleDeleteSyncItemClick}
                    onSelect={handleSelectSyncItem}
                    onToast={onToast}
                    showMoveMenu={ops.showMoveMenu}
                    targetDockId={ops.targetDockId}
                    setTargetDockId={ops.setTargetDockId}
                    moveMode={ops.moveMode}
                    setMoveMode={ops.setMoveMode}
                    onToggleMoveMenu={ops.handleToggleMoveMenu}
                    onMoveItem={ops.handleMoveItem}
                    moveMenuRef={ops.moveMenuRef}
                    docks={docks}
                    filter={filter}
                    onRefresh={selectedRepo ? () => refreshSyncItems(selectedRepo) : undefined}
                    onAddSyncItem={() => setShowAddSyncItem(true)}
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
                            <TableCell>{t('type')}</TableCell>
                            <TableCell>{t('date')}</TableCell>
                            <TableCell>{t('duration')}</TableCell>
                            <TableCell>{t('fileChanges')}</TableCell>
                            <TableCell>{t('error')}</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {taskHistory.map(task => {
                            const duration = task.finished_at
                              ? Math.round((new Date(task.finished_at).getTime() - new Date(task.started_at).getTime()) / 1000)
                              : null;
                            let itemType = t('unknown');
                            if (task.runtime_config_snapshot) {
                              try {
                                const snapshot = JSON.parse(task.runtime_config_snapshot);
                                const rawType = snapshot.item_type;
                                if (rawType === 'source') itemType = t('source');
                                else if (rawType === 'release') itemType = t('releases');
                                else if (rawType === 'mirror') itemType = t('mirror');
                                else if (rawType) itemType = rawType;
                              } catch (e) {
                                logger.warn('repository view: config snapshot parse failed:', task.id, e);
                              }
                            }
                            return (
                              <TableRow key={task.id} sx={{ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} onClick={() => navigate(`/tasks?task_id=${encodeURIComponent(task.id)}`)}>
                                <TableCell>
                                  <StatusCell status={task.status} />
                                </TableCell>
                                <TableCell>{itemType}</TableCell>
                                <TableCell>{new Date(task.started_at).toLocaleString()}</TableCell>
                                <TableCell>
                                  {duration !== null ? `${duration}s` : '—'}
                                </TableCell>
                                <TableCell>
                                  <FileChangesCell added={task.files_added} modified={task.files_modified} deleted={task.files_deleted} />
                                </TableCell>
                                <TableCell>
                                  <ErrorCell message={task.error_message} category={task.error_category} />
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
      </PageContainer>

      {showRepoModal && <RepositoryModal onClose={() => setShowRepoModal(false)} onToast={onToast} />}
      {showBatchAddRepos && selectedDock && (
        <BatchAddReposModal
          open={showBatchAddRepos}
          onClose={() => setShowBatchAddRepos(false)}
          dockId={selectedDock}
          onAdded={async () => {
            await refreshRepositories();
          }}
        />
      )}
      {showAddSyncItem && selectedRepo && (
        <AddSyncItemModal
          repoId={selectedRepo}
          owner={repositories.find(r => r.id === selectedRepo)?.owner || ''}
          repo={repositories.find(r => r.id === selectedRepo)?.repo || ''}
          docks={docks}
          defaultDockId={syncItems.find(si => si.repo_id === selectedRepo)?.dock_id}
          repositories={repositories}
          onRepoChange={(repoId) => setSelectedRepo(repoId)}
          onClose={() => setShowAddSyncItem(false)}
          onToast={onToast}
          onCreated={async () => {
            if (selectedRepo) await refreshSyncItems(selectedRepo);
            await refreshAllSyncItems();
          }}
        />
      )}
      {ops.editSyncItem && (() => {
        const editItem = ops.editSyncItem;
        return (
        <AddSyncItemModal
          repoId={editItem.repo_id}
          owner={repositories.find(r => r.id === editItem.repo_id)?.owner || ''}
          repo={repositories.find(r => r.id === editItem.repo_id)?.repo || ''}
          docks={docks}
          editItem={editItem}
          repositories={repositories}
          onRepoChange={(repoId) => setSelectedRepo(repoId)}
          onClose={() => ops.setEditSyncItem(null)}
          onToast={onToast}
          onCreated={async () => {
            if (selectedRepo) await refreshSyncItems(selectedRepo);
            await refreshAllSyncItems();
          }}
        />
      );})()}
      {ops.deleteItemId && (
        <ConfirmDeleteModal
          type="item"
          id={ops.deleteItemId}
          onConfirm={ops.handleDeleteSyncItem}
          onClose={() => ops.setDeleteItemId(null)}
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
      {ops.checksumMismatches && (
        <Dialog open={!!ops.checksumMismatches} onClose={() => { ops.setChecksumMismatches(null); ops.setPendingMismatchItemId(null); }} maxWidth="sm" fullWidth>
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
                  {ops.checksumMismatches.map((m) => (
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
              <Button variant="contained" onClick={() => ops.handleChecksumAction('overwrite')}>
                {t('overwriteFiles')} — <Typography component="span" variant="caption" color="text.secondary">{t('overwriteFilesHint')}</Typography>
              </Button>
              <Button variant="outlined" onClick={() => ops.handleChecksumAction('keep_existing')}>
                {t('keepExisting')} — <Typography component="span" variant="caption" color="text.secondary">{t('keepExistingHint')}</Typography>
              </Button>
              <Button variant="outlined" onClick={() => ops.handleChecksumAction('skip_mismatched')}>
                {t('skipMismatched')} — <Typography component="span" variant="caption" color="text.secondary">{t('skipMismatchedHint')}</Typography>
              </Button>
            </Box>
            <Box sx={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button onClick={() => { ops.setChecksumMismatches(null); ops.setPendingMismatchItemId(null); }}>{t('cancel')}</Button>
            </Box>
          </DialogContent>
        </Dialog>
      )}
      {ops.releasePreview && ops.releasePreviewId && (
        <ReleaseSyncPreviewModal
          preview={ops.releasePreview}
          previewId={ops.releasePreviewId}
          onConfirm={ops.handleReleasePreviewConfirm}
          onCancel={ops.handleReleasePreviewCancel}
        />
      )}
    </>
  );
}