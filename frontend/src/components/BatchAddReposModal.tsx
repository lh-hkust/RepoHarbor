import { useState, useCallback } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  TextField,
  Box,
  Typography,
  LinearProgress,
  TableContainer,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Chip,
  CircularProgress,
} from '@mui/material';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { logger } from '../utils/logger';
interface PreviewRow {
  url: string;
  name: string;
  targetPath: string;
  conflict: boolean;
  conflictStatus: string;
}

interface BatchAddReposModalProps {
  open: boolean;
  onClose: () => void;
  dockId: string;
  onAdded: () => void;
}

export function BatchAddReposModal({ open, onClose, dockId, onAdded }: BatchAddReposModalProps) {
  const { t } = useConfig();
  const { createNotification } = useNotifications();

  const [urls, setUrls] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [previewRows, setPreviewRows] = useState<PreviewRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [addProgress, setAddProgress] = useState({ done: 0, total: 0 });
  const [error, setError] = useState<string | null>(null);

  const parseRepoName = (url: string): string => {
    try {
      const parsed = new URL(url);
      const parts = parsed.pathname.replace(/\.git$/, '').split('/').filter(Boolean);
      if (parts.length >= 2) {
        return `${parts[0]}/${parts[1]}`;
      }
      return parts[0] || url;
    } catch {
      if (url.length > 40) {
        return `${url.slice(0, 37)}...`;
      }
      return url;
    }
  };

  const isValidGitUrl = (url: string): boolean => {
    try {
      const parsed = new URL(url);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'ssh:';
    } catch {
      return false;
    }
  };

  const handlePreview = useCallback(async () => {
    const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);
    if (urlList.length === 0) return;

    setPreviewing(true);
    setError(null);
    setPreviewRows([]);

    try {
      const rows: PreviewRow[] = urlList.map(url => {
        if (!isValidGitUrl(url)) {
          return {
            url,
            name: '—',
            targetPath: '—',
            conflict: true,
            conflictStatus: t('batchAddUrlInvalid').replace('{url}', url),
          };
        }
        const name = parseRepoName(url);
        return {
          url,
          name,
          targetPath: `${dockId}/${name}`,
          conflict: false,
          conflictStatus: t('batchAddNoConflict'),
        };
      });

      setPreviewRows(rows);
    } catch (e) {
      logger.error('batch add repos: preview failed:', e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewing(false);
    }
  }, [urls, dockId, t]);

  const handleAddAll = useCallback(async () => {
    const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);
    if (urlList.length === 0) return;

    setAdding(true);
    setError(null);
    setAddProgress({ done: 0, total: urlList.length });

    let successCount = 0;
    let failCount = 0;

    try {
      const results = await Promise.allSettled(
        urlList.map(async (url) => {
          const repo = await api.createRepository(url);
          await api.addRepoToDock(dockId, repo.id, true);
        }),
      );

      successCount = results.filter(r => r.status === 'fulfilled').length;
      failCount = results.filter(r => r.status === 'rejected').length;

      createNotification(
        'dock_created',
        t('batchAddComplete'),
        `${successCount}/${urlList.length} ${t('batchAddSuccessCount')}${failCount > 0 ? `, ${failCount} ${t('batchAddFailedCount')}` : ''}`,
      );

      setUrls('');
      setPreviewRows([]);
      onAdded();
      onClose();
    } catch (e) {
      logger.error('batch add repos: add all failed:', e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdding(false);
    }
  }, [urls, dockId, onAdded, onClose, createNotification, t]);

  const handleClose = useCallback(() => {
    if (adding || previewing) return;
    setUrls('');
    setPreviewRows([]);
    setError(null);
    setAddProgress({ done: 0, total: 0 });
    onClose();
  }, [adding, previewing, onClose]);

  const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth aria-labelledby="batch-add-repos-title">
      <DialogTitle id="batch-add-repos-title">{t('batchAddReposTitle')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <TextField
            label={t('batchAddUrlsLabel')}
            multiline
            minRows={4}
            maxRows={8}
            value={urls}
            onChange={(e) => setUrls(e.target.value)}
            placeholder="https://github.com/owner/repo.git&#10;https://gitlab.com/owner/repo.git"
            fullWidth
            disabled={adding}
            helperText={t('batchAddUrlsHelper')}
          />

          {error && (
            <Typography color="error" variant="body2">{error}</Typography>
          )}

          {previewing && (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
              <CircularProgress size={24} />
            </Box>
          )}

          {previewRows.length > 0 && (
            <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1 }}>
              <Table size="small">
                <TableHead>
                  <TableRow>
                    <TableCell>{t('batchAddColUrl')}</TableCell>
                    <TableCell>{t('batchAddColName')}</TableCell>
                    <TableCell>{t('batchAddColTargetPath')}</TableCell>
                    <TableCell>{t('batchAddColConflict')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {previewRows.map((row) => (
                    <TableRow key={row.url}>
                      <TableCell sx={{ wordBreak: 'break-all' }}>{row.url}</TableCell>
                      <TableCell>{row.name}</TableCell>
                      <TableCell sx={{ wordBreak: 'break-all' }}>{row.targetPath}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          color={row.conflict ? 'error' : 'success'}
                          label={row.conflictStatus}
                        />
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          )}

          {adding && (
            <Box>
              <LinearProgress
                variant="determinate"
                value={addProgress.total > 0 ? (addProgress.done / addProgress.total) * 100 : 0}
              />
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                {addProgress.done}/{addProgress.total} {t('batchAddProgress')}
              </Typography>
            </Box>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        <Button onClick={handleClose} disabled={adding || previewing}>
          {t('cancel')}
        </Button>
        <Button
          variant="outlined"
          onClick={handlePreview}
          disabled={urlList.length === 0 || previewing || adding}
        >
          {t('batchAddPreview')}
        </Button>
        <Button
          variant="contained"
          onClick={handleAddAll}
          disabled={urlList.length === 0 || previewing || adding}
          startIcon={adding ? <CircularProgress size={16} /> : null}
        >
          {t('batchAddAll')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
