import { useState, useRef } from 'react';
import { useParams, Link as RouterLink } from 'react-router-dom';
import { useDraggable } from '@dnd-kit/core';
import { TableRow, TableCell, Box, Typography, Chip, IconButton, Checkbox, Tooltip, Menu, MenuItem, LinearProgress, Link } from '@mui/material';
import StopOutlinedIcon from '@mui/icons-material/StopOutlined'; // VI-14: outlined family
import SyncOutlinedIcon from '@mui/icons-material/SyncOutlined'; // VI-14: outlined family
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import PauseIcon from '@mui/icons-material/Pause';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ChevronRightIcon from '@mui/icons-material/ChevronRight';
import RemoveCircleOutlineIcon from '@mui/icons-material/RemoveCircleOutline';
import DragIndicator from '@mui/icons-material/DragIndicator';
import type { RepositoryListItem, SyncItem } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import { formatSize } from '../utils/format';
import { formatDateTime } from '../utils/formatDateTime';
import { StatusPopover } from './StatusPopover';
import { SizePopover } from './SizePopover';
import { StatusDot } from './shared/StatusDot';
import type { StatusDotStatus } from './shared/StatusDot';
import { InteractiveUrl } from './InteractiveUrl';
import { RepoLabel } from './RepoLabel';

interface RepoRowProps {
  repo: RepositoryListItem;
  onOpenDrawer: (repoId: string) => void;
  onAction: (action: 'sync' | 'stop' | 'pause' | 'resume' | 'delete', repo: RepositoryListItem) => void;
  hasActiveTasks: boolean;
  isPaused: boolean;
  isSelected?: boolean;
  onSelectRepo?: (repoId: string) => void;
  draggable?: boolean;
  /**
   * CT4: the ids of every currently checked row. Dragging a checked row
   * carries them all (the file-explorer convention, design §5.2) — the
   * fleet tree drop adds every checked repository at once, while the dock
   * bar keeps its single-repository migration flow unchanged.
   */
  dragSelectionRepoIds?: string[];
}

const statusMap: Record<string, { dot: StatusDotStatus; key: 'statusSynced' | 'statusPartial' | 'statusFailed' | 'statusNotSynced' }> = {
  synced: { dot: 'synced', key: 'statusSynced' },
  partial: { dot: 'pending', key: 'statusPartial' },
  failed: { dot: 'error', key: 'statusFailed' },
  not_synced: { dot: 'idle', key: 'statusNotSynced' },
};

