import { useNavigate } from 'react-router-dom';
import { useDroppable, useDndContext } from '@dnd-kit/core';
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

/** The App-level active drag data relevant to dock-bar visibility. */
export interface DockBarDragState {
  type: 'repo' | 'dock';
}

/**
 * The dock bar is visible while a repository drag is in progress (the drag
 * usability baseline, independent of the preference) or whenever the
 * persistent dock-bar preference is enabled.
 */
export function isDockBarVisible(input: {
  useDockBar: boolean;
  activeDragItem: DockBarDragState | null;
}): boolean {
  return input.activeDragItem?.type === 'repo' || input.useDockBar;
}

function DockBarItem({ dock, docks, t, navigate, isDragActive }: {
  dock: DockListItem;
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
  navigate: (path: string) => void;
  isDragActive: boolean;
}) {
  const theme = useTheme();
  // IN-01: dock icons are drop targets for repository drags only. The former
  // useDraggable made the icon a drag source with no valid drop handler —
  // a dead affordance, so it was removed.
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `dock-drop-bar-${dock.id}`,
    data: { type: 'dock' as const, dockId: dock.id },
  });

  const tooltipContent = (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
      <Typography variant="caption" sx={{ fontWeight: 600 }}>{t('dockBarTooltipName')}: {dock.name}</Typography>
      <Typography variant="caption">{t('dockBarTooltipSize')}: {formatSize(dock.total_size)}</Typography>
      <Typography variant="caption" sx={{ color: dock.scheduler_enabled ? 'success.main' : 'text.disabled' }}>
        {t('dockBarTooltipSchedule')}: {dock.scheduler_enabled ? t('schedulerEnabledToast') : t('schedulerDisabledToast')}
      </Typography>
    </Box>
  );

  const scale = (isDragActive && isOver) ? 1.25 : isOver ? 1.15 : 1;

  const snapGlow = isDragActive && isOver;
  const allNames = docks.map(d => d.name);

  return (
    <Tooltip title={tooltipContent} placement="top" enterDelay={200}>
      <motion.div
        ref={setDropRef}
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
  // The drag hint is a drag-affordance cue: it only makes sense while a
  // repository drag is actually in progress. When the bar is persistent
  // (preference on, no drag), the icons stand on their own.
  const isRepoDragActive = active?.data.current?.type === 'repo';
  const { setNodeRef: setDropZoneRef } = useDroppable({
    id: 'dock-bar-drop-zone',
    data: { type: 'dock' as const },
  });

  if (!isDesktop || docks.length === 0) return null;

  return (
    <Box
      component={motion.div}
      ref={setDropZoneRef}
      initial={{ y: 120, opacity: 0 }}
      animate={{ y: 0, opacity: 1 }}
      exit={{ y: 120, opacity: 0 }}
      transition={{ type: 'spring', stiffness: 300, damping: 30 }}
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
      {isRepoDragActive && (
        <Typography
          variant="caption"
          sx={{
            position: 'absolute',
            top: -22,
            left: '50%',
            transform: 'translateX(-50%)',
            bgcolor: alpha(theme.palette.primary.main, 0.12),
            color: 'primary.main',
            px: 1.5,
            py: 0.25,
            borderRadius: 3,
            whiteSpace: 'nowrap',
            fontWeight: 500,
            pointerEvents: 'none',
          }}
        >
          {t('dockBarDragHint')}
        </Typography>
      )}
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
