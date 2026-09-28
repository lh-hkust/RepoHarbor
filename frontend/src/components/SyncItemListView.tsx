import { useState, useMemo, useCallback } from 'react';
import { Box, Typography, Button, Checkbox, Toolbar, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, CircularProgress, TextField, Select, MenuItem, Collapse } from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { SyncItemRow } from './SyncItemRow';
import { EmptyState } from './shared';
import { SIZE_RANGES } from '../utils/format';
import { logger } from '../utils/logger';

interface SyncItemListViewProps {
  syncItems: SyncItem[];
  selectedSyncItem: string | null;
  taskProgress: Map<string, TaskEvent>;
  activeTaskIds: Map<string, string>;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
  onEdit: (item: SyncItem) => void;
  onDelete: (itemId: string) => void;
  onMove: (itemId: string) => void;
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
  filter?: string | null;
  onRefresh?: () => void;
}

export function SyncItemListView({
  syncItems,
  selectedSyncItem,
  taskProgress,
  onSync,
  onCancel,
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
  filter,
  onRefresh,
}: SyncItemListViewProps) {
  const { t } = useConfig();
  const [syncSortBy, setSyncSortBy] = useState<'size' | 'name'>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchLoading, setBatchLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{ open: boolean; action: 'pause' | 'resume' | null }>({ open: false, action: null });
  const [showFilters, setShowFilters] = useState(false);
  const showSearchAlways = syncItems.length > 10;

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

  const filteredItems = useMemo(() => {
    let result = sortedFilteredSyncItems;
    if (filter === 'failed') {
      result = result.filter(item => item.last_status === 'failed');
    }
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(item =>
        item.branch.toLowerCase().includes(q) ||
        item.source_path.toLowerCase().includes(q) ||
        item.item_type.toLowerCase().includes(q)
      );
    }
    if (statusFilter !== 'all') {
      result = result.filter(item => item.last_status === statusFilter);
    }
    if (typeFilter !== 'all') {
      result = result.filter(item => item.item_type === typeFilter);
    }
    return result;
  }, [sortedFilteredSyncItems, filter, searchQuery, statusFilter, typeFilter]);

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

  const handleBatchAction = useCallback(async () => {
    const action = confirmDialog.action;
    if (!action) return;
    setBatchLoading(true);
    const ids = Array.from(selectedIds);
    const paused = action === 'pause';
    try {
      await Promise.all(ids.map(id => api.updateSyncItem(id, { paused })));
      onToast({ message: `${ids.length} ${paused ? t('syncItemBatchPaused') : t('syncItemBatchResumed')}`, type: 'success' });
      clearSelection();
      onRefresh?.();
    } catch (e) {
      logger.error('sync item list: batch action failed:', e);
      onToast({ message: t('syncItemBatchFailed'), type: 'error' });
    } finally {
      setBatchLoading(false);
      setConfirmDialog({ open: false, action: null });
    }
  }, [confirmDialog.action, selectedIds, onToast, onRefresh, clearSelection, t]);

  const allSelected = filteredItems.length > 0 && selectedIds.size === filteredItems.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < filteredItems.length;

  if (syncItems.length === 0) {
    return (
      <EmptyState
        title={t('noSyncItems')}
        description={t('noSyncItemsHint')}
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
        {showSearchAlways && (
          <TextField
            size="small"
            placeholder={t('searchItems')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            sx={{ minWidth: 180 }}
          />
        )}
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
            {!showSearchAlways && (
              <TextField
                size="small"
                placeholder={t('searchItems')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                sx={{ minWidth: 180 }}
              />
            )}
            <Select
              size="small"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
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
              onChange={(e) => setTypeFilter(e.target.value)}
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
          <Button
            size="small"
            variant="outlined"
            startIcon={batchLoading ? <CircularProgress size={16} /> : <PauseIcon />}
            onClick={() => setConfirmDialog({ open: true, action: 'pause' })}
            disabled={batchLoading}
          >
            {t('syncItemPause')}
          </Button>
          <Button
            size="small"
            variant="outlined"
            startIcon={batchLoading ? <CircularProgress size={16} /> : <PlayArrowIcon />}
            onClick={() => setConfirmDialog({ open: true, action: 'resume' })}
            disabled={batchLoading}
          >
            {t('syncItemResume')}
          </Button>
          <Button
            size="small"
            variant="text"
            onClick={clearSelection}
            disabled={batchLoading}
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
              docks={docks}
              targetDockId={targetDockId}
              moveMode={moveMode}
              moveMenuRef={moveMenuRef}
              expanded={false}
              moving={false}
              onSelect={onSelect}
              onSync={onSync}
              onCancel={onCancel}
              onEdit={onEdit}
              onToggleMoveMenu={onToggleMoveMenu}
              onSetTargetDockId={setTargetDockId}
              onSetMoveMode={setMoveMode}
              onMoveItem={onMoveItem}
              onDelete={onDelete}
              onToggleExpand={() => {}}
            />
          </Box>
        </Box>
      ))}
      <Dialog open={confirmDialog.open} onClose={() => !batchLoading && setConfirmDialog({ open: false, action: null })}>
        <DialogTitle>
          {t('syncItemBatchConfirmTitle')}
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            {confirmDialog.action === 'pause'
              ? t('syncItemBatchConfirmPaused')
              : t('syncItemBatchConfirmResumed')}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirmDialog({ open: false, action: null })} disabled={batchLoading}>
            {t('syncItemCancel')}
          </Button>
          <Button onClick={handleBatchAction} variant="contained" disabled={batchLoading} startIcon={batchLoading ? <CircularProgress size={16} /> : null}>
            {confirmDialog.action === 'pause' ? t('syncItemPause') : t('syncItemResume')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
