import { memo, useState, useRef, useEffect } from 'react';
import { Box, Typography, Button, Chip, Select, MenuItem, Tooltip, Checkbox, CircularProgress, IconButton, Menu, Popover, RadioGroup, FormControlLabel, Radio } from '@mui/material';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import CheckCircle from '@mui/icons-material/CheckCircle';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { InteractivePath } from './InteractivePath';
import { SyncProgressBar } from './SyncProgressBar';
import { SyncResultBadge } from './SyncResultBadge';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';

interface SyncItemRowProps {
  item: SyncItem;
  isSelected: boolean;
  isMoveMenuOpen: boolean;
  taskProgress?: TaskEvent;
  syncPhase?: 'preview' | 'execute';
  docks: DockListItem[];
  targetDockId: string;
  moveMode: 'item-only' | 'with-files';
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  expanded: boolean;
  moving: boolean;
  onSelect: (id: string) => void;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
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
  syncPhase,
  docks,
  targetDockId,
  moveMode,
  moveMenuRef,
  expanded,
  moving,
  onSelect,
  onSync,
  onCancel,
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

  const getStateBadge = () => {
    switch (item.current_state) {
      case 'queued':
        return <Chip size="small" color="warning" label={t('statusPending')} />;
      case 'syncing': {
        if (taskProgress?.type === 'task_completed') {
          if (taskProgress.status === 'success') {
            return (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(0.5) }}>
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
            <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(1) }}>
              <CircularProgress
                size={theme.spacing(2.5)}
                variant="determinate"
                value={percent}
                thickness={4}
              />
              <Typography variant="caption" sx={{ color: theme.palette.text.secondary, whiteSpace: 'nowrap' }}>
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
        const phaseLabel = syncPhase === 'preview' ? t('syncPhasePreviewInProgress') : syncPhase === 'execute' ? t('syncPhaseSyncInProgress') : t('syncPhaseSyncing');
        return (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: theme.spacing(0.5) }}>
            <CircularProgress size={theme.spacing(2.5)} thickness={4} />
            <Typography variant="caption" sx={{ color: theme.palette.info.main, whiteSpace: 'nowrap' }}>
              {phaseLabel}
            </Typography>
          </Box>
        );
      }
      case 'error':
        return <Chip size="small" color="error" label={t('syncPhaseFailed')} />;
      default:
        return null;
    }
  };

  const isBusy = item.current_state === 'syncing' || item.current_state === 'queued';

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
          <IconButton size="small" aria-label={expanded ? t('collapse') : t('expand')} onClick={e => { e.stopPropagation(); onToggleExpand(); }}>
            {expanded ? <ExpandLessIcon /> : <ExpandMoreIcon />}
          </IconButton>
          <Chip size="small" color={item.item_type === 'release' ? 'warning' : 'primary'} label={item.item_type === 'release' ? t('releases') : t('source')} />
          {item.priority > 0 && (
            <Chip size="small" color={item.priority === 1 ? 'error' : item.priority === 2 ? 'warning' : item.priority === 3 ? 'info' : 'default'} label={`P${item.priority}`} />
          )}
          {item.item_type === 'source' && <Typography component="span" variant="fontMono" sx={{ fontSize: '0.8125rem' }}>{item.branch}</Typography>}
        </Box>
        {/* A22: Button container with flexWrap + overflow menu on narrow screens */}
        <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center' }}>
          <Button size="small" variant="contained" disabled={isBusy} onClick={e => { e.stopPropagation(); onSync(item); }}>
            {isBusy ? t('syncing') : t('syncNow')}
          </Button>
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
                {isBusy && (
                  <MenuItem onClick={() => { handleOverflowClose(); onCancel(item.id); }}>
                    {t('cancel')}
                  </MenuItem>
                )}
                <MenuItem disabled={moving} onClick={handleMoveFromOverflow}>
                  {moving && <CircularProgress size={16} sx={{ mr: 1 }} />}
                  {t('moveToDock')}
                </MenuItem>
                <MenuItem onClick={() => { handleOverflowClose(); onDelete(item.id); }}>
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
              <Button size="small" variant="contained" color="error" onClick={e => { e.stopPropagation(); onDelete(item.id); }}>
                {t('delete')}
              </Button>
            </>
          )}
        </Box>
      </Box>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
        <Box component="span" sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
          <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: item.last_status === 'success' ? 'success.main' : item.last_status === 'failed' ? 'error.main' : 'text.disabled' }} />
          <Typography component="span" variant="body2">{item.last_status || t('notSynced')}</Typography>
        </Box>
        {getStateBadge()}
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
        {item.dirty && <Chip size="small" color="warning" label={t('dirtyBadge')} />}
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
        <Box ref={moveMenuRef} sx={{ p: 2, maxWidth: 320 }} onClick={e => e.stopPropagation()}>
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
