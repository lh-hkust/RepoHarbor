import { useState, useRef, useMemo, useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDraggable, useDroppable, useDndContext } from '@dnd-kit/core';
import { motion } from 'framer-motion';
import {
  Box, Tooltip, IconButton, Popover, TextField, InputAdornment,
  Divider, useMediaQuery, useTheme, Typography,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import ExpandMore from '@mui/icons-material/ExpandMore';
import ExpandLess from '@mui/icons-material/ExpandLess';
import type { DockListItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize } from '../utils/format';

interface DockBarProps {
  docks: DockListItem[];
  t: (key: TranslationKey) => string;
}

const PRESET_COLOR_KEYS = [
  ['primary', 'main'],
  ['primary', 'dark'],
  ['secondary', 'main'],
  ['success', 'main'],
  ['success', 'dark'],
  ['warning', 'main'],
  ['error', 'main'],
  ['error', 'dark'],
] as const;

const PRESET_COLOR_FALLBACKS: Record<string, string> = {
  'primary.main': '#1976d2',
  'primary.dark': '#11529e',
  'secondary.main': '#dc004e',
  'success.main': '#2e7d32',
  'success.dark': '#1b5e20',
  'warning.main': '#ed6c02',
  'error.main': '#d32f2f',
  'error.dark': '#9a0007',
};

function colorHash(name: string, theme: Theme): string {
  if (!name) return theme.palette.primary.main;
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const idx = Math.abs(hash) % PRESET_COLOR_KEYS.length;
  const [paletteKey, colorKey] = PRESET_COLOR_KEYS[idx];
  const fallbackKey = `${paletteKey}.${colorKey}`;
  const palette = (theme.palette as unknown as Record<string, Record<string, string>>)[paletteKey];
  return palette?.[colorKey] ?? PRESET_COLOR_FALLBACKS[fallbackKey] ?? theme.palette.primary.main;
}

function getDockIconText(dock: DockListItem, allDocks: DockListItem[]): { text: string | null; useIcon: boolean } {
  const firstChar = dock.name.charAt(0).toUpperCase();
  const firstTwoChars = dock.name.substring(0, 2).toUpperCase();

  const sameFirstChar = allDocks.filter(d => d.name.charAt(0).toUpperCase() === firstChar);
  if (sameFirstChar.length === 1) {
    return { text: firstChar, useIcon: false };
  }

  const sameFirstTwoChars = allDocks.filter(d => d.name.substring(0, 2).toUpperCase() === firstTwoChars);
  if (sameFirstTwoChars.length === 1) {
    return { text: firstTwoChars, useIcon: false };
  }

  return { text: null, useIcon: true };
}

function DockBarItem({ dock, expanded, docks, isLargeScreen, t, navigate, isDragActive }: {
  dock: DockListItem;
  expanded: boolean;
  docks: DockListItem[];
  isLargeScreen: boolean;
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

  const scale = isLargeScreen
    ? (isDragging ? 1.2 : (isDragActive && isOver) ? 1.25 : isOver ? 1.15 : 1)
    : 1;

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
          width: expanded ? 56 : 40,
          height: expanded ? 56 : 40,
          borderRadius: '30%',
          backgroundColor: bgColor,
          color: theme.palette.getContrastText(bgColor),
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          fontSize: expanded ? '0.875rem' : '0.75rem',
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
        {iconInfo.useIcon ? <StorageOutlined sx={{ fontSize: expanded ? 20 : 16 }} /> : iconInfo.text}
      </motion.div>
    </Tooltip>
  );
}

export function DockBar({ docks, t }: DockBarProps) {
  const theme = useTheme();
  const navigate = useNavigate();
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  const isLargeScreen = useMediaQuery(theme.breakpoints.up('lg'));
  const [expanded, setExpanded] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchAnchor, setSearchAnchor] = useState<HTMLButtonElement | null>(null);
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { active } = useDndContext();
  const wasDragActiveRef = useRef(false);
  const { setNodeRef: setDropZoneRef } = useDroppable({
    id: 'dock-bar-drop-zone',
    data: { type: 'dock' as const },
  });

  useEffect(() => {
    if (active) {
      wasDragActiveRef.current = true;
      setExpanded(true);
      if (hoverTimer.current) clearTimeout(hoverTimer.current);
    } else if (wasDragActiveRef.current) {
      wasDragActiveRef.current = false;
      setExpanded(false);
    }
  }, [active]);

  const groupedDocks = useMemo(() => {
    const map = new Map<string, DockListItem[]>();
    for (const d of docks) {
      const key = d.group_name || '__ungrouped__';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    return Array.from(map.entries());
  }, [docks]);

  const filteredDocks = useMemo(() => {
    if (!searchQuery) return docks;
    const q = searchQuery.toLowerCase();
    return docks.filter(d => d.name.toLowerCase().includes(q));
  }, [docks, searchQuery]);

  const filteredGrouped = useMemo(() => {
    if (!searchQuery) return groupedDocks;
    const map = new Map<string, DockListItem[]>();
    for (const d of filteredDocks) {
      const key = d.group_name || '__ungrouped__';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    return Array.from(map.entries());
  }, [filteredDocks, searchQuery, groupedDocks]);

  const handleMouseEnter = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setExpanded(true), 500);
  }, []);

  const handleMouseLeave = useCallback(() => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    if (active) return;
    hoverTimer.current = setTimeout(() => setExpanded(false), 300);
  }, [active]);

  const toggleExpand = useCallback(() => {
    setExpanded(prev => !prev);
  }, []);

  if (!isDesktop || docks.length === 0) return null;

  const showSearchButton = docks.length > 6;

  return (
    <Box
      ref={setDropZoneRef}
      sx={{
        position: 'fixed',
        bottom: 0,
        left: 0,
        right: 0,
        height: expanded ? '25vh' : 56,
        minHeight: expanded ? 200 : 56,
        maxHeight: expanded ? 300 : 56,
        transition: 'height 0.3s ease, min-height 0.3s ease, max-height 0.3s ease',
        borderTop: 1,
        borderColor: 'custom.borderSubtle',
        zIndex: theme.zIndex.appBar,
        display: 'flex',
        flexDirection: 'column',
        px: 1,
        py: 0.5,
        ...(expanded && isLargeScreen
          ? {
              backdropFilter: 'blur(20px)',
              bgcolor: alpha(theme.palette.background.paper, 0.7),
              '@supports not (backdrop-filter: blur(20px))': {
                bgcolor: alpha(theme.palette.background.paper, 0.95),
              },
            }
          : {
              bgcolor: alpha(theme.palette.background.paper, 0.9),
            }),
      }}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      {expanded && isLargeScreen && (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1, px: 1 }}>
          <SearchOutlined sx={{ fontSize: 18, color: 'text.disabled' }} />
          <TextField
            size="small"
            placeholder={t('dockBarSearch')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            sx={{ flex: 1, '& .MuiOutlinedInput-root': { bgcolor: 'background.paper' } }}
          />
        </Box>
      )}

      <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, flex: 1, overflow: 'hidden' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flex: 1, overflowX: expanded ? 'hidden' : 'auto', overflowY: 'hidden', flexWrap: expanded ? 'wrap' : 'nowrap' }}>
          {filteredGrouped.map(([groupKey, groupDocks], groupIdx) => (
            <Box key={groupKey} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
              {groupIdx > 0 && <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />}
              {expanded && isLargeScreen && groupKey !== '__ungrouped__' && (
                <Typography variant="caption" sx={{ color: 'text.disabled', fontWeight: 600, mr: 0.5 }}>
                  {groupKey}
                </Typography>
              )}
              {groupDocks.map(d => (
                <DockBarItem
                  key={d.id}
                  dock={d}
                  expanded={expanded}
                  docks={docks}
                  isLargeScreen={isLargeScreen}
                  t={t}
                  navigate={navigate}
                  isDragActive={!!active}
                />
              ))}
            </Box>
          ))}
        </Box>

        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, flexShrink: 0 }}>
          {showSearchButton && !expanded && (
            <Tooltip title={t('searchDocks')}>
              <IconButton size="small" onClick={(e) => setSearchAnchor(e.currentTarget)}>
                <SearchOutlined fontSize="small" />
              </IconButton>
            </Tooltip>
          )}
          <IconButton size="small" onClick={toggleExpand}>
            {expanded ? <ExpandMore fontSize="small" /> : <ExpandLess fontSize="small" />}
          </IconButton>
        </Box>
      </Box>

      <Popover
        open={!!searchAnchor}
        anchorEl={searchAnchor}
        onClose={() => setSearchAnchor(null)}
        anchorOrigin={{ vertical: 'top', horizontal: 'right' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'right' }}
      >
        <Box sx={{ p: 2, minWidth: 240 }}>
          <TextField
            autoFocus
            size="small"
            fullWidth
            placeholder={t('dockBarSearch')}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchOutlined sx={{ fontSize: 18 }} />
                </InputAdornment>
              ),
            }}
          />
        </Box>
      </Popover>
    </Box>
  );
}
