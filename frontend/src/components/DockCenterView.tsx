import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { Box, Typography, Button, TextField, InputAdornment, IconButton, Skeleton, Chip, CircularProgress, TableSortLabel, Select, MenuItem, FormControl, InputLabel, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, RadioGroup, FormControlLabel, Radio, Tooltip } from '@mui/material';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import ArrowBackOutlined from '@mui/icons-material/ArrowBackOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import StopOutlined from '@mui/icons-material/StopOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import FolderOffOutlined from '@mui/icons-material/FolderOffOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { logger } from '../utils/logger';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { PageHeader, EmptyState } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageContainer } from './shared/PageContainer';
import { RepoTable } from './RepoTable';
import { SyncItemRow } from './SyncItemRow';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { BatchToolbar } from './BatchToolbar';
import { BatchAddReposModal } from './BatchAddReposModal';
import { BatchDeleteConfirmModal } from './BatchDeleteConfirmModal';
import { BatchEditPropertiesModal } from './BatchEditPropertiesModal';
import { BatchProgressDialog, type BatchFailedItem } from './BatchProgressDialog';
import { DockFormModal } from './DockFormModal';
import { RepositoryModal } from './RepositoryModal';
import { SIZE_RANGES, formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import type { SyncItem, RepositoryListItem, ItemPatch, DockStorageStats } from '../domain';

const STATUS_PRIORITY: Record<string, number> = { synced: 0, partial: 1, failed: 2, not_synced: 3 };

export function DockCenterView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { dockId } = useParams<{ dockId: string }>();
  const { t, docks, repositories, refreshRepositories, updateSyncItemState } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot, onOperationProgress, onOperationCompleted } = useNotifications();

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size'>('size');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [dockSyncItems, setDockSyncItems] = useState<SyncItem[]>([]);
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
  const [editDockOpen, setEditDockOpen] = useState(false);
  const [showRepoModal, setShowRepoModal] = useState(false);

  const [, setExpandedRepoId] = useState<string | null>(null);

  const [showRepoSelector, setShowRepoSelector] = useState(false);
  const [selectedRepoForSyncItem, setSelectedRepoForSyncItem] = useState<string | null>(null);

  const [batchProgress, setBatchProgress] = useState<{ open: boolean; title: string; total: number; completed: number; failed: BatchFailedItem[] }>({
    open: false, title: '', total: 0, completed: 0, failed: [],
  });
  const batchDeleteTaskIdsRef = useRef<Set<string>>(new Set());

  const [stoppingAll, setStoppingAll] = useState(false);
  const [confirmStopAllOpen, setConfirmStopAllOpen] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [confirmBatchMoveOpen, setConfirmBatchMoveOpen] = useState(false);

  const [showBatchMoveSyncItems, setShowBatchMoveSyncItems] = useState(false);
  const [batchMoveTargetDockId, setBatchMoveTargetDockId] = useState('');
  const [batchMoveMode, setBatchMoveMode] = useState<'item-only' | 'with-files'>('item-only');

  const [dockStorageStats, setDockStorageStats] = useState<DockStorageStats | null>(null);
  const [dockStorageStatsError, setDockStorageStatsError] = useState(false);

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

  const refreshFn = useCallback(async () => {
    await refreshDockSyncItems();
    await refreshRepositories();
  }, [refreshDockSyncItems, refreshRepositories]);

  const ops = useSyncItemOperations({
    refreshFn,
    onToast,
    updateSyncItemState,
    t,
    docks,
    registerActiveTask,
    unregisterActiveTask,
    onOperationProgress,
    onOperationCompleted,
    acquirePollSlot,
    releasePollSlot,
  });

  useEffect(() => {
    refreshDockSyncItems();
  }, [refreshDockSyncItems]);
  useEffect(() => {
    if (!dockId) return;
    let cancelled = false;
    const MAX_RETRIES = 2;
    const RETRY_DELAY_MS = 1000;

    const fetchStorageStats = async (attempt: number) => {
      try {
        const stats = await api.getStorageStats(dockId);
        if (cancelled) return;
        const dockStat = stats.docks.find(d => d.dock_id === dockId);
        if (dockStat) setDockStorageStats(dockStat);
        setDockStorageStatsError(false);
      } catch (e) {
        if (cancelled) return;
        if (attempt < MAX_RETRIES) {
          logger.warn('dock-center-view: storage stats fetch failed, retrying', { dockId, attempt: attempt + 1, error: e });
          setTimeout(() => fetchStorageStats(attempt + 1), RETRY_DELAY_MS);
        } else {
          logger.warn('dock-center-view: storage stats fetch failed after retries', { dockId, attempts: MAX_RETRIES + 1, error: e });
          setDockStorageStatsError(true);
        }
      }
    };

    fetchStorageStats(0);
    return () => { cancelled = true; };
  }, [dockId]);

  const formatLastRefresh = (date: Date | null): string => {
    if (!date) return '';
    return formatRelativeTime(date.toISOString(), t) || date.toLocaleTimeString();
  };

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

  const handleAction = useCallback(async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
    switch (action) {
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          const syncableItems = items.filter(i => i.item_type === 'source' || i.item_type === 'release');
          if (syncableItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'info' });
            return;
          }
          onToast({ message: t('repoActionImpact').replace('{count}', String(syncableItems.length)), type: 'info' });
          syncableItems.forEach(item => ops.handleSync(item));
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
          const tasksToCancel: string[] = [];
          ops.activeTaskIds.forEach((_taskId, itemId) => {
            if (repoItemIds.has(itemId)) {
              tasksToCancel.push(itemId);
            }
          });
          if (tasksToCancel.length === 0) {
            onToast({ message: t('noActiveTasks'), type: 'error' });
            return;
          }
          await Promise.all(tasksToCancel.map(itemId => ops.handleCancel(itemId)));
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
          // Fix 4: optimistic update
          const previousStates = items.map(i => ({ id: i.id, state: i.current_state }));
          items.forEach(i => updateSyncItemState(i.id, 'paused'));
          const results = await Promise.allSettled(items.map(i => api.updateSyncItem(i.id, { paused: true })));
          const failedCount = results.filter(r => r.status === 'rejected').length;
          if (failedCount > 0) {
            // Revert failed items
            results.forEach((r, idx) => {
              if (r.status === 'rejected') {
                updateSyncItemState(items[idx].id, previousStates[idx].state);
              }
            });
            onToast({ message: `${t('syncFailed')}: ${failedCount} ${t('batchProgressFailedCount').replace('{count}', '')}`, type: 'error' });
          } else {
            onToast({ message: t('paused'), type: 'success' });
          }
          await refreshRepositories();
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'resume': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
          // Fix 4: optimistic update
          const previousStates = items.map(i => ({ id: i.id, state: i.current_state }));
          items.forEach(i => updateSyncItemState(i.id, 'idle'));
          const results = await Promise.allSettled(items.map(i => api.updateSyncItem(i.id, { paused: false })));
          const failedCount = results.filter(r => r.status === 'rejected').length;
          if (failedCount > 0) {
            results.forEach((r, idx) => {
              if (r.status === 'rejected') {
                updateSyncItemState(items[idx].id, previousStates[idx].state);
              }
            });
            onToast({ message: `${t('syncFailed')}: ${failedCount}`, type: 'error' });
          } else {
            onToast({ message: t('resumeSchedule'), type: 'success' });
          }
          await refreshRepositories();
        } catch (e) {
          onToast({ message: `${t('syncFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
        }
        break;
      }
      case 'delete':
        setBatchDeleteRepos([repo]);
        break;
    }
  }, [dockId, onToast, t, updateSyncItemState, ops.handleSync, ops.handleCancel, ops.activeTaskIds, refreshRepositories]);

  const handleMoveItem = useCallback(async (itemId: string) => {
    setMovingItemId(itemId);
    try {
      await ops.handleMoveItem(itemId);
    } finally {
      setMovingItemId(null);
    }
  }, [ops.handleMoveItem]);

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
    setStoppingAll(true);
    try {
      await ops.handleStopAll();
    } finally {
      setStoppingAll(false);
    }
  }, [ops.handleStopAll]);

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
      setBatchDeleteRepos([]);
      setSelectedRepoIds([]);
      const results = await Promise.allSettled(deletableRepos.map(repo => api.deleteRepository(repo.id, true)));
      const taskIds: string[] = [];
      let immediateFailures = 0;
      for (const r of results) {
        if (r.status === 'fulfilled' && r.value.task_id) {
          taskIds.push(r.value.task_id);
        } else if (r.status === 'rejected') {
          immediateFailures++;
        }
      }
      if (taskIds.length === 0) {
        await refreshRepositories();
        if (immediateFailures > 0) {
          onToast({ message: `${t('deleteRepoFailed')}: ${immediateFailures}`, type: 'warning' });
        } else {
          onToast({ message: t('deleteRepoSuccess'), type: 'success' });
        }
        return;
      }
      batchDeleteTaskIdsRef.current = new Set(taskIds);
      setBatchProgress({
        open: true,
        title: t('deleteRepository'),
        total: taskIds.length,
        completed: 0,
        failed: immediateFailures > 0 ? [{ id: 'immediate', name: 'immediate', reason: String(immediateFailures) }] : [],
      });
    } catch (e) {
      onToast({ message: `${t('deleteRepoFailed')}: ${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
  }, [batchDeleteRepos, refreshRepositories, onToast, t]);

  useEffect(() => {
    if (!batchProgress.open) return;
    if (batchDeleteTaskIdsRef.current.size === 0) return;
    const unsubCompleted = onOperationCompleted((data) => {
      if (!batchDeleteTaskIdsRef.current.has(data.task_id)) return;
      batchDeleteTaskIdsRef.current.delete(data.task_id);
      setBatchProgress(prev => {
        const newCompleted = prev.completed + 1;
        const newFailed = data.success ? prev.failed : [...prev.failed, { id: data.task_id, name: data.task_id, reason: 'Failed' }];
        const allDone = batchDeleteTaskIdsRef.current.size === 0;
        if (allDone) {
          refreshRepositories();
          onToast({
            message: newFailed.length > 0 ? `${t('deleteRepoFailed')}: ${newFailed.length}` : t('deleteRepoSuccess'),
            type: newFailed.length > 0 ? 'warning' : 'success',
          });
          return { ...prev, completed: newCompleted, failed: newFailed, open: false };
        }
        return { ...prev, completed: newCompleted, failed: newFailed };
      });
    });
    return () => { unsubCompleted(); };
  }, [batchProgress.open, onOperationCompleted, refreshRepositories, onToast, t]);

  const handleBatchPauseSyncItems = useCallback(async () => {
    // Fix 6: use BatchProgressDialog
    const total = selectedSyncItemIds.length;
    const failed: BatchFailedItem[] = [];
    let completed = 0;
    setBatchProgress({ open: true, title: t('batchPauseSyncItems'), total, completed, failed });
    await Promise.allSettled(selectedSyncItemIds.map(async id => {
      try {
        await api.updateSyncItem(id, { paused: true });
        updateSyncItemState(id, 'paused');
        completed++;
        setBatchProgress(prev => ({ ...prev, completed }));
      } catch (e) {
        const item = dockSyncItems.find(i => i.id === id);
        failed.push({ id, name: item?.branch || id, reason: e instanceof Error ? e.message : String(e) });
        setBatchProgress(prev => ({ ...prev, failed: [...failed] }));
      }
    }));
    setSelectedSyncItemIds([]);
    await refreshDockSyncItems();
  }, [selectedSyncItemIds, updateSyncItemState, t, dockSyncItems, refreshDockSyncItems]);

  const handleBatchResumeSyncItems = useCallback(async () => {
    // Fix 6: use BatchProgressDialog
    const total = selectedSyncItemIds.length;
    const failed: BatchFailedItem[] = [];
    let completed = 0;
    setBatchProgress({ open: true, title: t('batchResumeSyncItems'), total, completed, failed });
    await Promise.allSettled(selectedSyncItemIds.map(async id => {
      try {
        await api.updateSyncItem(id, { paused: false });
        updateSyncItemState(id, 'idle');
        completed++;
        setBatchProgress(prev => ({ ...prev, completed }));
      } catch (e) {
        const item = dockSyncItems.find(i => i.id === id);
        failed.push({ id, name: item?.branch || id, reason: e instanceof Error ? e.message : String(e) });
        setBatchProgress(prev => ({ ...prev, failed: [...failed] }));
      }
    }));
    setSelectedSyncItemIds([]);
    await refreshDockSyncItems();
  }, [selectedSyncItemIds, updateSyncItemState, t, dockSyncItems, refreshDockSyncItems]);

  const handleBatchSyncSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const total = items.length;
    const failed: BatchFailedItem[] = [];
    let completed = 0;
    setBatchProgress({ open: true, title: t('batchSyncItems'), total, completed, failed });
    items.forEach(item => {
      ops.handleSync(item).then(() => {
        completed++;
        setBatchProgress(prev => ({ ...prev, completed }));
      }).catch((e: unknown) => {
        failed.push({ id: item.id, name: item.branch || item.id, reason: e instanceof Error ? e.message : String(e) });
        completed++;
        setBatchProgress(prev => ({ ...prev, completed, failed: [...failed] }));
      });
    });
    setSelectedSyncItemIds([]);
  }, [sortedFilteredSyncItems, selectedSyncItemIds, ops.handleSync, t]);

  const handleBatchDeleteSyncItems = useCallback(async () => {
    // Fix 6: use BatchProgressDialog
    const total = selectedSyncItemIds.length;
    const failed: BatchFailedItem[] = [];
    let completed = 0;
    setBatchProgress({ open: true, title: t('batchDeleteSyncItems'), total, completed, failed });
    await Promise.allSettled(selectedSyncItemIds.map(async id => {
      try {
        await api.deleteSyncItem(id, false);
        completed++;
        setBatchProgress(prev => ({ ...prev, completed }));
      } catch (e) {
        const item = dockSyncItems.find(i => i.id === id);
        failed.push({ id, name: item?.branch || id, reason: e instanceof Error ? e.message : String(e) });
        setBatchProgress(prev => ({ ...prev, failed: [...failed] }));
      }
    }));
    setSelectedSyncItemIds([]);
    await refreshDockSyncItems();
  }, [selectedSyncItemIds, refreshDockSyncItems, t, dockSyncItems]);

  // Fix 9: batch move sync items
  const handleBatchMoveSyncItems = useCallback(async () => {
    if (!batchMoveTargetDockId) return;
    const total = selectedSyncItemIds.length;
    const failed: BatchFailedItem[] = [];
    let completed = 0;
    setBatchProgress({ open: true, title: t('batchMoveTitle'), total, completed, failed });
    await Promise.allSettled(selectedSyncItemIds.map(async id => {
      try {
        await api.moveSyncItem(id, batchMoveTargetDockId, batchMoveMode === 'with-files');
        completed++;
        setBatchProgress(prev => ({ ...prev, completed }));
      } catch (e) {
        const item = dockSyncItems.find(i => i.id === id);
        failed.push({ id, name: item?.branch || id, reason: e instanceof Error ? e.message : String(e) });
        setBatchProgress(prev => ({ ...prev, failed: [...failed] }));
      }
    }));
    setSelectedSyncItemIds([]);
    setShowBatchMoveSyncItems(false);
    setBatchMoveTargetDockId('');
    await refreshDockSyncItems();
  }, [selectedSyncItemIds, batchMoveTargetDockId, batchMoveMode, refreshDockSyncItems, t, dockSyncItems]);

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
      <PageContainer sx={{ py: 3 }}>
        <EmptyState
          illustration={<ArrowBackOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
          title={t('dockNotFoundTitle')}
          description={t('dockNotFoundDesc')}
          action={<Button variant="contained" component={RouterLink} to="/docks">{t('backToDockList')}</Button>}
        />
      </PageContainer>
    );
  }

  return (
    <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }} sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', px: 0 }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <Breadcrumbs sx={{ mb: 1 }} items={[
          { label: t('breadcrumbDocks'), href: '/docks' },
          ...(dock.group_name ? [{ label: dock.group_name, href: `/docks?group=${encodeURIComponent(dock.group_name)}` }] : []),
          { label: dock.name },
        ]} />
        <PageHeader
          title={dock.name}
          subtitle={dock.root_path}
          actions={
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
              <Button size="small" variant="outlined" component={RouterLink} to="/repositories">
                {t('viewAllRepositoriesInDock')}
              </Button>
              <Button size="small" variant="outlined" startIcon={<EditOutlined />} onClick={() => setEditDockOpen(true)}>
                {t('editDockButton')}
              </Button>
              <Tooltip title={t('backToRepositories')}>
                <IconButton component={RouterLink} to="/docks" aria-label={t('backToRepositories')}>
                  <ArrowBackOutlined />
                </IconButton>
              </Tooltip>
              <Tooltip title={t('refreshNow')}>
                <IconButton onClick={() => refreshDockSyncItems()} aria-label={t('refreshNow')}>
                  <RefreshOutlined />
                </IconButton>
              </Tooltip>
              {lastRefresh && (
                <Typography variant="caption" color="text.secondary">
                  {t('lastRefreshLabel')}: {formatLastRefresh(lastRefresh)}
                </Typography>
              )}
              <Button size="small" variant="outlined" color="error" startIcon={stoppingAll ? <CircularProgress size={16} /> : <StopOutlined />} onClick={() => setConfirmStopAllOpen(true)} disabled={ops.activeTaskIds.size === 0 || stoppingAll}>
                {t('stopAllTasks')}
              </Button>
              <Button size="small" variant="outlined" onClick={() => setShowBatchAddRepos(true)}>
                {t('batchAddRepos')}
              </Button>
              <Button size="small" variant="contained" startIcon={<AddOutlined />} onClick={() => setShowRepoSelector(true)}>
                {t('addSyncItem')}
              </Button>
            </Box>
          }
        />
      </Box>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', px: 2, py: 1 }}>
        <Chip size="small" label={`${t('dockInfoNamingStrategy')}: ${dock.naming_strategy}`} />
        {dockStorageStats ? (
          <>
            <Chip size="small" label={`${t('dockInfoDockPathSize')}: ${formatSize(dockStorageStats.dock_path_size.total_size)}`} />
            <Chip size="small" label={`${t('dockInfoSyncItemsSize')}: ${formatSize(dockStorageStats.sync_items_size.total)}`} />
          </>
        ) : dockStorageStatsError ? (
          <>
            <Chip size="small" label={`${t('dockInfoDockPathSize')}: ${t('storageStatsUnavailable')}`} />
            <Chip size="small" label={`${t('dockInfoSyncItemsSize')}: ${t('storageStatsUnavailable')}`} />
          </>
        ) : (
          <Chip size="small" label={`${t('dockInfoStorageSize')}: ${formatSize(totalStorageSize)}`} />
        )}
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
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchOutlined /></InputAdornment> } }}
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
        ) : dockRepos.length === 0 ? (
          <EmptyState
            illustration={<FolderOffOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={t('noReposInDock')}
            description={t('noReposInDockHint')}
            action={<Button variant="contained" startIcon={<AddOutlined />} onClick={() => setShowBatchAddRepos(true)}>{t('batchAddRepos')}</Button>}
          />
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
              onOpenDrawer={(repoId: string) => setExpandedRepoId(prev => prev === repoId ? null : repoId)}
              onAction={handleAction}
              getHasActiveTasks={getHasActiveTasks}
              getIsPaused={getIsPaused}
              selectedRepoIds={selectedRepoIds}
              onSelectRepo={handleSelectRepo}
              onSelectAllRepos={handleSelectAllRepos}
              sizeRangeFilter={sizeRangeFilter}
              onSizeRangeChange={setSizeRangeFilter}
              onAddRepo={() => setShowRepoModal(true)}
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
          <EmptyState
            illustration={<SyncOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={t('noSyncItems')}
            description={t('noSyncItemsHint')}
            action={<Button variant="contained" startIcon={<AddOutlined />} onClick={() => setShowRepoSelector(true)}>{t('addSyncItem')}</Button>}
          />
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
                onMoveSyncItems={() => setShowBatchMoveSyncItems(true)}
                onDeleteSyncItems={() => setConfirmBatchDeleteOpen(true)}
              />
            )}
            {selectedSyncItemIds.length > 0 && (
              <Box sx={{ px: 1, pb: 1 }}>
                <Button size="small" variant="outlined" onClick={() => setShowBatchEdit(true)}>
                  {t('edit')}
                </Button>
              </Box>
            )}
            <Box sx={{ display: 'flex', gap: 1.5, pb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
              <TableSortLabel
                active={syncSortBy === 'size'}
                direction={syncSortBy === 'size' ? syncSortOrder : 'asc'}
                onClick={() => { setSyncSortBy('size'); if (syncSortBy === 'size') setSyncSortOrder(prev => prev === 'asc' ? 'desc' : 'asc'); }}
              >
                {t('sortBySize')}
              </TableSortLabel>
              <TableSortLabel
                active={syncSortBy === 'name'}
                direction={syncSortBy === 'name' ? syncSortOrder : 'asc'}
                onClick={() => { setSyncSortBy('name'); if (syncSortBy === 'name') setSyncSortOrder(prev => prev === 'asc' ? 'desc' : 'asc'); }}
              >
                {t('sortByName')}
              </TableSortLabel>
              <FormControl size="small" sx={{ minWidth: 120 }}>
                <InputLabel>{t('sizeRange')}</InputLabel>
                <Select
                  value={String(syncSizeRangeIndex)}
                  label={t('sizeRange')}
                  onChange={e => setSyncSizeRangeIndex(Number(e.target.value))}
                >
                  {SIZE_RANGES.map((range, idx) => (
                    <MenuItem key={idx} value={idx}>
                      {idx === 0 ? t('allSizes') : range.label}
                    </MenuItem>
                  ))}
                </Select>
              </FormControl>
            </Box>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {sortedFilteredSyncItems.map(item => (
                <SyncItemRow
                  key={item.id}
                  item={item}
                  isSelected={selectedSyncItemIds.includes(item.id)}
                  isMoveMenuOpen={ops.showMoveMenu === item.id}
                  taskProgress={ops.taskProgress.get(item.id)}
                  docks={docks}
                  targetDockId={ops.targetDockId}
                  moveMode={ops.moveMode}
                  moveMenuRef={ops.moveMenuRef}
                  expanded={expandedSyncItemId === item.id}
                  moving={movingItemId === item.id}
                  onSelect={handleSelectSyncItem}
                  onSync={ops.handleSync}
                  onCancel={ops.handleCancel}
                  onEdit={ops.handleEditSyncItem}
                  onToggleMoveMenu={ops.handleToggleMoveMenu}
                  onSetTargetDockId={ops.updateTargetDockId}
                  onSetMoveMode={ops.updateMoveMode}
                  onMoveItem={handleMoveItem}
                  onDelete={ops.handleDeleteSyncItemClick}
                  onToggleExpand={() => setExpandedSyncItemId(prev => prev === item.id ? null : item.id)}
                />
              ))}
            </Box>
          </>
        )}
      </Box>

      {/* Fix 3: repo selector dialog for add sync item */}
      {showRepoSelector && (
        <Dialog open={showRepoSelector} onClose={() => setShowRepoSelector(false)} maxWidth="sm" fullWidth>
          <DialogTitle>{t('selectRepoForSyncItem')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {t('selectRepoForSyncItemHint')}
            </Typography>
            {dockRepos.length === 0 ? (
              <Box sx={{ textAlign: 'center', py: 3 }}>
                <Typography variant="body1">{t('noReposInDock')}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('noReposInDockHint')}</Typography>
                <Button variant="contained" onClick={() => { setShowRepoSelector(false); setShowBatchAddRepos(true); }}>
                  {t('batchAddRepos')}
                </Button>
              </Box>
            ) : (
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, maxHeight: 300, overflowY: 'auto' }}>
                {dockRepos.map(r => (
                  <Box component="li" key={r.id} sx={{ p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }}
                    onClick={() => { setSelectedRepoForSyncItem(r.id); setShowRepoSelector(false); setShowAddSyncItem(true); }}
                  >
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Chip label={r.platform} size="small" sx={{ bgcolor: 'action.selected' }} />
                      <Typography variant="body2">{r.owner}/{r.repo}</Typography>
                    </Box>
                  </Box>
                ))}
              </Box>
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setShowRepoSelector(false)}>{t('cancel')}</Button>
          </DialogActions>
        </Dialog>
      )}
      {showAddSyncItem && selectedRepoForSyncItem && (
        <AddSyncItemModal
          repoId={selectedRepoForSyncItem}
          owner={repositories.find(r => r.id === selectedRepoForSyncItem)?.owner || ''}
          repo={repositories.find(r => r.id === selectedRepoForSyncItem)?.repo || ''}
          docks={docks}
          defaultDockId={dockId}
          repositories={repositories}
          onRepoChange={(repoId) => setSelectedRepoForSyncItem(repoId)}
          onClose={() => { setShowAddSyncItem(false); setSelectedRepoForSyncItem(null); }}
          onToast={onToast}
          onCreated={async () => {
            await refreshDockSyncItems();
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
          onClose={() => ops.clearEditSyncItem()}
          onToast={onToast}
          onCreated={async () => {
            await refreshDockSyncItems();
          }}
        />
        );
      })()}
      {ops.deleteItemId && (
        <ConfirmDeleteModal
          type="item"
          id={ops.deleteItemId}
          onConfirm={ops.handleDeleteSyncItem}
          onClose={() => ops.clearDeleteItem()}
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
          onApplyItem={async (itemId, updates, signal) => {
            const patch: ItemPatch = {};
            if (updates.frequency !== undefined) patch.sync_frequency = updates.frequency;
            if (updates.priority !== undefined) patch.priority = updates.priority;
            if (updates.proxy !== undefined) patch.proxy = updates.proxy;
            await api.updateSyncItem(itemId, patch, signal);
          }}
        />
      )}
      {/* Fix 6: BatchProgressDialog for batch operations */}
      <BatchProgressDialog
        open={batchProgress.open}
        title={batchProgress.title}
        total={batchProgress.total}
        completed={batchProgress.completed}
        failed={batchProgress.failed}
        onRetry={() => { setBatchProgress(prev => ({ ...prev, open: false })); }}
        onClose={() => setBatchProgress(prev => ({ ...prev, open: false }))}
      />
      {/* Fix 9: batch move sync items dialog */}
      {showBatchMoveSyncItems && (
        <Dialog open={showBatchMoveSyncItems} onClose={() => setShowBatchMoveSyncItems(false)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('batchMoveTitle')}</DialogTitle>
          <DialogContent>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
              <FormControl size="small" fullWidth>
                <InputLabel>{t('batchMoveSelectDock')}</InputLabel>
                <Select
                  value={batchMoveTargetDockId}
                  label={t('batchMoveSelectDock')}
                  onChange={e => setBatchMoveTargetDockId(e.target.value)}
                >
                  {docks.filter(d => d.id !== dockId).map(d => (
                    <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>
                  ))}
                </Select>
              </FormControl>
              <RadioGroup
                value={batchMoveMode}
                onChange={e => setBatchMoveMode(e.target.value as 'item-only' | 'with-files')}
              >
                <FormControlLabel value="item-only" control={<Radio size="small" />} label={t('moveItemOnly')} />
                <FormControlLabel value="with-files" control={<Radio size="small" />} label={t('moveWithFiles')} />
              </RadioGroup>
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setShowBatchMoveSyncItems(false)}>{t('cancel')}</Button>
            <Button variant="contained" disabled={!batchMoveTargetDockId} onClick={() => setConfirmBatchMoveOpen(true)}>{t('move')}</Button>
          </DialogActions>
        </Dialog>
      )}
      {showRepoModal && (
        <RepositoryModal onClose={() => setShowRepoModal(false)} onToast={onToast} />
      )}
      <DockFormModal
        open={editDockOpen}
        onClose={() => setEditDockOpen(false)}
        onCreated={() => { setEditDockOpen(false); refreshDockSyncItems(); }}
        editDock={dock ?? null}
      />
      <Dialog open={confirmStopAllOpen} onClose={() => setConfirmStopAllOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmStopAllTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmStopAllMessage').replace('{count}', String(ops.activeTaskIds.size))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmStopAllOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={() => { setConfirmStopAllOpen(false); handleStopAll(); }}>
            {t('stopAllTasks')}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={confirmBatchDeleteOpen} onClose={() => setConfirmBatchDeleteOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmBatchDeleteSyncItemsTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmBatchDeleteSyncItemsMessage').replace('{count}', String(selectedSyncItemIds.length))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmBatchDeleteOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={() => { setConfirmBatchDeleteOpen(false); handleBatchDeleteSyncItems(); }}>
            {t('delete')}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={confirmBatchMoveOpen} onClose={() => setConfirmBatchMoveOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmBatchMoveSyncItemsTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmBatchMoveSyncItemsMessage').replace('{count}', String(selectedSyncItemIds.length))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmBatchMoveOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" onClick={() => { setConfirmBatchMoveOpen(false); handleBatchMoveSyncItems(); }}>
            {t('move')}
          </Button>
        </DialogActions>
      </Dialog>
      <Dialog open={!!ops.operationProgress} onClose={() => {}} maxWidth="xs" fullWidth>
        <DialogTitle>{t('operationInProgress')}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2, py: 2 }}>
            <CircularProgress
              variant={ops.operationProgress && ops.operationProgress.total > 0 ? 'determinate' : 'indeterminate'}
              value={ops.operationProgress && ops.operationProgress.total > 0
                ? Math.round((ops.operationProgress.current / ops.operationProgress.total) * 100)
                : undefined
              }
              size={56}
              thickness={4}
            />
            <Typography variant="body2" color="text.secondary">
              {ops.operationProgress?.message ?? ops.operationProgress?.phase ?? t('operationInProgress')}
            </Typography>
            {ops.operationProgress && ops.operationProgress.total > 0 && (
              <Typography variant="caption" color="text.secondary">
                {ops.operationProgress.current} / {ops.operationProgress.total}
              </Typography>
            )}
          </Box>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
