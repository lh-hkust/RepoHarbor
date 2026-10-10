import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Alert,
  Box,
  Typography,
  CircularProgress,
  TableContainer,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  Chip,
  LinearProgress,
} from '@mui/material';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';
import { formatSize } from '../utils/format';
import type { RepositoryListItem, DeletePreview } from '../domain';
import { RepoLabel } from './RepoLabel';

interface RepoPreviewEntry {
  repo: RepositoryListItem;
  preview: DeletePreview | null;
  hasRunningTasks: boolean;
  error: string | null;
}

type ItemStatus = 'pending' | 'processing' | 'success' | 'failed' | 'cancelled';

interface ItemProgress {
  status: ItemStatus;
  error: string | null;
}

interface BatchDeleteConfirmModalProps {
  open: boolean;
  onClose: () => void;
  repos: RepositoryListItem[];
  onConfirm: () => void;
}

export function BatchDeleteConfirmModal({ open, onClose, repos, onConfirm }: BatchDeleteConfirmModalProps) {
  const { t } = useConfig();
  const [loading, setLoading] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [entries, setEntries] = useState<RepoPreviewEntry[]>([]);
  const [progress, setProgress] = useState<Map<string, ItemProgress>>(new Map());
  const [cancelled, setCancelled] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const loadPreviews = useCallback(async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled(
        repos.map(async (repo) => {
          const preview = await api.getDeletePreview(repo.id);
          return {
            repo,
            preview,
            hasRunningTasks: repo.has_active_tasks,
            error: null,
          } as RepoPreviewEntry;
        }),
      );

      const mapped: RepoPreviewEntry[] = results.map((result, idx) => {
        if (result.status === 'fulfilled') {
          return result.value;
        }
        return {
          repo: repos[idx],
          preview: null,
          hasRunningTasks: repos[idx].has_active_tasks,
          error: result.reason?.message || t('batchDeletePreviewFailed'),
        };
      });

      setEntries(mapped);
    } catch (e) {
      logger.error('batch delete: preview failed:', e);
    } finally {
      setLoading(false);
    }
  }, [repos, t]);

  useEffect(() => {
    if (open && repos.length > 0) {
      loadPreviews();
    }
  }, [open, repos, loadPreviews]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const aggregated = useMemo(() => {
    let totalSyncItems = 0;
    let totalSize = 0;
    let deletableCount = 0;
    let blockedCount = 0;

    for (const entry of entries) {
      if (entry.preview) {
        totalSyncItems += entry.preview.sync_item_count;
        totalSize += entry.preview.total_size;
      }
      if (entry.hasRunningTasks) {
        blockedCount++;
      } else {
        deletableCount++;
      }
    }

    return { totalSyncItems, totalSize, deletableCount, blockedCount };
  }, [entries]);

  const hasBlocked = aggregated.blockedCount > 0;
  const canConfirm = aggregated.deletableCount > 0 && !confirming;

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

  const isDone = confirming && progressStats.total > 0 && progressStats.total === progressStats.completed + progressStats.failed + Array.from(progress.values()).filter(p => p.status === 'cancelled').length;

  const handleConfirm = useCallback(async () => {
    setConfirming(true);
    setCancelled(false);
    const controller = new AbortController();
    abortRef.current = controller;

    const deletableRepos = entries.filter(e => !e.hasRunningTasks);
    const initialProgress = new Map<string, ItemProgress>();
    deletableRepos.forEach(e => {
      initialProgress.set(e.repo.id, { status: 'pending', error: null });
    });
    setProgress(initialProgress);

    const results = await Promise.allSettled(
      deletableRepos.map(async (entry) => {
        if (controller.signal.aborted) {
          setProgress(prev => {
            const m = new Map(prev);
            m.set(entry.repo.id, { status: 'cancelled', error: null });
            return m;
          });
          return;
        }
        setProgress(prev => {
          const m = new Map(prev);
          m.set(entry.repo.id, { status: 'processing', error: null });
          return m;
        });
        await api.deleteRepository(entry.repo.id, true);
        setProgress(prev => {
          const m = new Map(prev);
          m.set(entry.repo.id, { status: 'success', error: null });
          return m;
        });
      }),
    );

    let failedCount = 0;
    results.forEach((result, idx) => {
      if (result.status === 'rejected') {
        failedCount++;
        const entry = deletableRepos[idx];
        const errorMsg = result.reason?.message || String(result.reason);
        setProgress(prev => {
          const m = new Map(prev);
          m.set(entry.repo.id, { status: 'failed', error: errorMsg });
          return m;
        });
        logger.error('batch delete: failed for repo:', entry.repo.id, errorMsg);
      }
    });

    await onConfirm();

    if (failedCount > 0 && !controller.signal.aborted) {
      logger.warn('batch delete: partial failure:', failedCount);
    }
  }, [entries, onConfirm]);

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
    if (loading || (confirming && !isDone && !cancelled)) return;
    abortRef.current?.abort();
    setEntries([]);
    setProgress(new Map());
    setConfirming(false);
    setCancelled(false);
    onClose();
  }, [loading, confirming, isDone, cancelled, onClose]);

  const showProgress = confirming && progress.size > 0;
  const showResults = isDone || cancelled;
  const failedItems = useMemo(() => {
    const items: { repo: RepositoryListItem; error: string }[] = [];
    progress.forEach((p, repoId) => {
      if (p.status === 'failed' && p.error) {
        const entry = entries.find(e => e.repo.id === repoId);
        if (entry) items.push({ repo: entry.repo, error: p.error });
      }
    });
    return items;
  }, [progress, entries]);

  const getStatusChip = (repoId: string) => {
    const p = progress.get(repoId);
    if (!p || !confirming) return null;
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

  return (
    <Dialog open={open} onClose={handleClose} maxWidth="md" fullWidth aria-labelledby="batch-delete-confirm-title">
      <DialogTitle id="batch-delete-confirm-title">{t('batchDeleteConfirmTitle')}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <Alert severity="error">
            {t('batchDeleteWarning')}
          </Alert>

          {loading && (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
              <CircularProgress />
            </Box>
          )}

          {!loading && entries.length > 0 && !showProgress && (
            <>
              <Typography variant="body1">
                {t('batchDeleteSummary')
                  .replace('{repos}', String(entries.length))
                  .replace('{syncItems}', String(aggregated.totalSyncItems))
                  .replace('{size}', formatSize(aggregated.totalSize))}
              </Typography>

              {hasBlocked && (
                <Alert severity="warning">
                  {t('batchDeleteBlockedWarning')
                    .replace('{count}', String(aggregated.blockedCount))}
                </Alert>
              )}

              <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 300 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('repository')}</TableCell>
                      <TableCell>{t('syncItems')}</TableCell>
                      <TableCell>{t('size')}</TableCell>
                      <TableCell>{t('status')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {entries.map((entry) => {
                      return (
                        <TableRow key={entry.repo.id}>
                          <TableCell>
                            <RepoLabel
                              owner={entry.repo.owner}
                              repo={entry.repo.repo}
                              platform={entry.repo.platform}
                              url={entry.repo.url}
                            />
                          </TableCell>
                          <TableCell>
                            {entry.preview ? entry.preview.sync_item_count : '—'}
                          </TableCell>
                          <TableCell>
                            {entry.preview ? formatSize(entry.preview.total_size) : '—'}
                          </TableCell>
                          <TableCell>
                            {entry.hasRunningTasks ? (
                              <Chip size="small" color="error" label={t('batchDeleteBlocked')} />
                            ) : entry.error ? (
                              <Chip size="small" color="warning" label={t('batchDeletePreviewError')} />
                            ) : (
                              <Chip size="small" color="success" label={t('batchDeleteDeletable')} />
                            )}
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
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
              <TableContainer sx={{ border: 1, borderColor: 'divider', borderRadius: 1, maxHeight: 300 }}>
                <Table size="small" stickyHeader>
                  <TableHead>
                    <TableRow>
                      <TableCell>{t('repository')}</TableCell>
                      <TableCell>{t('status')}</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {entries.filter(e => !e.hasRunningTasks).map((entry) => (
                      <TableRow key={entry.repo.id}>
                        <TableCell>
                          <RepoLabel
                            owner={entry.repo.owner}
                            repo={entry.repo.repo}
                            platform={entry.repo.platform}
                            url={entry.repo.url}
                          />
                        </TableCell>
                        <TableCell>
                          {getStatusChip(entry.repo.id) ?? (
                            <Chip size="small" color="success" label={t('batchDeleteDeletable')} />
                          )}
                        </TableCell>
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
                  <Typography key={item.repo.id} variant="body2" sx={{ wordBreak: 'break-word' }}>
                    {item.repo.owner}/{item.repo.repo}: {item.error}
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
            <Button onClick={handleClose} disabled={loading || confirming}>
              {t('cancel')}
            </Button>
            <Button
              variant="contained"
              color="error"
              onClick={handleConfirm}
              disabled={!canConfirm}
              startIcon={confirming ? <CircularProgress size={16} /> : null}
            >
              {t('batchDeleteConfirm')}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}