import { useState, useCallback, useRef, useMemo } from 'react';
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
  TableContainer,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Chip,
  LinearProgress,
  Alert,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';

const FREQUENCY_PRESETS = [
  { value: 'hourly', labelKey: 'frequencyEveryHour' as const },
  { value: '6h', labelKey: 'frequencyEvery6Hours' as const },
  { value: 'daily', labelKey: 'frequencyDaily' as const },
  { value: 'weekly', labelKey: 'frequencyWeekly' as const },
];

const OLD_TO_NEW_MAPPING: Record<string, string> = {
  'every-hour': 'hourly',
  'every-6-hours': '6h',
  'daily': 'daily',
  'weekly': 'weekly',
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
  return OLD_TO_NEW_MAPPING[oldKey] || null;
}

export function migrateOldPriority(oldValue: number): number {
  return OLD_PRIORITY_MAPPING[oldValue] ?? 0;
}

type ItemStatus = 'pending' | 'processing' | 'success' | 'failed' | 'cancelled';

interface ItemProgress {
  status: ItemStatus;
  error: string | null;
}

interface BatchEditPropertiesModalProps {
  open: boolean;
  onClose: () => void;
  syncItemIds: string[];
  onApply: (updates: Partial<{ frequency: string; priority: number; proxy: string }>) => Promise<void>;
  onApplyItem?: (itemId: string, updates: Partial<{ frequency: string; priority: number; proxy: string }>, signal?: AbortSignal) => Promise<void>;
}

