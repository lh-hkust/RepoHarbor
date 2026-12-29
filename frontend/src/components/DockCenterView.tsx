import { useState, useMemo, useEffect, useCallback } from 'react';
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
import HealingOutlined from '@mui/icons-material/HealingOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { logger } from '../utils/logger';
import { toastError } from '../utils/errorMapping';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { useBatchOperations, createSyncBatchEntry } from '../hooks/useBatchOperations';
import { createSyncItemLookup, formatSyncItemName, sortSyncItems } from '../utils/syncItemFilter';
import { PageHeader, EmptyState } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageContainer } from './shared/PageContainer';
import { RepoTable, DEFAULT_REPO_PAGE_SIZE } from './RepoTable';
import { SyncItemRow } from './SyncItemRow';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { AddSyncItemModal } from './AddSyncItemModal';
import { BatchToolbar } from './BatchToolbar';
import { BatchAddReposModal } from './BatchAddReposModal';
import { AccountRepoImportModal } from './AccountRepoImportModal';
import { BatchDeleteConfirmModal, type BatchDeleteResult } from './BatchDeleteConfirmModal';
import { BatchEditPropertiesModal } from './BatchEditPropertiesModal';
import { BatchProgressDialog } from './BatchProgressDialog';
import { DockFormModal } from './DockFormModal';
import { DockRecoverConfirmModal } from './DockRecoverConfirmModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { SourceSyncConfirmModal } from './SourceSyncConfirmModal';
import { RepositoryModal } from './RepositoryModal';
import { SIZE_RANGES, formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import type { SyncItem, RepositoryListItem, ItemPatch, DockStorageStats } from '../domain';
import { normalizeItemType } from '../domain';

const STATUS_PRIORITY: Record<string, number> = { synced: 0, partial: 1, failed: 2, not_synced: 3 };

export function DockCenterView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { dockId } = useParams<{ dockId: string }>();
  const { t, docks, repositories, refresh, refreshRepositories, updateSyncItemState } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot, onOperationProgress, onOperationCompleted } = useNotifications();

  const [searchQuery, setSearchQuery] = useState('');
  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size' | 'created_at'>('size');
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
  // LF-T2: the dock page keeps its pagination in local state (the URL stays
  // the dock's own route, the way it was before).
  const [repoPage, setRepoPage] = useState(0);
  const [repoPageSize, setRepoPageSize] = useState(DEFAULT_REPO_PAGE_SIZE);
  const [showBatchAddRepos, setShowBatchAddRepos] = useState(false);
  const [showAccountImport, setShowAccountImport] = useState(false);
  const [batchDeleteRepos, setBatchDeleteRepos] = useState<RepositoryListItem[]>([]);
  const [showBatchEdit, setShowBatchEdit] = useState(false);
  const [editDockOpen, setEditDockOpen] = useState(false);
  const [showRepoModal, setShowRepoModal] = useState(false);

  const [, setExpandedRepoId] = useState<string | null>(null);

  const [showRepoSelector, setShowRepoSelector] = useState(false);
  const [selectedRepoForSyncItem, setSelectedRepoForSyncItem] = useState<string | null>(null);

  const [stoppingAll, setStoppingAll] = useState(false);
  const [confirmStopAllOpen, setConfirmStopAllOpen] = useState(false);
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [confirmBatchMoveOpen, setConfirmBatchMoveOpen] = useState(false);
  const [recoverConfirmOpen, setRecoverConfirmOpen] = useState(false);

  const [showBatchMoveSyncItems, setShowBatchMoveSyncItems] = useState(false);
  const [batchMoveTargetDockId, setBatchMoveTargetDockId] = useState('');
  const [batchMoveMode, setBatchMoveMode] = useState<'item-only' | 'with-files'>('item-only');

  const [dockStorageStats, setDockStorageStats] = useState<DockStorageStats | null>(null);
  const [dockStorageStatsError, setDockStorageStatsError] = useState(false);

  const dock = docks.find(d => d.id === dockId);
  /** ER-20: migration dead-state — backend rejects all dock updates. */
  const dockMigrationFailed = dock?.migration_state === 'migration_failed';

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

  /**
   * ER-20 recovery: clear the migration_failed dead state via the backend
   * endpoint, then refresh so the lock chips and buttons update. The dialog
   * stays open on failure so the action can be retried or cancelled.
   */
  const handleRecoverDock = useCallback(async () => {
    if (!dockId) return;
    try {
      await api.recoverDock(dockId);
      setRecoverConfirmOpen(false);
      await refresh();
      onToast({ message: t('dockRecoverSuccessToast'), type: 'success' });
    } catch (e) {
      logger.error('dock-center-view: failed to recover dock:', e);
      onToast(toastError(t, e, 'dockRecoverFailedToast'));
    }
  }, [dockId, refresh, onToast, t]);

  const { batchProgress, runBatch, retryBatchFailed, closeBatchProgress, cancel } = useBatchOperations({ onToast, t });

  const itemLookup = useMemo(
    () => createSyncItemLookup(repositories, docks),
    [repositories, docks],
  );

  /** Failure-list name for a sync item: repo full name with branch context. */
  const getSyncItemName = useCallback((item: SyncItem) => {
    return formatSyncItemName(item, itemLookup);
  }, [itemLookup]);

  /**
   * T2: resolves a sync item's DbItemNamer-shaped name for the preview
   * dialogs' titles. Items missing from this view's collection leave the
   * fallback to the caller (the hook's weak name).
   */
  const resolveSyncItemName = useCallback((itemId: string) => {
    const item = dockSyncItems.find(i => i.id === itemId);
    return item ? formatSyncItemName(item, itemLookup) : undefined;
  }, [dockSyncItems, itemLookup]);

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
    resolveItemName: resolveSyncItemName,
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
        case 'created_at': {
          const ta = a.created_at ? new Date(a.created_at).getTime() : NaN;
          const tb = b.created_at ? new Date(b.created_at).getTime() : NaN;
          const aNull = !Number.isFinite(ta);
          const bNull = !Number.isFinite(tb);
          if (aNull && bNull) cmp = 0;
          else if (aNull) cmp = 1;
          else if (bNull) cmp = -1;
          else cmp = ta - tb;
          break;
        }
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

  const handleSort = (column: 'name' | 'dock' | 'status' | 'size' | 'created_at') => {
    if (sortBy === column) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder('desc');
    }
    setRepoPage(0);
  };

  const handleAction = useCallback(async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
    switch (action) {
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id, dock_id: dockId });
          const syncableItems = items.filter(i => normalizeItemType(i.item_type) !== null);
          if (syncableItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'info' });
            return;
          }
          onToast({ message: t('repoActionImpact').replace('{count}', String(syncableItems.length)), type: 'info' });
          // IN-08: repo-level "sync all" behaves like a batch — no per-item
          // confirmation dialogs.
          syncableItems.forEach(item => ops.handleSync(item, undefined, { autoExecute: true }));
        } catch (e) {
          onToast(toastError(t, e, 'syncFailed'));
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
          onToast(toastError(t, e, 'syncFailed'));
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
          onToast(toastError(t, e, 'syncFailed'));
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
          onToast(toastError(t, e, 'syncFailed'));
        }
        break;
      }
      case 'delete':
        setBatchDeleteRepos([repo]);
        break;
    }
  }, [dockId, onToast, t, updateSyncItemState, ops, refreshRepositories]);

  const handleMoveItem = useCallback(async (itemId: string) => {
    setMovingItemId(itemId);
    try {
      await ops.handleMoveItem(itemId);
    } finally {
      setMovingItemId(null);
    }
  }, [ops]);

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItemIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  }, []);

  const handleSelectRepo = useCallback((repoId: string) => {
    setSelectedRepoIds(prev => prev.includes(repoId) ? prev.filter(id => id !== repoId) : [...prev, repoId]);
  }, []);

  const handleSelectAllRepos = useCallback((pageRepoIds: string[], select: boolean) => {
    setSelectedRepoIds(prev => {
      if (select) {
        const next = new Set(prev);
        pageRepoIds.forEach(id => next.add(id));
        return Array.from(next);
      }
      return prev.filter(id => !pageRepoIds.includes(id));
    });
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
    const filtered = dockSyncItems.filter(item => {
      if (range.min !== undefined && item.storage_size < range.min) return false;
      if (range.max !== undefined && item.storage_size >= range.max) return false;
      return true;
    });
    // T4.6: "sort by name" follows the shared semantics (repository full
    // name, branch as tiebreaker) instead of comparing branches only.
    return sortSyncItems(filtered, syncSortBy, syncSortOrder, itemLookup);
  }, [dockSyncItems, syncSortBy, syncSortOrder, syncSizeRangeIndex, itemLookup]);

  const handleStopAll = useCallback(async () => {
    setStoppingAll(true);
    try {
      await ops.handleStopAll();
    } finally {
      setStoppingAll(false);
    }
  }, [ops]);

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

  // ER-09: per-item result accounting — partial failures surface in the
  // progress dialog failure list and the toast reports the real success count.
  const handleBatchRemoveFromDock = useCallback(() => {
    if (!dockId) return;
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    const entries = repos.map(repo => ({
      id: repo.id,
      name: `${repo.owner}/${repo.repo}`,
      run: () => api.removeRepoFromDock(dockId, repo.id).then(() => undefined),
    }));
    setSelectedRepoIds([]);
    return runBatch(t('batchRemoveFromDock'), entries, {
      refresh: refreshFn,
      successKey: 'removeFromDockSuccess',
    });
  }, [dockId, dockRepos, selectedRepoIds, runBatch, refreshFn, t]);

  const handleBatchDeleteRepos = useCallback(() => {
    const repos = dockRepos.filter(r => selectedRepoIds.includes(r.id));
    setBatchDeleteRepos(repos);
  }, [dockRepos, selectedRepoIds]);

  // UF-14: the confirm modal performs the deletions itself with the user's
  // deleteFiles choice; this callback only summarizes the real outcome. The
  // modal stays open so per-repo results (including failure details) remain
  // readable until the user closes it.
  const handleBatchDeleteReposConfirm = useCallback(async (result: BatchDeleteResult) => {
    setSelectedRepoIds([]);
    await refreshFn();
    if (result.succeeded === 0 && result.failed === 0) return;
    if (result.failed > 0) {
      onToast({
        message: t('batchCompletedPartial')
          .replace('{success}', String(result.succeeded))
          .replace('{failed}', String(result.failed)),
        type: 'warning',
      });
    } else {
      onToast({ message: t('deleteRepoSuccess'), type: 'success' });
    }
  }, [refreshFn, onToast, t]);

  const handleBatchPauseSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const entries = items.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => {
        await api.updateSyncItem(item.id, { paused: true });
        updateSyncItemState(item.id, 'paused');
      },
    }));
    setSelectedSyncItemIds([]);
    return runBatch(t('batchPauseSyncItems'), entries, { refresh: refreshDockSyncItems });
  }, [sortedFilteredSyncItems, selectedSyncItemIds, updateSyncItemState, runBatch, refreshDockSyncItems, getSyncItemName, t]);

  const handleBatchResumeSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const entries = items.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => {
        await api.updateSyncItem(item.id, { paused: false });
        updateSyncItemState(item.id, 'idle');
      },
    }));
    setSelectedSyncItemIds([]);
    return runBatch(t('batchResumeSyncItems'), entries, { refresh: refreshDockSyncItems });
  }, [sortedFilteredSyncItems, selectedSyncItemIds, updateSyncItemState, runBatch, refreshDockSyncItems, getSyncItemName, t]);

  // FB-07 + ER-10: batch sync counts real task terminal states (submission
  // is not completion) and sync failures enter the failed list.
  const handleBatchSyncSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const entries = items.map(item => createSyncBatchEntry(item, ops.handleSync, getSyncItemName(item), t('syncFailed')));
    setSelectedSyncItemIds([]);
    return runBatch(t('batchSyncItems'), entries, { refresh: refreshDockSyncItems });
  }, [sortedFilteredSyncItems, selectedSyncItemIds, ops.handleSync, runBatch, refreshDockSyncItems, getSyncItemName, t]);

  const handleBatchDeleteSyncItems = useCallback(() => {
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const entries = items.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: () => api.deleteSyncItem(item.id, false).then(() => undefined),
    }));
    setSelectedSyncItemIds([]);
    return runBatch(t('batchDeleteSyncItems'), entries, { refresh: refreshDockSyncItems });
  }, [sortedFilteredSyncItems, selectedSyncItemIds, runBatch, refreshDockSyncItems, getSyncItemName, t]);

  // Fix 9: batch move sync items
  const handleBatchMoveSyncItems = useCallback(() => {
    if (!batchMoveTargetDockId) return;
    const items = sortedFilteredSyncItems.filter(item => selectedSyncItemIds.includes(item.id));
    const entries = items.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: () => api.moveSyncItem(item.id, batchMoveTargetDockId, batchMoveMode === 'with-files').then(() => undefined),
    }));
    setSelectedSyncItemIds([]);
    setShowBatchMoveSyncItems(false);
    setBatchMoveTargetDockId('');
    return runBatch(t('batchMoveTitle'), entries, { refresh: refreshDockSyncItems });
  }, [batchMoveTargetDockId, batchMoveMode, sortedFilteredSyncItems, selectedSyncItemIds, runBatch, refreshDockSyncItems, getSyncItemName, t]);

  // The batch edit modal applies each item itself (onApplyItem with per-item
  // progress and abort); this callback only finalizes selection and refresh.
  const handleBatchEditApply = useCallback(async () => {
    setShowBatchEdit(false);
    setSelectedSyncItemIds([]);
    await refreshDockSyncItems();
  }, [refreshDockSyncItems]);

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
              {/* ER-20: editing a migration_failed dock is rejected by the
                  backend; disable the entry and say why instead. */}
              <Tooltip title={dockMigrationFailed ? t('dockMigrationFailedEditDisabled') : ''}>
                <span>
                  <Button size="small" variant="outlined" startIcon={<EditOutlined />} onClick={() => setEditDockOpen(true)} disabled={dockMigrationFailed}>
                    {t('editDockButton')}
                  </Button>
                </span>
              </Tooltip>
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
              <Button size="small" variant="outlined" data-tour="import-from-account" onClick={() => setShowAccountImport(true)}>
                {t('accountImportButton')}
              </Button>
              <Button size="small" variant="contained" startIcon={<AddOutlined />} onClick={() => setShowRepoSelector(true)}>
                {t('addSyncItem')}
              </Button>
            </Box>
          }
        />
      </Box>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', px: 2, py: 1 }}>
        {dockMigrationFailed && (
          <Tooltip title={t('dockMigrationFailedHint')}>
            <Chip size="small" color="error" label={t('dockMigrationFailedBadge')} />
          </Tooltip>
        )}
        {/* ER-20 recovery entry next to the failure badge. */}
        {dockMigrationFailed && (
          <Tooltip title={t('dockRecoverTooltip')}>
            <IconButton
              size="small"
              color="error"
              aria-label={t('dockRecoverButton')}
              onClick={() => setRecoverConfirmOpen(true)}
            >
              <HealingOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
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
          onChange={(e) => { setSearchQuery(e.target.value); setRepoPage(0); }}
          sx={{ flex: 1, minWidth: 200 }}
          slotProps={{ input: { startAdornment: <InputAdornment position="start"><SearchOutlined /></InputAdornment> } }}
          aria-label={t('searchRepos')}
        />
      </Box>

      <Box sx={{ flex: 1, overflowY: 'auto', px: 2 }}>
        {/* VI-13: overline section labels use secondary, not disabled. */}
        <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block', mb: 1 }}>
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
              onSizeRangeChange={(filter) => { setSizeRangeFilter(filter); setRepoPage(0); }}
              onAddRepo={() => setShowRepoModal(true)}
              page={repoPage}
              pageSize={repoPageSize}
              onPageChange={setRepoPage}
              onPageSizeChange={(size) => { setRepoPageSize(size); setRepoPage(0); }}
            />
          </>
        )}

        {/* VI-13: overline section labels use secondary, not disabled. */}
        <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block', mt: 3, mb: 1 }}>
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
                  syncPhase={ops.syncPhases.get(item.id)}
                  docks={docks}
                  targetDockId={ops.targetDockId}
                  moveMode={ops.moveMode}
                  moveMenuRef={ops.moveMenuRef}
                  expanded={expandedSyncItemId === item.id}
                  moving={movingItemId === item.id}
                  onSelect={handleSelectSyncItem}
                  onSync={ops.handleSync}
                  onCancel={ops.handleCancel}
                  onTogglePause={ops.handleTogglePause}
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
      {ops.sourceConfirm && (
        <SourceSyncConfirmModal
          changes={ops.sourceConfirm.changes}
          exceptions={ops.sourceConfirm.exceptions}
          itemName={resolveSyncItemName(ops.sourceConfirm.itemId) ?? ops.sourceConfirm.itemName}
          onConfirm={ops.handleSourceConfirmExecute}
          onCancel={ops.handleSourceConfirmCancel}
        />
      )}
      {/* Release preview confirmation for syncs launched from this view.
          Previously the preview state was set but never rendered here, so a
          release sync from the dock detail page stalled after preview with
          no way to confirm (same gap class as IN-08). */}
      {ops.releasePreview && ops.releasePreviewId && (
        <ReleaseSyncPreviewModal
          preview={ops.releasePreview}
          previewId={ops.releasePreviewId}
          itemName={ops.releasePreviewItemId ? resolveSyncItemName(ops.releasePreviewItemId) : undefined}
          onConfirm={ops.handleReleasePreviewConfirm}
          onCancel={ops.handleReleasePreviewCancel}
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
      {showAccountImport && (
        <AccountRepoImportModal
          open
          docks={docks}
          defaultDockId={dockId}
          onClose={() => setShowAccountImport(false)}
          onAdded={async () => {
            await refreshRepositories();
            await refreshDockSyncItems();
          }}
          onToast={onToast}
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
      {/* Fix 6: BatchProgressDialog for batch operations (real retry, ER-08) */}
      <BatchProgressDialog
        open={batchProgress.open}
        title={batchProgress.title}
        total={batchProgress.total}
        completed={batchProgress.completed}
        failed={batchProgress.failed}
        onRetry={retryBatchFailed}
        onClose={closeBatchProgress}
        onCancel={cancel}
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
      {recoverConfirmOpen && (
        <DockRecoverConfirmModal
          dockName={dock.name}
          onConfirm={handleRecoverDock}
          onClose={() => setRecoverConfirmOpen(false)}
        />
      )}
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
