import { useState, useMemo, useCallback, useEffect } from 'react';
import { NavLink } from 'react-router-dom';
import {
  DndContext,
  closestCenter,
  PointerSensor,
  useSensor,
  useSensors,
  useDroppable,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  List, ListItem, ListItemButton, ListItemIcon, ListItemText,
  Tooltip, Box, Typography, Badge, Collapse, Button, IconButton,
  Dialog, DialogTitle, DialogContent, DialogActions, TextField,
  Menu, MenuItem,
} from '@mui/material';
import ExpandLess from '@mui/icons-material/ExpandLess';
import ExpandMore from '@mui/icons-material/ExpandMore';
import InfoOutlined from '@mui/icons-material/InfoOutlined';
import DragIndicatorOutlined from '@mui/icons-material/DragIndicatorOutlined';
import MoreVert from '@mui/icons-material/MoreVert';
import InboxOutlined from '@mui/icons-material/InboxOutlined';
import AddOutlined from '@mui/icons-material/AddOutlined';
import ArrowUpwardOutlined from '@mui/icons-material/ArrowUpwardOutlined';
import ArrowDownwardOutlined from '@mui/icons-material/ArrowDownwardOutlined';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { StatusDot } from './shared/StatusDot';
import { EmptyState } from './shared/EmptyState';
import { DockFormModal } from './DockFormModal';
import { DockIcon } from './DockIcon';
import { formatSize } from '../utils/format';
import { api } from '../api';
import { logger } from '../utils/logger';

interface DockListProps {
  docks: DockListItem[];
  isCollapsed: boolean;
  onNavigate: () => void;
  onContextMenu: (e: React.MouseEvent, dockId: string) => void;
  onKebabClick: (e: React.MouseEvent, dockId: string) => void;
  t: (key: TranslationKey) => string;
  navigate: (path: string) => void;
  onRefresh?: () => Promise<void>;
}

function DockListDropItem({ dock, isCollapsed, onContextMenu, onKebabClick, onNavigate, t, showCoachmark, allNames }: {
  dock: DockListItem;
  isCollapsed: boolean;
  onContextMenu: (e: React.MouseEvent, dockId: string) => void;
  onKebabClick: (e: React.MouseEvent, dockId: string) => void;
  onNavigate: () => void;
  t: (key: TranslationKey) => string;
  showCoachmark?: boolean;
  allNames?: string[];
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `dock-drop-${dock.id}`,
    data: { type: 'dock' as const, dockId: dock.id },
  });

  if (isCollapsed) {
    return (
      <ListItem
        ref={setNodeRef}
        disablePadding
        sx={{
          borderRadius: 1,
          pl: 2,
          ...(isOver && {
            bgcolor: 'custom.accentSubtle',
            color: 'custom.accentText',
            border: '1px dashed',
            borderColor: 'primary.main',
          }),
        }}
      >
        <Tooltip title={`${formatSize(dock.total_size)} · ${dock.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast')}`} placement="right">
          <ListItemButton component={NavLink} to={`/docks/${dock.id}`} onClick={onNavigate}>
            <ListItemIcon sx={{ minWidth: 32 }}>
              <DockIcon name={dock.name} size={24} allNames={allNames} />
            </ListItemIcon>
          </ListItemButton>
        </Tooltip>
      </ListItem>
    );
  }

  return (
    <ListItem
      ref={setNodeRef}
      disablePadding
      onContextMenu={(e) => onContextMenu(e, dock.id)}
      sx={{
        borderRadius: 1,
        position: 'relative',
        pl: 2,
        '&:hover .drag-handle': { opacity: 1 },
        '&:hover .more-btn': { opacity: 1 },
        ...(isOver && {
          bgcolor: 'custom.accentSubtle',
          color: 'custom.accentText',
          border: '1px dashed',
          borderColor: 'primary.main',
        }),
      }}
    >
      <Tooltip title={t('dragDockHint')} {...(showCoachmark ? { open: true } : {})} placement="right">
      <DragIndicatorOutlined
        className="drag-handle"
        sx={{ position: 'absolute', left: 0, opacity: showCoachmark ? 1 : 0, transition: 'opacity 0.2s', fontSize: 16, color: 'text.disabled', cursor: 'grab' }}
      />
    </Tooltip>
      <ListItemButton component={NavLink} to={`/docks/${dock.id}`} onClick={onNavigate} sx={{ pl: 2 }}>
        <ListItemIcon sx={{ minWidth: 28 }}>
          <DockIcon name={dock.name} size={24} allNames={allNames} />
        </ListItemIcon>
        <ListItemText
          primary={dock.name}
          primaryTypographyProps={{ variant: 'subtitle1', noWrap: true }}
        />
        <StatusDot status={dock.scheduler_enabled ? 'synced' : 'idle'} size="small" />
      </ListItemButton>
      <Tooltip title={t('editDock')}>
        <IconButton
          className="more-btn"
          size="small"
          onClick={(e) => { e.stopPropagation(); onKebabClick(e, dock.id); }}
          sx={{ position: 'absolute', right: 4, opacity: 0, transition: 'opacity 0.2s' }}
        >
          <MoreVert fontSize="small" />
        </IconButton>
      </Tooltip>
    </ListItem>
  );
}

