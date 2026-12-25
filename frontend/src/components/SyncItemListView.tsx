import { useState, useMemo, useCallback } from 'react';
import { Box, Typography, Button, Checkbox, Toolbar, CircularProgress, TextField, Select, MenuItem, Collapse, Snackbar, Tooltip } from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { normalizeItemType } from '../domain';
import { SyncItemRow } from './SyncItemRow';
import { BatchProgressDialog } from './BatchProgressDialog';
import { useBatchOperations } from '../hooks/useBatchOperations';
import { useUrlState } from '../hooks/useUrlState';
import { useDebouncedSearchValue } from '../hooks/useDebouncedSearchValue';
import { EmptyState } from './shared';
import { SIZE_RANGES } from '../utils/format';
import { createSyncItemLookup, getSyncItemBranchDisplayValue, sortSyncItems, syncItemMatchesSearch } from '../utils/syncItemFilter';

// H22: URL-synced filter defaults. Keys stay short (`q`/`status`/`type`) and
// do not collide with the repositories route's existing params (`search`,
// `filter`, `open`), so no prefix is needed.
const FILTER_DEFAULTS: { q: string; status: string; type: string } = { q: '', status: 'all', type: 'all' };

interface SyncItemListViewProps {
  syncItems: SyncItem[];
  selectedSyncItem: string | null;
  taskProgress: Map<string, TaskEvent>;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
  onTogglePause: (item: SyncItem) => void;
  onEdit: (item: SyncItem) => void;
  onDelete: (itemId: string) => void;
  onSelect: (id: string) => void;
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  showMoveMenu: string | null;
  targetDockId: string;
  setTargetDockId: (v: string) => void;
  moveMode: 'item-only' | 'with-files';
  setMoveMode: (v: 'item-only' | 'with-files') => void;
  onToggleMoveMenu: (itemId: string) => void;
  onMoveItem: (itemId: string) => void;
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  docks: DockListItem[];
  /** T1: live sync phases from the ops hook — the parent passes them so each
   *  row's busy state covers the click-to-POST window. */
  syncPhases?: Map<string, 'preview' | 'execute'>;
  filter?: string | null;
  onRefresh?: () => void;
  onAddSyncItem?: () => void;
}

