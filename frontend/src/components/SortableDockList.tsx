import { useState, useEffect, useRef } from 'react';
import { Box, Typography, Tooltip, Switch, Button, Alert } from '@mui/material';
import DragIndicator from '@mui/icons-material/DragIndicator';
import ContentCopyOutlined from '@mui/icons-material/ContentCopyOutlined';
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
import type { DockListItem } from '../domain';
import { api } from '../api';
import { logger } from '../utils/logger';

interface PathOverlap {
  dockId: string;
  dockName: string;
  dockPath: string;
  relation: string;
  namingStrategy: string;
}

interface SortableDockListProps {
  docks: DockListItem[];
  onEdit: (dock: DockListItem) => void;
  onDelete: (id: string) => void;
  onToggleScheduler: (dock: DockListItem) => void;
  onCopy: (dock: DockListItem) => void;
  pathOverlaps: Map<string, PathOverlap[]>;
  t: (key: string) => string;
  onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  refresh: () => Promise<void>;
}

function SortableDockItem({
  dock,
  onEdit,
  onDelete,
  onToggleScheduler,
  onCopy,
  pathOverlaps,
  t,
  showDragHandle,
}: {
  dock: DockListItem;
  onEdit: (dock: DockListItem) => void;
  onDelete: (id: string) => void;
  onToggleScheduler: (dock: DockListItem) => void;
  onCopy: (dock: DockListItem) => void;
  pathOverlaps: PathOverlap[];
  t: (key: string) => string;
  showDragHandle: boolean;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dock.id,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  };

  return (
    <Box ref={setNodeRef} style={style} sx={{ display: 'flex', flexDirection: 'column', gap: 1, py: 1, borderBottom: 1, borderColor: 'divider' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {showDragHandle && (
          <Box {...attributes} {...listeners} sx={{ cursor: 'grab', display: 'flex', alignItems: 'center', color: 'text.secondary' }}>
            <DragIndicator />
          </Box>
        )}
        <Box sx={{ flex: 1 }}>
          <Tooltip title={t('storageRoot')}>
            <Typography variant="h5">{dock.name}</Typography>
          </Tooltip>
          <Typography variant="body2" color="text.secondary">{dock.root_path}</Typography>
          <Typography variant="body2" color="text.secondary">{dock.naming_strategy}</Typography>
        </Box>
        <Switch title={dock.scheduler_enabled ? t('dockSchedulerEnabled') : t('dockSchedulerDisabled')} checked={dock.scheduler_enabled} size="small" onChange={() => onToggleScheduler(dock)} />
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          <Tooltip title={t('copy')}>
            <span>
              <Button size="small" startIcon={<ContentCopyOutlined sx={{ fontSize: 18 }} />} onClick={() => onCopy(dock)}>{t('copy')}</Button>
            </span>
          </Tooltip>
          <Button size="small" onClick={() => onEdit(dock)}>{t('edit')}</Button>
          <Button size="small" variant="contained" color="error" onClick={() => onDelete(dock.id)}>{t('delete')}</Button>
        </Box>
      </Box>
      {pathOverlaps.map(overlap => (
        <Alert key={overlap.dockId} severity={overlap.relation === 'same_path' ? 'info' : 'warning'} sx={{ py: 0.5 }}>
          {overlap.relation === 'same_path'
            ? t('dockSamePathInfo').replace('{a}', dock.name).replace('{b}', overlap.dockName)
            : t('pathOverlapDetail')
                .replace('{otherDock}', overlap.dockName)
                .replace('{otherPath}', overlap.dockPath)
                .replace('{relation}', overlap.relation === 'parent' ? t('pathOverlapRelationParent') : t('pathOverlapRelationChild'))}
          {overlap.relation === 'same_path' && (
            <Box sx={{ mt: 0.5 }}>
              <Typography variant="caption" sx={{ fontWeight: 600 }}>{t('dockNamingStrategyCompare')}:</Typography>
              <Box component="span" sx={{ ml: 1 }}>
                <code>{dock.naming_strategy}</code> vs <code>{overlap.namingStrategy}</code>
              </Box>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t('dockSamePathHint')}</Typography>
            </Box>
          )}
        </Alert>
      ))}
    </Box>
  );
}

export function SortableDockList({
  docks,
  onEdit,
  onDelete,
  onToggleScheduler,
  onCopy,
  pathOverlaps,
  t,
  onToast,
  refresh,
}: SortableDockListProps) {
  const [localDocks, setLocalDocks] = useState(docks);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    setLocalDocks(docks);
  }, [docks]);

  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
  );

  const showDragHandle = localDocks.length > 1;

  const handleDragEnd = async (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = localDocks.findIndex(d => d.id === active.id);
    const newIndex = localDocks.findIndex(d => d.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = [...localDocks];
    const [moved] = reordered.splice(oldIndex, 1);
    reordered.splice(newIndex, 0, moved);
    const previousDocks = localDocks;
    setLocalDocks(reordered);

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      await api.reorderDocks(reordered.map(d => d.id));
      await refresh();
    } catch (e) {
      if (!controller.signal.aborted) {
        logger.error('sortable-dock-list: reorder failed:', e);
        setLocalDocks(previousDocks);
        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      }
    }
  };

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <SortableContext items={localDocks.map(d => d.id)} strategy={verticalListSortingStrategy}>
        {localDocks.map(dock => (
          <SortableDockItem
            key={dock.id}
            dock={dock}
            onEdit={onEdit}
            onDelete={onDelete}
            onToggleScheduler={onToggleScheduler}
            onCopy={onCopy}
            pathOverlaps={pathOverlaps.get(dock.id) ?? []}
            t={t}
            showDragHandle={showDragHandle}
          />
        ))}
      </SortableContext>
    </DndContext>
  );
}
