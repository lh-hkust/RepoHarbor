import { useState, useRef } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { TableRow, TableCell, Box, Typography, Chip, IconButton, Checkbox } from '@mui/material';
import StopIcon from '@mui/icons-material/Stop';
import SyncIcon from '@mui/icons-material/Sync';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import type { RepositoryListItem, SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { formatSize } from '../utils/format';
import { StatusPopover } from './StatusPopover';
import { SizePopover } from './SizePopover';

interface RepoRowProps {
  repo: RepositoryListItem;
  onOpenDrawer: (repoId: string) => void;
  onAction: (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => void;
  hasActiveTasks: boolean;
  isPaused: boolean;
  isSelected?: boolean;
  onSelectRepo?: (repoId: string) => void;
  draggable?: boolean;
}

const statusMap: Record<string, { dot: string; key: 'statusSynced' | 'statusPartial' | 'statusFailed' | 'statusNotSynced' }> = {
  synced: { dot: 'success', key: 'statusSynced' },
  partial: { dot: 'pending', key: 'statusPartial' },
  failed: { dot: 'failed', key: 'statusFailed' },
  not_synced: { dot: 'never', key: 'statusNotSynced' },
};

const statusColorMap: Record<string, string> = {
  success: 'success.main',
  pending: 'warning.main',
  failed: 'error.main',
  never: 'text.disabled',
};

export function RepoRow({ repo, onOpenDrawer, onAction, hasActiveTasks, isPaused, isSelected, onSelectRepo, draggable }: RepoRowProps) {
  const { t } = useConfig();
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `repo-${repo.id}`,
    data: { type: 'repo' as const, repoId: repo.id, repoName: repo.repo, platform: repo.platform },
    disabled: !draggable,
  });
  const statusRef = useRef<HTMLTableCellElement>(null);
  const sizeRef = useRef<HTMLTableCellElement>(null);
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [showSizePopover, setShowSizePopover] = useState(false);
  const [cachedSyncItems, setCachedSyncItems] = useState<SyncItem[] | null>(null);

  const statusInfo = statusMap[repo.aggregated_status] ?? statusMap['not_synced'];
  const platformLabel = repo.platform.charAt(0).toUpperCase() + repo.platform.slice(1);
  const dockNames = repo.dock_names ?? [];

  const handleStatusClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowSizePopover(false);
    setShowStatusPopover((v) => !v);
  };

  const handleSizeClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    setShowStatusPopover(false);
    setShowSizePopover((v) => !v);
  };

  const handleKeyDown = (e: React.KeyboardEvent, handler?: () => void) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      handler?.();
    }
  };

  return (
    <TableRow
      ref={setNodeRef}
      {...(draggable ? listeners : {})}
      {...(draggable ? attributes : {})}
      onClick={() => onOpenDrawer(repo.id)}
      onKeyDown={(e) => handleKeyDown(e, () => onOpenDrawer(repo.id))}
sx={{ cursor: 'pointer', '&:hover': { backgroundColor: 'action.hover' }, ...(isDragging && { opacity: 0.5 }) }}
    >
      <TableCell padding="checkbox">
        <Checkbox
          checked={!!isSelected}
          onClick={(e) => { e.stopPropagation(); onSelectRepo?.(repo.id); }}
          aria-label={t('selectItem')}
        />
      </TableCell>
      <TableCell>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Chip label={platformLabel} size="small" sx={{ bgcolor: 'action.selected', fontWeight: 500 }} />
            <Typography variant="body1" sx={{ fontWeight: 500 }}>{repo.repo}</Typography>
          </Box>
          <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
            <Typography variant="caption" color="text.secondary">{repo.owner}</Typography>
            {repo.sync_item_count > 0 && (
              <Chip label={t('syncItemCount').replace('{count}', String(repo.sync_item_count))} size="small" color="primary" variant="outlined" />
            )}
          </Box>
        </Box>
      </TableCell>
      <TableCell>
        {dockNames.length > 0 ? (
          <Typography variant="body2">{dockNames.join(', ')}</Typography>
        ) : (
          <Typography variant="caption" color="text.secondary">�?/Typography>
        )}
      </TableCell>
      <TableCell
        ref={statusRef}
        tabIndex={0}
        onClick={handleStatusClick}
        onKeyDown={(e) => handleKeyDown(e, () => { setShowSizePopover(false); setShowStatusPopover(v => !v); })}
        sx={{ cursor: 'pointer' }}
      >
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
          <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: statusColorMap[statusInfo.dot] }} />
          <Typography variant="caption">{t(statusInfo.key)}</Typography>
          {isPaused && <Chip label={t('paused')} size="small" variant="outlined" />}
          {repo.has_dirty_items && (
            <Chip label={t('configChanged')} size="small" color="warning" />
          )}
        </Box>
        {showStatusPopover && (
          <StatusPopover
            repoId={repo.id}
            anchorRef={statusRef}
            onClose={() => setShowStatusPopover(false)}
            initialItems={cachedSyncItems}
            onItemsLoaded={setCachedSyncItems}
          />
        )}
      </TableCell>
      <TableCell
        ref={sizeRef}
        tabIndex={0}
        onClick={handleSizeClick}
        onKeyDown={(e) => handleKeyDown(e, () => { setShowStatusPopover(false); setShowSizePopover(v => !v); })}
        sx={{ cursor: 'pointer' }}
      >
        <Typography variant="body2" sx={{ color: repo.total_size === 0 ? 'text.disabled' : 'text.primary' }}>
          {formatSize(repo.total_size)}
        </Typography>
        {showSizePopover && (
          <SizePopover
            repoId={repo.id}
            anchorRef={sizeRef}
            onClose={() => setShowSizePopover(false)}
            initialItems={cachedSyncItems}
            onItemsLoaded={setCachedSyncItems}
          />
        )}
      </TableCell>
      <TableCell>
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          {hasActiveTasks ? (
            <IconButton size="small" aria-label={t('stopAll')} onClick={(e) => { e.stopPropagation(); onAction('stop', repo); }}>
              <StopIcon />
            </IconButton>
          ) : (
            <IconButton size="small" aria-label={t('syncAll')} onClick={(e) => { e.stopPropagation(); onAction('sync', repo); }}>
              <SyncIcon />
            </IconButton>
          )}
          {isPaused ? (
            <IconButton size="small" aria-label={t('resumeSchedule')} onClick={(e) => { e.stopPropagation(); onAction('resume', repo); }}>
              <PlayArrowIcon />
            </IconButton>
          ) : (
            <IconButton size="small" aria-label={t('pauseSchedule')} onClick={(e) => { e.stopPropagation(); onAction('pause', repo); }}>
              <PauseIcon />
            </IconButton>
          )}
          <IconButton size="small" color="error" aria-label={t('deleteRepository')} onClick={(e) => { e.stopPropagation(); onAction('delete', repo); }}>
            <DeleteOutline />
          </IconButton>
        </Box>
      </TableCell>
    </TableRow>
  );
}
