import { useState, useCallback, useRef } from 'react';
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
  addStatus: 'pending' | 'adding' | 'success' | 'failed';
  addError?: string;
  addErrorCategory?: string;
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
  const [addComplete, setAddComplete] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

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
      return parsed.protocol === 'https:' || parsed.protocol === 'http:';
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
    setAddComplete(false);

    try {
      const seen = new Set<string>();
      const uniqueUrls: string[] = [];
      let dupCount = 0;
      for (const url of urlList) {
        const lower = url.toLowerCase();
        if (seen.has(lower)) {
          dupCount++;
          continue;
        }
        seen.add(lower);
        uniqueUrls.push(url);
      }
      if (dupCount > 0) {
        setError(t('batchAddDuplicateRemoved').replace('{count}', String(dupCount)));
      }

      const rows: PreviewRow[] = uniqueUrls.map(url => {
        if (!isValidGitUrl(url)) {
          return {
            url,
            name: '—',
            targetPath: '—',
            conflict: true,
            conflictStatus: t('batchAddUrlInvalid').replace('{url}', url),
            addStatus: 'pending' as const,
          };
        }
        const name = parseRepoName(url);
        return {
          url,
          name,
          targetPath: `${dockId}/${name}`,
          conflict: false,
          conflictStatus: t('batchAddNoConflict'),
          addStatus: 'pending' as const,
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

    const seen = new Set<string>();
    const uniqueUrls: string[] = [];
    let dupCount = 0;
    for (const url of urlList) {
      const lower = url.toLowerCase();
      if (seen.has(lower)) {
        dupCount++;
        continue;
      }
      seen.add(lower);
      uniqueUrls.push(url);
    }
    if (dupCount > 0) {
      setError(t('batchAddDuplicateRemoved').replace('{count}', String(dupCount)));
    }

    setAdding(true);
    setError(null);
    setAddComplete(false);
    setAddProgress({ done: 0, total: uniqueUrls.length });

    setPreviewRows(prev => prev.map(r => ({ ...r, addStatus: 'pending' as const })));

    const abortController = new AbortController();
    abortRef.current = abortController;

    const MAX_CONCURRENT = 5;
    let completedCount = 0;
    let successCount = 0;
    let failCount = 0;
    const queue = [...uniqueUrls.map((url, i) => ({ url, index: i }))];

    async function processQueue() {
      while (queue.length > 0 && !abortController.signal.aborted) {
        const item = queue.shift()!;
        setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'adding' as const } : r));

        try {
          const repo = await api.createRepository(item.url);
          await api.addRepoToDock(dockId, repo.id, true);
          successCount++;
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'success' as const } : r));
        } catch (e) {
          failCount++;
          const errorCategory = (e as any)?.errorCategory || 'unknown';
          const errorMsg = e instanceof Error ? e.message : String(e);
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'failed' as const, addError: errorMsg, addErrorCategory: errorCategory } : r));
        }

        completedCount++;
        setAddProgress({ done: completedCount, total: uniqueUrls.length });
      }
    }

    const workers = Array.from({ length: Math.min(MAX_CONCURRENT, uniqueUrls.length) }, () => processQueue());
    await Promise.all(workers);

    if (abortController.signal.aborted) {
      return;
    }

    if (failCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${uniqueUrls.length} ${t('batchAddSuccessCount')}`);
    } else if (successCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), t('batchAddAllFailed'));
    } else {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${uniqueUrls.length} ${t('batchAddSuccessCount')}, ${failCount} ${t('batchAddFailedCount')}`);
    }

    if (failCount === 0) {
      setUrls('');
      setPreviewRows([]);
      onAdded();
      onClose();
    }
    setAddComplete(true);
    setAdding(false);
    abortRef.current = null;
  }, [urls, dockId, onAdded, onClose, createNotification, t]);

  const handleRetryFailed = useCallback(async () => {
    const failedIndices = previewRows
      .map((r, i) => ({ r, i }))
      .filter(({ r }) => r.addStatus === 'failed')
      .map(({ i }) => i);

    if (failedIndices.length === 0) return;

    setAdding(true);
    setError(null);
    setAddComplete(false);
    setAddProgress({ done: 0, total: failedIndices.length });

    setPreviewRows(prev => prev.map(r => r.addStatus === 'failed' ? { ...r, addStatus: 'pending' as const } : r));

    const abortController = new AbortController();
    abortRef.current = abortController;

    const MAX_CONCURRENT = 5;
    let completedCount = 0;
    let successCount = 0;
    let failCount = 0;
    const queue = [...failedIndices.map(index => ({ url: previewRows[index].url, index }))];

    async function processQueue() {
      while (queue.length > 0 && !abortController.signal.aborted) {
        const item = queue.shift()!;
        setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'adding' as const } : r));

        try {
          const repo = await api.createRepository(item.url);
          await api.addRepoToDock(dockId, repo.id, true);
          successCount++;
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'success' as const } : r));
        } catch (e) {
          failCount++;
          const errorCategory = (e as any)?.errorCategory || 'unknown';
          const errorMsg = e instanceof Error ? e.message : String(e);
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'failed' as const, addError: errorMsg, addErrorCategory: errorCategory } : r));
        }

        completedCount++;
        setAddProgress({ done: completedCount, total: failedIndices.length });
      }
    }

    const workers = Array.from({ length: Math.min(MAX_CONCURRENT, failedIndices.length) }, () => processQueue());
    await Promise.all(workers);

    if (abortController.signal.aborted) {
      return;
    }

    if (failCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${failedIndices.length} ${t('batchAddSuccessCount')}`);
      setUrls('');
      setPreviewRows([]);
      onAdded();
      onClose();
    } else {
      const totalFail = previewRows.filter(r => r.addStatus === 'failed').length;
      const totalSuccess = previewRows.filter(r => r.addStatus === 'success').length;
      createNotification('dock_created', t('batchAddComplete'), `${totalSuccess}/${previewRows.length} ${t('batchAddSuccessCount')}, ${totalFail} ${t('batchAddFailedCount')}`);
    }

    setAddComplete(true);
    setAdding(false);
    abortRef.current = null;
  }, [previewRows, dockId, onAdded, onClose, createNotification, t]);

  const handleCancel = useCallback(() => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    setAdding(false);
    setAddComplete(true);
    abortRef.current = null;
  }, []);

  const handleClose = useCallback(() => {
    if (adding || previewing) return;
    setUrls('');
    setPreviewRows([]);
    setError(null);
    setAddProgress({ done: 0, total: 0 });
    setAddComplete(false);
    onClose();
  }, [adding, previewing, onClose]);

  const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);
  const hasFailures = previewRows.some(r => r.addStatus === 'failed');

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
            <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 400, overflow: 'auto' }}>
              <Table size="small" stickyHeader>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('batchAddColUrl')}</TableCell>
                    <TableCell>{t('batchAddColName')}</TableCell>
                    <TableCell>{t('batchAddColTargetPath')}</TableCell>
                    <TableCell>{t('batchAddColConflict')}</TableCell>
                    <TableCell>{t('batchAddColStatus')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {previewRows.map((row, idx) => (
                    <TableRow key={idx}>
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
                      <TableCell>
                        {row.addStatus === 'pending' && (
                          <Chip size="small" variant="outlined" label={t('batchAddStatusPending')} />
                        )}
                        {row.addStatus === 'adding' && (
                          <Chip
                            size="small"
                            color="primary"
                            variant="outlined"
                            icon={<CircularProgress size={14} />}
                            label={t('batchAddStatusAdding')}
                          />
                        )}
                        {row.addStatus === 'success' && (
                          <Chip size="small" color="success" label={t('batchAddStatusSuccess')} />
                        )}
                        {row.addStatus === 'failed' && (
                          <Chip
                            size="small"
                            color="error"
                            label={row.addError ? `${t('batchAddStatusFailed')}: ${row.addError}` : t('batchAddStatusFailed')}
                          />
                        )}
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

          {addComplete && !adding && hasFailures && (
            <Typography variant="body2" color="error">
              {previewRows.filter(r => r.addStatus === 'failed').length} {t('batchAddFailedCount')}
            </Typography>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        {adding && (
          <Button onClick={handleCancel} color="error">
            {t('batchAddCancel')}
          </Button>
        )}
        {!adding && addComplete && hasFailures && (
          <>
            <Button variant="outlined" color="primary" onClick={handleRetryFailed}>
              {t('batchAddRetryFailed')}
            </Button>
            <Button onClick={handleClose}>
              {t('batchAddCloseAfterComplete')}
            </Button>
          </>
        )}
        {!adding && !addComplete && (
          <>
            <Button onClick={handleClose} disabled={previewing}>
              {t('cancel')}
            </Button>
            <Button
              variant="outlined"
              onClick={handlePreview}
              disabled={urlList.length === 0 || previewing}
            >
              {t('batchAddPreview')}
            </Button>
            <Button
              variant="contained"
              onClick={handleAddAll}
              disabled={urlList.length === 0 || previewing}
            >
              {t('batchAddAll')}
            </Button>
          </>
        )}
        {!adding && addComplete && !hasFailures && (
          <Button onClick={handleClose}>
            {t('cancel')}
          </Button>
        )}
      </DialogActions>
    </Dialog>
  );
}
