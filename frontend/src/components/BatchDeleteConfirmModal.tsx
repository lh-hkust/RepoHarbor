import { useState, useEffect, useCallback, useMemo } from 'react';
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

  const handleConfirm = useCallback(async () => {
    setConfirming(true);
    try {
      await onConfirm();
    } finally {
      setConfirming(false);
    }
  }, [onConfirm]);

  const handleClose = useCallback(() => {
    if (loading || confirming) return;
    setEntries([]);
    onClose();
  }, [loading, confirming, onClose]);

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

          {!loading && entries.length > 0 && (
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
        </Box>
      </DialogContent>
      <DialogActions>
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
      </DialogActions>
    </Dialog>
  );
}
