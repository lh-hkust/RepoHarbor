import { useState, useEffect } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Alert, Button, Typography, Box, FormControlLabel, Checkbox, CircularProgress } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DockDeletionPreview, ItemDeletionPreview } from '../domain';
import { logger } from '../utils/logger';

type Preview = DockDeletionPreview | ItemDeletionPreview;

export function ConfirmDeleteModal({
  type,
  id,
  onConfirm,
  onClose,
}: {
  type: 'dock' | 'item';
  id: string;
  onConfirm: (deleteFiles: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewError, setPreviewError] = useState(false);
  const [deleteFiles, setDeleteFiles] = useState(false);

  useEffect(() => {
    const loadPreview = async () => {
      try {
        const data = type === 'dock'
          ? await api.dockDeletionPreview(id)
          : await api.itemDeletionPreview(id);
        setPreview(data);
      } catch (e) {
        logger.warn('confirm delete modal: preview fetch failed:', e);
        setPreview(null);
        setPreviewError(true);
      } finally {
        setLoading(false);
      }
    };
    loadPreview();
  }, [id, type]);

  const hasRunning = type === 'dock'
    ? (preview && 'has_running_tasks' in preview ? preview.has_running_tasks : false)
    : (preview && 'has_running_task' in preview ? preview.has_running_task : false);
  const taskCount = preview && 'task_records_count' in preview ? preview.task_records_count : 0;
  const itemCount = preview && 'sync_items_count' in preview ? preview.sync_items_count : 0;
  const localPath = type === 'dock'
    ? (preview && 'root_path' in preview ? preview.root_path : undefined)
    : (preview && 'local_path' in preview ? preview.local_path : undefined);
  const localPathExists = type === 'dock'
    ? true
    : (preview && 'local_path_exists' in preview ? preview.local_path_exists : false);

  const dockPreview = preview as DockDeletionPreview | null;
  const itemPreview = preview as ItemDeletionPreview | null;

  return (
    <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>
        {type === 'dock' ? t('deleteDock') : t('deleteSyncItem')}
      </DialogTitle>

      <DialogContent>
        {loading && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <CircularProgress size={24} />
          </Box>
        )}

        {!loading && previewError && (
          <Alert severity="error" sx={{ mb: 3 }}>
            {t('previewFetchFailed')}
          </Alert>
        )}

        {!loading && !previewError && hasRunning && (
          <Alert severity="error" sx={{ mb: 3 }}>
            {t('cannotDeleteRunning')}
          </Alert>
        )}

        {!loading && !hasRunning && (
          <>
            {type === 'dock' && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{dockPreview?.dock_name}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{dockPreview?.root_path}</Typography>
              </Box>
            )}

            {type === 'item' && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{itemPreview?.item_type === 'repo' ? t('source') : itemPreview?.item_type === 'release' ? t('releases') : itemPreview?.item_type} / {itemPreview?.branch}</Typography>
                {itemPreview?.local_path && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1, wordBreak: 'break-all' }}>{itemPreview.local_path}</Typography>
                )}
              </Box>
            )}

            <Box sx={{ p: 1.5, bgcolor: 'custom.surface2', borderRadius: 1, mb: 3 }}>
              {type === 'dock' && itemCount > 0 && (
                <Typography variant="body2" sx={{ mb: 1 }}>
                  {t('willDeleteItems').replace('{count}', String(itemCount))}
                </Typography>
              )}
              {taskCount > 0 && (
                <Typography variant="body2" sx={{ mb: 1 }}>
                  {t('willDeleteTasks').replace('{count}', String(taskCount))}
                </Typography>
              )}
              {type === 'dock' && itemCount === 0 && taskCount === 0 && (
                <Typography variant="body2" color="text.secondary">{t('emptyDock')}</Typography>
              )}
              {type === 'item' && taskCount === 0 && (
                <Typography variant="body2" color="text.secondary">{t('noTaskRecords')}</Typography>
              )}
            </Box>

            {localPath && localPathExists && (
              <Box sx={{ mb: 3 }}>
                <FormControlLabel
                  control={<Checkbox checked={deleteFiles} onChange={e => setDeleteFiles(e.target.checked)} size="small" />}
                  label={t('alsoDeleteFiles')}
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
        {!loading && (hasRunning || previewError) && (
          <Button onClick={onClose}>{t('close')}</Button>
        )}

        {!loading && !hasRunning && !previewError && (
          <>
            <Button onClick={onClose}>{t('cancel')}</Button>
            <Button
              color="error"
              variant="contained"
              disabled={hasRunning}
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
