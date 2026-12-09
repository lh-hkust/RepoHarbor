import { useState, useEffect, useCallback } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Alert, Button, Typography, Box, FormControlLabel, Checkbox, CircularProgress } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DockDeletionPreview } from '../domain';
import { logger } from '../utils/logger';

interface DockOverlap {
  dock_id: string;
  dock_name: string;
  dock_path: string;
  relation: string;
}

export function DockDeleteConfirmModal({
  dockId,
  onConfirm,
  onClose,
}: {
  dockId: string;
  onConfirm: (deleteFiles: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<DockDeletionPreview | null>(null);
  const [overlaps, setOverlaps] = useState<DockOverlap[]>([]);
  const [loading, setLoading] = useState(true);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const fetchPreview = useCallback(async () => {
    setLoading(true);
    setPreviewError(null);
    try {
      const [previewData, overlapData] = await Promise.all([
        api.dockDeletionPreview(dockId),
        api.getDockOverlaps(dockId),
      ]);
      setPreview(previewData);
      setOverlaps(overlapData);
    } catch (e) {
      logger.warn('dock delete modal: preview fetch failed:', e);
      setPreviewError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [dockId]);

  useEffect(() => {
    fetchPreview();
  }, [fetchPreview]);

  const hasRunning = preview?.has_running_tasks ?? false;
  const taskCount = preview?.task_records_count ?? 0;
  const itemCount = preview?.sync_items_count ?? 0;
  const overlapCount = overlaps.length;

  return (
    <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('dockDeleteConfirmTitle')}</DialogTitle>

      <DialogContent>
        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <CircularProgress size={24} />
          </Box>
        )}

        {!loading && previewError && (
          <Alert severity="error" sx={{ mb: 2 }} action={<Button onClick={fetchPreview} size="small">{t('retry')}</Button>}>
            {previewError}
          </Alert>
        )}

        {!loading && !previewError && hasRunning && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {t('cannotDeleteRunning')}
          </Alert>
        )}

        {!loading && !previewError && !hasRunning && (
          <>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              {t('dockDeleteConfirmMessage')}
            </Typography>

            {preview?.dock_name && (
              <Typography variant="body2" sx={{ fontWeight: 600, mb: 0.5 }}>
                {preview.dock_name}
              </Typography>
            )}
            {preview?.root_path && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2, wordBreak: 'break-all' }}>
                {preview.root_path}
              </Typography>
            )}

            <Box sx={{ p: 1.5, bgcolor: 'action.hover', borderRadius: 1, mb: 2 }}>
              {itemCount > 0 && (
                <Typography variant="body2" sx={{ mb: 0.5 }}>
                  {t('dockDeleteItems').replace('{count}', String(itemCount))}
                </Typography>
              )}
              {taskCount > 0 && (
                <Typography variant="body2" sx={{ mb: 0.5 }}>
                  {t('dockDeleteTasks').replace('{count}', String(taskCount))}
                </Typography>
              )}
              {itemCount === 0 && taskCount === 0 && (
                <Typography variant="body2" color="text.secondary">
                  {t('dockDeleteEmpty')}
                </Typography>
              )}
            </Box>

            {overlapCount > 0 && (
              <Alert severity="warning" sx={{ mb: 2 }}>
                {t('dockDeleteOverlapWarning').replace('{count}', String(overlapCount))}
              </Alert>
            )}

            {preview?.root_path && (
              <Box sx={{ mb: 1 }}>
                <FormControlLabel
                  control={<Checkbox checked={deleteFiles} onChange={e => setDeleteFiles(e.target.checked)} size="small" />}
                  label={t('dockDeleteAlsoDeleteFiles')}
                />
                {/* VI-01: caption variant instead of a hand-written
                    fontSize override on body2. */}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 4 }}>
                  {t('deleteFilesWarning')}
                </Typography>
              </Box>
            )}
          </>
        )}
      </DialogContent>

      <DialogActions>
        {!loading && previewError && (
          <>
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button color="error" variant="contained" disabled>
              {t('delete')}
            </Button>
          </>
        )}

        {!loading && !previewError && hasRunning && (
          <Button onClick={onClose}>{t('close')}</Button>
        )}

        {!loading && !previewError && !hasRunning && (
          <>
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button
              color="error"
              variant="contained"
              onClick={() => onConfirm(deleteFiles)}
            >
              {t('delete')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
