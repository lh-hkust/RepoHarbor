import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { Box, Typography, Autocomplete, TextField, CircularProgress, Alert, Button, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Checkbox, Select, MenuItem, Collapse, TableSortLabel, Snackbar, FormControl, InputLabel, RadioGroup, FormControlLabel, Radio } from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { useBatchOperations, createSyncBatchEntry } from '../hooks/useBatchOperations';
import { useUrlState } from '../hooks/useUrlState';
import { useDebouncedSearchValue } from '../hooks/useDebouncedSearchValue';
import { useSortPreference } from '../hooks/useSortPreference';
import { api } from '../api';
import { SyncItemTableRow } from './SyncItemTableRow';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { SourceSyncConfirmModal } from './SourceSyncConfirmModal';
import { BatchToolbar } from './BatchToolbar';
import { BatchEditPropertiesModal } from './BatchEditPropertiesModal';
import { BatchProgressDialog } from './BatchProgressDialog';
import { EmptyState, FilterSelect, SearchField } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageHeader } from './shared/PageHeader';
import { PageContainer } from './shared/PageContainer';
import { SIZE_RANGES } from '../utils/format';
import {
  createSyncItemLookup,
  formatSyncItemName,
  sortSyncItems,
  syncItemMatchesSearch,
  type SyncItemSortBy,
} from '../utils/syncItemFilter';
import type { RepositoryListItem, DockListItem, ItemPatch, SyncItem } from '../domain';
import { normalizeItemType } from '../domain';

// H22: URL-synced filter defaults. `repo_id`/`dock_id` keep the existing
// deep-link key names (drawer / drag-drop toast links), so those links now
// land on a live two-way filter; `q`/`status`/`type` are short keys that do
// not collide with them.
const FILTER_DEFAULTS: { q: string; status: string; type: string; repo_id: string | null; dock_id: string | null } = {
  q: '', status: 'all', type: 'all', repo_id: null, dock_id: null,
};

