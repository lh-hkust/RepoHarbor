import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDroppable, useDndContext } from '@dnd-kit/core';
import { motion } from 'framer-motion';
import { Box, CircularProgress, IconButton, Tooltip, Typography, useMediaQuery, useTheme } from '@mui/material';
import { PushPinOutlined } from '@mui/icons-material';
import { alpha } from '@mui/material/styles';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';
import type { DockDropState } from '../hooks/useDockDrop';
import { DOCK_DROP_LANDING_MS } from '../hooks/useDockDrop';
import { formatSize } from '../utils/format';
import { DockIcon } from './DockIcon';

const DOCK_BAR_DROP_ZONE_ID = 'dock-bar-drop-zone';

export const DOCK_ICON_SIZE = 56;
/** Magnification of the icon under the dragged repository. */
export const DOCK_ICON_MAX_SCALE = 1.25;
const DOCK_ICON_HOVER_SCALE = 1.15;
/** Scale held by the drop target while its drop is settling or landing. */
export const DOCK_ICON_SETTLED_SCALE = 1.15;
/** Duration of the landing confirmation played on the drop target. */
export { DOCK_DROP_LANDING_MS };
/** Minimum painted clearance between a magnified icon and its neighbours (VI-33). */
export const DOCK_ICON_MIN_CLEARANCE_PX = 4;
/** Width of the drop-target outline painted around the icon under the pointer. */
export const DOCK_ICON_HOVER_OUTLINE_PX = 2;
/** How far outside the icon the landing ring of a settling drop is painted. */
export const DOCK_DROP_RING_OUTSET_PX = 3;
/**
 * Layout gap between dock icons. A magnified icon grows by
 * `DOCK_ICON_SIZE * (scale - 1) / 2` on each side and paints its outline on
 * top of that, so the gap has to cover both plus the minimum clearance.
 */
export const DOCK_ICON_GAP_PX = 16;

/**
 * Painted clearance between an icon magnified to `scale` and its neighbour.
 * `outsetPx` is what the icon paints outside its own box — the hover outline
 * or the landing ring — and it is magnified together with the icon.
 */
export function dockIconHoverClearancePx(
  scale: number = DOCK_ICON_MAX_SCALE,
  gapPx: number = DOCK_ICON_GAP_PX,
  iconSize: number = DOCK_ICON_SIZE,
  outsetPx: number = DOCK_ICON_HOVER_OUTLINE_PX,
): number {
  return gapPx - (iconSize * (scale - 1)) / 2 - outsetPx * scale;
}

interface DockBarProps {
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
  /** Lifecycle of the latest repository drop; the bar shows its in-flight state. */
  dockDrop?: DockDropState;
  /**
   * Makes the bar persistent. Provided only while the preference is off, that
   * is, whenever the bar is on screen just because of a drag (UF-28).
   */
  onPin?: () => void;
}

/** The App-level active drag data relevant to dock-bar visibility. */
export interface DockBarDragState {
  type: 'repo' | 'dock';
}

/**
 * The dock bar is visible while a repository drag is in progress (the drag
 * usability baseline, independent of the preference), until a drop has
 * settled, or whenever the persistent dock-bar preference is enabled.
 */
export function isDockBarVisible(input: {
  useDockBar: boolean;
  activeDragItem: DockBarDragState | null;
  dockDrop?: DockDropState;
}): boolean {
  if (input.useDockBar) return true;
  if (input.activeDragItem?.type === 'repo') return true;
  return (input.dockDrop?.status ?? 'idle') !== 'idle';
}

function DockBarItem({ dock, docks, t, navigate, isDragActive, isSettleTarget }: {
  dock: DockListItem;
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
  navigate: (path: string) => void;
  isDragActive: boolean;
  isSettleTarget: boolean;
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

  const scale = (isDragActive && isOver)
    ? DOCK_ICON_MAX_SCALE
    : isOver
      ? DOCK_ICON_HOVER_SCALE
      : isSettleTarget
        ? DOCK_ICON_SETTLED_SCALE
        : 1;

  // T18: releasing on the icon plays a one-shot landing bounce from the
  // drag-over size down to the held highlight size. The keyframes are
  // memoised on the settle flag, so re-renders during the migration (or the
  // pointer leaving the icon) do not replay them.
  const animation = useMemo(
    () => isSettleTarget
      ? {
          scale: [DOCK_ICON_MAX_SCALE, DOCK_ICON_SETTLED_SCALE - 0.08, DOCK_ICON_SETTLED_SCALE],
          transition: { duration: DOCK_DROP_LANDING_MS / 1000, times: [0, 0.45, 1], ease: 'easeOut' as const },
        }
      : {
          scale,
          transition: { type: 'spring' as const, stiffness: 300, damping: 20 },
        },
    [isSettleTarget, scale],
  );

  // The glow marks the drop target both while the drag hovers it and while
  // the migration it accepted is in flight.
  const snapGlow = (isDragActive && isOver) || isSettleTarget;
  const allNames = docks.map(d => d.name);

  return (
    <Tooltip title={tooltipContent} placement="top" enterDelay={200}>
      <motion.div
        ref={setDropRef}
        role="button"
        tabIndex={0}
        aria-label={dock.name}
        data-drop-state={isSettleTarget ? 'settling' : undefined}
        onClick={() => navigate(`/docks/${dock.id}`)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); navigate(`/docks/${dock.id}`); } }}
        animate={{ scale: animation.scale }}
        transition={animation.transition}
        style={{
          position: 'relative',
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
        <DockIcon name={dock.name} size={DOCK_ICON_SIZE} allNames={allNames} />
        {isSettleTarget && (
          <motion.span
            aria-hidden
            initial={{ opacity: 0, scale: 0.92 }}
            animate={{ opacity: [0, 1, 0.6], scale: [0.92, 1.06, 1] }}
            transition={{ duration: DOCK_DROP_LANDING_MS / 1000, times: [0, 0.4, 1] }}
            style={{
              position: 'absolute',
              inset: -DOCK_DROP_RING_OUTSET_PX,
              borderRadius: '34%',
              border: '2px solid',
              borderColor: theme.palette.primary.main,
              pointerEvents: 'none',
            }}
          />
        )}
      </motion.div>
    </Tooltip>
  );
}

