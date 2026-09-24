import { useState, useCallback } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  Select,
  MenuItem,
  TextField,
  FormControl,
  InputLabel,
  CircularProgress,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';

const FREQUENCY_CRON_PRESETS = [
  { value: '0 * * * *', labelKey: 'frequencyEveryHour' as const },
  { value: '0 */6 * * *', labelKey: 'frequencyEvery6Hours' as const },
  { value: '0 0 * * *', labelKey: 'frequencyDaily' as const },
  { value: '0 0 * * 0', labelKey: 'frequencyWeekly' as const },
];

const OLD_TO_CRON_MAPPING: Record<string, string> = {
  'every-hour': '0 * * * *',
  'every-6-hours': '0 */6 * * *',
  'daily': '0 0 * * *',
  'weekly': '0 0 * * 0',
};

const PRIORITY_OPTIONS = [
  { value: 0, labelKey: 'priorityNormal' as const },
  { value: 1, labelKey: 'priorityHigh' as const },
  { value: 2, labelKey: 'priorityMedium' as const },
  { value: 3, labelKey: 'priorityLow' as const },
];

const OLD_PRIORITY_MAPPING: Record<number, number> = {
  1: 0,
  2: 1,
  3: 2,
  4: 2,
  5: 3,
};

export function migrateOldFrequency(oldKey: string): string | null {
  return OLD_TO_CRON_MAPPING[oldKey] || null;
}

export function migrateOldPriority(oldValue: number): number {
  return OLD_PRIORITY_MAPPING[oldValue] ?? 0;
}

interface BatchEditPropertiesModalProps {
  open: boolean;
  onClose: () => void;
  syncItemIds: string[];
  onApply: (updates: Partial<{ frequency: string; priority: number; proxy: string }>) => Promise<void>;
}

export function BatchEditPropertiesModal({
  open,
  onClose,
  syncItemIds,
  onApply,
}: BatchEditPropertiesModalProps) {
  const { t } = useConfig();

  const [frequency, setFrequency] = useState('');
  const [priority, setPriority] = useState('');
  const [proxy, setProxy] = useState('');
  const [applying, setApplying] = useState(false);

  const handleApply = useCallback(async () => {
    const updates: Partial<{ frequency: string; priority: number; proxy: string }> = {};

    if (frequency) {
      updates.frequency = frequency;
    }
    if (priority !== '') {
      updates.priority = Number(priority);
    }
    if (proxy.trim()) {
      updates.proxy = proxy.trim();
    }

    setApplying(true);
    try {
      await onApply(updates);
      setFrequency('');
      setPriority('');
      setProxy('');
    } finally {
      setApplying(false);
    }
  }, [frequency, priority, proxy, onApply]);

  const handleClose = useCallback(() => {
    if (applying) return;
    setFrequency('');
    setPriority('');
    setProxy('');
    onClose();
  }, [applying, onClose]);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth aria-labelledby="batch-edit-properties-title">
      <DialogTitle id="batch-edit-properties-title">{t('batchEditPropertiesTitle')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <Typography variant="body2" color="text.secondary">
            {t('batchEditPropertiesCount').replace('{count}', String(syncItemIds.length))}
          </Typography>

          <FormControl fullWidth>
            <InputLabel>{t('batchEditFrequency')}</InputLabel>
            <Select
              value={frequency}
              label={t('batchEditFrequency')}
              onChange={(e) => setFrequency(e.target.value)}
            >
              <MenuItem value="">
                <em>{t('batchEditNoChange')}</em>
              </MenuItem>
              {FREQUENCY_CRON_PRESETS.map(p => (
                <MenuItem key={p.value} value={p.value}>{t(p.labelKey)}</MenuItem>
              ))}
            </Select>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('batchEditLeaveBlankHint')}
            </Typography>
          </FormControl>

          <FormControl fullWidth>
            <InputLabel>{t('batchEditPriority')}</InputLabel>
            <Select
              value={priority}
              label={t('batchEditPriority')}
              onChange={(e) => setPriority(e.target.value)}
            >
              <MenuItem value="">
                <em>{t('batchEditNoChange')}</em>
              </MenuItem>
              {PRIORITY_OPTIONS.map(opt => (
                <MenuItem key={opt.value} value={String(opt.value)}>{t(opt.labelKey)}</MenuItem>
              ))}
            </Select>
            <Typography variant="caption" color="text.secondary" sx={{ mt: 0.5 }}>
              {t('batchEditLeaveBlankHint')}
            </Typography>
          </FormControl>

          <TextField
            label={t('batchEditProxy')}
            value={proxy}
            onChange={(e) => setProxy(e.target.value)}
            placeholder="http://127.0.0.1:7890"
            size="small"
            fullWidth
            helperText={t('batchEditLeaveBlankHint')}
          />
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={applying}>
          {t('cancel')}
        </Button>
        <Button
          variant="contained"
          onClick={handleApply}
          disabled={applying || (!frequency && priority === '' && !proxy.trim())}
          startIcon={applying ? <CircularProgress size={16} /> : null}
        >
          {t('batchEditApply')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
