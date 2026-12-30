import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogContentText, DialogTitle, IconButton, TextField, Tooltip, Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import SailingOutlined from '@mui/icons-material/SailingOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { logger } from '../utils/logger';
import { toastError } from '../utils/errorMapping';
import {
  planCollectionDrop, useCollections, type CollectionToast,
} from '../hooks/useCollections';
import {
  COLLECTIONS_CHANGED_EVENT, COLLECTION_REPO_DROP_EVENT, COLLECTION_TREE_DROP_EVENT,
  useCollectionFilter, useCollectionMembership,
  type CollectionRepoDropDetail, type CollectionTreeDropDetail,
} from '../hooks/useCollectionMembership';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { useBatchOperations } from '../hooks/useBatchOperations';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import { normalizeItemType } from '../domain';
import type { Collection, CollectionStats, RepositoryListItem } from '../domain';
import { PageHeader, EmptyState, StatusDot } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageContainer } from './shared/PageContainer';
import { CollectionTree } from './CollectionsPanel';
import { RepoTable, DEFAULT_REPO_PAGE_SIZE } from './RepoTable';
import { BatchToolbar } from './BatchToolbar';
import { AddToCollectionModal } from './AddToCollectionModal';
import { RepoDeleteModal } from './RepoDeleteModal';
import { BatchDeleteConfirmModal, type BatchDeleteResult } from './BatchDeleteConfirmModal';
import { BatchProgressDialog } from './BatchProgressDialog';

/** Width of the fleet tree column (the repositories-page panel precedent). */
const TREE_WIDTH = 260;

/** The dock-page's status column order (the grid's status sort). */
const STATUS_PRIORITY: Record<string, number> = { synced: 0, partial: 1, failed: 2, not_synced: 3 };

/**
 * The all-zero stats of an empty fleet (C5-A3): a fleet with no members
 * reports zeros and no last sync, and a fleet created after the last
 * successful read reads the same until the read catches up.
 */
const ZERO_STATS: CollectionStats = {
  id: '',
  repo_count: 0,
  repo_count_recursive: 0,
  total_size: 0,
  item_count: 0,
  status_breakdown: { success: 0, failed: 0, paused: 0, in_progress: 0, other: 0 },
  last_sync_at: null,
};

/**
 * The five health buckets of the metrics bar (design §3.3), colored by the
 * canonical status → semantic color mapping (VI-12): success=green,
 * failed=red, in-progress=blue, paused/other=neutral. Labels come from the
 * i18n dictionary so each dot is named for tooltips and screen readers.
 */
const HEALTH_BUCKETS: { key: keyof CollectionStats['status_breakdown']; labelKey: 'collectionStatsBucketSuccess' | 'collectionStatsBucketFailed' | 'collectionStatsBucketPaused' | 'collectionStatsBucketInProgress' | 'collectionStatsBucketOther'; color: string }[] = [
  { key: 'success', labelKey: 'collectionStatsBucketSuccess', color: 'success.main' },
  { key: 'failed', labelKey: 'collectionStatsBucketFailed', color: 'error.main' },
  { key: 'in_progress', labelKey: 'collectionStatsBucketInProgress', color: 'info.main' },
  { key: 'paused', labelKey: 'collectionStatsBucketPaused', color: 'text.secondary' },
  { key: 'other', labelKey: 'collectionStatsBucketOther', color: 'text.secondary' },
];

