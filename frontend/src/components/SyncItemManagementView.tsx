import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Typography, Autocomplete, TextField, CircularProgress, Alert, Button, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Checkbox, Toolbar, Select, MenuItem, Collapse, TableSortLabel, Snackbar } from '@mui/material';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import AddOutlined from '@mui/icons-material/AddOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { api } from '../api';
import { SyncItemTableRow } from './SyncItemTableRow';
import { AddSyncItemModal } from './AddSyncItemModal';
import { ConfirmDeleteModal } from './ConfirmDeleteModal';
import { ReleaseSyncPreviewModal } from './ReleaseSyncPreviewModal';
import { BatchProgressDialog } from './BatchProgressDialog';
import type { BatchFailedItem } from './BatchProgressDialog';
import { EmptyState } from './shared';
import { Breadcrumbs } from './Breadcrumbs';
import { PageHeader } from './shared/PageHeader';
import { PageContainer } from './shared/PageContainer';
import { SIZE_RANGES } from '../utils/format';
import { logger } from '../utils/logger';
import {
  createSyncItemLookup,
  sortSyncItems,
  syncItemMatchesSearch,
  type SyncItemSortBy,
} from '../utils/syncItemFilter';
import type { RepositoryListItem, DockListItem } from '../domain';
import { normalizeItemType } from '../domain';

export function SyncItemManagementView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, allSyncItems, allSyncItemsLoading, allSyncItemsError, refreshAllSyncItems, repositories, docks, updateSyncItemState, selectedRepo, setSelectedRepo, refreshSyncItems } = useConfig();
  const { registerActiveTask, unregisterActiveTask, onOperationProgress, onOperationCompleted, acquirePollSlot, releasePollSlot } = useNotifications();
  const [searchParams] = useSearchParams();

  const [filterRepoId, setFilterRepoId] = useState<string | null>(null);
  const [filterDockId, setFilterDockId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [syncSortBy, setSyncSortBy] = useState<SyncItemSortBy>('size');
  const [syncSortOrder, setSyncSortOrder] = useState<'asc' | 'desc'>('desc');
  const [syncSizeRangeIndex, setSyncSizeRangeIndex] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchLoading, setBatchLoading] = useState(false);
  const [confirmDialog, setConfirmDialog] = useState<{ open: boolean; action: 'pause' | 'resume' | null }>({ open: false, action: null });
  const [showFilters, setShowFilters] = useState(false);
  const [showAddSyncItem, setShowAddSyncItem] = useState(false);
  const [selectedRepoForAdd, setSelectedRepoForAdd] = useState<string | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ open: boolean; title: string; total: number; completed: number; failed: BatchFailedItem[]; showDetails: boolean }>({ open: false, title: '', total: 0, completed: 0, failed: [], showDetails: false });
  const [batchSnackbar, setBatchSnackbar] = useState(false);
  const [batchCancelDialog, setBatchCancelDialog] = useState(false);
  const batchAbortRef = useRef(false);
  const batchActionRef = useRef<'pause' | 'resume' | null>(null);

  useEffect(() => {
    refreshAllSyncItems();
  }, [refreshAllSyncItems]);

  useEffect(() => {
    const repoIdFilter = searchParams.get('repo_id');
    if (repoIdFilter) {
      setFilterRepoId(repoIdFilter);
      setSelectedRepo(repoIdFilter);
    }
  }, [searchParams, setSelectedRepo]);

  const refreshFn = useCallback(async () => {
    await refreshAllSyncItems();
    if (selectedRepo) {
      await refreshSyncItems(selectedRepo);
    }
  }, [refreshAllSyncItems, refreshSyncItems, selectedRepo]);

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
      setSyncSortOrder(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSyncSortBy(column);
      setSyncSortOrder('asc');
    }
  }, [syncSortBy, setSyncSortBy, setSyncSortOrder]);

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
            name: item ? `${item.branch}` : ids[idx],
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
        await refreshAllSyncItems();
        setBatchSnackbar(false);
        setBatchProgress(prev => ({ ...prev, open: false }));
      } else {
        setBatchSnackbar(false);
        setBatchProgress(prev => ({ ...prev, open: true, showDetails: Date.now() - startTime > 2000 }));
      }
    } catch (e) {
      logger.error('sync item management: batch action failed:', e);
      onToast({ message: t('syncItemBatchFailed'), type: 'error' });
      clearTimeout(upgradeTimer);
      clearTimeout(detailsTimer);
      setBatchSnackbar(false);
      setBatchProgress(prev => ({ ...prev, open: false }));
    } finally {
      setBatchLoading(false);
      setConfirmDialog({ open: false, action: null });
    }
  }, [confirmDialog.action, selectedIds, onToast, clearSelection, refreshAllSyncItems, t, filteredItems]);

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
      await refreshAllSyncItems();
      setBatchProgress(prev => ({ ...prev, open: false }));
    }
  }, [batchProgress.failed, filteredItems, onToast, clearSelection, refreshAllSyncItems, t]);

  const filterRepoObj = useMemo(() => repositories.find(r => r.id === filterRepoId) || null, [repositories, filterRepoId]);

  const allSelected = filteredItems.length > 0 && selectedIds.size === filteredItems.length;
  const someSelected = selectedIds.size > 0 && selectedIds.size < filteredItems.length;
  const showEmpty = !allSyncItemsLoading && !allSyncItemsError && allSyncItems.length === 0;
  const showList = !allSyncItemsLoading && !allSyncItemsError && allSyncItems.length > 0;

  return (
    <PageContainer>
      <Breadcrumbs items={[{ label: t('breadcrumbDashboard'), href: '/dashboard' }, { label: t('navSyncConfigurations') }]} sx={{ mb: 2 }} />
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
              onChange={(_e, value) => setFilterRepoId(value?.id || null)}
              renderInput={(params) => (
                <TextField {...params} placeholder={t('filterByRepo')} size="small" sx={{ minWidth: 200 }} />
              )}
              aria-label={t('filterByRepo')}
            />
            <Select
              size="small"
              value={filterDockId || ''}
              onChange={(e) => setFilterDockId(e.target.value || null)}
              displayEmpty
              sx={{ minWidth: 140 }}
              renderValue={(value) => value ? (dockMap.get(value as string)?.name || '') : t('allDocks')}
            >
              <MenuItem value="">{t('allDocks')}</MenuItem>
              {docks.map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </Select>
            <TextField
              size="small"
              placeholder={t('searchItems')}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              sx={{ flexGrow: 1, minWidth: 180 }}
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
            <Toolbar variant="dense" sx={{ gap: 1, display: 'flex', alignItems: 'center', mb: 1 }}>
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
                  <TableCell>{t('lastSynced')}</TableCell>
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
                    docks={docks}
                    targetDockId={ops.targetDockId}
                    moveMode={ops.moveMode}
                    moveMenuRef={ops.moveMenuRef}
                    onToggleSelect={toggleSelect}
                    onSync={ops.handleSync}
                    onCancel={ops.handleCancel}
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
        <Dialog open={!!ops.checksumMismatches} onClose={() => { ops.clearChecksumMismatches(); ops.clearPendingMismatchItemId(); }} maxWidth="sm" fullWidth>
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
              <Button onClick={() => { ops.clearChecksumMismatches(); ops.clearPendingMismatchItemId(); }}>{t('cancel')}</Button>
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
    </PageContainer>
  );
}
