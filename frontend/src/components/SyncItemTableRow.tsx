import { memo, useState } from 'react';
import { TableRow, TableCell, Box, Typography, Button, Chip, Checkbox, Select, MenuItem, Tooltip, Popover, RadioGroup, Radio, FormControlLabel, IconButton, Menu } from '@mui/material';
import MoreVert from '@mui/icons-material/MoreVert';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import type { SyncItem, TaskEvent, DockListItem, RepositoryListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { useBackoffCountdown } from '../hooks/useBackoffCountdown';
import { useSyncItemStateBadgeRender } from '../hooks/useSyncItemStateBadge';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import { StatusDot } from './StatusDot';
import { RepoLabel } from './RepoLabel';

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
  /** T1: live sync phase of this item from the ops hook — covers the
   *  click-to-POST window where current_state has not flipped yet. */
  syncPhase?: 'preview' | 'execute';
  onToggleSelect: (id: string) => void;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
  /** US-14: one-click pause/resume, aligned with the repository row pattern. */
  onTogglePause: (item: SyncItem) => void;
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
  syncPhase,
  onToggleSelect,
  onSync,
  onCancel,
  onTogglePause,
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

  const { isBackoff, backoffRemaining } = useBackoffCountdown(taskProgress);
  const stateBadge = useSyncItemStateBadgeRender({ item, taskProgress, isBackoff, backoffRemaining, syncPhase });

  const handleMenuOpen = (e: React.MouseEvent<HTMLElement>) => setMenuAnchor(e.currentTarget);
  const handleMenuClose = () => setMenuAnchor(null);

  const repoLabel = repo ? `${repo.owner}/${repo.repo}` : item.repo_id;
  const dockName = dock?.name || item.dock_id;
  const isBusy = item.current_state === 'syncing' || item.current_state === 'queued' || syncPhase !== undefined;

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
          aria-label={t('selectItem')}
        />
      </TableCell>

      <TableCell sx={(theme) => ({ maxWidth: theme.spacing(25), overflow: 'hidden' })}>
        {repo ? (
          <RepoLabel
            owner={repo.owner}
            repo={repo.repo}
            platform={repo.platform}
            url={repo.url}
            maxWidth={180}
          />
        ) : (
          <Typography variant="body2" color="text.secondary" noWrap>{repoLabel}</Typography>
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
          {/* VI-12: priority is metadata, not a status — P1 uses the accent
              (primary) family so red stays reserved for failures and
              destructive actions. */}
          {item.priority > 0 && (
            <Chip size="small" color={item.priority === 1 ? 'primary' : item.priority === 2 ? 'warning' : item.priority === 3 ? 'info' : 'default'} label={`P${item.priority}`} />
          )}
          {item.item_type === 'source' ? (
            <Typography component="span" variant="fontMono">{item.branch}</Typography>
          ) : (
            <Typography component="span" variant="body2">{t('releases')}</Typography>
          )}
        </Box>
      </TableCell>

      <TableCell>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Box component="span" sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
            <StatusDot status={item.last_status} />
            <Typography component="span" variant="body2">{item.last_status || t('notSynced')}</Typography>
          </Box>
          {stateBadge}
          {item.mirror && <Chip size="small" label={t('mirror')} />}
          {item.dirty && (
            <Tooltip title={t('dirtyHint')}>
              <Chip size="small" color="warning" label={t('dirtyBadge')} />
            </Tooltip>
          )}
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

      <TableCell>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexWrap: 'wrap' }}>
          <Button
            size="small"
            variant="contained"
            disabled={isBusy}
            loading={isBusy}
            loadingPosition="start"
            onClick={(e) => { e.stopPropagation(); onSync(item); }}
          >
            {syncPhase === 'preview' ? t('syncPhasePreviewing') : isBusy ? t('syncing') : t('syncNow')}
          </Button>
          {/* US-14: one-click pause/resume, aligned with the repository row. */}
          <Tooltip title={item.paused ? t('resumeSchedule') : t('pauseSchedule')}>
            <IconButton
              size="small"
              disabled={isBusy}
              aria-label={item.paused ? t('resumeSchedule') : t('pauseSchedule')}
              onClick={(e) => { e.stopPropagation(); onTogglePause(item); }}
            >
              {item.paused ? <PlayArrowIcon /> : <PauseIcon />}
            </IconButton>
          </Tooltip>
          {isBusy && (
            <Button size="small" onClick={(e) => { e.stopPropagation(); onCancel(item.id); }}>
              {t('cancel')}
            </Button>
          )}
          {/* VI-07/IN-15: same delete entry as the card row (SyncItemRow) —
              an error-colored icon button that opens ConfirmDeleteModal, so
              both row forms stay isomorphic. */}
          <Tooltip title={t('delete')}>
            <IconButton
              size="small"
              color="error"
              aria-label={t('delete')}
              onClick={(e) => { e.stopPropagation(); onDelete(item.id); }}
            >
              <DeleteOutlineIcon />
            </IconButton>
          </Tooltip>
          <IconButton size="small" onClick={(e) => { e.stopPropagation(); handleMenuOpen(e); }} aria-label={t('moreActions')}>
            <MoreVert />
          </IconButton>
          <Menu anchorEl={menuAnchor} open={!!menuAnchor} onClose={handleMenuClose} onClick={(e) => e.stopPropagation()}>
            <MenuItem disabled={isBusy} onClick={(e) => { handleMenuClose(); e.stopPropagation(); onTogglePause(item); }}>
              {item.paused ? t('resumeSchedule') : t('pauseSchedule')}
            </MenuItem>
            <MenuItem onClick={() => { handleMenuClose(); onEdit(item); }}>
              {t('edit')}
            </MenuItem>
            <MenuItem onClick={(e) => { handleMenuClose(); setMoveAnchor(e.currentTarget); onToggleMoveMenu(item.id); }}>
              {t('moveToDock')}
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
          <Box ref={moveMenuRef} sx={(theme) => ({ p: 2, maxWidth: theme.spacing(40) })} onClick={(e) => e.stopPropagation()}>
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
              {/* IN-15: align with the card row's move popover, which always
                  offers an explicit cancel. */}
              <Button size="small" onClick={() => onToggleMoveMenu(item.id)}>{t('cancel')}</Button>
            </Box>
          </Box>
        </Popover>
      </TableCell>
    </TableRow>
  );
}

export const SyncItemTableRow = memo(SyncItemTableRowImpl);
