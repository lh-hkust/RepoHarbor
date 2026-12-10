import { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import { toastError } from '../utils/errorMapping';
import {
  Box, List, ListItem, ListItemText, ListItemIcon, IconButton, Tooltip,
  Switch, TextField, Button, Dialog, DialogTitle, DialogContent,
  Typography, Paper, LinearProgress, Alert,
} from '@mui/material';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import InboxOutlined from '@mui/icons-material/InboxOutlined';
import DragIndicator from '@mui/icons-material/DragIndicator';
import SwapVert from '@mui/icons-material/SwapVert';
import HealingOutlined from '@mui/icons-material/HealingOutlined';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { EmptyState } from './shared/EmptyState';
import { PageContainer } from './shared/PageContainer';
import { DockFormModal } from './DockFormModal';
import { DockIcon } from './DockIcon';
import { DockDeleteConfirmModal } from './DockDeleteConfirmModal';
import { DockRecoverConfirmModal } from './DockRecoverConfirmModal';
import { logger } from '../utils/logger';
import { formatSize } from '../utils/format';
import { detectPathOverlaps, type PathOverlap } from '../utils/pathOverlap';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';

interface SortableDockRowProps {
  dock: DockListItem;
  repoCount: number;
  globalSchedulerEnabled: boolean;
  onEdit: (dock: DockListItem) => void;
  onDelete: (id: string) => void;
  onToggleScheduler: (dock: DockListItem) => void;
  onNavigate: (dockId: string) => void;
  onRecover: (dock: DockListItem) => void;
  toggling: boolean;
  t: (key: TranslationKey) => string;
  showDragHandle: boolean;
  pathOverlaps: PathOverlap[];
  allNames: string[];
}

function SortableDockRow({
  dock, repoCount, globalSchedulerEnabled,
  onEdit, onDelete, onToggleScheduler, onNavigate, onRecover,
  toggling, t, showDragHandle, pathOverlaps, allNames,
}: SortableDockRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dock.id,
  });

  // ER-20: a dock whose migration (and its rollback) failed is a dead state
  // — updates are rejected with a 409 until it is manually resolved.
  const migrationFailed = dock.migration_state === 'migration_failed';

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <ListItem
      ref={setNodeRef}
      style={style}
      sx={{
        border: 1,
        borderColor: isDragging ? 'primary.main' : 'divider',
        borderRadius: 1,
        mb: 1,
        '&:hover': { bgcolor: 'action.hover' },
        transition: 'border-color 0.15s ease, background-color 0.15s ease',
      }}
      secondaryAction={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Tooltip title={globalSchedulerEnabled ? t('toggleSchedulerMenu') : t('schedulerDisabledTooltip')}>
            <span>
              <Switch
                size="small"
                checked={dock.scheduler_enabled}
                disabled={!globalSchedulerEnabled || toggling || migrationFailed}
                onChange={() => onToggleScheduler(dock)}
              />
            </span>
          </Tooltip>
          <Tooltip title={migrationFailed ? t('dockMigrationFailedEditDisabled') : t('editDockButton')}>
            <span>
              <IconButton size="small" disabled={migrationFailed} onClick={() => onEdit(dock)}>
                <EditOutlined fontSize="small" />
              </IconButton>
            </span>
          </Tooltip>
          {/* ER-20 recovery: clear the migration_failed dead state. */}
          {migrationFailed && (
            <Tooltip title={t('dockRecoverTooltip')}>
              <IconButton
                size="small"
                color="error"
                aria-label={t('dockRecoverButton')}
                onClick={() => onRecover(dock)}
              >
                <HealingOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <Tooltip title={t('deleteDock')}>
            <IconButton size="small" onClick={() => onDelete(dock.id)}>
              <DeleteOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
        </Box>
      }
    >
      {showDragHandle && (
        <ListItemIcon
          sx={{
            cursor: 'grab',
            '&:hover': { color: 'primary.main' },
            '&:active': { cursor: 'grabbing' },
          }}
          {...attributes}
          {...listeners}
        >
          <DragIndicator />
        </ListItemIcon>
      )}
      <ListItemIcon>
        <DockIcon name={dock.name} size={32} allNames={allNames} />
      </ListItemIcon>
      <ListItemText
        primary={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
            <Typography
              component="span"
              variant="body1"
              sx={{ cursor: 'pointer', fontWeight: 500, '&:hover': { color: 'primary.main' } }}
              onClick={() => onNavigate(dock.id)}
            >
              {dock.name}
            </Typography>
            <Typography component="span" variant="caption" color="text.secondary">
              {t('dockInfoRepoCount')}: {repoCount}
            </Typography>
            <Typography component="span" variant="caption" color="text.secondary">
              {t('dockTotalSize')}: {formatSize(dock.total_size)}
            </Typography>
          </Box>
        }
        secondary={
          <Box component="span" sx={{ wordBreak: 'break-all' }}>
            <Typography component="span" variant="body2" color="text.secondary">
              {dock.root_path}
            </Typography>
            {migrationFailed && (
              <Alert severity="error" sx={{ py: 0.5, mt: 0.5, fontSize: '0.75rem' }}>
                {t('dockMigrationFailedBadge')}. {t('dockMigrationFailedHint')}
              </Alert>
            )}
            {pathOverlaps.map(overlap => (
              <Alert
                key={overlap.dockId}
                severity={overlap.relation === 'same_path' ? 'info' : 'warning'}
                sx={{ py: 0.5, mt: 0.5, fontSize: '0.75rem' }}
              >
                {overlap.relation === 'same_path'
                  ? t('dockSamePathInfo').replace('{a}', dock.name).replace('{b}', overlap.dockName)
                  : t('pathOverlapDetail')
                      .replace('{otherDock}', overlap.dockName)
                      .replace('{otherPath}', overlap.dockPath)
                      .replace('{relation}', overlap.relation === 'parent' ? t('pathOverlapRelationParent') : t('pathOverlapRelationChild'))}
              </Alert>
            ))}
          </Box>
        }
      />
    </ListItem>
  );
}

