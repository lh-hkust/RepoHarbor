import { useState, useMemo, useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import {
  Box, Card, CardContent, CardActions, Typography, IconButton, Tooltip,
  Grid, TextField, MenuItem, Button, Dialog, DialogTitle, DialogContent,
  DialogContentText, DialogActions,
} from '@mui/material';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import InboxOutlined from '@mui/icons-material/InboxOutlined';
import { StatusDot } from './shared/StatusDot';
import { EmptyState } from './shared/EmptyState';
import { DockFormModal } from './DockFormModal';
import { formatSize } from '../utils/format';
import { logger } from '../utils/logger';
import type { DockListItem } from '../domain';

const PAGE_SIZE = 20;

type SortBy = 'name' | 'total_size' | 'scheduler_enabled';
type SortOrder = 'asc' | 'desc';

export function DockListView() {
  const { t, docks, refresh } = useConfig();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const groupFilter = searchParams.get('group');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortBy>('name');
  const [sortOrder, setSortOrder] = useState<SortOrder>('asc');
  const [page, setPage] = useState(0);
  const [deleteDockId, setDeleteDockId] = useState<string | null>(null);
  const [togglingDockId, setTogglingDockId] = useState<string | null>(null);
  const [dockFormOpen, setDockFormOpen] = useState(false);

  const filteredDocks = useMemo(() => {
    let result = [...docks];
    if (groupFilter) {
      result = result.filter(d => (d.group_name || '') === groupFilter);
    }
    if (search) {
      const lower = search.toLowerCase();
      result = result.filter(d => d.name.toLowerCase().includes(lower));
    }
    result.sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.name.localeCompare(b.name);
      else if (sortBy === 'total_size') cmp = a.total_size - b.total_size;
      else if (sortBy === 'scheduler_enabled') cmp = Number(a.scheduler_enabled) - Number(b.scheduler_enabled);
      return sortOrder === 'asc' ? cmp : -cmp;
    });
    return result;
  }, [docks, search, sortBy, sortOrder, groupFilter]);

  const totalPages = Math.ceil(filteredDocks.length / PAGE_SIZE);
  const pageDocks = filteredDocks.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);

  const handleToggleScheduler = useCallback(async (dock: DockListItem) => {
    setTogglingDockId(dock.id);
    try {
      if (dock.scheduler_enabled) {
        const resp = await api.listTasksFiltered({ dock_id: dock.id, status: 'running' });
        if (resp.total > 0) {
          window.dispatchEvent(new CustomEvent('repoharbor-toast', {
            detail: { message: t('confirmDisableSchedulerMsg').replace('{count}', String(resp.total)), type: 'warning' },
          }));
          setTogglingDockId(null);
          return;
        }
      }
      await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: !dock.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast'), type: 'success' },
      }));
    } catch (err) {
      logger.error('dock-list-view: failed to toggle scheduler:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('schedulerToggleFailed'), type: 'error' },
      }));
    }
    setTogglingDockId(null);
  }, [refresh, t]);

  const handleDelete = async () => {
    if (!deleteDockId) return;
    try {
      await api.deleteDock(deleteDockId);
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('dockDeleted'), type: 'success' },
      }));
    } catch (err) {
      logger.error('dock-list-view: failed to delete dock:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('deleteFailed'), type: 'error' },
      }));
    }
    setDeleteDockId(null);
  };

  if (docks.length === 0) {
    return (
      <Box sx={{ p: 3 }}>
        <EmptyState
          icon={<InboxOutlined sx={{ fontSize: 48, color: 'text.disabled' }} />}
          title={t('noDocksEmptyTitle')}
          description={t('noDocksEmptyDesc')}
          action={
            <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setDockFormOpen(true)}>
              {t('addDock')}
            </Button>
          }
        />
        <DockFormModal open={dockFormOpen} onClose={() => setDockFormOpen(false)} onCreated={() => setDockFormOpen(false)} />
      </Box>
    );
  }

  return (
    <Box sx={{ p: 3 }}>
      <Box sx={{ display: 'flex', gap: 2, mb: 3, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          size="small"
          placeholder={t('searchDocks')}
          value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(0); }}
          InputProps={{ startAdornment: <SearchOutlined sx={{ mr: 1, color: 'text.disabled' }} /> }}
          sx={{ flexGrow: 1, minWidth: 200 }}
        />
        <TextField
          select
          size="small"
          label={t('filters')}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as SortBy)}
          sx={{ minWidth: 120 }}
        >
          <MenuItem value="name">{t('dockName')}</MenuItem>
          <MenuItem value="total_size">{t('dockStorageSize')}</MenuItem>
          <MenuItem value="scheduler_enabled">{t('scheduler')}</MenuItem>
        </TextField>
        <Button size="small" aria-label={sortOrder === 'asc' ? t('sortDesc') : t('sortAsc')} onClick={() => setSortOrder(prev => prev === 'asc' ? 'desc' : 'asc')}>
          {sortOrder === 'asc' ? '\u2191' : '\u2193'}
        </Button>
        <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setDockFormOpen(true)}>
          {t('addDock')}
        </Button>
      </Box>

      <Grid container spacing={2}>
        {pageDocks.map(d => (
          <Grid item xs={12} sm={6} md={4} key={d.id}>
            <Card sx={{ display: 'flex', flexDirection: 'column' }}>
              <CardContent sx={{ flex: 1 }}>
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                  <StorageOutlined color="action" />
                  <Typography variant="h6" component="div" noWrap sx={{ flex: 1 }}>
                    {d.name}
                  </Typography>
                  <StatusDot status={d.scheduler_enabled ? 'synced' : 'idle'} size="small" />
                </Box>
                <Typography variant="body2" color="text.secondary">
                  {formatSize(d.total_size)}
                </Typography>
                <Typography variant="caption" color="text.disabled">
                  {d.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast')}
                </Typography>
              </CardContent>
              <CardActions sx={{ justifyContent: 'flex-end' }}>
                <Tooltip title={t('editDock')}>
                  <IconButton size="small" onClick={() => navigate(`/docks/${d.id}`)}>
                    <EditOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('deleteDock')}>
                  <IconButton size="small" onClick={() => setDeleteDockId(d.id)}>
                    <DeleteOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('toggleSchedulerMenu')}>
                  <IconButton size="small" onClick={() => handleToggleScheduler(d)} disabled={togglingDockId === d.id}>
                    <SyncOutlined fontSize="small" />
                  </IconButton>
                </Tooltip>
              </CardActions>
            </Card>
          </Grid>
        ))}
      </Grid>

      {totalPages > 1 && (
        <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1, mt: 3 }}>
          <Button size="small" aria-label={t('prevPage')} disabled={page === 0} onClick={() => setPage(p => p - 1)}>{'\u2190'}</Button>
          <Typography variant="body2" sx={{ alignSelf: 'center' }}>
            {page + 1} / {totalPages}
          </Typography>
          <Button size="small" aria-label={t('nextPage')} disabled={page >= totalPages - 1} onClick={() => setPage(p => p + 1)}>{'\u2192'}</Button>
        </Box>
      )}

      <Dialog open={!!deleteDockId} onClose={() => setDeleteDockId(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('deleteDock')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('dockDeleteConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDockId(null)}>{t('cancel')}</Button>
          <Button onClick={handleDelete} color="error" variant="contained">{t('delete')}</Button>
        </DialogActions>
      </Dialog>

      <DockFormModal open={dockFormOpen} onClose={() => setDockFormOpen(false)} onCreated={() => setDockFormOpen(false)} />
    </Box>
  );
}
