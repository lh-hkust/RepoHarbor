import { useState, useMemo, useCallback, useRef } from 'react';
import { Box, Typography, Button, Checkbox, Toolbar, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, CircularProgress, TextField, Select, MenuItem, Collapse, Snackbar, Tooltip } from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AddOutlined from '@mui/icons-material/AddOutlined';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { normalizeItemType } from '../domain';
import { SyncItemRow } from './SyncItemRow';
import { BatchProgressDialog } from './BatchProgressDialog';
import type { BatchFailedItem } from './BatchProgressDialog';
import { EmptyState } from './shared';
import { SIZE_RANGES } from '../utils/format';
import { logger } from '../utils/logger';

interface SyncItemListViewProps {
  syncItems: SyncItem[];
  selectedSyncItem: string | null;
  taskProgress: Map<string, TaskEvent>;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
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
  onAddSyncItem,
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
  const [batchProgress, setBatchProgress] = useState<{ open: boolean; title: string; total: number; completed: number; failed: BatchFailedItem[]; showDetails: boolean }>({ open: false, title: '', total: 0, completed: 0, failed: [], showDetails: false });
  const [batchSnackbar, setBatchSnackbar] = useState(false);
  const [batchCancelDialog, setBatchCancelDialog] = useState(false);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());
  const batchAbortRef = useRef(false);
  const batchActionRef = useRef<'pause' | 'resume' | null>(null);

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
      result = result.filter(item => normalizeItemType(item.item_type) === typeFilter);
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

  const toggleExpand = useCallback((id: string) => {
    setExpandedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleBatchAction = useCallback(async () => {
    const action = confirmDialog.action;
    if (!action) return;
    setBatchLoading(true);
    const ids = Array.from(selectedIds);
    const paused = action === 'pause';
    const title = paused ? t('syncItemPause') : t('syncItemResume');
    batchAbortRef.current = false;
    batchActionRef.current = paused ? 'pause' : 'resume';
    setBatchSnackbar(true);
    setBatchProgress({ open: false, title, total: ids.length, completed: 0, failed: [], showDetails: false });

    const startTime = Date.now();
    const upgradeTimer = setTimeout(() => {
      setBatchSnackbar(false);
      setBatchProgress(prev => ({ ...prev, open: true }));
    }, 2000);
    const detailsTimer = setTimeout(() => {
      setBatchProgress(prev => ({ ...prev, showDetails: true }));
    }, 10000);

    let completed = 0;
    const failed: BatchFailedItem[] = [];

    try {
      const results = await Promise.allSettled(
        ids.map(async (id) => {
          if (batchAbortRef.current) throw new Error(t('batchProgressAborted'));
          await api.updateSyncItem(id, { paused });
        })
      );
      results.forEach((result, idx) => {
        if (result.status === 'fulfilled') {
          completed++;
        } else {
          const item = filteredItems.find(i => i.id === ids[idx]);
          failed.push({
            id: ids[idx],
            name: item ? item.branch : ids[idx],
            reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
          });
        }
      });
      setBatchProgress(prev => ({ ...prev, completed, failed }));
      clearTimeout(upgradeTimer);
      clearTimeout(detailsTimer);

      if (failed.length === 0) {
        onToast({ message: `${ids.length} ${paused ? t('syncItemBatchPaused') : t('syncItemBatchResumed')}`, type: 'success' });
        clearSelection();
        onRefresh?.();
        setBatchSnackbar(false);
        setBatchProgress(prev => ({ ...prev, open: false }));
      } else {
        setBatchSnackbar(false);
        setBatchProgress(prev => ({ ...prev, open: true, showDetails: Date.now() - startTime > 2000 }));
      }
    } catch (e) {
      logger.error('sync item list: batch action failed:', e);
      onToast({ message: t('syncItemBatchFailed'), type: 'error' });
      clearTimeout(upgradeTimer);
      clearTimeout(detailsTimer);
      setBatchSnackbar(false);
      setBatchProgress(prev => ({ ...prev, open: false }));
    } finally {
      setBatchLoading(false);
      setConfirmDialog({ open: false, action: null });
    }
  }, [confirmDialog.action, selectedIds, onToast, onRefresh, clearSelection, t, filteredItems]);

  const handleBatchRetry = useCallback(async () => {
    const failedIds = batchProgress.failed.map(f => f.id);
    if (failedIds.length === 0) return;
    const paused = batchActionRef.current === 'pause';
    setBatchProgress(prev => ({ ...prev, completed: 0, failed: [] }));

    let retryCompleted = 0;
    const retryFailed: BatchFailedItem[] = [];

    const results = await Promise.allSettled(
      failedIds.map(id => api.updateSyncItem(id, { paused }))
    );
    results.forEach((result, idx) => {
      if (result.status === 'fulfilled') {
        retryCompleted++;
      } else {
        const item = filteredItems.find(i => i.id === failedIds[idx]);
        retryFailed.push({
          id: failedIds[idx],
          name: item ? item.branch : failedIds[idx],
          reason: result.reason instanceof Error ? result.reason.message : String(result.reason),
        });
      }
    });

    setBatchProgress(prev => ({ ...prev, completed: retryCompleted, failed: retryFailed }));

    if (retryFailed.length === 0) {
      onToast({ message: `${failedIds.length} ${paused ? t('syncItemBatchPaused') : t('syncItemBatchResumed')}`, type: 'success' });
      clearSelection();
      onRefresh?.();
      setBatchProgress(prev => ({ ...prev, open: false }));
    }
  }, [batchProgress.failed, filteredItems, onToast, clearSelection, onRefresh, t]);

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
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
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
              expanded={expandedRows.has(item.id)}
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
              onToggleExpand={() => toggleExpand(item.id)}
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
              ? t('batchConfirmPauseCount').replace('{count}', String(selectedIds.size))
              : t('batchConfirmResumeCount').replace('{count}', String(selectedIds.size))}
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

      <Snackbar
        open={batchSnackbar}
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
        showItemDetails={batchProgress.showDetails}
        onRetry={handleBatchRetry}
        onClose={() => setBatchProgress(prev => ({ ...prev, open: false }))}
        onCancel={() => setBatchCancelDialog(true)}
      />

      <Dialog open={batchCancelDialog} onClose={() => setBatchCancelDialog(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('batchProgressCancelConfirmTitle')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('batchProgressCancelConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setBatchCancelDialog(false)}>{t('syncItemCancel')}</Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              batchAbortRef.current = true;
              setBatchCancelDialog(false);
            }}
          >
            {t('batchProgressCancel')}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