export function CollectionsCenterView({ onToast }: { onToast: (t: CollectionToast) => void }) {
  const {
    t, settings, repositories, docks, refreshRepositories, refreshAllSyncItems,
    updateSyncItemState, setSelectedRepo,
  } = useConfig();
  const {
    registerActiveTask, unregisterActiveTask, acquirePollSlot, releasePollSlot,
    onOperationProgress, onOperationCompleted,
  } = useNotifications();
  const navigate = useNavigate();

  /* The fleet list, the tree mutations and their dialogs (panel precedent). */
  const {
    collections, loading, loadFailure, reload,
    createCollection, renameCollection, moveCollection, deleteCollection,
  } = useCollections({ t, onToast });

  /* The selection and the members (CT4's filter hook): the selection lives
     in the URL (`collection=<id>`, replace), the member ids come from the
     server with the tri-state include_descendants that carries the
     collection_filter_recursive setting (missing key reads as true), and a
     membership change re-reads them at once (§5.7). */
  const {
    selection, setCollection, repoIds, repoIdsStatus, retryRepoIds,
  } = useCollectionFilter({ t, onToast, settings });

  const membership = useCollectionMembership({ t, onToast });

  const refreshFn = useCallback(async () => {
    await refreshRepositories();
    await refreshAllSyncItems();
  }, [refreshRepositories, refreshAllSyncItems]);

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

  const { batchProgress, runBatch, retryBatchFailed, closeBatchProgress, cancel } = useBatchOperations({ onToast, t });

  /* ---------------- The metrics bar (§5.5, C5-A3/C5-A8). ---------------- */

  const [statsState, setStatsState] = useState<{
    list: CollectionStats[] | null;
    loading: boolean;
    failure: { error: unknown } | null;
  }>({ list: null, loading: true, failure: null });
  const statsSeq = useRef(0);

  const reloadStats = useCallback(async (): Promise<void> => {
    const seq = ++statsSeq.current;
    setStatsState(prev => ({ ...prev, loading: true }));
    try {
      const list = await api.listCollectionStats();
      if (seq !== statsSeq.current) return;
      setStatsState({ list, loading: false, failure: null });
    } catch (error) {
      if (seq !== statsSeq.current) return;
      logger.error('collections-center: failed to load fleet stats:', error);
      setStatsState(prev => ({ list: prev.list, loading: false, failure: { error } }));
    }
  }, []);

  useEffect(() => {
    void reloadStats();
  }, [reloadStats]);

  // C5-A5: a membership mutation (a drop, the picker, the batch remove)
  // announces itself on the window bus — the metrics follow at once, the
  // same event the fleet list and the member read listen to.
  useEffect(() => {
    const onChanged = () => { void reloadStats(); };
    window.addEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
  }, [reloadStats]);

  /* ---------------- Selection, breadcrumbs and members. ---------------- */

  const selectedCollection = useMemo(
    () => (selection === null ? null : collections.find(c => c.id === selection) ?? null),
    [collections, selection],
  );

  /** The selected fleet's ancestor chain, root first (§5.1's breadcrumb). */
  const ancestors = useMemo(() => {
    const chain: Collection[] = [];
    let current = selectedCollection;
    while (current) {
      chain.unshift(current);
      const parentId = current.parent_id;
      current = parentId !== null ? collections.find(c => c.id === parentId) ?? null : null;
    }
    return chain;
  }, [selectedCollection, collections]);

  const breadcrumbItems = useMemo(() => [
    { label: t('breadcrumbDashboard'), href: '/dashboard' },
    { label: t('collectionNounPlural'), onClick: () => setCollection(null) },
    ...ancestors.slice(0, -1).map(c => ({ label: c.name, onClick: () => setCollection(c.id) })),
    ...(selectedCollection ? [{ label: selectedCollection.name }] : []),
  ], [ancestors, selectedCollection, setCollection, t]);

  /** The grid's rows: every repository without a selection, the members with one. */
  const memberRepos = useMemo(() => {
    if (selection === null) return repositories;
    if (repoIds === null) return [];
    return repositories.filter(r => repoIds.has(r.id));
  }, [repositories, repoIds, selection]);

  const selectedStats = useMemo(
    () => (selection === null ? null : statsState.list?.find(s => s.id === selection) ?? ZERO_STATS),
    [statsState.list, selection],
  );

  /* ---------------- Fleet dialogs (create / delete). ---------------- */

  /** The create dialog's target: null = a root fleet, string = the parent id. */
  const [createParent, setCreateParent] = useState<string | null | undefined>(undefined);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openCreate = (parentId: string | null) => {
    setCreateParent(parentId);
    setCreateName('');
  };

  const handleCreate = async () => {
    if (createParent === undefined) return;
    const name = createName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const ok = await createCollection({ name, parent_id: createParent ?? undefined });
      if (ok) {
        setCreateParent(undefined);
        // A new fleet reports zeros until the stats read catches up; read it
        // now so selecting the fleet right away shows real numbers.
        void reloadStats();
      }
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const ok = await deleteCollection(deleteTarget.id);
      if (ok) {
        // The selection of a deleted fleet clears (the URL-name-it check of
        // the filter hook stays the fallback); the metrics lose the entry.
        if (selection === deleteTarget.id) setCollection(null);
        void reloadStats();
        setDeleteTarget(null);
      }
    } finally {
      setDeleting(false);
    }
  };

  /* ---------------- App-level drag dispatch (R6b, §5.2). ---------------- */

  // §5.2: a repository (single or a multi-select payload) released on a
  // fleet tree node joins that fleet — pure metadata, zero moveSyncItem
  // requests (INV-RC-1). The membership hook toasts the outcome (a batch
  // reports {added}/{skipped}) and announces COLLECTIONS_CHANGED_EVENT, so
  // the tree counts, the metrics bar and the member read all follow at
  // once (C5-A5). N:N by construction: no "sole ownership" question.
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;
  const addReposRef = useRef(membership.addRepos);
  addReposRef.current = membership.addRepos;
  useEffect(() => {
    const onRepoDrop = (event: Event) => {
      const detail = (event as CustomEvent<CollectionRepoDropDetail>).detail;
      if (!detail?.collectionId || !Array.isArray(detail.repoIds) || detail.repoIds.length === 0) return;
      const target = collectionsRef.current.find(c => c.id === detail.collectionId);
      void addReposRef.current(detail.collectionId, target?.name ?? detail.collectionId, detail.repoIds);
    };
    window.addEventListener(COLLECTION_REPO_DROP_EVENT, onRepoDrop);
    return () => window.removeEventListener(COLLECTION_REPO_DROP_EVENT, onRepoDrop);
  }, []);

  // A fleet node released over another node nests or sorts it — the same
  // plan the repositories-page panel runs (the shared-component parity of
  // C5-A6): a local cycle refusal, a toast on a cross-level move.
  const handleTreeDrop = useCallback((draggedId: string, targetId: string) => {
    const plan = planCollectionDrop(collections, draggedId, targetId);
    if (plan === null) return;
    if (plan.kind === 'cycle') {
      onToast({ message: t('collectionMoveIntoDescendant'), type: 'warning' });
      return;
    }
    if (plan.kind === 'nest') {
      const target = collections.find(c => c.id === targetId);
      void moveCollection(draggedId, plan.parentId, plan.position).then(ok => {
        if (ok && target) {
          onToast({
            message: t('collectionReparentedToast').replace('{name}', target.name),
            type: 'success',
          });
        }
      });
      return;
    }
    void moveCollection(draggedId, plan.parentId, plan.position);
  }, [collections, moveCollection, onToast, t]);

  const handleTreeDropRef = useRef(handleTreeDrop);
  handleTreeDropRef.current = handleTreeDrop;
  useEffect(() => {
    const onTreeDrop = (event: Event) => {
      const detail = (event as CustomEvent<CollectionTreeDropDetail>).detail;
      if (!detail?.draggedId || !detail?.targetId) return;
      handleTreeDropRef.current(detail.draggedId, detail.targetId);
    };
    window.addEventListener(COLLECTION_TREE_DROP_EVENT, onTreeDrop);
    return () => window.removeEventListener(COLLECTION_TREE_DROP_EVENT, onTreeDrop);
  }, []);

  /* ---------------- The member grid (§5.1). ---------------- */

  const [sortBy, setSortBy] = useState<'name' | 'dock' | 'status' | 'size' | 'created_at'>('name');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');
  const [sizeRangeFilter, setSizeRangeFilter] = useState<'all' | 'lt1gb' | '1to10gb' | 'gt10gb'>('all');
  const [repoPage, setRepoPage] = useState(0);
  const [repoPageSize, setRepoPageSize] = useState(DEFAULT_REPO_PAGE_SIZE);
  const [selectedRepoIds, setSelectedRepoIds] = useState<string[]>([]);

  const handleSort = (column: 'name' | 'dock' | 'status' | 'size' | 'created_at') => {
    if (sortBy === column) {
      setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortBy(column);
      setSortOrder('asc');
    }
    setRepoPage(0);
  };

  const sortedMemberRepos = useMemo(() => {
    return [...memberRepos].sort((a, b) => {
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
  }, [memberRepos, sortBy, sortOrder]);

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

  /** The rows the batch toolbar and the dialogs act on. */
  const selectedRepoObjs = useMemo(
    () => memberRepos.filter(r => selectedRepoIds.includes(r.id)),
    [memberRepos, selectedRepoIds],
  );

  /* Per-row actions — the dock-page precedent without the dock context. */
  const handleAction = useCallback(async (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => {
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
          const items = await api.listSyncItems({ repo_id: repo.id });
          const repoItemIds = new Set(items.map(i => i.id));
          const tasksToCancel: string[] = [];
          ops.activeTaskIds.forEach((_taskId, itemId) => {
            if (repoItemIds.has(itemId)) tasksToCancel.push(itemId);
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
          const items = await api.listSyncItems({ repo_id: repo.id });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
          const previousStates = items.map(i => ({ id: i.id, state: i.current_state }));
          items.forEach(i => updateSyncItemState(i.id, 'paused'));
          const results = await Promise.allSettled(items.map(i => api.updateSyncItem(i.id, { paused: true })));
          const failedCount = results.filter(r => r.status === 'rejected').length;
          if (failedCount > 0) {
            results.forEach((r, idx) => {
              if (r.status === 'rejected') {
                updateSyncItemState(items[idx].id, previousStates[idx].state);
              }
            });
            onToast({ message: `${t('syncFailed')}: ${failedCount}`, type: 'error' });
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
          const items = await api.listSyncItems({ repo_id: repo.id });
          onToast({ message: t('repoActionImpact').replace('{count}', String(items.length)), type: 'info' });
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
    }
  }, [onToast, t, updateSyncItemState, ops, refreshRepositories]);

  const handleActionRef = useRef(handleAction);
  handleActionRef.current = handleAction;

  const handleBatchSyncRepos = useCallback(() => {
    // Parity with the per-row sync action (the repositories-page batch).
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
    return runBatch(t('batchPauseRepos'), entries, { refresh: refreshFn, successKey: 'paused' });
  }, [selectedRepoObjs, runBatch, refreshFn, t]);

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
    return runBatch(t('batchResumeRepos'), entries, { refresh: refreshFn, successKey: 'resumeSchedule' });
  }, [selectedRepoObjs, runBatch, refreshFn, t]);

  /* Fleet membership of the selection (§5.4): remove-only by default, the
     `ask` setting makes every removal confirm first with the two explicit
     paths — remove only / view delete options. The typed Settings shape
     gets the key with CT6; until then the raw key is read with a narrow
     cast (the repositories-page precedent) and a missing key falls back to
     the documented default: remove_only. */
  const collectionRemovalBehavior =
    (settings as { collection_removal_behavior?: 'remove_only' | 'ask' } | null | undefined)
      ?.collection_removal_behavior ?? 'remove_only';

  const [removalConfirm, setRemovalConfirm] = useState<{
    collectionId: string;
    collectionName: string;
    repos: RepositoryListItem[];
  } | null>(null);

  /**
   * 「移出本船队」(C5-A4): remove-only by construction — whatever the
   * behavior setting, the only request on the remove path is the
   * membership removal; a delete needs the explicit "view delete options"
   * path of the ask confirm (INV-RC-5).
   */
  const requestRemoveFromCollection = useCallback(() => {
    if (selection === null || selectedRepoObjs.length === 0) return;
    const collection = collections.find(c => c.id === selection);
    const collectionName = collection?.name ?? selection;
    if (collectionRemovalBehavior === 'ask') {
      setRemovalConfirm({ collectionId: selection, collectionName, repos: selectedRepoObjs });
      return;
    }
    setSelectedRepoIds([]);
    void membership.removeRepos(selection, collectionName, selectedRepoObjs.map(r => r.id));
  }, [selection, selectedRepoObjs, collections, collectionRemovalBehavior, membership.removeRepos]);

  /* The destructive flows (§5.4): always the modal that previews and asks,
     never a silent deletion. */
  const [deleteRepo, setDeleteRepo] = useState<RepositoryListItem | null>(null);
  const [batchDeleteRepos, setBatchDeleteRepos] = useState<RepositoryListItem[]>([]);

  const handleBatchDeleteRepos = useCallback(() => {
    setBatchDeleteRepos(selectedRepoObjs);
    setSelectedRepoIds([]);
  }, [selectedRepoObjs]);

  const handleBatchDeleteReposConfirm = useCallback(async (result: BatchDeleteResult) => {
    // The modal stays open showing per-repo results until the user closes it.
    await refreshFn();
    // The deletion released fleet memberships server-side (INV-RC-3); the
    // metrics bar follows the refresh bus only in Phase 1b, so read now.
    void reloadStats();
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
  }, [refreshFn, reloadStats, onToast, t]);

  /* The add-to-fleet picker (§5.3, the CT4 selector reused). */
  const [addToCollectionRepos, setAddToCollectionRepos] = useState<RepositoryListItem[]>([]);

  const handleBatchAddToCollection = useCallback(() => {
    setAddToCollectionRepos(selectedRepoObjs);
    setSelectedRepoIds([]);
  }, [selectedRepoObjs]);

  /* ---------------- The metrics bar's values. ---------------- */

  const membersValue = selectedStats === null
    ? null
    : t('collectionStatsMembersValue')
      .replace('{direct}', String(selectedStats.repo_count))
      .replace('{recursive}', String(selectedStats.repo_count_recursive));
  const storageValue = selectedStats === null ? null : formatSize(selectedStats.total_size);
  const lastSyncValue = selectedStats === null
    ? null
    : selectedStats.last_sync_at === null
      ? t('collectionStatsNeverSynced')
      : formatRelativeTime(selectedStats.last_sync_at, t) ?? selectedStats.last_sync_at;

  /* ---------------- Render. ---------------- */

  return (
    <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }} sx={{ height: '100%', display: 'flex', flexDirection: 'column', overflow: 'hidden', px: 0 }}>
      <Box sx={{ p: 2, pb: 0 }}>
        <Breadcrumbs sx={{ mb: 1 }} items={breadcrumbItems} />
        {/* C5-A9: the page title is the page's h1 (VI-02). */}
        <PageHeader title={selectedCollection ? selectedCollection.name : t('collectionNounPlural')} />
      </Box>

      {/* The metrics bar (§5.5): members (direct/recursive), storage, sync
          health, last sync. A stats failure renders an error with a retry
          here and never blocks the member grid (C5-A8). */}
      <Box
        sx={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center', px: 2, py: 1, borderBottom: 1, borderColor: 'divider' }}
      >
        {statsState.failure ? (
          <>
            <Alert severity="error" icon={false} sx={{ py: 0 }}>{t('collectionStatsFailed')}</Alert>
            <Button
              size="small"
              variant="outlined"
              startIcon={<RefreshOutlined />}
              onClick={() => { void reloadStats(); }}
            >
              {t('retry')}
            </Button>
          </>
        ) : selection === null ? null : selectedStats === null ? (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CircularProgress size={16} />
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>{t('collectionStatsMembers')}</Typography>
          </Box>
        ) : (
          <>
            <Box>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>{t('collectionStatsMembers')}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{membersValue}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>{t('collectionStatsStorage')}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{storageValue}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>{t('collectionStatsHealth')}</Typography>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }} aria-label={t('collectionStatsHealth')}>
                {HEALTH_BUCKETS.map(bucket => (
                  <Tooltip key={bucket.key} title={t(bucket.labelKey)} enterDelay={200}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                      <StatusDot status="idle" size="small" color={bucket.color} />
                      <Typography variant="body2">{selectedStats.status_breakdown[bucket.key]}</Typography>
                    </Box>
                  </Tooltip>
                ))}
              </Box>
            </Box>
            <Box>
              <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block' }}>{t('lastSynced')}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 600 }}>{lastSyncValue}</Typography>
            </Box>
            {statsState.loading && statsState.list !== null && (
              <CircularProgress size={16} sx={{ alignSelf: 'center' }} />
            )}
          </>
        )}
      </Box>

      {/* The two columns: the shared fleet tree left, the member grid right. */}
      <Box sx={{ flex: 1, display: 'flex', overflow: 'hidden', minHeight: 0 }}>
        <Box
          component="aside"
          aria-label={t('collectionPanelTitle')}
          sx={{
            width: TREE_WIDTH, flexShrink: 0,
            display: 'flex', flexDirection: 'column',
            borderRight: 1, borderColor: 'divider',
            overflow: 'hidden', minHeight: 0,
          }}
        >
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 1 }}>
            <Typography variant="subtitle2" sx={{ flex: 1 }}>{t('collectionPanelTitle')}</Typography>
            <Tooltip title={t('collectionCreateRoot')}>
              <IconButton
                size="small"
                aria-label={t('collectionCreateRoot')}
                onClick={() => openCreate(null)}
              >
                <AddOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          </Box>
          {/* §5.2: the permanent drag-disambiguation line of the tree column. */}
          <Typography variant="caption" sx={{ px: 1, pb: 0.5, color: 'text.secondary' }}>
            {t('collectionDragHint')}
          </Typography>

          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
              <CircularProgress size={24} />
            </Box>
          ) : loadFailure ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', p: 1.5 }}>
              <Alert severity="error" sx={{ width: '100%' }}>{t('collectionLoadFailed')}</Alert>
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshOutlined />}
                onClick={() => { void reload(); }}
              >
                {t('retry')}
              </Button>
            </Box>
          ) : collections.length === 0 ? (
            /* C5-A7: no fleets — the create guidance plus the permanent
               clarification that fleets are pure metadata. */
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', p: 1.5, textAlign: 'center' }}>
              <SailingOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />
              <Typography variant="subtitle2">{t('collectionEmptyTitle')}</Typography>
              <Typography variant="body2" color="text.secondary">{t('collectionEmptyHint')}</Typography>
              <Button
                variant="contained"
                size="small"
                startIcon={<AddOutlined />}
                onClick={() => openCreate(null)}
              >
                {t('collectionCreateRoot')}
              </Button>
              <Typography variant="caption" color="text.secondary">{t('collectionClarify')}</Typography>
            </Box>
          ) : (
            <CollectionTree
              collections={collections}
              selectedId={selection}
              onSelect={setCollection}
              onRename={(id, name) => { void renameCollection(id, name); }}
              onCreateChild={(parentId) => openCreate(parentId)}
              onDelete={(id) => setDeleteTarget(collections.find(c => c.id === id) ?? null)}
              allItem={{
                label: t('collectionAllRepos'),
                selected: selection === null,
                onSelect: () => setCollection(null),
              }}
              t={t}
            />
          )}
        </Box>

        {/* The member grid (§5.1): compact table, checkbox multi-select into
            the batch toolbar, rows draggable onto the fleet tree. */}
        <Box
          sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', overflowY: 'auto', px: 2 }}
        >
          <Typography variant="overline" sx={{ color: 'text.secondary', display: 'block', mb: 1, mt: 1 }}>
            {t('collectionMembersLabel')} ({memberRepos.length})
          </Typography>

          {repoIdsStatus === 'failed' && selection !== null ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'flex-start', pb: 1 }}>
              <Alert severity="error">{t('collectionMembersFailed')}</Alert>
              <Button size="small" variant="outlined" startIcon={<RefreshOutlined />} onClick={retryRepoIds}>
                {t('retry')}
              </Button>
            </Box>
          ) : null}

          {repoIdsStatus === 'loading' && repoIds === null && selection !== null ? (
            <Box
              sx={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', alignItems: 'center', gap: 1, py: 4 }}
              aria-live="polite"
              aria-label={t('collectionMembersLoading')}
            >
              <CircularProgress size={24} />
            </Box>
          ) : selection !== null && memberRepos.length === 0 && repoIdsStatus !== 'failed' ? (
            /* C5-A7: a fleet with no members — guidance to drag repositories
               in or add them through the picker. */
            <EmptyState
              illustration={<SailingOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
              title={t('collectionMembersEmptyTitle')}
              description={t('collectionMembersEmptyHint')}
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
                  onAddToCollection={handleBatchAddToCollection}
                  onRemoveFromCollection={selection !== null ? requestRemoveFromCollection : undefined}
                  onDeleteRepos={handleBatchDeleteRepos}
                />
              )}
              {/* C5-A9: the grid is a focusable region with its name. */}
              <Box
                role="region"
                aria-label={t('collectionMembersLabel')}
                tabIndex={0}
                sx={{ outline: 'none', '&:focus-visible': { outline: '2px solid', outlineColor: 'primary.main', borderRadius: 1 } }}
              >
                <RepoTable
                  repos={sortedMemberRepos}
                  sortBy={sortBy}
                  sortOrder={sortOrder}
                  onSort={handleSort}
                  onOpenDrawer={(repoId: string) => {
                    // The shared context selection a row click makes, plus
                    // the route where the drawer lives.
                    setSelectedRepo(repoId);
                    navigate('/repositories');
                  }}
                  onAction={handleAction}
                  getHasActiveTasks={getHasActiveTasks}
                  getIsPaused={getIsPaused}
                  selectedRepoIds={selectedRepoIds}
                  onSelectRepo={handleSelectRepo}
                  onSelectAllRepos={handleSelectAllRepos}
                  sizeRangeFilter={sizeRangeFilter}
                  onSizeRangeChange={(filter) => { setSizeRangeFilter(filter); setRepoPage(0); }}
                  draggable
                  page={repoPage}
                  pageSize={repoPageSize}
                  onPageChange={setRepoPage}
                  onPageSizeChange={(size) => { setRepoPageSize(size); setRepoPage(0); }}
                />
              </Box>
            </>
          )}
        </Box>
      </Box>

      {/* The create dialog (the panel's, host-owned). */}
      {createParent !== undefined && (
        <Dialog open onClose={() => setCreateParent(undefined)} maxWidth="xs" fullWidth>
          <DialogTitle>
            {createParent === null ? t('collectionCreateRoot') : t('collectionCreateChild')}
          </DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
              size="small"
              fullWidth
              margin="dense"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={t('collectionNamePlaceholder')}
              inputProps={{ 'aria-label': t('collectionNamePlaceholder') }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void handleCreate(); }
              }}
              error={createName.trim() === '' && createName.length > 0}
              helperText={createName.trim() === '' && createName.length > 0
                ? t('collectionNameRequired')
                : undefined}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateParent(undefined)}>{t('cancel')}</Button>
            <Button
              variant="contained"
              disabled={createName.trim() === '' || creating}
              onClick={() => { void handleCreate(); }}
            >
              {t('confirm')}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* The fleet delete confirm (C3-A5 semantics: children move up,
          memberships released, repositories and files untouched). */}
      {deleteTarget && (
        <Dialog open onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('collectionDeleteTitle')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 1, wordBreak: 'break-word' }}>
              {deleteTarget.name}
            </Typography>
            <DialogContentText>{t('collectionDeleteConfirmText')}</DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeleteTarget(null)}>{t('cancel')}</Button>
            {/* VI-11: destructive confirms are error contained app-wide. */}
            <Button color="error" variant="contained" disabled={deleting} onClick={() => { void handleDelete(); }}>
              {t('confirm')}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {/* The destructive flows (§5.4): the modals that preview and ask. */}
      {deleteRepo && (
        <RepoDeleteModal
          repo={deleteRepo}
          onClose={() => setDeleteRepo(null)}
          onDeleted={async () => {
            setDeleteRepo(null);
            await refreshFn();
            void reloadStats();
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

      {/* The add-to-fleet picker (§5.3, the CT4 selector). */}
      {addToCollectionRepos.length > 0 && (
        <AddToCollectionModal
          open
          repos={addToCollectionRepos}
          t={t}
          onToast={onToast}
          onClose={() => setAddToCollectionRepos([])}
        />
      )}

      {/* §5.4 (D8): the `ask` confirm of a fleet removal — two explicit
          paths and nothing silent: remove only (the membership removal, the
          only request on this path), or view the delete options (the
          destructive flows stay the modals that preview and ask). */}
      {removalConfirm && (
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
                );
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
                // delete confirm.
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
    </PageContainer>
  );
}