export function RepoRow({ repo, onOpenDrawer, onAction, hasActiveTasks, isPaused, isSelected, onSelectRepo, draggable, dragSelectionRepoIds }: RepoRowProps) {
  const { t, refreshRepositories, docks } = useConfig();
  const { dockId } = useParams<{ dockId: string }>();
  // §5.2 multi-select drag: grabbing a checked row while more than one row
  // is checked carries every checked repository; grabbing an unchecked row
  // drags that repository alone.
  const multiDragRepoIds = isSelected && dragSelectionRepoIds && dragSelectionRepoIds.length > 1
    ? dragSelectionRepoIds
    : undefined;
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `repo-${repo.id}`,
    data: {
      type: 'repo' as const,
      repoId: repo.id,
      repoName: repo.repo,
      platform: repo.platform,
      ...(multiDragRepoIds ? { repoIds: multiDragRepoIds } : {}),
    },
    disabled: !draggable,
  });
  const statusRef = useRef<HTMLTableCellElement>(null);
  const sizeRef = useRef<HTMLTableCellElement>(null);
  const [showStatusPopover, setShowStatusPopover] = useState(false);
  const [showSizePopover, setShowSizePopover] = useState(false);
  const [cachedSyncItems, setCachedSyncItems] = useState<SyncItem[] | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [actionMenuAnchor, setActionMenuAnchor] = useState<HTMLElement | null>(null);

  const statusInfo = statusMap[repo.aggregated_status] ?? statusMap['not_synced'];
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

  const handleRowClick = () => {
    setExpanded(prev => !prev);
    onOpenDrawer(repo.id);
  };

  const handleRemoveFromDock = async (targetDockId: string) => {
    setActionMenuAnchor(null);
    try {
      await api.removeRepoFromDock(targetDockId, repo.id);
      await refreshRepositories();
    } catch {
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('removeFromDockFailed'), type: 'error' },
      }));
    }
  };

  return (
    <>
      <TableRow
        ref={setNodeRef}
        onClick={handleRowClick}
        onKeyDown={(e: React.KeyboardEvent) => handleKeyDown(e, handleRowClick)}
        sx={{ cursor: 'pointer', '&:hover': { backgroundColor: 'action.hover' }, ...(isDragging && { opacity: 0.5 }) }}
      >
        {draggable && (
          <TableCell padding="none" sx={{ width: 48 }}>
            <Tooltip title={t('dragHandleTooltip')} placement="top">
              <Box
                sx={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 48,
                  height: 48,
                  cursor: 'grab',
                  '&:hover': { color: 'primary.main', bgcolor: 'action.hover' },
                  '&:active': { cursor: 'grabbing' },
                  borderRadius: 1,
                  transition: 'color 0.15s ease, background-color 0.15s ease',
                }}
                {...(draggable ? listeners : {})}
                {...(draggable ? attributes : {})}
              >
                <DragIndicator fontSize="small" />
              </Box>
            </Tooltip>
          </TableCell>
        )}
        <TableCell padding="checkbox">
          <Box sx={{ display: 'flex', alignItems: 'center' }}>
            <IconButton size="small" onClick={(e) => { e.stopPropagation(); setExpanded(prev => !prev); }} aria-label={expanded ? t('collapse') : t('expand')}>
              {expanded ? <ExpandMoreIcon /> : <ChevronRightIcon />}
            </IconButton>
            <Checkbox
              checked={!!isSelected}
              onClick={(e) => { e.stopPropagation(); onSelectRepo?.(repo.id); }}
              aria-label={t('selectItem')}
            />
          </Box>
        </TableCell>
        <TableCell sx={(theme) => ({ maxWidth: theme.spacing(37.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
            <RepoLabel
              owner={repo.owner}
              repo={repo.repo}
              platform={repo.platform}
              url={repo.url}
            />
            {repo.sync_item_count > 0 && (
              <Chip label={t('syncItemCount').replace('{count}', String(repo.sync_item_count))} size="small" color="primary" variant="outlined" sx={{ flexShrink: 0 }} />
            )}
          </Box>
        </TableCell>
        <TableCell sx={(theme) => ({ maxWidth: theme.spacing(25), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
          {dockNames.length > 0 ? (
            <Box sx={{ display: 'flex', gap: 0.5, flexWrap: 'wrap', alignItems: 'center', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {dockNames.map((name, i) => {
                const dock = docks.find(d => d.name === name);
                return (
                  <Box key={name} sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
                    {dock ? (
                      <Box component={RouterLink} to={`/docks/${encodeURIComponent(dock.id)}`} sx={{ textDecoration: 'none', color: 'inherit' }}>
                        <Typography variant="body2" component="span" sx={{ cursor: 'pointer', '&:hover': { color: 'primary.main' } }}>{name}</Typography>
                      </Box>
                    ) : (
                      <Typography variant="body2" component="span">{name}</Typography>
                    )}
                    {i < dockNames.length - 1 && <Typography variant="body2" component="span">,</Typography>}
                  </Box>
                );
              })}
            </Box>
          ) : (
            <Typography variant="caption" color="text.secondary">—</Typography>
          )}
        </TableCell>
        <TableCell
          ref={statusRef}
          tabIndex={0}
          onClick={handleStatusClick}
          onKeyDown={(e) => handleKeyDown(e, () => { setShowSizePopover(false); setShowStatusPopover(v => !v); })}
          sx={(theme) => ({ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, maxWidth: theme.spacing(22.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}
        >
          <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
            <StatusDot status={statusInfo.dot} size="medium" />
            <Typography variant="caption">{t(statusInfo.key)}</Typography>
            {hasActiveTasks && (
              <Box sx={{ width: 80, ml: 0.5 }}>
                <LinearProgress sx={{ height: 4, borderRadius: 2 }} />
              </Box>
            )}
            {isPaused && <Chip label={t('paused')} size="small" variant="outlined" />}
            {repo.has_dirty_items && (
              <Tooltip title={t('dirtyHint')}>
                {/* UF-10/IN-13: same vocabulary as the sync-item row — the
                    dirty state means leftover files on the old path, not a
                    pending configuration change. */}
                <Chip label={t('dirtyBadge')} size="small" color="warning" />
              </Tooltip>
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
          sx={(theme) => ({ cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, maxWidth: theme.spacing(18.75), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}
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
        <TableCell sx={(theme) => ({ maxWidth: theme.spacing(22.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
          <Typography variant="body2">{formatDateTime(repo.created_at)}</Typography>
        </TableCell>
        <TableCell>
          <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
            {hasActiveTasks ? (
              <IconButton size="small" aria-label={t('stopAll')} onClick={(e) => { e.stopPropagation(); onAction('stop', repo); }}>
                <StopOutlinedIcon />
              </IconButton>
            ) : (
              <IconButton size="small" aria-label={t('syncAll')} disabled={repo.sync_item_count === 0} onClick={(e) => { e.stopPropagation(); onAction('sync', repo); }}>
                <SyncOutlinedIcon />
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
            <Tooltip title={t('deleteRepoImpactTooltip').replace('{count}', String(repo.sync_item_count))} arrow>
              <IconButton
                size="small"
                color="error"
                aria-label={t('deleteRepository')}
                onClick={(e) => { e.stopPropagation(); setActionMenuAnchor(e.currentTarget); }}
              >
                <MoreVertIcon />
              </IconButton>
            </Tooltip>
            <Menu
              anchorEl={actionMenuAnchor}
              open={Boolean(actionMenuAnchor)}
              onClose={() => setActionMenuAnchor(null)}
              onClick={(e) => e.stopPropagation()}
            >
              {dockId ? (
                <MenuItem onClick={() => handleRemoveFromDock(dockId)}>
                  <RemoveCircleOutlineIcon fontSize="small" sx={{ mr: 1 }} />
                  {t('removeFromDockAction')}
                </MenuItem>
              ) : dockNames.length === 1 ? (
                (() => {
                  const dock = docks.find(d => d.name === dockNames[0]);
                  return (
                    <MenuItem onClick={() => dock && handleRemoveFromDock(dock.id)}>
                      <RemoveCircleOutlineIcon fontSize="small" sx={{ mr: 1 }} />
                      {t('removeFromDockAction')}
                    </MenuItem>
                  );
                })()
              ) : dockNames.length > 1 ? (
                dockNames.map(name => {
                  const dock = docks.find(d => d.name === name);
                  return (
                    <MenuItem key={name} onClick={() => dock && handleRemoveFromDock(dock.id)}>
                      <RemoveCircleOutlineIcon fontSize="small" sx={{ mr: 1 }} />
                      {t('removeFromDockAction')} — {name}
                    </MenuItem>
                  );
                })
              ) : (
                <MenuItem disabled>
                  <RemoveCircleOutlineIcon fontSize="small" sx={{ mr: 1 }} />
                  {t('removeFromDockAction')}
                </MenuItem>
              )}
              {/* VI-12/IN-15: red is reserved for the destructive delete-repo
                  action; the reversible remove-from-dock items stay neutral. */}
              <MenuItem onClick={() => { setActionMenuAnchor(null); onAction('delete', repo); }} sx={{ color: 'error.main' }}>
                <DeleteOutline fontSize="small" sx={{ mr: 1 }} />
                {t('deleteRepoAction')}
              </MenuItem>
            </Menu>
          </Box>
        </TableCell>
      </TableRow>
      {expanded && (
        <TableRow>
          <TableCell colSpan={draggable ? 8 : 7} sx={{ borderBottom: 1, borderColor: 'divider', bgcolor: 'background.default' }}>
            <Box sx={{ p: 2, display: 'flex', flexDirection: 'column', gap: 1 }}>
              <Typography variant="body2">
                <Typography component="strong" fontWeight="bold">{t('repoExpandedPath')}:</Typography> <InteractiveUrl url={repo.url} />
              </Typography>
              <Typography variant="body2">
                <Typography component="strong" fontWeight="bold">{t('repoExpandedSyncItems')}:</Typography> {repo.sync_item_count > 0 ? repo.sync_item_count : t('noSyncItemsInRepo')}
              </Typography>
              <Typography variant="body2">
                <Typography component="strong" fontWeight="bold">{t('dock')}:</Typography> {dockNames.length > 0 ? dockNames.map((name, i) => {
                  const dock = docks.find(d => d.name === name);
                  return (
                    <Box component="span" key={name}>
                      {dock ? (
                        <Link component={RouterLink} to={`/docks/${encodeURIComponent(dock.id)}`} underline="none" color="inherit">
                          <Typography component="span" variant="body2" sx={{ cursor: 'pointer', '&:hover': { color: 'primary.main' } }}>{name}</Typography>
                        </Link>
                      ) : name}
                      {i < dockNames.length - 1 ? ', ' : ''}
                    </Box>
                  );
                }) : '—'}
              </Typography>
              <Typography variant="body2">
                <Typography component="strong" fontWeight="bold">{t('size')}:</Typography> {formatSize(repo.total_size)}
              </Typography>
            </Box>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}
