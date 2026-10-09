import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDraggable, useDroppable, useDndContext } from '@dnd-kit/core';
import { motion } from 'framer-motion';
import { Box, Tooltip, useMediaQuery, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize } from '../utils/format';
import { colorHash } from './DockIcon';

interface DockBarProps {
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
}

function getDockIconText(dock: DockListItem, allDocks: DockListItem[]): { text: string | null; useIcon: boolean } {
  const firstChar = Array.from(dock.name)[0]?.toUpperCase() ?? '';
  const firstTwoChars = Array.from(dock.name).slice(0, 2).join('').toUpperCase();

  const sameFirstChar = allDocks.filter(d => (Array.from(d.name)[0]?.toUpperCase() ?? '') === firstChar);
  if (sameFirstChar.length === 1) {
    return { text: firstChar, useIcon: false };
  }

  const sameFirstTwoChars = allDocks.filter(d => Array.from(d.name).slice(0, 2).join('').toUpperCase() === firstTwoChars);
  if (sameFirstTwoChars.length === 1) {
    return { text: firstTwoChars, useIcon: false };
  }

  return { text: null, useIcon: true };
}

function DockBarItem({ dock, docks, t, navigate, isDragActive }: {
  dock: DockListItem;
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
  navigate: (path: string) => void;
  isDragActive: boolean;
}) {
  const theme = useTheme();
  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: `dock-drag-${dock.id}`,
    data: { type: 'dock' as const, dockId: dock.id, dockName: dock.name, dockSize: dock.total_size },
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `dock-drop-bar-${dock.id}`,
    data: { type: 'dock' as const, dockId: dock.id },
  });

  const setRefs = useCallback((node: HTMLElement | null) => {
    setDragRef(node);
    setDropRef(node);
  }, [setDragRef, setDropRef]);

  const iconInfo = getDockIconText(dock, docks);
  const bgColor = colorHash(dock.name, theme);
  const tooltipText = `${dock.name} · ${formatSize(dock.total_size)} · ${dock.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast')}`;

  const scale = isDragging ? 1.2 : (isDragActive && isOver) ? 1.25 : isOver ? 1.15 : 1;

  const snapGlow = isDragActive && isOver;

  return (
    <Tooltip title={tooltipText} placement="top">
      <motion.div
        ref={setRefs}
        {...attributes}
        {...listeners}
        role="button"
        tabIndex={0}
        aria-label={dock.name}
        onClick={() => navigate(`/docks/${dock.id}`)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/docks/${dock.id}`); } }}
        animate={{ scale }}
        transition={{ type: 'spring', stiffness: 300, damping: 20 }}
        style={{
          flexShrink: 0,
          width: 56,
          height: 56,
          borderRadius: '30%',
          backgroundColor: bgColor,
          color: theme.palette.getContrastText(bgColor),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          fontSize: '0.875rem',
          fontWeight: 600,
          touchAction: 'none',
          ...(isOver && {
            outline: '2px solid',
            outlineColor: theme.palette.primary.main,
          }),
          ...(snapGlow && {
            boxShadow: '0 0 12px 3px ' + alpha(theme.palette.primary.main, 0.6),
          }),
          ...(isDragging && {
            opacity: 0.5,
          }),
        }}
      >
        {iconInfo.useIcon ? <StorageOutlined sx={{ fontSize: 20 }} /> : iconInfo.text}
      </motion.div>
    </Tooltip>
  );
}

export function DockBar({ docks, t }: DockBarProps) {
  const theme = useTheme();
  const navigate = useNavigate();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  const { active } = useDndContext();
  const { setNodeRef: setDropZoneRef } = useDroppable({
    id: 'dock-bar-drop-zone',
    data: { type: 'dock' as const },
  });

  if (!isDesktop || docks.length === 0 || !active) return null;

  return (
    <Box
      ref={setDropZoneRef}
      sx={{
        position: 'sticky',
        bottom: 0,
        left: 0,
        right: 0,
        height: 100,
        borderTop: 1,
        borderColor: 'custom.borderSubtle',
        zIndex: theme.zIndex.appBar,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 1,
        px: 2,
        backdropFilter: 'blur(20px)',
        bgcolor: alpha(theme.palette.background.paper, 0.95),
        '@supports not (backdrop-filter: blur(20px))': {
          bgcolor: alpha(theme.palette.background.paper, 0.98),
        },
      }}
    >
      {docks.map(d => (
        <DockBarItem
          key={d.id}
          dock={d}
          docks={docks}
          t={t}
          navigate={navigate}
          isDragActive={!!active}
        />
      ))}
    </Box>
  );
}
