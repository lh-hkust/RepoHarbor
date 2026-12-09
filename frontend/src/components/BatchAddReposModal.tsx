import { useState, useCallback, useRef, useEffect } from 'react';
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
  Tooltip,
} from '@mui/material';
import { api, ApiRequestError } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { logger } from '../utils/logger';
import { validateGitUrl } from '../utils/urlValidation';
import type { UrlValidationMessages } from '../utils/urlValidation';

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

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, []);

  const normalizeUrl = (url: string): string => {
    return url.trim().replace(/\/+$/, '').toLowerCase();
  };

  const fetchPreviewRows = useCallback(async (urlList: string[]): Promise<{ rows: PreviewRow[]; dupCount: number }> => {
    const seen = new Set<string>();
    const uniqueUrls: string[] = [];
    let dupCount = 0;
    for (const url of urlList) {
      const normalized = normalizeUrl(url);
      if (seen.has(normalized)) {
        dupCount++;
        continue;
      }
      seen.add(normalized);
      uniqueUrls.push(url);
    }

    const messages: UrlValidationMessages = {
      urlNoNewlines: t('urlNoNewlines'),
      urlInvalidSsh: t('urlInvalidSsh'),
      urlInvalidFormat: t('urlInvalidFormat'),
      urlInvalidStructure: t('urlInvalidStructure'),
      urlTooLong: t('urlTooLong'),
      urlInvalidHostname: t('urlInvalidHostname'),
    };

    const identityPromises = uniqueUrls.map(async (url) => {
      const validation = validateGitUrl(url, messages);
      if (!validation.valid) {
        return { url, name: '', valid: false, parseFailed: false, validationError: validation.error };
      }
      try {
        const identity = await api.previewRepoIdentity(url);
        return { url, name: identity.short_name, valid: true, parseFailed: false, validationError: null };
      } catch {
        const fallbackName = url.length > 40 ? `${url.slice(0, 37)}...` : url;
        return { url, name: fallbackName, valid: true, parseFailed: true, validationError: null };
      }
    });

    const identities = await Promise.all(identityPromises);

    const rows: PreviewRow[] = identities.map(({ url, name, valid, parseFailed, validationError }) => {
      if (!valid) {
        return {
          url,
          name: '—',
          targetPath: '—',
          conflict: true,
          conflictStatus: validationError || t('batchAddUrlInvalid').replace('{url}', url),
          addStatus: 'pending' as const,
        };
      }
      if (parseFailed) {
        return {
          url,
          name,
          targetPath: '—',
          conflict: true,
          conflictStatus: t('parseFailed'),
          addStatus: 'pending' as const,
        };
      }
      return {
        url,
        name,
        targetPath: `${dockId}/${name}`,
        conflict: false,
        conflictStatus: t('batchAddNoConflict'),
        addStatus: 'pending' as const,
      };
    });

    return { rows, dupCount };
  }, [dockId, t]);

  const handlePreview = useCallback(async () => {
    const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);
    if (urlList.length === 0) return;

    setPreviewing(true);
    setError(null);
    setPreviewRows([]);
    setAddComplete(false);

    try {
      const { rows, dupCount } = await fetchPreviewRows(urlList);
      if (dupCount > 0) {
        setError(t('batchAddDuplicateRemoved').replace('{count}', String(dupCount)));
      }
      setPreviewRows(rows);
    } catch (e) {
      logger.error('batch add repos: preview failed:', e);
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewing(false);
    }
  }, [urls, fetchPreviewRows, t]);

  const handleAddAll = useCallback(async () => {
    const urlList = urls.split('\n').map(u => u.trim()).filter(Boolean);
    if (urlList.length === 0) return;

    const hasExistingPreview = previewRows.length > 0;
    let effectiveRows: PreviewRow[];
    let dupCount = 0;

    if (hasExistingPreview) {
      effectiveRows = previewRows.map(r => r.conflict ? r : { ...r, addStatus: 'pending' as const, addError: undefined, addErrorCategory: undefined });
    } else {
      setPreviewing(true);
      setError(null);
      setAddComplete(false);
      try {
        const result = await fetchPreviewRows(urlList);
        effectiveRows = result.rows;
        dupCount = result.dupCount;
      } catch (e) {
        logger.error('batch add repos: preview failed:', e);
        setError(e instanceof Error ? e.message : String(e));
        setPreviewing(false);
        return;
      }
      setPreviewing(false);
    }

    setAdding(true);
    setAddComplete(false);
    setAddProgress({ done: 0, total: effectiveRows.filter(r => !r.conflict).length });

    if (dupCount > 0) {
      setError(t('batchAddDuplicateRemoved').replace('{count}', String(dupCount)));
    } else if (!hasExistingPreview) {
      setError(null);
    }
    setPreviewRows(effectiveRows);

    const abortController = new AbortController();
    abortRef.current = abortController;

    const validRows = effectiveRows.filter(r => !r.conflict);
    const MAX_CONCURRENT = 5;
    let completedCount = 0;
    let successCount = 0;
    let failCount = 0;
    const queue = [...validRows.map((row) => {
      const originalIndex = effectiveRows.findIndex(r => r.url === row.url);
      return { url: row.url, index: originalIndex };
    })];

    async function processQueue() {
      while (queue.length > 0 && !abortController.signal.aborted) {
        const item = queue.shift()!;
        setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'adding' as const } : r));

        try {
          const repo = await api.createRepository(item.url, abortController.signal);
          await api.addRepoToDock(dockId, repo.id, true, abortController.signal);
          successCount++;
          if (!abortController.signal.aborted) {
            setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'success' as const } : r));
          }
        } catch (e) {
          if (abortController.signal.aborted) break;
          failCount++;
          const errorCategory = e instanceof ApiRequestError ? e.errorCategory : 'unknown';
          const errorMsg = e instanceof Error ? e.message : String(e);
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'failed' as const, addError: errorMsg, addErrorCategory: errorCategory } : r));
        }

        completedCount++;
        if (!abortController.signal.aborted) {
          setAddProgress({ done: completedCount, total: validRows.length });
        }
      }
    }

    const workers = Array.from({ length: Math.min(MAX_CONCURRENT, validRows.length) }, () => processQueue());
    await Promise.all(workers);

    if (abortController.signal.aborted) {
      setAdding(false);
      setAddComplete(true);
      abortRef.current = null;
      return;
    }

    if (failCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${validRows.length} ${t('batchAddSuccessCount')}`);
    } else if (successCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), t('batchAddAllFailed'));
    } else {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${validRows.length} ${t('batchAddSuccessCount')}, ${failCount} ${t('batchAddFailedCount')}`);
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
  }, [urls, previewRows, dockId, fetchPreviewRows, onAdded, onClose, createNotification, t]);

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

    setPreviewRows(prev => prev.map(r => r.addStatus === 'failed' ? { ...r, addStatus: 'pending' as const, addError: undefined, addErrorCategory: undefined } : r));

    const abortController = new AbortController();
    abortRef.current = abortController;

    const MAX_CONCURRENT = 5;
    let completedCount = 0;
    let successCount = 0;
    let failCount = 0;
    const retryUrls = failedIndices.map(i => previewRows[i].url);
    const queue = [...failedIndices.map((index, i) => ({ url: retryUrls[i], index }))];

    async function processQueue() {
      while (queue.length > 0 && !abortController.signal.aborted) {
        const item = queue.shift()!;
        setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'adding' as const } : r));

        try {
          const repo = await api.createRepository(item.url, abortController.signal);
          await api.addRepoToDock(dockId, repo.id, true, abortController.signal);
          successCount++;
          if (!abortController.signal.aborted) {
            setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'success' as const } : r));
          }
        } catch (e) {
          if (abortController.signal.aborted) break;
          failCount++;
          const errorCategory = e instanceof ApiRequestError ? e.errorCategory : 'unknown';
          const errorMsg = e instanceof Error ? e.message : String(e);
          setPreviewRows(prev => prev.map((r, idx) => idx === item.index ? { ...r, addStatus: 'failed' as const, addError: errorMsg, addErrorCategory: errorCategory } : r));
        }

        completedCount++;
        if (!abortController.signal.aborted) {
          setAddProgress({ done: completedCount, total: failedIndices.length });
        }
      }
    }

    const workers = Array.from({ length: Math.min(MAX_CONCURRENT, failedIndices.length) }, () => processQueue());
    await Promise.all(workers);

    if (abortController.signal.aborted) {
      setAdding(false);
      setAddComplete(true);
      abortRef.current = null;
      return;
    }

    const totalFail = failCount;
    const totalSuccess = successCount;
    if (failCount === 0) {
      createNotification('dock_created', t('batchAddComplete'), `${successCount}/${failedIndices.length} ${t('batchAddSuccessCount')}`);
      setUrls('');
      setPreviewRows([]);
      onAdded();
      onClose();
    } else {
      createNotification('dock_created', t('batchAddComplete'), `${totalSuccess}/${failedIndices.length} ${t('batchAddSuccessCount')}, ${totalFail} ${t('batchAddFailedCount')}`);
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
                  {previewRows.map((row) => (
                    <TableRow key={row.url}>
                      <TableCell sx={(theme) => ({ maxWidth: theme.spacing(37.5), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
                        <Tooltip title={row.url} placement="top">
                          <span>{row.url}</span>
                        </Tooltip>
                      </TableCell>
                      <TableCell sx={(theme) => ({ maxWidth: theme.spacing(25), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
                        <Tooltip title={row.name} placement="top">
                          <span>{row.name}</span>
                        </Tooltip>
                      </TableCell>
                      <TableCell sx={{ wordBreak: 'break-all' }}>{row.targetPath}</TableCell>
                      <TableCell>
                        <Chip
                          size="small"
                          color={row.conflict ? 'error' : 'success'}
                          label={row.conflictStatus}
                        />
                      </TableCell>
                      <TableCell sx={(theme) => ({ maxWidth: theme.spacing(18.75), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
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
          /* VI-11: aborting an in-progress batch is a destructive stop —
             outlined error, not a plain red text button. */
          <Button onClick={handleCancel} color="error" variant="outlined">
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
