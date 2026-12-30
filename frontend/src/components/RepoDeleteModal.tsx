import { useState, useEffect, useRef } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Button, Typography, Box, FormControlLabel, Checkbox, CircularProgress, LinearProgress } from '@mui/material';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import type { RepositoryListItem, DeletePreview } from '../domain';
import { formatSize } from '../utils/format';
import { RepoLabel } from './RepoLabel';

interface RepoDeleteModalProps {
  repo: RepositoryListItem;
  onClose: () => void;
  onDeleted: () => void;
}

export function RepoDeleteModal({ repo, onClose, onDeleted }: RepoDeleteModalProps) {
  const { t } = useConfig();
  const { onOperationProgress, onOperationCompleted } = useNotifications();
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [deleteTaskId, setDeleteTaskId] = useState<string | null>(null);
  const [deleteProgress, setDeleteProgress] = useState<{ current: number; total: number; phase: string } | null>(null);
  const deleteCompletedRef = useRef(false);

  useEffect(() => {
    let mounted = true;
    api.getDeletePreview(repo.id).then((data) => {
      if (!mounted) return;
      setPreview(data);
      setLoading(false);
    }).catch((e) => {
      if (!mounted) return;
      setPreviewError(e instanceof Error ? e.message : t('loadFailed'));
      setLoading(false);
    });
    return () => { mounted = false; };
  }, [repo.id, t]);

  const handleConfirm = async () => {
    setConfirming(true);
    setError(null);
    try {
      const res = await api.deleteRepository(repo.id, deleteFiles);
      if (res.task_id) {
        setDeleteTaskId(res.task_id);
        deleteCompletedRef.current = false;
      } else {
        onDeleted();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : t('loadFailed'));
      setConfirming(false);
    }
  };

  useEffect(() => {
    if (!deleteTaskId) return;
    const unsubProgress = onOperationProgress((data) => {
      if (data.task_id !== deleteTaskId) return;
      setDeleteProgress({ current: data.current, total: data.total, phase: data.phase });
    });
    const unsubCompleted = onOperationCompleted((data) => {
      if (data.task_id !== deleteTaskId) return;
      if (deleteCompletedRef.current) return;
      deleteCompletedRef.current = true;
      setDeleteTaskId(null);
      setDeleteProgress(null);
      setConfirming(false);
      if (data.success) {
        onDeleted();
      } else {
        setError(t('deleteFailed'));
      }
    });
    return () => {
      unsubProgress();
      unsubCompleted();
    };
  }, [deleteTaskId, onOperationProgress, onOperationCompleted, onDeleted, t]);

  return (
    <>
    <Dialog open={true} onClose={() => { if (!confirming) onClose(); }} maxWidth="sm" fullWidth>
      <DialogTitle>{t('deleteRepository')}</DialogTitle>
      <DialogContent>
        <Box sx={{ mb: 1 }}>
          <RepoLabel
            owner={repo.owner}
            repo={repo.repo}
            platform={repo.platform}
            url={repo.url}
          />
        </Box>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
            <CircularProgress size={24} />
          </Box>
        ) : previewError ? (
          <Typography variant="body2" color="error" sx={{ mb: 2 }}>
            {t('loadFailed')}: {previewError}
          </Typography>
        ) : preview ? (
          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" sx={{ fontWeight: 'medium', mb: 1 }}>
              {t('deleteRepoWarning')}
            </Typography>
            <Box sx={{ pl: 2 }}>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                • {t('syncItemsCount').replace('{count}', String(preview.sync_item_count))} ({t('localFiles')})
              </Typography>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                • {t('taskRecordsCount').replace('{count}', String(preview.task_count))}
              </Typography>
              <Typography variant="body2" sx={{ mb: 0.5 }}>
                • {formatSize(preview.total_size)}
              </Typography>
              {preview.collection_count > 0 && (
                // C4-A8 (R7): the cascade preview also names the fleet
                // memberships the deletion releases (INV-RC-3) — pure
                // metadata, so the line only exists when there is one.
                <Typography variant="body2" sx={{ mb: 0.5 }}>
                  • {t('collectionDeletePreviewLine').replace('{count}', String(preview.collection_count))}
                </Typography>
              )}
            </Box>
            <FormControlLabel
              control={<Checkbox checked={deleteFiles} onChange={(e) => setDeleteFiles(e.target.checked)} size="small" />}
              label={t('alsoDeleteFiles')}
              sx={{ mt: 1.5 }}
            />
          </Box>
        ) : null}
        {error && (
          <Typography variant="body2" color="error" sx={{ mb: 2 }}>{error}</Typography>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={confirming}>{t('cancel')}</Button>
        <Button
          color="error"
          variant="contained"
          onClick={handleConfirm}
          disabled={loading || confirming || !!previewError}
        >
          {confirming ? t('deleting') : t('delete')}
        </Button>
      </DialogActions>
    </Dialog>
    <Dialog open={!!deleteTaskId} onClose={(_, reason) => { if (reason === 'backdropClick') return; }} disableEscapeKeyDown maxWidth="xs" fullWidth>
      <DialogTitle>{t('operationInProgress')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center', py: 2 }}>
          <Typography variant="body2" color="text.secondary">
            {deleteProgress?.phase === 'deleting' ? t('deletingItems') :
             deleteProgress?.phase === 'completed' ? t('operationCompleted') :
             t('operationInProgress')}
          </Typography>
          <Box sx={{ width: '100%' }}>
            <LinearProgress
              variant="determinate"
              value={deleteProgress && deleteProgress.total > 0 ? Math.round((deleteProgress.current / deleteProgress.total) * 100) : 0}
              sx={{ height: 8, borderRadius: 4 }}
            />
          </Box>
          {deleteProgress && deleteProgress.total > 0 && (
            <Typography variant="caption" color="text.secondary">
              {deleteProgress.current} / {deleteProgress.total}
            </Typography>
          )}
        </Box>
      </DialogContent>
    </Dialog>
    </>
  );
}
