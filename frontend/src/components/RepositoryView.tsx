import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useSearchParams, Link as RouterLink, useNavigate } from 'react-router-dom';
import { Box, Typography, Button, IconButton, Chip, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Alert, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Drawer, Tabs, Tab, CircularProgress, FormControl, InputLabel, Select, MenuItem, TextField, Divider, Link, Tooltip } from '@mui/material';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined'; // VI-14: outlined family
import AddOutlined from '@mui/icons-material/AddOutlined';
import CancelOutlined from '@mui/icons-material/CancelOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import type { RepositoryListItem, RepositoryDetail, SyncTask } from '../domain';
import { normalizeItemType } from '../domain';
import type { TranslationKey } from '../i18n';
import { createSyncItemLookup, formatSyncItemName } from '../utils/syncItemFilter';
import { RepositoryModal } from './RepositoryModal';
import { BatchAddReposModal } from './BatchAddReposModal';
import { AccountRepoImportModal } from './AccountRepoImportModal';
import { BatchToolbar } from './BatchToolbar';
import { BatchDeleteConfirmModal, type BatchDeleteResult } from './BatchDeleteConfirmModal';
import { BatchProgressDialog } from './BatchProgressDialog';
import { RemoveFromDockDialog, type RemoveFromDockEntry } from './RemoveFromDockDialog';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { SourceSyncConfirmModal } from './SourceSyncConfirmModal';
import { RepoToolbar } from './RepoToolbar';
import { RepoTable, DEFAULT_REPO_PAGE_SIZE } from './RepoTable';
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
import { formatDateTime } from '../utils/formatDateTime';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { useBatchOperations } from '../hooks/useBatchOperations';
import { ACCOUNT_FILTER_PARAMS, useAccountRepoFilter } from '../hooks/useAccountRepoFilter';
import {
  COLLECTION_FILTER_PARAM, useCollectionFilter, useCollectionMembership,
} from '../hooks/useCollectionMembership';
import { useSortPreference } from '../hooks/useSortPreference';
import { SYNC_TERMINAL_EVENT_TYPES, TASK_PARKED_STATUSES, isTaskFailureEvent } from '../domain';
import { RepositoryStatusChip } from './RepositoryStatusChip';
import { CollectionsPanel } from './CollectionsPanel';
import { AddToCollectionModal } from './AddToCollectionModal';
import { logger } from '../utils/logger';
import { toastError } from '../utils/errorMapping';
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

/**
 * Case-insensitive repository search predicate shared by the table filter
 * and the ER-30 deep-link drawer opener so the two can never drift apart.
 * An empty query matches everything, mirroring the unfiltered list.
 */
function repoMatchesSearch(repo: RepositoryListItem, query: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  return (
    repo.repo.toLowerCase().includes(q) ||
    repo.owner.toLowerCase().includes(q) ||
    repo.url.toLowerCase().includes(q) ||
    repo.platform.toLowerCase().includes(q) ||
    (repo.dock_names || []).some(n => n.toLowerCase().includes(q))
  );
}