export function DockListView() {
  const { t, docks, repositories, refresh, schedulerStatus } = useConfig();
  const { onOperationProgress, onOperationCompleted } = useNotifications();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const groupFilter = searchParams.get('group');
  const [search, setSearch] = useState('');
  const [deleteDockId, setDeleteDockId] = useState<string | null>(null);
  const [togglingDockId, setTogglingDockId] = useState<string | null>(null);
  const [dockFormOpen, setDockFormOpen] = useState(false);
  const [editDock, setEditDock] = useState<DockListItem | null>(null);
  const [recoverDock, setRecoverDock] = useState<DockListItem | null>(null);
  const inFlightRef = useRef(false);
  const [deleteTaskId, setDeleteTaskId] = useState<string | null>(null);
  const [deleteProgress, setDeleteProgress] = useState<{ current: number; total: number; phase: string } | null>(null);
  const deleteCompletedRef = useRef(false);

  const globalSchedulerEnabled = schedulerStatus?.enabled ?? false;

  const pathOverlapsMap = useMemo(() => detectPathOverlaps(docks), [docks]);

  const allNames = useMemo(() => docks.map(d => d.name), [docks]);

  const repoCountMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const dock of docks) {
      const count = repositories.filter(r => (r.dock_names || []).includes(dock.name)).length;
      map.set(dock.id, count);
    }
    return map;
  }, [docks, repositories]);

  const filteredDocks = useMemo(() => {
    let result = [...docks];
    if (groupFilter) {
      result = result.filter(d => (d.group_name || '') === groupFilter);
    }
    if (search) {
      const lower = search.toLowerCase();
      result = result.filter(d =>
        d.name.toLowerCase().includes(lower) ||
        (d.root_path || '').toLowerCase().includes(lower) ||
        (d.group_name || '').toLowerCase().includes(lower)
      );
    }
    return result;
}, [docks, search, groupFilter]);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  const showDragHandle = docks.length > 1;

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    if (inFlightRef.current) return;

    const oldIndex = filteredDocks.findIndex(d => d.id === active.id);
    const newIndex = filteredDocks.findIndex(d => d.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = [...filteredDocks];
    const [moved] = reordered.splice(oldIndex, 1);
    reordered.splice(newIndex, 0, moved);
    inFlightRef.current = true;
    try {
      await api.reorderDocks(reordered.map(d => d.id));
      await refresh();
    } catch (e) {
      logger.error('dock-list-view: reorder failed:', e);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: toastError(t, e),
      }));
    } finally {
      inFlightRef.current = false;
    }
  }, [filteredDocks, refresh, t]);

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

  const handleDelete = async (deleteFiles: boolean) => {
    if (!deleteDockId) return;
    try {
      const res = await api.deleteDock(deleteDockId, deleteFiles);
      if (res.task_id) {
        setDeleteTaskId(res.task_id);
        deleteCompletedRef.current = false;
      } else {
        await refresh();
        window.dispatchEvent(new CustomEvent('repoharbor-toast', {
          detail: { message: t('dockDeleted'), type: 'success' },
        }));
        setDeleteDockId(null);
      }
    } catch (err) {
      logger.error('dock-list-view: failed to delete dock:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('deleteFailed'), type: 'error' },
      }));
      setDeleteDockId(null);
    }
  };

  useEffect(() => {
    if (!deleteTaskId) return;
    const unsubProgress = onOperationProgress((data) => {
      if (data.task_id !== deleteTaskId) return;
      setDeleteProgress({ current: data.current, total: data.total, phase: data.phase });
    });
    const unsubCompleted = onOperationCompleted(async (data) => {
      if (data.task_id !== deleteTaskId) return;
      if (deleteCompletedRef.current) return;
      deleteCompletedRef.current = true;
      setDeleteTaskId(null);
      setDeleteProgress(null);
      setDeleteDockId(null);
      await refresh();
      if (data.success) {
        window.dispatchEvent(new CustomEvent('repoharbor-toast', {
          detail: { message: t('dockDeleted'), type: 'success' },
        }));
      } else {
        window.dispatchEvent(new CustomEvent('repoharbor-toast', {
          detail: { message: t('deleteFailed'), type: 'error' },
        }));
      }
    });
    return () => {
      unsubProgress();
      unsubCompleted();
    };
  }, [deleteTaskId, onOperationProgress, onOperationCompleted, refresh, t]);

  const handleEditDock = (dock: DockListItem) => {
    setEditDock(dock);
    setDockFormOpen(true);
  };

  const handleRecoverDock = async () => {
    if (!recoverDock) return;
    try {
      await api.recoverDock(recoverDock.id);
      await refresh();
      setRecoverDock(null);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('dockRecoverSuccessToast'), type: 'success' },
      }));
    } catch (err) {
      // Keep the dialog open so the recovery can be retried or cancelled.
      logger.error('dock-list-view: failed to recover dock:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: toastError(t, err),
      }));
    }
  };

  const handleAddDock = () => {
    setEditDock(null);
    setDockFormOpen(true);
  };

  const handleCloseDockForm = () => {
    setDockFormOpen(false);
    setEditDock(null);
  };

  if (docks.length === 0) {
    return (
      <PageContainer sx={{ py: 3 }}>
        {/* VI-14: empty-state illustrations are 64 across the app. */}
        <EmptyState
          icon={<InboxOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
          title={t('noDocksEmptyTitle')}
          description={t('noDocksEmptyDesc')}
          action={
            <Button variant="contained" startIcon={<AddOutlined />} onClick={handleAddDock}>
              {t('addDock')}
            </Button>
          }
        />
        <DockFormModal open={dockFormOpen} onClose={handleCloseDockForm} onCreated={handleCloseDockForm} editDock={editDock} />
      </PageContainer>
    );
  }

  return (
    <PageContainer sx={{ py: 3 }}>
      <Box sx={{ display: 'flex', gap: 2, mb: 3, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          size="small"
          placeholder={t('searchDocks')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          slotProps={{ input: { startAdornment: <SearchOutlined sx={{ mr: 1, color: 'text.disabled' }} /> } }}
          sx={{ flexGrow: 1, minWidth: 200 }}
        />
        {showDragHandle && (
          <Tooltip title={t('sortDocksHint')}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, color: 'text.secondary' }}>
              <SwapVert fontSize="small" />
            </Box>
          </Tooltip>
        )}
        <Button variant="contained" startIcon={<AddOutlined />} onClick={handleAddDock}>
          {t('addDock')}
        </Button>
      </Box>

        <Paper variant="outlined">
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={filteredDocks.map(d => d.id)} strategy={verticalListSortingStrategy}>
            <List sx={{ p: 1 }}>
              {filteredDocks.map(d => (
                <SortableDockRow
                  key={d.id}
                  dock={d}
                  repoCount={repoCountMap.get(d.id) ?? 0}
                  globalSchedulerEnabled={globalSchedulerEnabled}
                  onEdit={handleEditDock}
                  onDelete={(id) => setDeleteDockId(id)}
                  onToggleScheduler={handleToggleScheduler}
                  onNavigate={(dockId) => navigate(`/docks/${dockId}`)}
                  onRecover={(dock) => setRecoverDock(dock)}
                  toggling={togglingDockId === d.id}
                  t={t}
                  showDragHandle={showDragHandle}
                  pathOverlaps={pathOverlapsMap.get(d.id) ?? []}
                  allNames={allNames}
                />
              ))}
            </List>
          </SortableContext>
        </DndContext>
      </Paper>

      {deleteDockId && (
        <DockDeleteConfirmModal
          dockId={deleteDockId}
          onConfirm={handleDelete}
          onClose={() => setDeleteDockId(null)}
        />
      )}

      {recoverDock && (
        <DockRecoverConfirmModal
          dockName={recoverDock.name}
          onConfirm={handleRecoverDock}
          onClose={() => setRecoverDock(null)}
        />
      )}

      <Dialog open={!!deleteTaskId} onClose={(_, reason) => { if (reason === 'backdropClick') return; }} disableEscapeKeyDown maxWidth="xs" fullWidth>
        <DialogTitle>{t('operationInProgress')}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center', py: 2 }}>
            <Typography variant="body2" color="text.secondary">
              {deleteProgress?.phase === 'deleting' ? t('deletingItems') :
               deleteProgress?.phase === 'completed' ? t('operationCompleted') :
               t('operationInProgress')}
            </Typography>
            <Box sx={{ width: '100%' }}>
              <LinearProgress
                variant="determinate"
                value={deleteProgress && deleteProgress.total > 0 ? Math.round((deleteProgress.current / deleteProgress.total) * 100) : 0}
                sx={{ height: 8, borderRadius: 4 }}
              />
            </Box>
            {deleteProgress && deleteProgress.total > 0 && (
              <Typography variant="caption" color="text.secondary">
                {deleteProgress.current} / {deleteProgress.total}
              </Typography>
            )}
          </Box>
        </DialogContent>
      </Dialog>

      <DockFormModal open={dockFormOpen} onClose={handleCloseDockForm} onCreated={handleCloseDockForm} editDock={editDock} />
    </PageContainer>
  );
}