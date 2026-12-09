import { useState, useEffect } from 'react';
import { Popper, Box, Typography, Chip, ClickAwayListener, Paper, Skeleton } from '@mui/material';
import { api } from '../api';
import type { SyncItem } from '../domain';
import { normalizeItemType } from '../domain';
import { useConfig } from '../context/ConfigContext';
import { formatSize } from '../utils/format';

interface SizePopoverProps {
  repoId: string;
  anchorRef: React.RefObject<HTMLElement>;
  onClose: () => void;
  initialItems?: SyncItem[] | null;
  onItemsLoaded?: (items: SyncItem[]) => void;
}

export function SizePopover({ repoId, anchorRef, onClose, initialItems, onItemsLoaded }: SizePopoverProps) {
  const { t } = useConfig();
  const [items, setItems] = useState<SyncItem[] | null>(initialItems ?? null);
  const [loading, setLoading] = useState(!initialItems);
  const [error, setError] = useState<string | null>(null);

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

  const total = items?.reduce((sum, i) => sum + i.storage_size, 0) ?? 0;
  const typeText = (tp: string) => normalizeItemType(tp) === 'release' ? t('releases') : t('source');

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
            <Typography variant="subtitle2">{t('sizeBreakdown')}</Typography>
          </Box>
          <Box sx={{ p: 1.5, maxHeight: 300, overflowY: 'auto' }}>
            {loading ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                {[0, 1, 2].map(i => (
                  <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                      <Skeleton variant="circular" width={32} height={20} />
                      <Skeleton variant="text" width={80} />
                    </Box>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                      <Skeleton variant="text" width={40} />
                      <Skeleton variant="text" width={30} />
                    </Box>
                  </Box>
                ))}
              </Box>
            ) : error ? (
              <Typography variant="body2" color="error">{error}</Typography>
            ) : items && items.length > 0 ? (
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                {items.map((item) => {
                  const pct = total > 0 ? (item.storage_size / total * 100).toFixed(1) : '0.0';
                  return (
                    <Box key={item.id} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                        <Chip size="small" label={typeText(item.item_type)} variant="outlined" />
                        <Typography variant="body2">{item.branch || '-'}</Typography>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }} role="group" aria-label={t('size')}>
                        <Typography variant="body2" color="text.secondary">{formatSize(item.storage_size)}</Typography>
                        <Typography variant="caption" color="text.disabled">{pct}%</Typography>
                      </Box>
                    </Box>
                  );
                })}
              </Box>
            ) : (
              <Typography variant="body2" color="text.secondary">{t('noSyncItems')}</Typography>
            )}
          </Box>
          {items && items.length > 0 && (
            <Box sx={{ p: 1, borderTop: 1, borderColor: 'divider', display: 'flex', justifyContent: 'space-between' }}>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{t('total')}</Typography>
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{formatSize(total)}</Typography>
            </Box>
          )}
        </Paper>
      </ClickAwayListener>
    </Popper>
  );
}
