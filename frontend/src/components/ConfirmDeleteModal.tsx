import { useState, useEffect } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Alert, Button, Typography, Box, FormControlLabel, Checkbox } from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';

interface Preview {
  sync_items_count?: number;
  task_records_count?: number;
  has_running_tasks?: boolean;
  has_running_task?: boolean;
  running_item_ids?: string[];
  root_path?: string;
  local_path?: string;
  local_path_exists?: boolean;
  item_type?: string;
  branch?: string;
  dock_name?: string;
}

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
  const [deleteFiles, setDeleteFiles] = useState(false);

  useEffect(() => {
    const fetch = async () => {
      try {
        const data = type === 'dock'
          ? await api.dockDeletionPreview(id)
          : await api.itemDeletionPreview(id);
        setPreview(data);
        if (type === 'dock' && data.root_path) setDeleteFiles(true);
        if (type === 'item' && data.local_path_exists) setDeleteFiles(true);
      } catch {
        setPreview(null);
      } finally {
        setLoading(false);
      }
    };
    fetch();
  }, [id, type]);

  const hasRunning = type === 'dock' ? preview?.has_running_tasks : preview?.has_running_task;
  const taskCount = preview?.task_records_count ?? 0;
  const itemCount = preview?.sync_items_count ?? 0;
  const localPath = type === 'dock' ? preview?.root_path : preview?.local_path;
  const localPathExists = type === 'dock' ? true : preview?.local_path_exists;

  return (
    <Dialog open={true} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        {type === 'dock' ? t('deleteDock') : t('deleteSyncItem')}
      </DialogTitle>

      <DialogContent>
        {loading && (
          <Typography variant="body2" color="text.secondary">{t('loading')}</Typography>
        )}

        {!loading && hasRunning && (
          <Alert severity="error" sx={{ mb: 3 }}>
            {t('cannotDeleteRunning')}
          </Alert>
        )}

        {!loading && !hasRunning && (
          <>
            {type === 'dock' && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{preview?.dock_name}</Typography>
                <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>{preview?.root_path}</Typography>
              </Box>
            )}

            {type === 'item' && (
              <Box sx={{ mb: 3 }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{preview?.item_type} / {preview?.branch}</Typography>
                {preview?.local_path && (
                  <Typography variant="body2" color="text.secondary" sx={{ mt: 1, wordBreak: 'break-all' }}>{preview.local_path}</Typography>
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
              <FormControlLabel
                control={<Checkbox checked={deleteFiles} onChange={e => setDeleteFiles(e.target.checked)} size="small" />}
                label={t('alsoDeleteFiles')}
                sx={{ mb: 3 }}
              />
            )}
          </>
        )}
      </DialogContent>

      <DialogActions>
        {!loading && hasRunning && (
          <Button onClick={onClose}>{t('close')}</Button>
        )}

        {!loading && !hasRunning && (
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