export function RepositoryView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, repositories, syncItems, selectedRepo, setSelectedRepo, selectedSyncItem, setSelectedSyncItem, refreshSyncItems, refreshAllSyncItems, refreshRepositories, updateSyncItemState, docks, settings } = useConfig();
  const { registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot, onOperationProgress, onOperationCompleted, onSyncEvent } = useNotifications();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const [searchQuery, setSearchQuery] = useState(searchParams.get('search') ?? '');
  const [selectedDock, setSelectedDock] = useState<string | null>(null);
  // D-01/D-02: the repo list sort is persisted per browser (the user's last
  // choice survives a refresh). Default is created_at desc — the repo just
  // added is at the top, the most common next step being to configure it.
  const [sortPreference, setSortPreference] = useSortPreference<'name' | 'dock' | 'status' | 'size' | 'created_at'>(
    'repoharbor:repoListSort',
    'created_at',
    'desc',
  );
  const sortBy = sortPreference.by;
  const sortOrder = sortPreference.order;
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);
  const [sizeRangeFilter, setSizeRangeFilter] = useState<'all' | 'lt1gb' | '1to10gb' | 'gt10gb'>('all');
  // LF-T2: the page and its size live in the URL the way the account filter
  // does, so a refresh or a shared link keeps the page the user chose.
  const pageParam = Number(searchParams.get('page')) || 1;
  const pageSizeParam = Number(searchParams.get('pageSize')) || DEFAULT_REPO_PAGE_SIZE;
  const currentPage = Math.max(0, pageParam - 1);
  const currentPageSize = pageSizeParam > 0 ? pageSizeParam : DEFAULT_REPO_PAGE_SIZE;
  const [deleteRepo, setDeleteRepo] = useState<RepositoryListItem | null>(null);
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showBatchAddRepos, setShowBatchAddRepos] = useState(false);
  const [showAccountImport, setShowAccountImport] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [activeTab, setActiveTab] = useState(0);
  const [taskHistory, setTaskHistory] = useState<SyncTask[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [tasksRetryTick, setTasksRetryTick] = useState(0);
  const [repoDetail, setRepoDetail] = useState<RepositoryDetail | null>(null);
  const [scheduleFrequency, setScheduleFrequency] = useState<string>('manual');
  const [scheduleTime, setScheduleTime] = useState<string>('');
  const [scheduleDayOfWeek, setScheduleDayOfWeek] = useState<string>('1');
  const [scheduleSaving, setScheduleSaving] = useState(false);
  const [scheduleConfirmOpen, setScheduleConfirmOpen] = useState(false);

  const filter = searchParams.get('filter');

  // The fleet panel's visibility setting (design §3.4). The typed Settings
  // shape gets the key with CT6; until then the raw key is read with a
  // narrow cast so an existing stored value already works and absence
  // falls back to the documented default: visible.
  const collectionPanelVisible =
    (settings as { collection_panel_visible?: boolean } | null | undefined)
      ?.collection_panel_visible ?? true;

  // T5: the account filter is kept in the URL (`account`, `accountList`). The hook reads it
  // from there, together with the accounts and the repositories of the selected list.
  const accountFilter = useAccountRepoFilter({ t, onToast });

  // CT4 (§5.7): the fleet filter — the selection lives in the URL
  // (`collection`), the member ids are answered by the server through
  // `listRepositories`, and the ids narrow the table the way the account
  // filter does, so fleet ANDs with the search, the account and the dock.
  const collectionFilter = useCollectionFilter({ t, onToast, settings });

  // CT4 (§5.2–§5.4): the membership mutations of the non-drag entry points
  // (batch toolbar, drawer chips, the add-to-fleet dialog). The drag path
  // runs through the fleet panel's own instance of the same hook.
  const membership = useCollectionMembership({ t, onToast });

  const refreshFn = useCallback(async () => {
    if (selectedRepo) await refreshSyncItems(selectedRepo);
    await refreshAllSyncItems();
  }, [selectedRepo, refreshSyncItems, refreshAllSyncItems]);

  // T2: repository lookup + DbItemNamer-shaped name resolution for the
  // preview dialogs' titles on this view.
  const itemLookup = useMemo(
    () => createSyncItemLookup(repositories, docks),
    [repositories, docks],
  );
  const resolveSyncItemName = useCallback((itemId: string) => {
    const item = syncItems.find(i => i.id === itemId);
    return item ? formatSyncItemName(item, itemLookup) : undefined;
  }, [syncItems, itemLookup]);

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

  // T4.5 (US-15): batch toolbar state for the global repositories page.
  // Selection previously dead-ended with no actions at all.
  const { batchProgress, runBatch, retryBatchFailed, closeBatchProgress, cancel } = useBatchOperations({ onToast, t });
  const [batchDeleteRepos, setBatchDeleteRepos] = useState<RepositoryListItem[]>([]);
  // T14 (Wave D-B): repositories proposed for removal from their docks.
  const [removeFromDockRepos, setRemoveFromDockRepos] = useState<RepositoryListItem[]>([]);
  // CT4: the rows offered to the add-to-fleet selector, and the fleet
  // removal waiting on the `collection_removal_behavior=ask` confirm.
  const [addToCollectionRepos, setAddToCollectionRepos] = useState<RepositoryListItem[]>([]);
  const [removalConfirm, setRemovalConfirm] = useState<{
    collectionId: string;
    collectionName: string;
    repos: RepositoryListItem[];
  } | null>(null);

  // T17 (FB-21 兜底): repositories is a startup-fetched cache in
  // ConfigContext; refetch on mount so stale rows self-heal whenever the
  // user routes into this view (cross-route recovery without F5).
  useEffect(() => {
    void refreshRepositories().catch(e => logger.error('repository: mount refetch failed:', e));
  }, [refreshRepositories]);

  // ER-30 deep link: /repositories?search=<name>&open=drawer arrives from a
  // task history row. Once repositories are ready, the current search filter
  // decides: exactly one match opens that repository's drawer through the
  // shared ConfigContext selection (the same call a row click makes, so the
  // drawer state survives routing), and the open param is then dropped from
  // the URL so a back/forward navigation cannot re-trigger the drawer
  // against a stale search. Zero or several matches stay honest — the user
  // sees the filtered list and picks.
  useEffect(() => {
    if (searchParams.get('open') !== 'drawer') return;
    if (!searchQuery) return;
    const matches = repositories.filter(r => repoMatchesSearch(r, searchQuery));
    if (matches.length !== 1) return;
    setSelectedRepo(matches[0].id);
    const next = new URLSearchParams(searchParams);
    next.delete('open');
    setSearchParams(next, { replace: true });
  }, [searchParams, searchQuery, repositories, setSelectedRepo, setSearchParams]);

  useEffect(() => {
    if (!selectedRepo) {
      setTaskHistory([]);
      setTasksError(null);
      setActiveTab(0);
      setRepoDetail(null);
      return;
    }
    let cancelled = false;
    setTasksLoading(true);
    setTasksError(null);
    api.listTasksFiltered({ repo_id: selectedRepo, limit: 20 })
      .then(res => {
        if (!cancelled) setTaskHistory(res.tasks);
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          logger.error('repository: task history fetch failed:', e);
          // ER-27: distinguish "load failed" (retryable) from "no tasks"
          // instead of silently rendering the empty state.
          setTasksError(e instanceof Error ? e.message : String(e));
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
  }, [selectedRepo, tasksRetryTick]);

  // T17 (FB-22/US-34/UF-25): while the drawer is open, any terminal sync
  // event re-pulls the drawer's task list (and the owning repo's items)
  // so the tasks tab shows the finished task without closing/reopening.
  // The NotificationContext refresh bus keeps `repositories` fresh in
  // parallel, which flips the Overview chip (US-22).
  useEffect(() => {
    if (!selectedRepo) return;
    // Flipped by the cleanup when the drawer moves to another repository, so
    // a response that lands late for the previous repository cannot
    // overwrite the task list / detail of the one now open.
    let stale = false;
    const unsubscribe = onSyncEvent((eventType) => {
      if (!SYNC_TERMINAL_EVENT_TYPES.has(eventType)) return;
      api.listTasksFiltered({ repo_id: selectedRepo, limit: 20 })
        .then(res => {
          if (stale) return;
          // A successful re-pull also clears an earlier load failure (ER-27):
          // the retryable error state must not outlive the data it described.
          setTasksError(null);
          setTaskHistory(res.tasks);
        })
        .catch((e: unknown) => logger.error('repository: terminal task refetch failed:', e));
      void refreshSyncItems(selectedRepo).catch(e => logger.error('repository: terminal item refetch failed:', e));
      void api.getRepository(selectedRepo)
        .then(detail => {
          if (!stale) setRepoDetail(detail);
        })
        .catch((e: unknown) => logger.error('repository: terminal detail refetch failed:', e));
    });
    return () => {
      stale = true;
      unsubscribe();
    };
  }, [onSyncEvent, selectedRepo, refreshSyncItems]);

  // The schedule editor is seeded once per selected repository, the first
  // time that repository's items are available. A terminal sync event
  // refreshes `syncItems` (a new array for the same repository): re-seeding
  // on every refresh used to silently discard the user's unsaved edits.
  const scheduleEditorSeededForRef = useRef<string | null>(null);
  useEffect(() => {
    const showsSelectedRepoItems = syncItems.length > 0 && syncItems.every(item => item.repo_id === selectedRepo);
    if (!selectedRepo || !showsSelectedRepoItems) {
      scheduleEditorSeededForRef.current = null;
      setScheduleFrequency('manual');
      setScheduleTime('');
      setScheduleDayOfWeek('1');
      return;
    }
    if (scheduleEditorSeededForRef.current === selectedRepo) return;
    scheduleEditorSeededForRef.current = selectedRepo;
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
      result = result.filter(r => repoMatchesSearch(r, searchQuery));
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

    // T5-A2: the account filter narrows what the other filters left to the repositories
    // the server listed for the selected account and list, by their ids. While those are
    // unknown (the list is being read, or a read failed before any succeeded) it narrows
    // nothing; the filter row above the table says what is going on.
    if (accountFilter.selection !== null && accountFilter.repoIds !== null) {
      const accountRepoIds = accountFilter.repoIds;
      result = result.filter(r => accountRepoIds.has(r.id));
    }

    // CT4 (§5.7): the fleet filter narrows by the member ids the server
    // listed — AND with the search, the status, the dock, the size range
    // and the account filter. While the members are being read the filter
    // narrows nothing; the fleet chip above the table says what is going
    // on.
    if (collectionFilter.selection !== null && collectionFilter.repoIds !== null) {
      const collectionRepoIds = collectionFilter.repoIds;
      result = result.filter(r => collectionRepoIds.has(r.id));
    }

    return result;
  }, [repositories, searchQuery, selectedDock, docks, filter, sizeRangeFilter, accountFilter.selection, accountFilter.repoIds, collectionFilter.selection, collectionFilter.repoIds]);

  const sortedRepos = useMemo(() => {
    return [...filteredRepos].sort((a, b) => {
      let cmp = 0;
      let nullsLast = false;
      switch (sortBy) {
        case 'name': cmp = a.repo.localeCompare(b.repo); break;
        case 'dock': cmp = (a.dock_names[0] || '').localeCompare(b.dock_names[0] || ''); break;
        case 'status': cmp = (STATUS_PRIORITY[a.aggregated_status] ?? 4) - (STATUS_PRIORITY[b.aggregated_status] ?? 4); break;
        case 'size': cmp = a.total_size - b.total_size; break;
        case 'created_at': {
          nullsLast = true;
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
      // For nullsLast columns, a null row stays after a dated row in both
      // directions (the negation below does not flip the null sentinel).
      if (nullsLast) {
        const aNull = sortBy === 'created_at' && !a.created_at;
        const bNull = sortBy === 'created_at' && !b.created_at;
        if (aNull !== bNull) return aNull ? 1 : -1;
        if (aNull && bNull) return 0;
      }
      return sortOrder === 'asc' ? cmp : -cmp;
    });
  }, [filteredRepos, sortBy, sortOrder]);

  // T5-A6: the table has repositories but shows none of them only because filters are at
  // work, and its empty state then names that cause. A library without a repository keeps
  // the "no repositories yet" state whatever the URL says.
  const hasActiveFilters = Boolean(filter) || searchQuery !== '' || selectedDock !== null
    || sizeRangeFilter !== 'all' || accountFilter.selection !== null || collectionFilter.selection !== null;
  const emptyReason = sortedRepos.length === 0 && repositories.length > 0 && hasActiveFilters
    ? 'filtered'
    : undefined;

  const handleClearFilters = useCallback(() => {
    // Every condition that narrows the list goes at once. The status, the search, the
    // account filter and the fleet filter live in the query string, so they leave in
    // one update of the URL.
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('filter');
      next.delete('search');
      next.delete(ACCOUNT_FILTER_PARAMS.account);
      next.delete(ACCOUNT_FILTER_PARAMS.list);
      next.delete(COLLECTION_FILTER_PARAM);
      next.delete('page');
      return next;
    }, { replace: true });
    setSearchQuery('');
    setSelectedDock(null);
    setSizeRangeFilter('all');
  }, [setSearchParams]);

  // LF-T2: write the page and its size back into the URL (replace, so the
  // history does not grow by one entry per click).
  const handlePageChange = useCallback((newPage: number) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (newPage <= 0) {
        next.delete('page');
      } else {
        next.set('page', String(newPage + 1));
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handlePageSizeChange = useCallback((newSize: number) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (newSize === DEFAULT_REPO_PAGE_SIZE) {
        next.delete('pageSize');
      } else {
        next.set('pageSize', String(newSize));
      }
      // Changing the page size can land the user past the last page: go home.
      next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  // LF-T2: resetting the page to the first one when a filter or sort changes.
  // Kept as a callback (not an effect) so it fires only when the user acts,
  // not on every render — and not when the deep-link effect sets searchParams.
  const resetPage = useCallback(() => {
    setSearchParams((prev) => {
      if (!prev.get('page')) return prev;
      const next = new URLSearchParams(prev);
      next.delete('page');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const handleSort = (column: 'name' | 'dock' | 'status' | 'size' | 'created_at') => {
    if (sortBy === column) {
      setSortPreference(prev => ({ by: prev.by, order: prev.order === 'asc' ? 'desc' : 'asc' }));
    } else {
      setSortPreference({ by: column, order: 'desc' });
    }
    resetPage();
  };

  const handleSearchChange = useCallback((value: string) => {
    setSearchQuery(value);
    resetPage();
  }, [resetPage]);

  const handleDockChange = useCallback((value: string | null) => {
    setSelectedDock(value);
    resetPage();
  }, [resetPage]);

  const handleSizeRangeChange = useCallback((value: 'all' | 'lt1gb' | '1to10gb' | 'gt10gb') => {
    setSizeRangeFilter(value);
    resetPage();
  }, [resetPage]);

  const handleSelectRepo = useCallback((repoId: string) => {
    setSelectedRepoIds(prev =>
      prev.includes(repoId) ? prev.filter(id => id !== repoId) : [...prev, repoId]
    );
  }, []);

  const handleSelectAllRepos = useCallback((pageRepoIds: string[], select: boolean) => {
    setSelectedRepoIds(prev => {
      if (select) {
        // T2-A3: add every row on the current page; rows on other pages stay.
        const next = new Set(prev);
        pageRepoIds.forEach(id => next.add(id));
        return Array.from(next);
      }
      return prev.filter(id => !pageRepoIds.includes(id));
    });
  }, []);

  const handleAction = async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
    switch (action) {
      case 'delete':
        setDeleteRepo(repo);
        break;
      case 'sync': {
        try {
          const items = await api.listSyncItems({ repo_id: repo.id });
          const syncableItems = items.filter(i => normalizeItemType(i.item_type) !== null);
          if (syncableItems.length === 0) {
            onToast({ message: t('noSyncItems'), type: 'info' });
            return;
          }
          const itemIds = syncableItems.map(i => i.id);
          const results = await api.preview(itemIds);

          results.forEach((result, idx) => {
            const item = syncableItems[idx];
            updateSyncItemState(item.id, 'syncing');
            ops.setActiveTask(item.id, result.task_id);
            registerActiveTask(item.id, result.task_id);
            ops.subscribeToTaskEventsTwoPhase(item.id, result.task_id, async (event) => {
              await refreshRepositories();
              if (selectedRepo) await refreshSyncItems(selectedRepo);
              if (isTaskFailureEvent(event)) {
                onToast(toastError(t, { message: event.error, errorCategory: event.category }, 'syncFailed'));
              } else if (TASK_PARKED_STATUSES.includes(event.status ?? '')) {
                // F1: parked previews reach this callback only because the
                // two-phase gate stopped auto-executing them — surface the
                // parked state as a warning, never as a fake success (same
                // shape as the polling fallback's awaiting branch).
                onToast({ message: event.error || t('statusAwaitingToast'), type: 'warning' });
              } else {
                onToast({ message: t('syncCompleted'), type: 'success' });
              }
            });
          });

          onToast({ message: t('syncing'), type: 'success' });
        } catch (e) {
          onToast(toastError(t, e, 'syncFailed'));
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
              ops.getEventSource(itemId)?.();
              ops.removeEventSource(itemId);
              // A task queued for a poll slot holds no interval: stop its waiter too.
              ops.cancelPollSlotWait(itemId);
              const iv = ops.getPollInterval(itemId);
              if (iv) { clearInterval(iv); ops.removePollInterval(itemId); if (ops.releasePollSlot) ops.releasePollSlot(); }
              ops.removeActiveTask(itemId);
              unregisterActiveTask(itemId);
              ops.removeTaskProgress(itemId);
              updateSyncItemState(itemId, 'idle');
            })
          ));

          await refreshRepositories();
          
          onToast({ message: t('cancelSuccess'), type: 'success' });
        } catch (e) {
          onToast(toastError(t, e, 'syncFailed'));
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
          onToast(toastError(t, e, 'syncFailed'));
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
          onToast(toastError(t, e, 'syncFailed'));
        }
        break;
      }
    }
  };

  const refreshReposAndItems = useCallback(async () => {
    await refreshRepositories();
    await refreshAllSyncItems();
  }, [refreshRepositories, refreshAllSyncItems]);

  const selectedRepoObjs = useMemo(
    () => sortedRepos.filter(r => selectedRepoIds.includes(r.id)),
    [sortedRepos, selectedRepoIds],
  );

  // handleAction is intentionally unmemoized (its ops dependency changes
  // every render); the ref keeps the latest copy without dep churn.
  const handleActionRef = useRef(handleAction);
  handleActionRef.current = handleAction;

  const handleBatchSyncRepos = useCallback(() => {
    // Parity with the per-row sync action: each repo's items get real
    // terminal event subscriptions and per-item completion toasts.
    setSelectedRepoIds([]);
    selectedRepoObjs.forEach(repo => { void handleActionRef.current('sync', repo); });
  }, [selectedRepoObjs]);

  const handleBatchPauseRepos = useCallback(() => {
    const entries = selectedRepoObjs.map(repo => ({
      id: repo.id,
      name: `${repo.owner}/${repo.repo}`,
      run: async () => {
        const items = await api.listSyncItems({ repo_id: repo.id });
        await Promise.all(items.map(i => api.updateSyncItem(i.id, { paused: true })));
      },
    }));
    setSelectedRepoIds([]);
    return runBatch(t('batchPauseRepos'), entries, { refresh: refreshReposAndItems, successKey: 'paused' });
  }, [selectedRepoObjs, runBatch, refreshReposAndItems, t]);

  const handleBatchResumeRepos = useCallback(() => {
    const entries = selectedRepoObjs.map(repo => ({
      id: repo.id,
      name: `${repo.owner}/${repo.repo}`,
      run: async () => {
        const items = await api.listSyncItems({ repo_id: repo.id });
        await Promise.all(items.map(i => api.updateSyncItem(i.id, { paused: false })));
      },
    }));
    setSelectedRepoIds([]);
    return runBatch(t('batchResumeRepos'), entries, { refresh: refreshReposAndItems, successKey: 'resumeSchedule' });
  }, [selectedRepoObjs, runBatch, refreshReposAndItems, t]);

  const handleBatchDeleteRepos = useCallback(() => {
    setBatchDeleteRepos(selectedRepoObjs);
    setSelectedRepoIds([]);
  }, [selectedRepoObjs]);

  const handleBatchDeleteReposConfirm = useCallback(async (result: BatchDeleteResult) => {
    // The modal stays open showing per-repo results until the user closes it.
    await refreshReposAndItems();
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
  }, [refreshReposAndItems, onToast, t]);

  // T14 (Wave D-B): the global page has no dock context, so batch
  // remove-from-dock goes through a proposal dialog. Repositories can
  // belong to several docks; only the (repo, dock) pairs the user checks
  // there are executed.
  const handleBatchRemoveFromDocks = useCallback(() => {
    setRemoveFromDockRepos(selectedRepoObjs);
    setSelectedRepoIds([]);
  }, [selectedRepoObjs]);

  const handleRemoveFromDockConfirm = useCallback((entries: RemoveFromDockEntry[]) => {
    setRemoveFromDockRepos([]);
    if (entries.length === 0) return;
    const batchEntries = entries.map(({ repoId, repoName, dockId, dockName }) => ({
      id: `${repoId}:${dockId}`,
      name: `${repoName} @ ${dockName}`,
      run: () => api.removeRepoFromDock(dockId, repoId).then(() => undefined),
    }));
    return runBatch(t('batchRemoveFromDock'), batchEntries, {
      refresh: refreshReposAndItems,
      successKey: 'removeFromDockSuccess',
    });
  }, [runBatch, refreshReposAndItems, t]);

  /* CT4: fleet membership of the selected repositories and the drawer. */

  // §5.4 (D8): how a fleet removal behaves — remove-only by default; the
  // `ask` setting makes every removal confirm first with the two explicit
  // paths (remove only / view delete options). The typed Settings shape
  // gets the key with CT6; until then the raw key is read with a narrow
  // cast (the collection_panel_visible precedent) and a missing key falls
  // back to the documented default: remove_only.
  const collectionRemovalBehavior =
    (settings as { collection_removal_behavior?: 'remove_only' | 'ask' } | null | undefined)
      ?.collection_removal_behavior ?? 'remove_only';

  // The drawer's fleet chips follow the repository detail; a membership
  // change re-reads it so a removed chip disappears at once.
  const selectedRepoRef = useRef(selectedRepo);
  selectedRepoRef.current = selectedRepo;
  const refetchRepoDetail = useCallback(() => {
    const repoId = selectedRepoRef.current;
    if (!repoId) return;
    api.getRepository(repoId)
      .then((detail) => {
        if (repoId === selectedRepoRef.current) setRepoDetail(detail);
      })
      .catch((e: unknown) => logger.error('repository: repo detail refetch failed:', e));
  }, []);

  /**
   * A fleet removal requested by the drawer's chip × or the batch toolbar
   * (§5.4). Remove-only by construction: whatever the behavior setting,
   * the only request on the remove path is the membership removal — a
   * delete needs the explicit "view delete options" path of the ask
   * confirm (INV-RC-5).
   */
  const requestRemoveFromCollection = useCallback((
    collectionId: string,
    collectionName: string,
    repos: RepositoryListItem[],
  ) => {
    if (repos.length === 0) return;
    if (collectionRemovalBehavior === 'ask') {
      setRemovalConfirm({ collectionId, collectionName, repos });
      return;
    }
    void membership.removeRepos(collectionId, collectionName, repos.map(r => r.id)).then((ok) => {
      if (ok) refetchRepoDetail();
    });
  }, [collectionRemovalBehavior, membership.removeRepos, refetchRepoDetail]);

  const selectedRepoObj = repositories.find(r => r.id === selectedRepo);

  const handleCloseDrawer = () => {
    setSelectedRepo(null);
    setSelectedSyncItem(null);
  };

  const handleSelectSyncItem = useCallback((id: string) => {
    setSelectedSyncItem(id);
  }, [setSelectedSyncItem]);

  // T17 (IN-26/US-33): the repo-level schedule editor writes the chosen
  // frequency to EVERY sync item under the repository. Previously the save
  // was a silent Promise.all overwriting N items. With more than one item
  // the save now requires an explicit confirmation naming the blast radius.
  const scheduleItemsCount = syncItems.length;
  const frequenciesDiffer = useMemo(() => {
    if (syncItems.length <= 1) return false;
    const first = syncItems[0]?.sync_frequency ?? null;
    return syncItems.some(item => (item.sync_frequency ?? null) !== first);
  }, [syncItems]);

  const performSaveSchedule = async () => {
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
      onToast(toastError(t, e, 'scheduleSaveFailed'));
    } finally {
      setScheduleSaving(false);
    }
  };

  const handleSaveSchedule = () => {
    if (scheduleItemsCount > 1) {
      setScheduleConfirmOpen(true);
      return;
    }
    void performSaveSchedule();
  };

  const handleConfirmSaveSchedule = async () => {
    setScheduleConfirmOpen(false);
    await performSaveSchedule();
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
      <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }} sx={{ flex: 1, display: 'flex', flexDirection: 'row', overflow: 'hidden', px: 0 }}>
        {/* Fleet panel (design §5.1): a collapsible column left of the
            table. `collection_panel_visible` is a settings key CT6 lands;
            until then the panel defaults to visible (true) and hides only
            when the key explicitly says so. A failure of the collections
            endpoints renders inside the panel only — it never blocks the
            repository list. The panel's selection is driven by the fleet
            filter (CT4 §5.7): a node click filters the table,「全部仓库」
            clears the filter, and the selection itself lives in the URL. */}
        {collectionPanelVisible && (
          <CollectionsPanel
            t={t}
            onToast={onToast}
            selection={{
              selectedId: collectionFilter.selection,
              onSelect: (id) => {
                resetPage();
                collectionFilter.setCollection(id);
              },
            }}
          />
        )}
        <Box sx={{ display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative', flex: 1, minWidth: 0 }}>
        <RepoToolbar
        docks={docks}
        selectedDock={selectedDock}
        searchQuery={searchQuery}
        onDockChange={handleDockChange}
        onSearchChange={handleSearchChange}
        onAddRepo={() => setShowRepoModal(true)}
        onBatchAddRepo={() => {
          if (!selectedDock) {
            onToast({ message: t('selectDockFirst'), type: 'warning' });
            return;
          }
          setShowBatchAddRepos(true);
        }}
        onImportFromAccount={() => setShowAccountImport(true)}
      />
      <Box sx={{ p: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden', position: 'relative', flex: 1 }}>
        {/* T4.5/T14 (US-15): selection finally leads somewhere. Remove-from-dock
            has no dock context on this page, so it opens the dock picker
            dialog (a repository may belong to several docks). */}
        {selectedRepoIds.length > 0 && (
          <BatchToolbar
            selectedCount={selectedRepoIds.length}
            itemType="repo"
            onClearSelection={() => setSelectedRepoIds([])}
            onSyncRepos={handleBatchSyncRepos}
            onPauseRepos={handleBatchPauseRepos}
            onResumeRepos={handleBatchResumeRepos}
            onAddToCollection={() => {
              setAddToCollectionRepos(selectedRepoObjs);
              setSelectedRepoIds([]);
            }}
            onRemoveFromCollection={collectionFilter.selection !== null ? () => {
              // §5.4: removal from the fleet that currently filters the
              // page — remove-only semantics, guarded by the behavior
              // setting like every other fleet removal.
              const collectionId = collectionFilter.selection;
              if (collectionId === null) return;
              const collectionName = collectionFilter.selectedCollection?.name ?? collectionId;
              const repos = selectedRepoObjs;
              setSelectedRepoIds([]);
              requestRemoveFromCollection(collectionId, collectionName, repos);
            } : undefined}
            onRemoveFromDock={handleBatchRemoveFromDocks}
            onDeleteRepos={handleBatchDeleteRepos}
          />
        )}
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
          onSizeRangeChange={handleSizeRangeChange}
          draggable
          accountFilter={{
            accounts: accountFilter.accounts,
            accountsLoading: accountFilter.accountsLoading,
            accountsLoadFailure: accountFilter.accountsLoadFailure,
            onReloadAccounts: () => { void accountFilter.reloadAccounts(); },
            selection: accountFilter.selection,
            onSelectionChange: accountFilter.setSelection,
            listStatus: accountFilter.selectedList,
            reposLoading: accountFilter.repoIdsStatus === 'loading',
            reposFailure: accountFilter.repoIdsFailure === null
              ? null
              : { error: accountFilter.repoIdsFailure.error, previous: accountFilter.repoIds !== null },
            onRetryRepos: accountFilter.retryRepoIds,
            listTruncated: accountFilter.listTruncated,
            syncing: accountFilter.syncing,
            syncFailure: accountFilter.syncFailure,
            onSync: () => { void accountFilter.syncSelectedList(); },
          }}
          collectionFilter={collectionFilter.selectedCollection !== null ? {
            collectionName: collectionFilter.selectedCollection.name,
            onClear: () => collectionFilter.setCollection(null),
          } : undefined}
          emptyReason={emptyReason}
          onClearFilters={handleClearFilters}
          page={currentPage}
          pageSize={currentPageSize}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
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
                  <IconButton size="small" onClick={handleCloseDrawer} aria-label={t('close')}><CloseOutlinedIcon /></IconButton>
                </Box>
              </Box>

              <Box sx={{ borderBottom: 1, borderColor: 'divider', px: 4 }}>
                <Tabs value={activeTab} onChange={(_, v: number) => setActiveTab(v)} variant="fullWidth">
                  <Tab label={t('repoTabOverview')} />
                  <Tab label={t('repoTabSyncItems')} />
                  <Tab label={<Tooltip title={t('navTaskHistory')} enterDelay={300}><span>{t('repoTabTasks')}</span></Tooltip>} />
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
                            <Link key={name} component={RouterLink} to={`/docks/${encodeURIComponent(dock.id)}`} sx={{ color: 'inherit', textDecoration: 'none' }}>
                              <Chip size="small" label={name} variant="outlined" clickable />
                            </Link>
                          ) : (
                            <Chip key={name} size="small" label={name} variant="outlined" />
                          );
                        }) || <Typography variant="body2">—</Typography>}
                      </Box>
                    </Box>
                    {/* CT4 (§5.3/§5.4): the fleets this repository belongs
                        to — chips from the repository detail's `collections`
                        field. The × removes that membership at once
                        (remove-only, INV-RC-5); 「编入船队」 opens the
                        fleet picker. */}
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('collectionNounPlural')}</Typography>
                      <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', justifyContent: 'flex-end', alignItems: 'center' }}>
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<AddOutlined />}
                          onClick={() => setAddToCollectionRepos([selectedRepoObj])}
                        >
                          {t('collectionModalTitle')}
                        </Button>
                        {(repoDetail?.collections ?? []).map((collectionRef) => (
                          <Chip
                            key={collectionRef.id}
                            size="small"
                            variant="outlined"
                            label={collectionRef.name}
                            onDelete={() => requestRemoveFromCollection(collectionRef.id, collectionRef.name, [selectedRepoObj])}
                            deleteIcon={(
                              <CancelOutlined
                                aria-label={t('collectionChipRemove')}
                                titleAccess={t('collectionChipRemove')}
                              />
                            )}
                          />
                        ))}
                        {(repoDetail?.collections ?? []).length === 0 && <Typography variant="body2">—</Typography>}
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
                      <RepositoryStatusChip status={selectedRepoObj.aggregated_status} />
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
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'nowrap' }}>{t('lastSync')}</Typography>
                      <Typography variant="body2">
                        {(() => {
                          // T17 (IN-36): use the items' completion timestamps
                          // (latest last_synced_at), not taskHistory[0].started_at
                          // (task START). Empty means "not synced yet" — shown,
                          // not hidden behind a conditional render.
                          const lastSyncedTimes = syncItems
                            .map(item => item.last_synced_at)
                            .filter((v): v is string => Boolean(v))
                            .map(v => new Date(v).getTime())
                            .filter(ts => !Number.isNaN(ts));
                          if (lastSyncedTimes.length === 0) return t('notSynced');
                          return formatDateTime(new Date(Math.max(...lastSyncedTimes)).toISOString());
                        })()}
                      </Typography>
                    </Box>
                    <Divider sx={{ my: 1 }} />
                    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography variant="subtitle2">{t('schedule')}</Typography>
                        {frequenciesDiffer && (
                          <Chip
                            size="small"
                            color="warning"
                            variant="outlined"
                            label={t('scheduleMixedFrequencies').replace('{count}', String(scheduleItemsCount))}
                          />
                        )}
                      </Box>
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
                                {t('lastSyncedLabel')} {formatDateTime(lastSynced)}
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
                                  {t('nextRun')} {formatDateTime(next.toISOString())}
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
                    syncPhases={ops.syncPhases}
                    onSync={ops.handleSync}
                    onCancel={ops.handleCancel}
                    onTogglePause={ops.handleTogglePause}
                    onEdit={ops.handleEditSyncItem}
                    onDelete={ops.handleDeleteSyncItemClick}
                    onSelect={handleSelectSyncItem}
                    onToast={onToast}
                    showMoveMenu={ops.showMoveMenu}
                    targetDockId={ops.targetDockId}
                    setTargetDockId={ops.updateTargetDockId}
                    moveMode={ops.moveMode}
                    setMoveMode={ops.updateMoveMode}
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
                  ) : tasksError ? (
                    <EmptyState
                      title={t('loadFailed')}
                      description={tasksError}
                      action={
                        <Button
                          variant="outlined"
                          size="small"
                          onClick={() => setTasksRetryTick(tick => tick + 1)}
                        >
                          {t('retry')}
                        </Button>
                      }
                    />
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
                                const normalizedType = normalizeItemType(snapshot.item_type);
                                if (normalizedType === 'source') itemType = t('source');
                                else if (normalizedType === 'release') itemType = t('releases');
                                else if (snapshot.item_type === 'mirror') itemType = t('mirror');
                                else if (snapshot.item_type) itemType = snapshot.item_type;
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
                                <TableCell>{formatDateTime(task.started_at)}</TableCell>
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
      </Box>
      </PageContainer>

      <Dialog open={scheduleConfirmOpen} onClose={() => setScheduleConfirmOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('scheduleConfirmTitle')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mt: 1 }}>
            {t('scheduleConfirmAppliesToAll').replace('{count}', String(scheduleItemsCount))}
          </Alert>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setScheduleConfirmOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="primary" onClick={handleConfirmSaveSchedule}>
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>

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
      {showAccountImport && (
        <AccountRepoImportModal
          open
          docks={docks}
          defaultDockId={selectedDock}
          onClose={() => setShowAccountImport(false)}
          onAdded={async () => {
            await refreshRepositories();
          }}
          onToast={onToast}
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
          onClose={() => ops.clearEditSyncItem()}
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
          onClose={() => ops.clearDeleteItem()}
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
      {batchDeleteRepos.length > 0 && (
        <BatchDeleteConfirmModal
          open={batchDeleteRepos.length > 0}
          onClose={() => setBatchDeleteRepos([])}
          repos={batchDeleteRepos}
          onConfirm={handleBatchDeleteReposConfirm}
        />
      )}
      {removeFromDockRepos.length > 0 && (
        <RemoveFromDockDialog
          open={removeFromDockRepos.length > 0}
          onClose={() => setRemoveFromDockRepos([])}
          repos={removeFromDockRepos}
          docks={docks}
          onConfirm={handleRemoveFromDockConfirm}
        />
      )}
      {addToCollectionRepos.length > 0 && (
        <AddToCollectionModal
          open
          repos={addToCollectionRepos}
          t={t}
          onToast={onToast}
          onClose={() => setAddToCollectionRepos([])}
          onAdded={refetchRepoDetail}
        />
      )}
      {removalConfirm && (
        /* §5.4 (D8): the `ask` confirm of a fleet removal — two explicit
           paths and nothing silent: remove only (the membership removal,
           the only request on this path), or view the delete options (the
           destructive flow stays the modal that previews and asks). */
        <Dialog open onClose={() => setRemovalConfirm(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('collectionRemovalAskTitle')}</DialogTitle>
          <DialogContent>
            <DialogContentText>
              {t('collectionRemovalAskText')
                .replace('{count}', String(removalConfirm.repos.length))
                .replace('{name}', removalConfirm.collectionName)}
            </DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRemovalConfirm(null)}>{t('cancel')}</Button>
            <Button
              onClick={() => {
                const pending = removalConfirm;
                setRemovalConfirm(null);
                void membership.removeRepos(
                  pending.collectionId,
                  pending.collectionName,
                  pending.repos.map(r => r.id),
                ).then((ok) => {
                  if (ok) refetchRepoDetail();
                });
              }}
            >
              {t('collectionRemovalRemoveOnly')}
            </Button>
            <Button
              color="error"
              onClick={() => {
                const pending = removalConfirm;
                setRemovalConfirm(null);
                // One repository opens the repo delete modal (with its
                // cascade preview); several open the established batch
                // delete confirm — the destructive flows the page already
                // owns, never a silent deletion.
                if (pending.repos.length === 1) setDeleteRepo(pending.repos[0]);
                else setBatchDeleteRepos(pending.repos);
              }}
            >
              {t('collectionRemovalViewDeleteOptions')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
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
      {ops.checksumMismatches && (
        // ER-06: no onClose — the dialog cannot be dismissed via ESC or
        // backdrop click. The conflict must be resolved with one of the
        // three actions or an explicit cancel.
        <Dialog open={!!ops.checksumMismatches} maxWidth="sm" fullWidth>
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
              <Button onClick={() => {
                // ER-06: explicit cancel — the backend marks the persisted
                // awaiting_confirmation task as cancelled (T9); the toast
                // states plainly that no conflict action was chosen.
                void ops.cancelChecksumConflict();
              }}>{t('cancel')}</Button>
            </Box>
          </DialogContent>
        </Dialog>
      )}
      {ops.releasePreview && ops.releasePreviewId && (
        <ReleaseSyncPreviewModal
          preview={ops.releasePreview}
          previewId={ops.releasePreviewId}
          itemName={ops.releasePreviewItemId ? resolveSyncItemName(ops.releasePreviewItemId) : undefined}
          onConfirm={ops.handleReleasePreviewConfirm}
          onCancel={ops.handleReleasePreviewCancel}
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
    </>
  );
}
