import { memo } from 'react';
import { Box, Typography, Button, Chip, Select, MenuItem, Tooltip } from '@mui/material';
import type { SyncItem, TaskEvent, DockListItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { InteractivePath } from './InteractivePath';
import { formatSize } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';

interface SyncItemRowProps {
  item: SyncItem;
  isSelected: boolean;
  isMoveMenuOpen: boolean;
  taskProgress?: TaskEvent;
  docks: DockListItem[];
  targetDockId: string;
  moveMode: 'item-only' | 'with-files';
  moveMenuRef: React.RefObject<HTMLDivElement | null>;
  onSelect: (id: string) => void;
  onSync: (item: SyncItem) => void;
  onCancel: (itemId: string) => void;
  onEdit: (item: SyncItem) => void;
  onToggleMoveMenu: (itemId: string) => void;
  onSetTargetDockId: (id: string) => void;
  onSetMoveMode: (mode: 'item-only' | 'with-files') => void;
  onMoveItem: (itemId: string) => void;
  onDelete: (itemId: string) => void;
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
  onSelect,
  onSync,
  onCancel,
  onEdit,
  onToggleMoveMenu,
  onSetTargetDockId,
  onSetMoveMode,
  onMoveItem,
  onDelete,
}: SyncItemRowProps) {
  const { t } = useConfig();

  const getStateBadge = () => {
    switch (item.current_state) {
      case 'queued': return <Chip size="small" color="warning" label={t('statusPending')} />;
      case 'syncing': {
        if (taskProgress?.type === 'phase_change') {
          return <Chip size="small" color="info" label={`${taskProgress.phase} ${taskProgress.current}/${taskProgress.total}`} />;
        }
        return <Chip size="small" color="info" label={t('syncing')} />;
      }
      case 'error': return <Chip size="small" color="error" label={t('statusFailed')} />;
      default: return null;
    }
  };

  return (
    <Box sx={{ p: 1.5, borderRadius: 1, border: 1, borderColor: 'divider', cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, ...(isSelected ? { bgcolor: 'action.selected' } : {}) }} onClick={() => onSelect(item.id)}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
        <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
          <Chip size="small" color={item.item_type === 'release' ? 'warning' : 'primary'} label={item.item_type === 'release' ? t('releases') : t('source')} />
          {item.priority > 0 && (
            <Chip size="small" color={item.priority === 1 ? 'error' : item.priority === 2 ? 'warning' : item.priority === 3 ? 'info' : 'default'} label={`P${item.priority}`} />
          )}
          {item.item_type === 'source' && <Typography component="span" variant="fontMono" sx={{ fontSize: '0.8125rem' }}>{item.branch}</Typography>}
        </Box>
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          <Button size="small" variant="contained" disabled={item.current_state === 'syncing' || item.current_state === 'queued'} onClick={e => { e.stopPropagation(); onSync(item); }}>
            {item.current_state === 'syncing' || item.current_state === 'queued' ? t('syncing') : t('syncNow')}
          </Button>
          {(item.current_state === 'syncing' || item.current_state === 'queued') && (
            <Button size="small" onClick={e => { e.stopPropagation(); onCancel(item.id); }}>
              {t('cancel')}
            </Button>
          )}
          <Button size="small" variant="outlined" onClick={e => { e.stopPropagation(); onEdit(item); }}>
            {t('edit')}
          </Button>
          <Button size="small" variant="outlined" onClick={e => { e.stopPropagation(); onToggleMoveMenu(item.id); }}>
            {t('moveToDock')}
          </Button>
          <Button size="small" variant="contained" color="error" onClick={e => { e.stopPropagation(); onDelete(item.id); }}>
            {t('delete')}
          </Button>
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
      {isMoveMenuOpen && (
        <Box sx={{ mt: 1, p: 1.5, borderRadius: 1, bgcolor: 'background.default', border: 1, borderColor: 'divider' }} ref={moveMenuRef} onClick={e => e.stopPropagation()}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, mb: 1 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'item-only'} onChange={() => onSetMoveMode('item-only')} />
              <Typography variant="body2">{t('moveItemOnly')}</Typography>
            </Box>
            <Typography variant="caption" color="text.secondary">{t('moveItemOnlyHint')}</Typography>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <input type="radio" name={`move-mode-${item.id}`} checked={moveMode === 'with-files'} onChange={() => onSetMoveMode('with-files')} />
              <Typography variant="body2">{t('moveWithFiles')}</Typography>
            </Box>
            <Typography variant="caption" color="text.secondary">{t('moveWithFilesHint')}</Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Select size="small" value={targetDockId} onChange={e => onSetTargetDockId(e.target.value)}>
              <MenuItem value="">{t('selectTargetDock')}</MenuItem>
              {docks.filter(d => d.id !== item.dock_id).map(d => <MenuItem key={d.id} value={d.id}>{d.name}</MenuItem>)}
            </Select>
            <Button size="small" variant="contained" disabled={!targetDockId} onClick={() => onMoveItem(item.id)}>{t('move')}</Button>
          </Box>
        </Box>
      )}
    </Box>
  );
}

export const SyncItemRow = memo(SyncItemRowImpl);