export function DockBar({ docks, t, dockDrop, onPin }: DockBarProps) {
  const theme = useTheme();
  const navigate = useNavigate();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  const { active, over } = useDndContext();
  // The drag hint is a drag-affordance cue: it only makes sense while a
  // repository drag is actually in progress. When the bar is persistent
  // (preference on, no drag), the icons stand on their own.
  const isRepoDragActive = active?.data.current?.type === 'repo';
  const { setNodeRef: setDropZoneRef } = useDroppable({
    id: DOCK_BAR_DROP_ZONE_ID,
    data: { type: 'dock' as const },
  });
  // IN-29: the bar is the fallback droppable, so "over the bar but not over
  // an icon" is the miss case. Cue it while the pointer is still down.
  const isMissHover = isRepoDragActive && over?.id === DOCK_BAR_DROP_ZONE_ID;
  // The icon that received the drop keeps its landing highlight until the
  // drop is concluded, whether its request is still running (`settling`) or
  // already answered (`landing`). The in-progress pill lasts only as long as
  // the request itself.
  const landingDockId = dockDrop && (dockDrop.status === 'settling' || dockDrop.status === 'landing')
    ? dockDrop.dockId
    : null;
  const settlingDock = dockDrop?.status === 'settling'
    ? docks.find(d => d.id === dockDrop.dockId)
    : undefined;

  // The bar coming up puts its own tour anchor on screen, so the guided
  // tours are told at once: a due tour starts right away instead of waiting
  // for the next route change. Guarded by the render's own conditions — a
  // bar that renders null has no anchor to offer. The event is idempotent.
  useEffect(() => {
    if (!isDesktop || docks.length === 0) return;
    window.dispatchEvent(new CustomEvent('repoharbor-tour-anchors-ready'));
  }, [isDesktop, docks.length]);

  const hintPillSx = {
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
  } as const;

  if (!isDesktop || docks.length === 0) return null;

  return (
    <Box
      component={motion.div}
      ref={setDropZoneRef}
      data-drop-zone-over={isMissHover ? 'true' : undefined}
      data-tour="dock-bar"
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
        borderColor: isMissHover ? alpha(theme.palette.primary.main, 0.6) : 'custom.borderSubtle',
        zIndex: theme.zIndex.appBar,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: `${DOCK_ICON_GAP_PX}px`,
        // Symmetric padding keeps the icons centred while reserving the
        // corners for the pin button.
        px: onPin ? 7 : 2,
        backdropFilter: 'blur(20px)',
        bgcolor: alpha(theme.palette.background.paper, 0.95),
        '@supports not (backdrop-filter: blur(20px))': {
          bgcolor: alpha(theme.palette.background.paper, 0.98),
        },
      }}
    >
      {/* IN-29: a light tint over the paper backdrop marks the bar as "not a
          target" while the dragged repository is over the gaps. */}
      {isMissHover && (
        <Box
          aria-hidden
          sx={{ position: 'absolute', inset: 0, bgcolor: alpha(theme.palette.primary.main, 0.08), pointerEvents: 'none' }}
        />
      )}
      {isRepoDragActive && (
        <Typography variant="caption" sx={hintPillSx}>
          {t('dockBarDragHint')}
        </Typography>
      )}
      {settlingDock && (
        <Typography
          role="status"
          aria-live="polite"
          variant="caption"
          sx={{ ...hintPillSx, display: 'flex', alignItems: 'center', gap: 0.75 }}
        >
          <CircularProgress size={12} thickness={6} color="inherit" />
          {t('dockBarMigratingHint').replace('{dockName}', settlingDock.name)}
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
          isSettleTarget={landingDockId === d.id}
        />
      ))}
      {onPin && (
        <Tooltip title={t('dockBarPinAction')} placement="top">
          <IconButton
            size="small"
            aria-label={t('dockBarPinAction')}
            onClick={onPin}
            sx={{ position: 'absolute', right: 1, top: '50%', transform: 'translateY(-50%)' }}
          >
            <PushPinOutlined fontSize="small" />
          </IconButton>
        </Tooltip>
      )}
    </Box>
  );
}
