import { useCallback, useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDraggable, useDroppable, useDndContext } from '@dnd-kit/core';
import { motion } from 'framer-motion';
import { Box, Tooltip, useMediaQuery, useTheme, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize } from '../utils/format';
import { DockIcon } from './DockIcon';

interface DockBarProps {
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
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

  const tooltipContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
      <Typography variant="caption" sx={{ fontWeight: 600 }}>{t('dockBarTooltipName')}: {dock.name}</Typography>
      <Typography variant="caption">{t('dockBarTooltipSize')}: {formatSize(dock.total_size)}</Typography>
      <Typography variant="caption" sx={{ color: dock.scheduler_enabled ? 'success.main' : 'text.disabled' }}>
        {t('dockBarTooltipSchedule')}: {dock.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast')}
      </Typography>
    </Box>
  );

  const scale = isDragging ? 1.2 : (isDragActive && isOver) ? 1.25 : isOver ? 1.15 : 1;

  const snapGlow = isDragActive && isOver;
  const allNames = docks.map(d => d.name);

  return (
    <Tooltip title={tooltipContent} placement="top" enterDelay={200}>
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
          cursor: 'pointer',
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
        <DockIcon name={dock.name} size={56} allNames={allNames} />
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
  const [showPulse, setShowPulse] = useState(false);

  useEffect(() => {
    if (active) {
      try {
        const shown = localStorage.getItem('repoharbor:dockBarPromptShown');
        if (!shown) {
          setShowPulse(true);
          const timer = setTimeout(() => {
            setShowPulse(false);
            localStorage.setItem('repoharbor:dockBarPromptShown', '1');
          }, 2000);
          return () => clearTimeout(timer);
        }
      } catch {
        // localStorage may be unavailable
      }
    }
  }, [active]);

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
        ...(showPulse && {
          animation: 'dockbarPulse 0.8s ease-in-out infinite',
          '@keyframes dockbarPulse': {
            '0%, 100%': {
              boxShadow: `0 0 0 0 ${alpha(theme.palette.primary.main, 0.4)}`,
            },
            '50%': {
              boxShadow: `0 0 12px 4px ${alpha(theme.palette.primary.main, 0.6)}`,
            },
          },
        }),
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