export function SyncItemListView({
  syncItems,
  selectedSyncItem,
  taskProgress,
  onSync,
  onCancel,
  onTogglePause,
  onEdit,
  onDelete,
  onSelect,
  onToast,
  showMoveMenu,
  targetDockId,
  setTargetDockId,
  moveMode,
  setMoveMode,
  onToggleMoveMenu,
  onMoveItem,
  moveMenuRef,
  docks,
  syncPhases,
  filter,
  onRefresh,
  onAddSyncItem,
}: SyncItemListViewProps) {
  const { t, repositories } = useConfig();
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);
  // H22: the three list filters sync to the URL (shareable views, back/forward
  // keeps them). Selecting the "all" option writes '' so the param is removed;
  // sort and size range stay local state by scope discipline.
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
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showFilters, setShowFilters] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  const itemLookup = useMemo(
    () => createSyncItemLookup(repositories, docks),
    [repositories, docks],
  );

  const sortedFilteredSyncItems = useMemo(() => {
    const range = SIZE_RANGES[syncSizeRangeIndex];
    const result = syncItems.filter(item => {
      if (range.min !== undefined && item.storage_size < range.min) return false;
      if (range.max !== undefined && item.storage_size >= range.max) return false;
      return true;
    });
    return sortSyncItems(result, syncSortBy, syncSortOrder, itemLookup);
  }, [syncItems, syncSortBy, syncSortOrder, syncSizeRangeIndex, itemLookup]);

  const filteredItems = useMemo(() => {
    let result = sortedFilteredSyncItems;
    if (filter === 'failed') {
      result = result.filter(item => item.last_status === 'failed');
    }
    if (searchQuery) {
      result = result.filter(item => syncItemMatchesSearch(item, searchQuery, itemLookup));
    }
    if (statusFilter !== 'all') {
      result = result.filter(item => item.last_status === statusFilter);
    }
    if (typeFilter !== 'all') {
      result = result.filter(item => normalizeItemType(item.item_type) === typeFilter);
    }
    return result;
  }, [sortedFilteredSyncItems, filter, searchQuery, statusFilter, typeFilter, itemLookup]);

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

  const toggleExpand = useCallback((id: string) => {
    setExpandedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // T4.6: shared batch runner replaces the duplicated inline handlers
  // (same pattern as the management view and dock detail view).
  const { batchProgress, batchRunning, runBatch, retryBatchFailed, closeBatchProgress, cancel } = useBatchOperations({ onToast, t });

  const getSyncItemName = useCallback((item: SyncItem) => {
    const repoName = itemLookup.getRepoFullName(item.repo_id);
    const branch = getSyncItemBranchDisplayValue(item);
    if (repoName && branch) return `${repoName} (${branch})`;
    return repoName || branch || item.id;
  }, [itemLookup]);

  // US-14: pause/resume are reversible — no confirmation dialog.
  const handleBatchPause = useCallback(() => {
    const entries = filteredItems.filter(item => selectedIds.has(item.id)).map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => { await api.updateSyncItem(item.id, { paused: true }); },
    }));
    clearSelection();
    return runBatch(t('syncItemPause'), entries, {
      showDelayMs: 2000,
      refresh: onRefresh,
      successKey: 'syncItemBatchPausedToast',
    });
  }, [filteredItems, selectedIds, getSyncItemName, clearSelection, runBatch, onRefresh, t]);

  const handleBatchResume = useCallback(() => {
    const entries = filteredItems.filter(item => selectedIds.has(item.id)).map(item => ({
      id: item.id,
      name: getSyncItemName(item),
      run: async () => { await api.updateSyncItem(item.id, { paused: false }); },
    }));
    clearSelection();
    return runBatch(t('syncItemResume'), entries, {
      showDelayMs: 2000,
      refresh: onRefresh,
      successKey: 'syncItemBatchResumedToast',
    });
  }, [filteredItems, selectedIds, getSyncItemName, clearSelection, runBatch, onRefresh, t]);

  const allSelected = filteredItems.length > 0 && selectedIds.size === filteredItems.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < filteredItems.length;

  if (syncItems.length === 0) {
    const noDocks = docks.length === 0;
    return (
      <EmptyState
        title={t('noSyncItems')}
        description={t('noSyncItemsHint')}
        action={
          <Tooltip title={noDocks ? t('noDocksForSyncItem') : ''} placement="top">
            <span>
              <Button
                variant="contained"
                startIcon={<AddOutlined />}
                disabled={noDocks || !onAddSyncItem}
                onClick={onAddSyncItem}
              >
                {t('addSyncItem')}
              </Button>
            </span>
          </Tooltip>
        }
      />
    );
  }

  return (
    <>
      <Box sx={{ display: 'flex', gap: 1, px: 4, pb: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
        <Button
          size="small"
          variant="outlined"
          onClick={() => setShowFilters(!showFilters)}
          aria-expanded={showFilters}
          aria-controls="sync-filters-panel"
        >
          {t('filters')}
        </Button>
        <TextField
          size="small"
          placeholder={t('searchItems')}
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          sx={{ minWidth: 180 }}
        />
        <Collapse id="sync-filters-panel" in={showFilters} sx={{ width: '100%' }}>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center', pt: 1 }}>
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
            <Select
              size="small"
              value={statusFilter}
              onChange={(e) => setUrlFilters({ status: e.target.value === 'all' ? '' : e.target.value })}
              sx={{ minWidth: 120 }}
            >
              <MenuItem value="all">{t('allStatuses')}</MenuItem>
              <MenuItem value="success">{t('statusSuccess')}</MenuItem>
              <MenuItem value="failed">{t('statusFailed')}</MenuItem>
              <MenuItem value="running">{t('statusRunning')}</MenuItem>
              <MenuItem value="pending">{t('statusPending')}</MenuItem>
              <MenuItem value="cancelled">{t('statusCancelled')}</MenuItem>
              <MenuItem value="interrupted">{t('statusInterrupted')}</MenuItem>
            </Select>
            <Select
              size="small"
              value={typeFilter}
              onChange={(e) => setUrlFilters({ type: e.target.value === 'all' ? '' : e.target.value })}
              sx={{ minWidth: 120 }}
            >
              <MenuItem value="all">{t('allTypes')}</MenuItem>
              <MenuItem value="source">{t('source')}</MenuItem>
              <MenuItem value="release">{t('releases')}</MenuItem>
            </Select>
          </Box>
        </Collapse>
      </Box>
      {selectedIds.size > 0 && (
        <Toolbar variant="dense" sx={{ px: 4, gap: 1, display: 'flex', alignItems: 'center' }}>
          <Checkbox
            size="small"
            checked={allSelected}
            indeterminate={someSelected}
            onChange={toggleSelectAll}
          />
          <Typography variant="body2" sx={{ mr: 'auto' }}>
            {selectedIds.size} {t('syncItemSelected')}
          </Typography>
          {/* US-14: reversible batch pause/resume runs without confirmation. */}
          <Button
            size="small"
            variant="outlined"
            startIcon={<PauseIcon />}
            onClick={handleBatchPause}
            disabled={batchRunning}
          >
            {t('syncItemPause')}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={<PlayArrowIcon />}
            onClick={handleBatchResume}
            disabled={batchRunning}
          >
            {t('syncItemResume')}
          </Button>
          <Button
            size="small"
            variant="text"
            onClick={clearSelection}
            disabled={batchRunning}
          >
            {t('syncItemClear')}
          </Button>
        </Toolbar>
      )}
      {filteredItems.map(item => (
        <Box key={item.id} sx={{ display: 'flex', alignItems: 'flex-start', px: 4 }}>
          <Checkbox
            size="small"
            checked={selectedIds.has(item.id)}
            onChange={() => toggleSelect(item.id)}
            sx={{ mt: 0.5 }}
          />
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <SyncItemRow
              item={item}
              isSelected={selectedSyncItem === item.id}
              isMoveMenuOpen={showMoveMenu === item.id}
              taskProgress={taskProgress.get(item.id)}
              syncPhase={syncPhases?.get(item.id)}
              docks={docks}
              targetDockId={targetDockId}
              moveMode={moveMode}
              moveMenuRef={moveMenuRef}
              expanded={expandedRows.has(item.id)}
              moving={false}
              onSelect={onSelect}
              onSync={onSync}
              onCancel={onCancel}
              onTogglePause={onTogglePause}
              onEdit={onEdit}
              onToggleMoveMenu={onToggleMoveMenu}
              onSetTargetDockId={setTargetDockId}
              onSetMoveMode={setMoveMode}
              onMoveItem={onMoveItem}
              onDelete={onDelete}
              onToggleExpand={() => toggleExpand(item.id)}
            />
          </Box>
        </Box>
      ))}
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
    </>
  );
}
