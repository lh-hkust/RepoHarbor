import { useState, useEffect } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Button, Typography, Box, FormControlLabel, Checkbox, CircularProgress } from '@mui/material';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { RepositoryListItem, DeletePreview } from '../domain';
import { formatSize } from '../utils/format';

interface RepoDeleteModalProps {
  repo: RepositoryListItem;
  onClose: () => void;
  onDeleted: () => void;
}

export function RepoDeleteModal({ repo, onClose, onDeleted }: RepoDeleteModalProps) {
  const { t } = useConfig();
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [deleteFiles, setDeleteFiles] = useState(false);
  const [loading, setLoading] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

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
      await api.deleteRepository(repo.id, deleteFiles);
      onDeleted();
    } catch (e) {
      setError(e instanceof Error ? e.message : t('loadFailed'));
      setConfirming(false);
    }
  };

  return (
    <Dialog open={true} onClose={() => { if (!confirming) onClose(); }} maxWidth="sm" fullWidth>
      <DialogTitle>{t('deleteRepository')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
          {repo.owner}/{repo.repo}
        </Typography>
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
  );
}