export function SyncItemManagementView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, allSyncItems, allSyncItemsLoading, allSyncItemsError, refreshAllSyncItems, repositories, docks, updateSyncItemState, selectedRepo, setSelectedRepo, refreshSyncItems } = useConfig();
  const { registerActiveTask, unregisterActiveTask, onOperationProgress, onOperationCompleted, acquirePollSlot, releasePollSlot } = useNotifications();

  // H22: the five list filters sync to the URL (shareable views, back/forward
  // keeps them; deep links land on a live filter and user picks write back).
  // The "all"/empty options write ''/null so their params are removed. Sort
  // and size range stay local state by scope discipline.
  const [urlFilters, setUrlFilters] = useUrlState(FILTER_DEFAULTS);
  const searchQuery = urlFilters.q;
  // The search box echoes typing locally and writes the q param (still the
  // filter's single source of truth) once typing pauses for 300ms, so the
  // list does not re-filter per keystroke; clearing writes back immediately.
  const [searchInput, setSearchInput] = useDebouncedSearchValue(
    searchQuery,
    (value) => setUrlFilters({ q: value }, { replace: true }),
  );
  const statusFilter = urlFilters.status || 'all';
  const typeFilter = urlFilters.type || 'all';
  const filterRepoId = urlFilters.repo_id || null;
  const filterDockId = urlFilters.dock_id || null;
  // Marks the repo the user last picked in the page filter: the repo_id deep
  // link drives the globally selected repository (T18 semantics), but a user
  // pick narrows only this page's filter, exactly like before.
  const userRepoPickRef = useRef<string | null>(null);
  // D-03/D-04: default sort is last_synced_at desc — the user cares most
  // about what just synced or is about to. Persisted per browser so a
  // refresh keeps the chosen column and direction.
  const [syncSortPreference, setSyncSortPreference] = useSortPreference<SyncItemSortBy>(
    'repoharbor:syncItemListSort',
    'last_synced_at',
    'desc',
  );
  const syncSortBy = syncSortPreference.by;
  const syncSortOrder = syncSortPreference.order;
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [selectedRepoForAdd, setSelectedRepoForAdd] = useState<string | null>(null);
  // T4.6: batch move / delete / edit-properties dialogs (components reused).
  const [confirmBatchDeleteOpen, setConfirmBatchDeleteOpen] = useState(false);
  const [showBatchMove, setShowBatchMove] = useState(false);
  const [batchMoveTargetDockId, setBatchMoveTargetDockId] = useState('');
  const [batchMoveMode, setBatchMoveMode] = useState<'item-only' | 'with-files'>('item-only');
  const [confirmBatchMoveOpen, setConfirmBatchMoveOpen] = useState(false);
  const [showBatchEdit, setShowBatchEdit] = useState(false);

  useEffect(() => {
    refreshAllSyncItems();
  }, [refreshAllSyncItems]);

  // The repo_id deep link (drawer/toast links, back/forward) drives the
  // globally selected repository, exactly as before — but only when the value
  // arrived from the URL: the ref holds the repo the user last picked in the
  // page filter, whose write-back must not touch the global selection.
  // T18 (IN-30): the dock_id deep link only narrows this page's dock filter
  // and never touches the globally selected repository — now handled by the
  // URL state itself.
  useEffect(() => {
    if (filterRepoId && filterRepoId !== userRepoPickRef.current) {
      setSelectedRepo(filterRepoId);
    }
  }, [filterRepoId, setSelectedRepo]);

  const refreshFn = useCallback(async () => {
    await refreshAllSyncItems();
    if (selectedRepo) {
      await refreshSyncItems(selectedRepo);
    }
  }, [refreshAllSyncItems, refreshSyncItems, selectedRepo]);

  const repoMap = useMemo(() => {
    const m = new Map<string, RepositoryListItem>();
    repositories.forEach(r => m.set(r.id, r));
    return m;
  }, [repositories]);

  const dockMap = useMemo(() => {
    const m = new Map<string, DockListItem>();
    docks.forEach(d => m.set(d.id, d));
    return m;
  }, [docks]);

  const itemLookup = useMemo(
    () => createSyncItemLookup(repoMap.values(), dockMap.values()),
    [repoMap, dockMap],
  );

  const filteredItems = useMemo(() => {
    const range = SIZE_RANGES[syncSizeRangeIndex];
    const result = allSyncItems.filter(item => {
      if (range.min !== undefined && item.storage_size < range.min) return false;
      if (range.max !== undefined && item.storage_size >= range.max) return false;
      if (filterRepoId && item.repo_id !== filterRepoId) return false;
      if (filterDockId && item.dock_id !== filterDockId) return false;
      if (statusFilter !== 'all' && item.last_status !== statusFilter) return false;
      if (typeFilter !== 'all' && normalizeItemType(item.item_type) !== typeFilter) return false;
      if (!syncItemMatchesSearch(item, searchQuery, itemLookup)) return false;
      return true;
    });
    return sortSyncItems(result, syncSortBy, syncSortOrder, itemLookup);
  }, [allSyncItems, syncSizeRangeIndex, filterRepoId, filterDockId, statusFilter, typeFilter, searchQuery, syncSortBy, syncSortOrder, itemLookup]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const toggleSelectAll = useCallback(() => {
    setSelectedIds(prev => {
      if (prev.size === filteredItems.length) return new Set();
      return new Set(filteredItems.map(item => item.id));
    });
  }, [filteredItems]);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const handleSortChange = useCallback((column: SyncItemSortBy) => {
    if (syncSortBy === column) {
      setSyncSortPreference(prev => ({ by: prev.by, order: prev.order === 'asc' ? 'desc' : 'asc' }));
    } else {
      setSyncSortPreference({ by: column, order: 'asc' });
    }
  }, [syncSortBy, setSyncSortPreference]);

  // T4.6: shared batch runner (real per-item results, real retry, delayed
  // dialog for quick reversible batches).
  const { batchProgress, batchRunning, runBatch, retryBatchFailed, closeBatchProgress, cancel } = useBatchOperations({ onToast, t });

  const selectedItems = useMemo(
    () => filteredItems.filter(item => selectedIds.has(item.id)),
    [filteredItems, selectedIds],
  );

  const getSyncItemName = useCallback((item: SyncItem) => {
    return formatSyncItemName(item, itemLookup);
  }, [itemLookup]);

  /**
   * T2: resolves a sync item's DbItemNamer-shaped name for the preview
   * dialogs' titles. Items missing from the collection leave the fallback
   * to the caller (the hook's weak name).
   */
  const resolveSyncItemName = useCallback((itemId: string) => {
    const item = allSyncItems.find(i => i.id === itemId);
    return item ? formatSyncItemName(item, itemLookup) : undefined;
  }, [allSyncItems, itemLookup]);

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

  // US-14: pause/resume are reversible — no confirmation dialog.
  const handleBatchPause = useCallback(() => {
    const entries = selectedItems.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => { await api.updateSyncItem(item.id, { paused: true }); },
    }));
    clearSelection();
    return runBatch(t('syncItemPause'), entries, {
      showDelayMs: 2000,
      refresh: refreshAllSyncItems,
      successKey: 'syncItemBatchPausedToast',
    });
  }, [selectedItems, getSyncItemName, clearSelection, runBatch, refreshAllSyncItems, t]);

  const handleBatchResume = useCallback(() => {
    const entries = selectedItems.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => { await api.updateSyncItem(item.id, { paused: false }); },
    }));
    clearSelection();
    return runBatch(t('syncItemResume'), entries, {
      showDelayMs: 2000,
      refresh: refreshAllSyncItems,
      successKey: 'syncItemBatchResumedToast',
    });
  }, [selectedItems, getSyncItemName, clearSelection, runBatch, refreshAllSyncItems, t]);

  // FB-07 + ER-10: batch sync counts real task terminal states.
  const handleBatchSync = useCallback(() => {
    const entries = selectedItems.map(item =>
      createSyncBatchEntry(item, ops.handleSync, getSyncItemName(item), t('syncFailed')),
    );
    clearSelection();
    return runBatch(t('batchSyncItems'), entries, { refresh: refreshAllSyncItems });
  }, [selectedItems, ops.handleSync, getSyncItemName, clearSelection, runBatch, refreshAllSyncItems, t]);

  const handleBatchDelete = useCallback(() => {
    const entries = selectedItems.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: () => api.deleteSyncItem(item.id, false).then(() => undefined),
    }));
    clearSelection();
    return runBatch(t('batchDeleteSyncItems'), entries, { refresh: refreshAllSyncItems });
  }, [selectedItems, getSyncItemName, clearSelection, runBatch, refreshAllSyncItems, t]);

  const handleBatchMove = useCallback(() => {
    if (!batchMoveTargetDockId) return;
    const entries = selectedItems.map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: () => api.moveSyncItem(item.id, batchMoveTargetDockId, batchMoveMode === 'with-files').then(() => undefined),
    }));
    clearSelection();
    setShowBatchMove(false);
    setBatchMoveTargetDockId('');
    return runBatch(t('batchMoveTitle'), entries, { refresh: refreshAllSyncItems });
  }, [batchMoveTargetDockId, batchMoveMode, selectedItems, getSyncItemName, clearSelection, runBatch, refreshAllSyncItems, t]);

  // The batch edit modal applies each item itself; this only finalizes.
  const handleBatchEditApply = useCallback(async () => {
    setShowBatchEdit(false);
    clearSelection();
    await refreshAllSyncItems();
  }, [clearSelection, refreshAllSyncItems]);

  const filterRepoObj = useMemo(() => repositories.find(r => r.id === filterRepoId) || null, [repositories, filterRepoId]);

  const allSelected = filteredItems.length > 0 && selectedIds.size === filteredItems.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < filteredItems.length;
  const showEmpty = !allSyncItemsLoading && !allSyncItemsError && allSyncItems.length === 0;
  const showList = !allSyncItemsLoading && !allSyncItemsError && allSyncItems.length > 0;

  return (
    <PageContainer>
      <Breadcrumbs items={[{ label: t('breadcrumbDashboard'), href: '/dashboard' }, { label: t('navSyncItems') }]} sx={{ mb: 2 }} />
      <PageHeader
        title={t('syncItemManagementTitle')}
        actions={
          <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setShowAddSyncItem(true)}>
            {t('addSyncItem')}
          </Button>
        }
      />

      {allSyncItemsLoading && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress />
        </Box>
      )}

      {allSyncItemsError && (
        <Alert severity="error" sx={{ mb: 2 }} action={
          <Button color="inherit" size="small" onClick={() => refreshAllSyncItems()}>
            {t('retry')}
          </Button>
        }>
          {t('allSyncItemsLoadError')}: {allSyncItemsError}
        </Alert>
      )}

      {showEmpty && (
        <EmptyState
          illustration={<SyncOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
          title={t('emptyStateSyncItemsTitle')}
          description={t('emptyStateSyncItemsDesc')}
          action={<Button variant="contained" startIcon={<AddOutlined />} onClick={() => setShowAddSyncItem(true)}>{t('addSyncItem')}</Button>}
        />
      )}

      {showList && (
        <>
          <Box sx={{ display: 'flex', gap: 1, pb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
            <Autocomplete
              options={repositories}
              getOptionLabel={(option: RepositoryListItem) => `${option.owner}/${option.repo}`}
              value={filterRepoObj}
              onChange={(_e, value) => {
                userRepoPickRef.current = value?.id ?? null;
                setUrlFilters({ repo_id: value?.id ?? null });
              }}
              renderInput={(params) => (
                <TextField {...params} placeholder={t('filterByRepo')} size="small" sx={{ minWidth: 200 }} />
              )}
              aria-label={t('filterByRepo')}
            />
            <FilterSelect
              label={t('filterByDock')}
              value={filterDockId || ''}
              onChange={(v) => setUrlFilters({ dock_id: v || null })}
              displayEmpty
              minWidth={140}
              renderValue={(value) => value ? (dockMap.get(value as string)?.name || '') : t('allDocks')}
              ariaLabel={t('filterByDock')}
            >
              <MenuItem value="">{t('allDocks')}</MenuItem>
              {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </FilterSelect>
            <SearchField
              placeholder={t('searchItems')}
              value={searchInput}
              onChange={setSearchInput}
              clearLabel={t('searchClear')}
              fullWidth={false}
              minWidth={180}
              sx={{ flexGrow: 1 }}
            />
            <Button
              size="small"
              variant="outlined"
              onClick={() => setShowFilters(!showFilters)}
              aria-expanded={showFilters}
            >
              {t('moreFilters')}
            </Button>
            <Collapse in={showFilters} sx={{ width: '100%' }}>
              <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', pt: 1 }}>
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
                <FilterSelect
                  label={t('status')}
                  value={statusFilter}
                  onChange={(v) => setUrlFilters({ status: v === 'all' ? '' : v })}
                  minWidth={120}
                  ariaLabel={t('status')}
                >
                  <MenuItem value="all">{t('allStatuses')}</MenuItem>
                  <MenuItem value="success">{t('statusSuccess')}</MenuItem>
                  <MenuItem value="failed">{t('statusFailed')}</MenuItem>
                  <MenuItem value="running">{t('statusRunning')}</MenuItem>
                  <MenuItem value="pending">{t('statusPending')}</MenuItem>
                  <MenuItem value="cancelled">{t('statusCancelled')}</MenuItem>
                  <MenuItem value="interrupted">{t('statusInterrupted')}</MenuItem>
                </FilterSelect>
                <FilterSelect
                  label={t('type')}
                  value={typeFilter}
                  onChange={(v) => setUrlFilters({ type: v === 'all' ? '' : v })}
                  minWidth={120}
                  ariaLabel={t('type')}
                >
                  <MenuItem value="all">{t('allTypes')}</MenuItem>
                  <MenuItem value="source">{t('source')}</MenuItem>
                  <MenuItem value="release">{t('releases')}</MenuItem>
                </FilterSelect>
              </Box>
            </Collapse>
          </Box>

          {selectedIds.size > 0 && (
            <Box sx={{ mb: 1 }}>
              <BatchToolbar
                selectedCount={selectedIds.size}
                itemType="syncItem"
                onClearSelection={clearSelection}
                onSyncSyncItems={handleBatchSync}
                onPauseSyncItems={handleBatchPause}
                onResumeSyncItems={handleBatchResume}
                onMoveSyncItems={() => setShowBatchMove(true)}
                onDeleteSyncItems={() => setConfirmBatchDeleteOpen(true)}
              />
              <Box sx={{ px: 0.5, pt: 0.5 }}>
                <Button size="small" variant="outlined" onClick={() => setShowBatchEdit(true)}>
                  {t('batchEditPropertiesTitle')}
                </Button>
              </Box>
            </Box>
          )}

          <TableContainer component={Box} sx={{ overflowX: 'auto' }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={allSelected}
                      indeterminate={someSelected}
                      onChange={toggleSelectAll}
                    />
                  </TableCell>
                  <TableCell sortDirection={syncSortBy === 'name' ? syncSortOrder : false}>
                    <TableSortLabel
                      active={syncSortBy === 'name'}
                      direction={syncSortBy === 'name' ? syncSortOrder : 'asc'}
                      onClick={() => handleSortChange('name')}
                    >
                      {t('repository')}
                    </TableSortLabel>
                  </TableCell>
                  <TableCell>{t('dock')}</TableCell>
                  <TableCell>{t('type')}</TableCell>
                  <TableCell sortDirection={syncSortBy === 'branch' ? syncSortOrder : false}>
                    <TableSortLabel
                      active={syncSortBy === 'branch'}
                      direction={syncSortBy === 'branch' ? syncSortOrder : 'asc'}
                      onClick={() => handleSortChange('branch')}
                    >
                      {t('branch')}
                    </TableSortLabel>
                  </TableCell>
                  <TableCell>{t('status')}</TableCell>
                  <TableCell sortDirection={syncSortBy === 'size' ? syncSortOrder : false}>
                    <TableSortLabel
                      active={syncSortBy === 'size'}
                      direction={syncSortBy === 'size' ? syncSortOrder : 'asc'}
                      onClick={() => handleSortChange('size')}
                    >
                      {t('size')}
                    </TableSortLabel>
                  </TableCell>
                  <TableCell sortDirection={syncSortBy === 'last_synced_at' ? syncSortOrder : false}>
                    <TableSortLabel
                      active={syncSortBy === 'last_synced_at'}
                      direction={syncSortBy === 'last_synced_at' ? syncSortOrder : 'asc'}
                      onClick={() => handleSortChange('last_synced_at')}
                    >
                      {t('lastSynced')}
                    </TableSortLabel>
                  </TableCell>
                  <TableCell>{t('actions')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredItems.map(item => (
                  <SyncItemTableRow
                    key={item.id}
                    item={item}
                    repo={repoMap.get(item.repo_id)}
                    dock={dockMap.get(item.dock_id)}
                    isSelected={selectedIds.has(item.id)}
                    isMoveMenuOpen={ops.showMoveMenu === item.id}
                    taskProgress={ops.taskProgress.get(item.id)}
                    syncPhase={ops.syncPhases.get(item.id)}
                    docks={docks}
                    targetDockId={ops.targetDockId}
                    moveMode={ops.moveMode}
                    moveMenuRef={ops.moveMenuRef}
                    onToggleSelect={toggleSelect}
                    onSync={ops.handleSync}
                    onCancel={ops.handleCancel}
                    onTogglePause={ops.handleTogglePause}
                    onEdit={ops.handleEditSyncItem}
                    onToggleMoveMenu={ops.handleToggleMoveMenu}
                    onSetTargetDockId={ops.updateTargetDockId}
                    onSetMoveMode={ops.updateMoveMode}
                    onMoveItem={ops.handleMoveItem}
                    onDelete={ops.handleDeleteSyncItemClick}
                  />
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        </>
      )}

      {showAddSyncItem && (
        <AddSyncItemModal
          repoId={selectedRepoForAdd || undefined}
          owner={repositories.find(r => r.id === selectedRepoForAdd)?.owner || ''}
          repo={repositories.find(r => r.id === selectedRepoForAdd)?.repo || ''}
          docks={docks}
          repositories={repositories}
          onRepoChange={(repoId) => setSelectedRepoForAdd(repoId)}
          onClose={() => { setShowAddSyncItem(false); setSelectedRepoForAdd(null); }}
          onToast={onToast}
          onCreated={async () => {
            await refreshAllSyncItems();
            if (selectedRepo) await refreshSyncItems(selectedRepo);
          }}
        />
      )}

      {ops.editSyncItem && (
        <AddSyncItemModal
          repoId={ops.editSyncItem.repo_id}
          owner={repositories.find(r => r.id === ops.editSyncItem!.repo_id)?.owner || ''}
          repo={repositories.find(r => r.id === ops.editSyncItem!.repo_id)?.repo || ''}
          docks={docks}
          editItem={ops.editSyncItem}
          repositories={repositories}
          onRepoChange={(repoId) => setSelectedRepo(repoId)}
          onClose={() => ops.clearEditSyncItem()}
          onToast={onToast}
          onCreated={async () => {
            await refreshAllSyncItems();
            if (selectedRepo) await refreshSyncItems(selectedRepo);
          }}
        />
      )}

      {ops.deleteItemId && (
        <ConfirmDeleteModal
          type="item"
          id={ops.deleteItemId}
          onConfirm={ops.handleDeleteSyncItem}
          onClose={() => ops.clearDeleteItem()}
        />
      )}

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

      {/* T4.6: batch delete confirmation (records only; local files kept). */}
      <Dialog open={confirmBatchDeleteOpen} onClose={() => setConfirmBatchDeleteOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmBatchDeleteSyncItemsTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmBatchDeleteSyncItemsMessage').replace('{count}', String(selectedIds.size))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmBatchDeleteOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" color="error" onClick={() => { setConfirmBatchDeleteOpen(false); handleBatchDelete(); }}>
            {t('delete')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* T4.6: batch move dialog (same pattern as the dock detail view). */}
      <Dialog open={showBatchMove} onClose={() => setShowBatchMove(false)} maxWidth="xs" fullWidth>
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
                {docks.map(d => (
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
          <Button onClick={() => setShowBatchMove(false)}>{t('cancel')}</Button>
          <Button variant="contained" disabled={!batchMoveTargetDockId} onClick={() => setConfirmBatchMoveOpen(true)}>{t('move')}</Button>
        </DialogActions>
      </Dialog>

      <Dialog open={confirmBatchMoveOpen} onClose={() => setConfirmBatchMoveOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmBatchMoveSyncItemsTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmBatchMoveSyncItemsMessage').replace('{count}', String(selectedIds.size))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmBatchMoveOpen(false)}>{t('cancel')}</Button>
          <Button variant="contained" onClick={() => { setConfirmBatchMoveOpen(false); handleBatchMove(); }}>
            {t('move')}
          </Button>
        </DialogActions>
      </Dialog>

      {/* T4.6: batch edit properties (modal applies per item itself). */}
      {showBatchEdit && (
        <BatchEditPropertiesModal
          open={showBatchEdit}
          onClose={() => setShowBatchEdit(false)}
          syncItemIds={selectedItems.map(item => item.id)}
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

      {/* Quick batches finish on the snackbar; slow ones upgrade to the dialog. */}
      <Snackbar
        open={batchRunning && !batchProgress.open}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
        message={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <CircularProgress size={20} color="inherit" />
            <Typography variant="body2">{t('batchSnackbarProcessing')}</Typography>
          </Box>
        }
      />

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