interface SortableGroupItemProps {
  groupKey: string;
  groupDocks: DockListItem[];
  groupIndex: number;
  totalGroups: number;
  isCollapsedGroup: boolean;
  toggleCollapse: () => void;
  groupName: string;
  isUngrouped: boolean;
  onGroupContextMenu: (e: React.MouseEvent, groupKey: string) => void;
  onStartRename: (groupKey: string) => void;
  onMoveGroup: (groupKey: string, direction: 'up' | 'down') => void;
  t: (key: TranslationKey) => string;
  onContextMenu: (e: React.MouseEvent, dockId: string) => void;
  onKebabClick: (e: React.MouseEvent, dockId: string) => void;
  onNavigate: () => void;
  showCoachmark: boolean;
  allNames: string[];
}

function SortableGroupItem({
  groupKey, groupDocks, groupIndex, totalGroups,
  isCollapsedGroup, toggleCollapse, groupName, isUngrouped,
  onGroupContextMenu, onStartRename, onMoveGroup, t,
  onContextMenu, onKebabClick, onNavigate, showCoachmark, allNames,
}: SortableGroupItemProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `group-${groupKey}`,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <Box ref={setNodeRef} style={style}>
      <ListItemButton
        onClick={toggleCollapse}
        onDoubleClick={(e) => { if (!isUngrouped) { e.stopPropagation(); onStartRename(groupKey); } }}
        onContextMenu={(e) => onGroupContextMenu(e, groupKey)}
        sx={{ borderRadius: 1, py: 0.5, minHeight: 32, pl: 2, position: 'relative', '&:hover .group-drag-handle': { opacity: 1 }, '&:hover .group-actions': { opacity: 1 } }}
      >
        <DragIndicatorOutlined
          className="group-drag-handle"
          sx={{ position: 'absolute', left: -2, opacity: 0, transition: 'opacity 0.2s', fontSize: 16, color: 'text.disabled', cursor: 'grab', '&:active': { cursor: 'grabbing' } }}
          {...attributes}
          {...listeners}
        />
        {isCollapsedGroup ? <ExpandMore fontSize="small" /> : <ExpandLess fontSize="small" />}
        <Typography variant="caption" sx={{ fontWeight: 600, ml: 0.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{groupName}</Typography>
        <Box className="group-actions" sx={{ display: 'flex', opacity: 0, transition: 'opacity 0.2s' }}>
          <Tooltip title={t('moveUp')}>
            <IconButton
              size="small"
              disabled={groupIndex === 0}
              onClick={(e) => { e.stopPropagation(); onMoveGroup(groupKey, 'up'); }}
              sx={{ py: 0.25 }}
            >
              <ArrowUpwardOutlined sx={{ fontSize: 14 }} />
            </IconButton>
          </Tooltip>
          <Tooltip title={t('moveDown')}>
            <IconButton
              size="small"
              disabled={groupIndex === totalGroups - 1}
              onClick={(e) => { e.stopPropagation(); onMoveGroup(groupKey, 'down'); }}
              sx={{ py: 0.25 }}
            >
              <ArrowDownwardOutlined sx={{ fontSize: 14 }} />
            </IconButton>
          </Tooltip>
        </Box>
        <Badge badgeContent={groupDocks.length} color="default" sx={{ '& .MuiBadge-badge': { fontSize: '0.625rem', height: 16, minWidth: 16 } }} />
      </ListItemButton>
      <Collapse in={!isCollapsedGroup}>
        <List sx={{ pl: 1 }}>
          {groupDocks.map((d, dockIdx) => (
            <DockListDropItem
              key={d.id}
              dock={d}
              isCollapsed={false}
              onContextMenu={onContextMenu}
              onKebabClick={onKebabClick}
              onNavigate={onNavigate}
              t={t}
              showCoachmark={groupIndex === 0 && dockIdx === 0 && showCoachmark}
              allNames={allNames}
            />
          ))}
        </List>
      </Collapse>
    </Box>
  );
}

export function DockList({ docks, isCollapsed, onNavigate, onContextMenu, onKebabClick, t, onRefresh }: DockListProps) {
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [renameDialogOpen, setRenameDialogOpen] = useState(false);
  const [renamingGroup, setRenamingGroup] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [groupMenuAnchor, setGroupMenuAnchor] = useState<HTMLElement | null>(null);
  const [groupMenuKey, setGroupMenuKey] = useState<string | null>(null);
  const [showCoachmark, setShowCoachmark] = useState(false);
  const [dockFormOpen, setDockFormOpen] = useState(false);

  const allNames = useMemo(() => docks.map(d => d.name), [docks]);

  const groupSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
  );

  useEffect(() => {
    if (isCollapsed || docks.length === 0) return;
    try {
      const shown = localStorage.getItem('repoharbor:dockDragCoachmarkShown') ?? localStorage.getItem('dockDragCoachmarkShown');
      if (!shown) {
        setShowCoachmark(true);
        const timer = setTimeout(() => {
          setShowCoachmark(false);
          localStorage.setItem('repoharbor:dockDragCoachmarkShown', '1');
        }, 5000);
        return () => clearTimeout(timer);
      }
    } catch {
      // localStorage may be unavailable
    }
  }, [isCollapsed, docks.length]);

  const getGroupOrder = useCallback((): string[] => {
    try {
      const stored = localStorage.getItem('repoharbor:dockGroupOrder') ?? localStorage.getItem('dockGroupOrder');
      return stored ? JSON.parse(stored) : [];
    } catch {
      return [];
    }
  }, []);

  const saveGroupOrder = useCallback(async (order: string[]) => {
    localStorage.setItem('repoharbor:dockGroupOrder', JSON.stringify(order));
    try {
      await api.updateSettings({ group_order: order } as Record<string, unknown>);
    } catch (err) {
      logger.warn('docklist: failed to persist group order to backend:', err);
    }
  }, []);

  const groupedDocks = useMemo(() => {
    const map = new Map<string, DockListItem[]>();
    for (const d of docks) {
      const key = d.group_name || '__ungrouped__';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    const order = getGroupOrder();
    const entries = Array.from(map.entries());
    entries.sort((a, b) => {
      const ia = order.indexOf(a[0]);
      const ib = order.indexOf(b[0]);
      if (ia === -1 && ib === -1) return 0;
      if (ia === -1) return 1;
      if (ib === -1) return -1;
      return ia - ib;
    });
    return entries;
  }, [docks, getGroupOrder]);

  const handleMoveGroup = useCallback(async (groupKey: string, direction: 'up' | 'down') => {
    const order = groupedDocks.map(([k]) => k);
    const idx = order.indexOf(groupKey);
    if (idx < 0) return;
    const newIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (newIdx < 0 || newIdx >= order.length) return;
    [order[idx], order[newIdx]] = [order[newIdx], order[idx]];
    await saveGroupOrder(order);
    window.dispatchEvent(new CustomEvent('repoharbor-toast', {
      detail: { message: t('groupOrderSaved'), type: 'info' },
    }));
  }, [groupedDocks, saveGroupOrder, t]);

  const handleGroupDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const groupKeys = groupedDocks.map(([k]) => k);
    const stripPrefix = (id: string | number) => String(id).replace(/^group-/, '');
    const oldIndex = groupKeys.indexOf(stripPrefix(active.id));
    const newIndex = groupKeys.indexOf(stripPrefix(over.id));
    if (oldIndex === -1 || newIndex === -1) return;
    const reordered = [...groupKeys];
    const [moved] = reordered.splice(oldIndex, 1);
    reordered.splice(newIndex, 0, moved);
    await saveGroupOrder(reordered);
  }, [groupedDocks, saveGroupOrder]);

  const handleStartRename = useCallback((groupKey: string) => {
    const isUngrouped = groupKey === '__ungrouped__';
    setRenamingGroup(groupKey);
    setRenameValue(isUngrouped ? '' : groupKey);
    setRenameDialogOpen(true);
  }, []);

  const handleConfirmRename = useCallback(async () => {
    if (!renamingGroup || !onRefresh) return;
    const newName = renameValue.trim();
    if (!newName || newName === renamingGroup) {
      setRenameDialogOpen(false);
      return;
    }
    const groupDocks = docks.filter(d => (d.group_name || '__ungrouped__') === renamingGroup);
    try {
      for (const d of groupDocks) {
        await api.updateDock(d.id, { group_name: newName });
      }
      await onRefresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('groupOrderSaved'), type: 'success' },
      }));
    } catch (err) {
      logger.error('docklist: failed to rename group:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('moveFailedToast'), type: 'error' },
      }));
    }
    setRenameDialogOpen(false);
  }, [renamingGroup, renameValue, docks, onRefresh, t]);

  const handleGroupContextMenu = useCallback((e: React.MouseEvent, groupKey: string) => {
    e.preventDefault();
    e.stopPropagation();
    setGroupMenuAnchor(e.currentTarget as HTMLElement);
    setGroupMenuKey(groupKey);
  }, []);

  return (
    <Box sx={{ mt: 2 }}>
      {!isCollapsed && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1 }}>
          {/* VI-13: overline section label uses secondary, not disabled. */}
          <Typography variant="overline" sx={{ color: 'text.secondary', flex: 1 }}>{t('docksSection')}</Typography>
          <Tooltip title={t('dockConceptExplainer')}>
            <InfoOutlined sx={{ fontSize: 14, color: 'text.disabled' }} />
          </Tooltip>
          {docks.length > 0 && (
            <Tooltip title={t('addDock')}>
              <IconButton size="small" onClick={() => setDockFormOpen(true)} sx={{ p: 0.25 }}>
                <AddOutlined sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          )}
        </Box>
      )}
      {docks.length === 0 ? (
        <Box sx={{ py: 2 }}>
          <EmptyState
            icon={<InboxOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={t('noDocksEmptyTitle')}
            description={t('noDocksEmptyDesc')}
            action={
              <Button size="small" startIcon={<AddOutlined />} onClick={() => setDockFormOpen(true)}>
                {t('addDock')}
              </Button>
            }
          />
        </Box>
      ) : (
        <List sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
          {isCollapsed ? (
            docks.map(d => (
              <DockListDropItem
                key={d.id}
                dock={d}
                isCollapsed
                onContextMenu={onContextMenu}
                onKebabClick={onKebabClick}
                onNavigate={onNavigate}
                t={t}
                allNames={allNames}
              />
            ))
          ) : (
            <DndContext sensors={groupSensors} collisionDetection={closestCenter} onDragEnd={handleGroupDragEnd}>
              <SortableContext items={groupedDocks.map(([k]) => `group-${k}`)} strategy={verticalListSortingStrategy}>
                {groupedDocks.map(([groupKey, groupDocks], groupIndex) => {
                  const isUngrouped = groupKey === '__ungrouped__';
                  const groupName = isUngrouped ? t('dockGroupUngrouped') : groupKey;
                  const isCollapsedGroup = collapsedGroups.has(groupKey);
                  const toggleCollapse = () => {
                    setCollapsedGroups(prev => {
                      const next = new Set(prev);
                      if (next.has(groupKey)) next.delete(groupKey);
                      else next.add(groupKey);
                      return next;
                    });
                  };

                  return (
                    <SortableGroupItem
                      key={groupKey}
                      groupKey={groupKey}
                      groupDocks={groupDocks}
                      groupIndex={groupIndex}
                      totalGroups={groupedDocks.length}
                      isCollapsedGroup={isCollapsedGroup}
                      toggleCollapse={toggleCollapse}
                      groupName={groupName}
                      isUngrouped={isUngrouped}
                      onGroupContextMenu={handleGroupContextMenu}
                      onStartRename={handleStartRename}
                      onMoveGroup={handleMoveGroup}
                      t={t}
                      onContextMenu={onContextMenu}
                      onKebabClick={onKebabClick}
                      onNavigate={onNavigate}
                      showCoachmark={showCoachmark}
                      allNames={allNames}
                    />
                  );
                })}
              </SortableContext>
            </DndContext>
          )}
        </List>
      )}

      <Menu
        anchorEl={groupMenuAnchor}
        open={Boolean(groupMenuAnchor)}
        onClose={() => { setGroupMenuAnchor(null); setGroupMenuKey(null); }}
      >
        <MenuItem
          disabled={!groupMenuKey || groupMenuKey === '__ungrouped__'}
          onClick={() => { if (groupMenuKey) handleStartRename(groupMenuKey); setGroupMenuAnchor(null); }}
        >
          {t('renameGroup')}
        </MenuItem>
        <MenuItem
          disabled={!groupMenuKey || groupedDocks.findIndex(([k]) => k === groupMenuKey) === 0}
          onClick={() => { if (groupMenuKey) handleMoveGroup(groupMenuKey, 'up'); setGroupMenuAnchor(null); }}
        >
          {t('moveUp')}
        </MenuItem>
        <MenuItem
          disabled={!groupMenuKey || groupedDocks.findIndex(([k]) => k === groupMenuKey) === groupedDocks.length - 1}
          onClick={() => { if (groupMenuKey) handleMoveGroup(groupMenuKey, 'down'); setGroupMenuAnchor(null); }}
        >
          {t('moveDown')}
        </MenuItem>
      </Menu>

      <Dialog open={renameDialogOpen} onClose={() => setRenameDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('renameGroupTitle')}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            label={t('groupNameInput')}
            onKeyDown={(e) => { if (e.key === 'Enter') handleConfirmRename(); }}
            sx={{ mt: 1 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setRenameDialogOpen(false)}>{t('renameGroupCancel')}</Button>
          <Button variant="contained" onClick={handleConfirmRename}>{t('renameGroupConfirm')}</Button>
        </DialogActions>
      </Dialog>

      <DockFormModal open={dockFormOpen} onClose={() => setDockFormOpen(false)} onCreated={() => setDockFormOpen(false)} />
    </Box>
  );
}
