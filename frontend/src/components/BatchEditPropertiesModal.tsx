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

interface BatchEditPropertiesModalProps {
  open: boolean;
  onClose: () => void;
  syncItemIds: string[];
  onApply: (updates: Partial<{ frequency: string; priority: number; proxy: string }>) => Promise<void>;
}

const FREQUENCY_OPTION_VALUES = [
  'every-hour',
  'every-6-hours',
  'daily',
  'weekly',
] as const;

const FREQUENCY_LABEL_KEYS: Record<string, string> = {
  'every-hour': 'frequencyEveryHour',
  'every-6-hours': 'frequencyEvery6Hours',
  'daily': 'frequencyDaily',
  'weekly': 'frequencyWeekly',
};

const PRIORITY_OPTIONS = [1, 2, 3, 4, 5];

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
              {FREQUENCY_OPTION_VALUES.map(val => (
                <MenuItem key={val} value={val}>{t(FREQUENCY_LABEL_KEYS[val] as any)}</MenuItem>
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
              {PRIORITY_OPTIONS.map(p => (
                <MenuItem key={p} value={String(p)}>P{p}</MenuItem>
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
