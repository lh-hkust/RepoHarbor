import { memo, useState, useEffect } from 'react';
import { TableRow, TableCell, Box, Typography, Button, Chip, Checkbox, Select, MenuItem, Tooltip, Popover, RadioGroup, Radio, FormControlLabel, IconButton, Menu, CircularProgress } from '@mui/material';
import CheckCircle from '@mui/icons-material/CheckCircle';
import MoreVert from '@mui/icons-material/MoreVert';
import type { SyncItem, TaskEvent, DockListItem, RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { SyncProgressBar } from './SyncProgressBar';
import { SyncResultBadge } from './SyncResultBadge';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';

interface SyncItemTableRowProps {
  item: SyncItem;
  repo?: RepositoryListItem;
  dock?: DockListItem;
  isSelected: boolean;
  isMoveMenuOpen: boolean;
  taskProgress?: TaskEvent;
  docks: DockListItem[];
  targetDockId: string;
  moveMode: 'item-only' | 'with-files';
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  onToggleSelect: (id: string) => void;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
  onEdit: (item: SyncItem) => void;
  onToggleMoveMenu: (itemId: string) => void;
  onSetTargetDockId: (id: string) => void;
  onSetMoveMode: (mode: 'item-only' | 'with-files') => void;
  onMoveItem: (itemId: string) => void;
  onDelete: (itemId: string) => void;
}

function SyncItemTableRowImpl({
  item,
  repo,
  dock,
  isSelected,
  isMoveMenuOpen,
  taskProgress,
  docks,
  targetDockId,
  moveMode,
  moveMenuRef,
  onToggleSelect,
  onSync,
  onCancel,
  onEdit,
  onToggleMoveMenu,
  onSetTargetDockId,
  onSetMoveMode,
  onMoveItem,
  onDelete,
}: SyncItemTableRowProps) {
  const { t } = useConfig();
  const [moveAnchor, setMoveAnchor] = useState<HTMLElement | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<null | HTMLElement>(null);

  const isBackoff = taskProgress?.phase === 'backoff';
  const [backoffRemaining, setBackoffRemaining] = useState(0);

  useEffect(() => {
    if (!isBackoff || !taskProgress?.total) {
      setBackoffRemaining(0);
      return;
    }
    const initial = taskProgress.total;
    setBackoffRemaining(initial);
    const interval = setInterval(() => {
      setBackoffRemaining(prev => {
        if (prev <= 1) {
          clearInterval(interval);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [isBackoff, taskProgress?.total]);

  const handleMenuOpen = (e: React.MouseEvent<HTMLElement>) => setMenuAnchor(e.currentTarget);
  const handleMenuClose = () => setMenuAnchor(null);

  const getPhaseLabel = (phase?: string): string => {
    switch (phase) {
      case 'clone':
      case 'compare':
        return t('syncPhasePreviewing');
      case 'download':
      case 'apply':
        return t('syncPhaseSyncing');
      default:
        return t('syncPhaseSyncing');
    }
  };

  const getStateBadge = () => {
    switch (item.current_state) {
      case 'queued': return <Chip size="small" color="warning" label={t('statusPending')} />;
      case 'syncing': {
        if (taskProgress?.type === 'task_completed') {
          if (taskProgress.status === 'success') {
            return (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                <CheckCircle color="success" fontSize="small" />
                <SyncResultBadge event={taskProgress} fadeOutAfter={5000} />
              </Box>
            );
          }
          if (taskProgress.status === 'failed') {
            return <Chip size="small" color="error" label={t('syncPhaseFailed')} />;
          }
        }
        if (isBackoff) {
          const total = taskProgress?.total ?? 0;
          const elapsed = total > 0 ? total - backoffRemaining : 0;
          const percent = total > 0 ? Math.round((elapsed / total) * 100) : 0;
          return (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              <CircularProgress size={20} variant="determinate" value={percent} thickness={4} />
              <Typography variant="caption" sx={{ whiteSpace: 'nowrap' }}>
                {backoffRemaining > 0
                  ? t('retryIn').replace('{seconds}', String(backoffRemaining))
                  : t('retrying')}
              </Typography>
            </Box>
          );
        }
        if (taskProgress?.type === 'phase_change' || taskProgress?.type === 'clone_progress') {
          return <SyncProgressBar event={taskProgress} />;
        }
        return <Chip size="small" color="info" label={t('syncing')} />;
      }
      case 'error': return <Chip size="small" color="error" label={t('statusFailed')} />;
      default: return null;
    }
  };

  const repoLabel = repo ? `${repo.owner}/${repo.repo}` : item.repo_id;
  const dockName = dock?.name || item.dock_id;
  const isBusy = item.current_state === 'syncing' || item.current_state === 'queued';

  return (
    <TableRow
      hover
      sx={{ '&:hover': { bgcolor: 'action.hover' } }}
    >
      <TableCell padding="checkbox">
        <Checkbox
          size="small"
          checked={isSelected}
          onChange={() => onToggleSelect(item.id)}
        />
      </TableCell>

      <TableCell sx={{ maxWidth: 200, overflow: 'hidden' }}>
        {repo ? (
          <Tooltip title={repo.url} placement="top">
            <Typography variant="body2" noWrap sx={{ cursor: 'help', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{repoLabel}</Typography>
          </Tooltip>
        ) : (
          <Typography variant="body2" color="text.secondary" noWrap sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{repoLabel}</Typography>
        )}
      </TableCell>

      <TableCell>
        <Typography variant="body2">{dockName}</Typography>
      </TableCell>

      <TableCell>
        <Chip
          size="small"
          color={item.item_type === 'release' ? 'warning' : 'primary'}
          label={item.item_type === 'release' ? t('releases') : t('source')}
        />
      </TableCell>

      <TableCell>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
          {item.priority > 0 && (
            <Chip size="small" color={item.priority === 1 ? 'error' : item.priority === 2 ? 'warning' : 'default'} label={`P${item.priority}`} />
          )}
          {item.item_type === 'source' ? (
            <Typography component="span" variant="fontMono" sx={{ fontSize: '0.8125rem' }}>{item.branch}</Typography>
          ) : (
            <Typography component="span" variant="body2">{t('releases')}</Typography>
          )}
        </Box>
      </TableCell>

      <TableCell>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Box component="span" sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
            <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: item.last_status === 'success' ? 'success.main' : item.last_status === 'failed' ? 'error.main' : 'text.disabled' }} />
            <Typography component="span" variant="body2">{item.last_status || t('notSynced')}</Typography>
          </Box>
          {getStateBadge()}
          {item.mirror && <Chip size="small" label={t('mirror')} />}
          {item.dirty && <Chip size="small" color="warning" label={t('dirtyBadge')} />}
        </Box>
      </TableCell>

      <TableCell>
        <Typography variant="body2">{formatSize(item.storage_size)}</Typography>
      </TableCell>

      <TableCell>
        {item.last_synced_at ? (
          <Tooltip title={new Date(item.last_synced_at).toLocaleString()}>
            <Typography variant="body2">{formatRelativeTime(item.last_synced_at, t)}</Typography>
          </Tooltip>
        ) : (
          <Typography variant="body2" color="text.disabled">—</Typography>
        )}
      </TableCell>

      <TableCell sx={{ whiteSpace: 'nowrap' }}>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', whiteSpace: 'nowrap', flexShrink: 0 }}>
          <Button
            size="small"
            variant="contained"
            disabled={isBusy}
            onClick={(e) => { e.stopPropagation(); onSync(item); }}
          >
            {isBusy ? t('syncing') : t('syncNow')}
          </Button>
          {isBusy && (
            <Button size="small" onClick={(e) => { e.stopPropagation(); onCancel(item.id); }}>
              {t('cancel')}
            </Button>
          )}
          <IconButton size="small" onClick={(e) => { e.stopPropagation(); handleMenuOpen(e); }} aria-label={t('moreActions')}>
            <MoreVert />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={handleMenuClose} onClick={(e) => e.stopPropagation()}>
            <MenuItem onClick={() => { handleMenuClose(); onEdit(item); }}>
              {t('edit')}
            </MenuItem>
            <MenuItem onClick={(e) => { handleMenuClose(); setMoveAnchor(e.currentTarget); onToggleMoveMenu(item.id); }}>
              {t('moveToDock')}
            </MenuItem>
            <MenuItem color="error" onClick={() => { handleMenuClose(); onDelete(item.id); }} sx={{ color: 'error.main' }}>
              {t('delete')}
            </MenuItem>
          </Menu>
        </Box>
        <Popover
          open={isMoveMenuOpen}
          anchorEl={moveAnchor}
          onClose={() => { onToggleMoveMenu(item.id); }}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
          transformOrigin={{ vertical: 'top', horizontal: 'left' }}
        >
          <Box ref={moveMenuRef} sx={{ p: 2, maxWidth: 320 }} onClick={(e) => e.stopPropagation()}>
            <RadioGroup value={moveMode} onChange={(e) => onSetMoveMode(e.target.value as 'item-only' | 'with-files')} sx={{ mb: 1 }}>
              <FormControlLabel value="item-only" control={<Radio size="small" />} label={t('moveItemOnly')} />
              <Typography variant="caption" color="text.secondary" sx={{ ml: 3, mb: 0.5 }}>{t('moveItemOnlyHint')}</Typography>
              <FormControlLabel value="with-files" control={<Radio size="small" />} label={t('moveWithFiles')} />
              <Typography variant="caption" color="text.secondary" sx={{ ml: 3 }}>{t('moveWithFilesHint')}</Typography>
            </RadioGroup>
            <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
              <Select size="small" value={targetDockId} onChange={(e) => onSetTargetDockId(e.target.value)} sx={{ minWidth: 140 }}>
                <MenuItem value="">{t('selectTargetDock')}</MenuItem>
                {docks.filter(d => d.id !== item.dock_id).map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
              </Select>
              <Button size="small" variant="contained" disabled={!targetDockId} onClick={() => onMoveItem(item.id)}>{t('move')}</Button>
            </Box>
          </Box>
        </Popover>
      </TableCell>
    </TableRow>
  );
}

export const SyncItemTableRow = memo(SyncItemTableRowImpl);
