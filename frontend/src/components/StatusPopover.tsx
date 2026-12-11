import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Popper, Box, Typography, Chip, ClickAwayListener, Paper, TextField } from '@mui/material';
import { api } from '../api';
import { logger } from '../utils/logger';
import { statusColorPath } from '../theme/statusColor';
import type { SyncItem } from '../domain';
import { normalizeItemType } from '../domain';
import { useConfig } from '../context/ConfigContext';

const ITEM_HEIGHT = 40;
const VIRTUAL_LIST_HEIGHT = 400;
const BUFFER_COUNT = 5;

interface StatusPopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
  initialItems?: SyncItem[] | null;
  onItemsLoaded?: (items: SyncItem[]) => void;
}

export function StatusPopover({ repoId, anchorRef, onClose, initialItems, onItemsLoaded }: StatusPopoverProps) {
  const { t } = useConfig();
  const [items, setItems] = useState<SyncItem[] | null>(initialItems ?? null);
  const [loading, setLoading] = useState(!initialItems);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [scrollTop, setScrollTop] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const handleScroll = useCallback(() => {
    if (scrollRef.current) {
      setScrollTop(scrollRef.current.scrollTop);
    }
  }, []);

  useEffect(() => {
    let mounted = true;
    api.listSyncItems({ repo_id: repoId }).then((data) => {
      if (!mounted) return;
      setItems(data);
      setLoading(false);
      onItemsLoaded?.(data);
    }).catch((e) => {
      if (!mounted) return;
      setError(e instanceof Error ? e.message : t('loadFailed'));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [repoId, onItemsLoaded, t]);

  const filteredItems = useMemo(() => {
    if (!items || !searchQuery) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(item =>
      item.branch.toLowerCase().includes(q) ||
      item.item_type.toLowerCase().includes(q)
    );
  }, [items, searchQuery]);

  const showSearch = items && items.length >= 100;

  const visibleRange = useMemo(() => {
    if (!filteredItems) return { start: 0, end: 0 };
    const startIndex = Math.max(0, Math.floor(scrollTop / ITEM_HEIGHT) - BUFFER_COUNT);
    const endIndex = Math.min(
      filteredItems.length,
      Math.ceil((scrollTop + VIRTUAL_LIST_HEIGHT) / ITEM_HEIGHT) + BUFFER_COUNT
    );
    return { start: startIndex, end: endIndex };
  }, [filteredItems, scrollTop]);

  const renderItem = (item: SyncItem) => (
    <Box key={item.id} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', height: ITEM_HEIGHT, boxSizing: 'border-box' }}>
      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', overflow: 'hidden' }}>
        <Chip size="small" label={typeText(item.item_type)} variant="outlined" />
        <Typography variant="body2" sx={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.branch || '-'}</Typography>
      </Box>
      <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center', flexShrink: 0 }} role="group" aria-label={t('lastSynced')}>
        <Box sx={{ width: 8, height: 8, borderRadius: '50%', bgcolor: statusColor(item.last_status) }} />
        <Typography variant="caption" color="text.secondary">{statusText(item.last_status)}</Typography>
        <Typography variant="caption" color="text.disabled">{formatTime(item.last_synced_at)}</Typography>
      </Box>
    </Box>
  );

  // Colors follow the canonical status -> semantic color mapping (VI-12);
  // the text map mirrors it so color and vocabulary never disagree.
  const statusColor = (s: string | null) => statusColorPath(s);
  const statusText = (s: string | null) =>
    s === 'success' || s === 'synced' ? t('statusSuccess')
    : s === 'failed' ? t('statusFailed')
    : s === 'running' || s === 'syncing' ? t('statusRunning')
    : s === 'pending' || s === 'queued' ? t('statusPending')
    : s === 'interrupted' ? t('statusInterrupted')
    : s === 'cancelled' ? t('statusCancelled')
    : t('statusNever');
  const typeText = (tp: string) => normalizeItemType(tp) === 'release' ? t('releases') : t('source');

  const formatTime = (iso: string | null) => {
    if (!iso) return t('notSynced');
    try {
      return new Date(iso).toLocaleString();
    } catch (e) {
      logger.warn('status popover: date format failed:', e);
      return iso;
    }
  };

  return (
    <Popper
      open
      anchorEl={anchorRef.current}
      placement="bottom-start"
      style={{ zIndex: 1300 }}
      onClick={(e) => e.stopPropagation()}
    >
      <ClickAwayListener onClickAway={onClose}>
        <Paper sx={{ width: 320 }} elevation={8} onClick={(e) => e.stopPropagation()}>
          <Box sx={{ p: 1.5, borderBottom: 1, borderColor: 'divider' }}>
            <Typography variant="subtitle2">{t('taskHistory')}</Typography>
          </Box>
          {showSearch && (
            <Box sx={{ px: 1.5, py: 1 }}>
              <TextField
                size="small"
                fullWidth
                placeholder={t('searchItems')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </Box>
          )}
          {showSearch && !error && filteredItems && filteredItems.length > 0 ? (
            <Box
              ref={scrollRef}
              onScroll={handleScroll}
              sx={{ height: VIRTUAL_LIST_HEIGHT, overflowY: 'auto' }}
            >
              <Box sx={{ height: filteredItems.length * ITEM_HEIGHT, position: 'relative' }}>
                <Box sx={{ position: 'absolute', top: visibleRange.start * ITEM_HEIGHT, left: 0, right: 0 }}>
                  {filteredItems.slice(visibleRange.start, visibleRange.end).map(renderItem)}
                </Box>
              </Box>
            </Box>
          ) : (
          <Box sx={{ p: 1.5, maxHeight: 300, overflowY: 'auto' }}>
            {loading ? (
              <Typography variant="body2" color="text.secondary">{t('loading')}</Typography>
            ) : error ? (
              <Typography variant="body2" color="error">{error}</Typography>
            ) : filteredItems && filteredItems.length > 0 ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                {filteredItems.map(renderItem)}
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">{searchQuery ? t('noMatches') : t('noSyncItems')}</Typography>
            )}
          </Box>
          )}
          {filteredItems && filteredItems.length > 0 && (
            <Box sx={{ p: 1, borderTop: 1, borderColor: 'divider' }}>
              <Typography variant="body2" color="text.secondary">{filteredItems.length} {t('items')}</Typography>
            </Box>
          )}
        </Paper>
      </ClickAwayListener>
    </Popper>
  );
}
