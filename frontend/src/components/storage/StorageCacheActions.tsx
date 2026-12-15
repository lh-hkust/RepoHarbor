import { useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Typography,
} from '@mui/material';
import type { TranslationKey } from '../../i18n';
import { api } from '../../api';
import { formatSize } from '../../utils/format';
import { logger } from '../../utils/logger';

export interface StorageCacheActionsProps {
  t: (key: TranslationKey) => string;
  /** Current cache occupancy in bytes, used in the confirmation copy; `null`/omitted renders an em dash. */
  cacheSize?: number | null;
  /** Disables the button, e.g. while the shared storage data is loading or in an error state. */
  disabled?: boolean;
  /** Called with the API response after a successful clear, so the page can refresh overview and settings. */
  onCleared?: (result: { freed_bytes: number; last_cache_cleanup: string }) => void;
  /** Shorter trigger caption for dense placements (the KPI card); the dialog keeps the full caption. */
  triggerLabel?: string;
  /** Button size; `small` fits the KPI card on the storage overview. */
  size?: 'small' | 'medium';
}

/**
 * The reclaimable-row "Clear Cache Now" action (T4c): a button that asks for
 * confirmation before calling the same `api.clearCache()` endpoint the
 * settings page uses, and reports the outcome in a live region below itself.
 * The interface is not called until the user confirms; the running/failure
 * branches match the settings page (SettingsView.tsx).
 */
export function StorageCacheActions({
  t,
  cacheSize = null,
  disabled = false,
  onCleared,
  triggerLabel,
  size = 'medium',
}: StorageCacheActionsProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [outcome, setOutcome] = useState<{ kind: 'cleared' | 'failed'; text: string } | null>(null);

  const start = () => {
    setOutcome(null);
    setConfirmOpen(true);
  };

  const cancel = () => {
    setConfirmOpen(false);
  };

  const confirm = async () => {
    setConfirmOpen(false);
    setClearing(true);
    try {
      const result = await api.clearCache();
      setOutcome({ kind: 'cleared', text: t('cacheCleared').replace('{size}', formatSize(result.freed_bytes)) });
      onCleared?.(result);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      logger.warn('storage stats: cache clear failed:', e);
      const text =
        message.includes('running') || message.includes('conflict')
          ? t('cacheClearRunning')
          : t('storageClearCacheFailedDetail').replace('{message}', message);
      setOutcome({ kind: 'failed', text });
    } finally {
      setClearing(false);
    }
  };

  return (
    <Box>
      <Button variant="outlined" color="warning" size={size} onClick={start} disabled={disabled || clearing} sx={size === 'small' ? { px: 1, whiteSpace: 'nowrap' } : undefined}>
        {clearing ? <CircularProgress size={20} /> : (triggerLabel ?? t('clearCacheNow'))}
      </Button>
      {outcome && (
        <Typography
          variant="caption"
          role={outcome.kind === 'cleared' ? 'status' : 'alert'}
          sx={{ display: 'block', mt: 0.5 }}
        >
          {outcome.text}
        </Typography>
      )}
      <Dialog open={confirmOpen} onClose={cancel} maxWidth="sm" fullWidth>
        <DialogTitle>{t('clearCacheNow')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2">
            {t('storageClearCacheConfirmMsg').replace(
              '{size}',
              cacheSize == null ? t('storageStatsUnavailable') : formatSize(cacheSize),
            )}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={cancel}>{t('cancel')}</Button>
          <Button color="warning" onClick={confirm}>
            {t('confirm')}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