export function BatchEditPropertiesModal({
  open,
  onClose,
  syncItemIds,
  onApply,
  onApplyItem,
}: BatchEditPropertiesModalProps) {
  const { t } = useConfig();

  const [frequency, setFrequency] = useState('');
  const [priority, setPriority] = useState('');
  const [proxy, setProxy] = useState('');
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<Map<string, ItemProgress>>(new Map());
  const [cancelled, setCancelled] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const doneRef = useRef(false);

  const progressStats = useMemo(() => {
    let completed = 0;
    let failed = 0;
    let total = 0;
    progress.forEach(p => {
      total++;
      if (p.status === 'success') completed++;
      if (p.status === 'failed') failed++;
    });
    return { completed, failed, total };
  }, [progress]);

  const isDone = doneRef.current && progressStats.total > 0;
  const showProgress = applying && progress.size > 0;
  const showResults = isDone || cancelled;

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
    setCancelled(false);
    doneRef.current = false;
    const controller = new AbortController();
    abortRef.current = controller;

    const initialProgress = new Map<string, ItemProgress>();
    syncItemIds.forEach(id => {
      initialProgress.set(id, { status: 'pending', error: null });
    });
    setProgress(initialProgress);

    if (onApplyItem) {
      const results = await Promise.allSettled(
        syncItemIds.map(async (id) => {
          if (controller.signal.aborted) {
            setProgress(prev => {
              const m = new Map(prev);
              m.set(id, { status: 'cancelled', error: null });
              return m;
            });
            return;
          }
          setProgress(prev => {
            const m = new Map(prev);
            m.set(id, { status: 'processing', error: null });
            return m;
          });
          await onApplyItem(id, updates, controller.signal);
          setProgress(prev => {
            const m = new Map(prev);
            m.set(id, { status: 'success', error: null });
            return m;
          });
        }),
      );

      results.forEach((result, idx) => {
        if (result.status === 'rejected') {
          const id = syncItemIds[idx];
          const errorMsg = result.reason?.message || String(result.reason);
          setProgress(prev => {
            const m = new Map(prev);
            m.set(id, { status: 'failed', error: errorMsg });
            return m;
          });
        }
      });

      doneRef.current = true;

      try {
        await onApply(updates);
      } finally {
        setApplying(false);
      }
    } else {
      try {
        await onApply(updates);
        setProgress(prev => {
          const m = new Map(prev);
          m.forEach((_, key) => {
            m.set(key, { status: 'success', error: null });
          });
          return m;
        });
        doneRef.current = true;
      } finally {
        setApplying(false);
      }
    }
  }, [frequency, priority, proxy, onApply, onApplyItem, syncItemIds]);

  const handleCancel = useCallback(() => {
    abortRef.current?.abort();
    setCancelled(true);
    setProgress(prev => {
      const m = new Map(prev);
      m.forEach((val, key) => {
        if (val.status === 'pending' || val.status === 'processing') {
          m.set(key, { status: 'cancelled', error: null });
        }
      });
      return m;
    });
  }, []);

  const handleClose = useCallback(() => {
    if (applying && !showResults) return;
    abortRef.current?.abort();
    doneRef.current = false;
    setFrequency('');
    setPriority('');
    setProxy('');
    setProgress(new Map());
    setApplying(false);
    setCancelled(false);
    onClose();
  }, [applying, showResults, onClose]);

  const getStatusChip = (itemId: string) => {
    const p = progress.get(itemId);
    if (!p || !applying) return null;
    switch (p.status) {
      case 'pending':
        return <Chip size="small" color="default" label={t('batchItemPending')} />;
      case 'processing':
        return <Chip size="small" color="info" label={t('batchItemProcessing')} />;
      case 'success':
        return <Chip size="small" color="success" label={t('batchItemSuccess')} />;
      case 'failed':
        return <Chip size="small" color="error" label={t('batchItemFailed')} />;
      case 'cancelled':
        return <Chip size="small" color="default" label={t('batchItemCancelled')} />;
      default:
        return null;
    }
  };

  const linearProgressValue = progressStats.total > 0
    ? ((progressStats.completed + progressStats.failed + Array.from(progress.values()).filter(p => p.status === 'cancelled').length) / progressStats.total) * 100
    : 0;

  const failedItems = useMemo(() => {
    const items: { id: string; error: string }[] = [];
    progress.forEach((p, id) => {
      if (p.status === 'failed' && p.error) {
        items.push({ id, error: p.error });
      }
    });
    return items;
  }, [progress]);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth aria-labelledby="batch-edit-properties-title">
      <DialogTitle id="batch-edit-properties-title">{t('batchEditPropertiesTitle')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          {!showProgress && (
            <>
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
                  {FREQUENCY_PRESETS.map(p => (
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
            </>
          )}

          {showProgress && (
            <>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Typography variant="body2">
                  {progressStats.completed} / {progressStats.total} {t('batchProgressCompleted')}
                </Typography>
                {progressStats.failed > 0 && (
                  <Typography variant="body2" color="error">
                    {t('batchProgressFailedCount').replace('{count}', String(progressStats.failed))}
                  </Typography>
                )}
              </Box>
              <LinearProgress variant="determinate" value={linearProgressValue} sx={{ height: 8, borderRadius: 4 }} />
              <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 250 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('itemHeader')}</TableCell>
                      <TableCell>{t('status')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {syncItemIds.map(id => (
                      <TableRow key={id}>
                        {/* VI-15: mono via the fontMono token, not a raw
                            'monospace' string. */}
                        <TableCell sx={{ wordBreak: 'break-all', fontFamily: (theme) => theme.typography.fontMono.fontFamily, fontSize: '0.75rem' }}>{id}</TableCell>
                        <TableCell>{getStatusChip(id)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </>
          )}

          {showResults && failedItems.length > 0 && (
            <Alert severity="warning">
              {t('batchPartialFailure').replace('{count}', String(failedItems.length))}
              <Box sx={{ mt: 1 }}>
                {failedItems.map(item => (
                  <Typography key={item.id} variant="body2" sx={{ wordBreak: 'break-word' }}>
                    {item.id}: {item.error}
                  </Typography>
                ))}
              </Box>
            </Alert>
          )}

          {showResults && cancelled && failedItems.length === 0 && (
            <Alert severity="info">{t('batchOperationCancelled')}</Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        {showProgress && !showResults ? (
          <Button onClick={handleCancel} color="error" variant="outlined">
            {t('batchOperationCancel')}
          </Button>
        ) : showResults ? (
          <Button onClick={handleClose} variant="contained">
            {t('batchClose')}
          </Button>
        ) : (
          <>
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
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}