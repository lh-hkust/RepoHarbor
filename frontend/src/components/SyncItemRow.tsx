import { memo, useState, useRef } from 'react';
import { Box, Typography, Button, Chip, Select, MenuItem, Tooltip, Checkbox, CircularProgress, IconButton, Menu, Popover, RadioGroup, FormControlLabel, Radio } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import PauseIcon from '@mui/icons-material/Pause';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { InteractivePath } from './InteractivePath';
import { useBackoffCountdown } from '../hooks/useBackoffCountdown';
import { useSyncItemStateBadgeRender } from '../hooks/useSyncItemStateBadge';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import { StatusDot } from './StatusDot';

interface SyncItemRowProps {
  item: SyncItem;
  isSelected: boolean;
  isMoveMenuOpen: boolean;
  taskProgress?: TaskEvent;
  docks: DockListItem[];
  targetDockId: string;
  moveMode: 'item-only' | 'with-files';
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  expanded: boolean;
  expandable?: boolean;
  moving: boolean;
  /** T1: live sync phase of this item from the ops hook — covers the
   *  click-to-POST window where current_state has not flipped yet. */
  syncPhase?: 'preview' | 'execute';
  onSelect: (id: string) => void;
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
  onToggleExpand: () => void;
}

function SyncItemRowImpl({
  item,
  isSelected,
  isMoveMenuOpen,
  taskProgress,
  docks,
  targetDockId,
  moveMode,
  moveMenuRef,
  expanded,
  expandable = true,
  moving,
  syncPhase,
  onSelect,
  onSync,
  onCancel,
  onTogglePause,
  onEdit,
  onToggleMoveMenu,
  onSetTargetDockId,
  onSetMoveMode,
  onMoveItem,
  onDelete,
  onToggleExpand,
}: SyncItemRowProps) {
  const { t } = useConfig();
  const theme = useTheme();
  const isNarrow = useMediaQuery(theme.breakpoints.down('sm'));
  const [moveAnchor, setMoveAnchor] = useState<HTMLButtonElement | null>(null);
  const [overflowAnchor, setOverflowAnchor] = useState<HTMLButtonElement | null>(null);
  const overflowRef = useRef<HTMLButtonElement | null>(null);

  const { isBackoff, backoffRemaining } = useBackoffCountdown(taskProgress);
  const stateBadge = useSyncItemStateBadgeRender({ item, taskProgress, isBackoff, backoffRemaining, syncPhase });

  const isBusy = item.current_state === 'syncing' || item.current_state === 'queued' || syncPhase !== undefined;

  const handleMoveButtonClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    setMoveAnchor(e.currentTarget);
    onToggleMoveMenu(item.id);
  };

  const handleMoveFromOverflow = () => {
    setOverflowAnchor(null);
    if (overflowRef.current) {
      setMoveAnchor(overflowRef.current);
    }
    onToggleMoveMenu(item.id);
  };

  const handleOverflowClose = () => {
    setOverflowAnchor(null);
  };

  return (
    <Box
      sx={{
        p: 1.5,
        borderRadius: 1,
        border: 1,
        borderColor: 'divider',
        ...(isSelected ? { bgcolor: 'action.selected' } : {}),
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          {/* A27: Checkbox for selection */}
          <Checkbox
            size="small"
            checked={isSelected}
            onChange={() => onSelect(item.id)}
            onClick={e => e.stopPropagation()}
            aria-label={t('selectItem')}
          />
          {/* A25: Expand/collapse chevron */}
          {expandable && (
            <IconButton size="small" aria-label={expanded ? t('collapse') : t('expand')} onClick={e => { e.stopPropagation(); onToggleExpand(); }}>
              {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
            </IconButton>
          )}
          <Chip size="small" color={item.item_type === 'release' ? 'warning' : 'primary'} label={item.item_type === 'release' ? t('releases') : t('source')} />
          {/* VI-12: priority is metadata, not a status — P1 uses the accent
              (primary) family so red stays reserved for failures and
              destructive actions. */}
          {item.priority > 0 && (
            <Chip size="small" color={item.priority === 1 ? 'primary' : item.priority === 2 ? 'warning' : item.priority === 3 ? 'info' : 'default'} label={`P${item.priority}`} />
          )}
          {item.item_type === 'source' && <Typography component="span" variant="fontMono">{item.branch}</Typography>}
        </Box>
        {/* A22: Button container with flexWrap + overflow menu on narrow screens */}
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button
            size="small"
            variant="contained"
            disabled={isBusy}
            loading={isBusy}
            loadingPosition="start"
            onClick={e => { e.stopPropagation(); onSync(item); }}
          >
            {syncPhase === 'preview' ? t('syncPhasePreviewing') : isBusy ? t('syncing') : t('syncNow')}
          </Button>
          {/* US-14: one-click pause/resume, aligned with the repository row. */}
          <Tooltip title={item.paused ? t('resumeSchedule') : t('pauseSchedule')}>
            <IconButton
              size="small"
              disabled={isBusy}
              aria-label={item.paused ? t('resumeSchedule') : t('pauseSchedule')}
              onClick={e => { e.stopPropagation(); onTogglePause(item); }}
            >
              {item.paused ? <PlayArrowIcon /> : <PauseIcon />}
            </IconButton>
          </Tooltip>
          <Button size="small" variant="outlined" onClick={e => { e.stopPropagation(); onEdit(item); }}>
            {t('edit')}
          </Button>
          {isNarrow ? (
            <>
              <IconButton
                ref={overflowRef}
                size="small"
                onClick={e => { e.stopPropagation(); setOverflowAnchor(e.currentTarget); }}
              >
                <MoreVertIcon />
              </IconButton>
              <Menu
                anchorEl={overflowAnchor}
                open={Boolean(overflowAnchor)}
                onClose={handleOverflowClose}
              >
                <MenuItem disabled={isBusy} onClick={() => { handleOverflowClose(); onTogglePause(item); }}>
                  {item.paused ? t('resumeSchedule') : t('pauseSchedule')}
                </MenuItem>
                {isBusy && (
                  <MenuItem onClick={() => { handleOverflowClose(); onCancel(item.id); }}>
                    {t('cancel')}
                  </MenuItem>
                )}
                <MenuItem disabled={moving} onClick={handleMoveFromOverflow}>
                  {moving && <CircularProgress size={16} sx={{ mr: 1 }} />}
                  {t('moveToDock')}
                </MenuItem>
                <MenuItem onClick={() => { handleOverflowClose(); onDelete(item.id); }} sx={{ color: 'error.main' }}>
                  {t('delete')}
                </MenuItem>
              </Menu>
            </>
          ) : (
            <>
              {isBusy && (
                <Button size="small" onClick={e => { e.stopPropagation(); onCancel(item.id); }}>
                  {t('cancel')}
                </Button>
              )}
              {/* A5: Move button with loading state */}
              <Button
                size="small"
                variant="outlined"
                disabled={moving}
                onClick={handleMoveButtonClick}
                startIcon={moving ? <CircularProgress size={16} /> : undefined}
              >
                {t('moveToDock')}
              </Button>
              {/* VI-07/IN-15: delete is an error-colored icon button (not a
                  solid button) so the row keeps exactly one contained
                  primary action (sync); the ConfirmDeleteModal still guards
                  the actual deletion. */}
              <Tooltip title={t('delete')}>
                <IconButton
                  size="small"
                  color="error"
                  aria-label={t('delete')}
                  onClick={e => { e.stopPropagation(); onDelete(item.id); }}
                >
                  <DeleteOutlineIcon />
                </IconButton>
              </Tooltip>
            </>
          )}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Box component="span" sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
          <StatusDot status={item.last_status} />
          <Typography component="span" variant="body2">{item.last_status || t('notSynced')}</Typography>
        </Box>
        {stateBadge}
        <Typography component="span" variant="body2">{formatSize(item.storage_size)}</Typography>
        {item.source_path && <InteractivePath path={item.source_path} />}
        {item.local_path_override && <InteractivePath path={item.local_path_override} />}
        {item.last_synced_at && <Typography component="span" variant="body2">{t('lastSynced')}: {new Date(item.last_synced_at).toLocaleString()}</Typography>}
        {item.item_type === 'source' && (
          item.last_commit_date ? (
            <Tooltip arrow title={new Date(item.last_commit_date).toLocaleString()}>
              <Typography component="span" variant="body2">{t('lastCommit')}: {formatRelativeTime(item.last_commit_date, t)}</Typography>
            </Tooltip>
          ) : (
            <Typography component="span" variant="body2">{t('lastCommit')}: —</Typography>
          )
        )}
        {item.item_type === 'release' && (
          item.latest_release_date ? (
            <Tooltip arrow title={new Date(item.latest_release_date).toLocaleString()}>
              <Typography component="span" variant="body2">{t('latestRelease')}: {formatRelativeTime(item.latest_release_date, t)}</Typography>
            </Tooltip>
          ) : (
            <Typography component="span" variant="body2">{t('latestRelease')}: —</Typography>
          )
        )}
        {item.mirror && <Chip size="small" label={t('mirror')} />}
        {item.dirty && (
          <Tooltip title={t('dirtyHint')}>
            <Chip size="small" color="warning" label={t('dirtyBadge')} />
          </Tooltip>
        )}
      </Box>
      {/* A25: Inline detail panel (expand/collapse) */}
      {expanded && (
        <Box sx={{ mt: 1, p: 1.5, borderRadius: 1, bgcolor: 'background.default', border: 1, borderColor: 'divider' }}>
          <Typography variant="body2">{t('syncFrequency')}: {item.sync_frequency || '—'}</Typography>
          <Typography variant="body2">{t('priority')}: {item.priority || '—'}</Typography>
          {item.source_path && <Typography variant="body2">{t('localPathOverride')}: {item.source_path}</Typography>}
          {item.local_path_override && <Typography variant="body2">{t('localPathOverride')}: {item.local_path_override}</Typography>}
        </Box>
      )}
      {/* A24: MUI Popover for move menu */}
      <Popover
        open={isMoveMenuOpen}
        anchorEl={moveAnchor}
        onClose={() => onToggleMoveMenu(item.id)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        transformOrigin={{ vertical: 'top', horizontal: 'left' }}
      >
        <Box ref={moveMenuRef} sx={(theme) => ({ p: 2, maxWidth: theme.spacing(40) })} onClick={e => e.stopPropagation()}>
          {/* A23: MUI RadioGroup for move mode */}
          <RadioGroup
            value={moveMode}
            onChange={e => onSetMoveMode(e.target.value as 'item-only' | 'with-files')}
            sx={{ mb: 1 }}
          >
            <FormControlLabel value="item-only" control={<Radio size="small" />} label={t('moveItemOnly')} />
            <Typography variant="caption" color="text.secondary" sx={{ ml: 3, mb: 0.5 }}>{t('moveItemOnlyHint')}</Typography>
            <FormControlLabel value="with-files" control={<Radio size="small" />} label={t('moveWithFiles')} />
            <Typography variant="caption" color="text.secondary" sx={{ ml: 3 }}>{t('moveWithFilesHint')}</Typography>
          </RadioGroup>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mt: 1 }}>
            <Select size="small" value={targetDockId} onChange={e => onSetTargetDockId(e.target.value)} sx={{ minWidth: 140 }}>
              <MenuItem value="">{t('selectTargetDock')}</MenuItem>
              {docks.filter(d => d.id !== item.dock_id).map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </Select>
            <Button size="small" variant="contained" disabled={!targetDockId || moving} onClick={() => onMoveItem(item.id)}>{t('move')}</Button>
            <Button size="small" onClick={() => onToggleMoveMenu(item.id)}>{t('cancel')}</Button>
          </Box>
        </Box>
      </Popover>
    </Box>
  );
}

export const SyncItemRow = memo(SyncItemRowImpl);
