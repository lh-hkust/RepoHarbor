import { useState, useEffect, useRef } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import {
  Box,
  Button,
  Radio,
  RadioGroup,
  FormControlLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
  LinearProgress,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import { api } from '../api';
import type { DockEditPreview, DockUpdateResponse, AsyncOperationAccepted, OperationProgressData, MigrationSummary, MigrationError } from '../domain';
import { formatSize } from '../utils/format';
import WarningOutlinedIcon from '@mui/icons-material/WarningOutlined'; // VI-14: outlined family
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';

interface Props {
  preview: DockEditPreview;
  dockId: string;
  patch: { name?: string; root_path?: string; naming_strategy?: string; default_proxy?: string | null; default_sync_frequency?: string | null; group_name?: string | null };
  onDone: () => void;
  onClose: () => void;
}

export function DockEditPreviewModal({ preview, dockId, patch, onDone, onClose }: Props) {
  const { t } = useConfig();
  const { onOperationProgress, onOperationCompleted } = useNotifications();
  const [moveFiles, setMoveFiles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<DockUpdateResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [progressTaskId, setProgressTaskId] = useState<string | null>(null);
  const [progressData, setProgressData] = useState<OperationProgressData | null>(null);
  const completedRef = useRef(false);

  useEffect(() => {
    if (!progressTaskId) return;
    completedRef.current = false;
    const unsubProgress = onOperationProgress((data) => {
      if (data.task_id !== progressTaskId) return;
      setProgressData(data);
    });
    const unsubCompleted = onOperationCompleted((data) => {
      if (data.task_id !== progressTaskId) return;
      if (completedRef.current) return;
      completedRef.current = true;
      setProgressTaskId(null);
      setProgressData(null);
      setSubmitting(false);
      if (data.success) {
        const summary = data.summary as Record<string, unknown> | null;
        const migrationSummary: MigrationSummary | null = summary
          ? {
              items_moved: (summary.items_moved as number) ?? 0,
              items_skipped: (summary.items_skipped as number) ?? 0,
              items_failed: (summary.items_failed as number) ?? 0,
              errors: (summary.errors as MigrationError[]) ?? [],
            }
          : null;
        setResult({ dock: summary?.dock as never, migration_summary: migrationSummary });
      } else {
        const summary = data.summary as Record<string, unknown> | null;
        const errMsg = summary?.error as string ?? 'Migration failed';
        setSubmitError(errMsg);
      }
    });
    return () => {
      unsubProgress();
      unsubCompleted();
    };
  }, [progressTaskId, onOperationProgress, onOperationCompleted]);

  const handleConfirm = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.updateDock(dockId, { ...patch, move_files: moveFiles });
      if ('task_id' in res) {
        const accepted = res as AsyncOperationAccepted;
        setProgressTaskId(accepted.task_id);
      } else {
        setResult(res as DockUpdateResponse);
        setSubmitting(false);
      }
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
      setSubmitting(false);
    }
  };

  if (progressTaskId) {
    const current = progressData?.current ?? 0;
    const total = progressData?.total ?? 0;
    const pct = total > 0 ? Math.round((current / total) * 100) : 0;
    return (
      <Dialog open={true} onClose={(_, reason) => { if (reason === 'backdropClick') return; }} disableEscapeKeyDown maxWidth="xs" fullWidth>
        <DialogTitle>{t('operationInProgress')}</DialogTitle>
        <DialogContent>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, alignItems: 'center', py: 2 }}>
            <Typography variant="body2" color="text.secondary">
              {progressData?.phase === 'migrating' ? t('migratingItems') :
               progressData?.phase === 'deleting' ? t('deletingItems') :
               progressData?.phase === 'completed' ? t('operationCompleted') :
               t('operationInProgress')}
            </Typography>
            {progressData?.message && (
              <Typography variant="caption" color="text.secondary" sx={{ fontFamily: (theme) => theme.typography.fontMono.fontFamily }}>
                {progressData.message}
              </Typography>
            )}
            <Box sx={{ width: '100%' }}>
              <LinearProgress variant="determinate" value={pct} sx={{ height: 8, borderRadius: 4 }} />
            </Box>
            <Typography variant="caption" color="text.secondary">
              {current} / {total} ({pct}%)
            </Typography>
          </Box>
        </DialogContent>
      </Dialog>
    );
  }

  if (result) {
    const s = result.migration_summary;
    return (
      <Dialog open={true} onClose={(_, reason) => { if (reason === 'backdropClick') return; onDone(); }} maxWidth="sm" fullWidth>
        <DialogTitle>{t('migrationResult')}</DialogTitle>
        <DialogContent>
          {s ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Box sx={{ display: 'flex', gap: 2, justifyContent: 'space-around' }}>
                <Box sx={{ textAlign: 'center' }}>
                  <Typography variant="h3" sx={{ color: 'success.main' }}>{s.items_moved}</Typography>
                  <Typography variant="caption" color="text.secondary">{t('itemsMoved')}</Typography>
                </Box>
                <Box sx={{ textAlign: 'center' }}>
                  <Typography variant="h3" color="text.secondary">{s.items_skipped}</Typography>
                  <Typography variant="caption" color="text.secondary">{t('itemsSkipped')}</Typography>
                </Box>
                {s.items_failed > 0 && (
                  <Box sx={{ textAlign: 'center' }}>
                    <Typography variant="h3" color="error.main">{s.items_failed}</Typography>
                    <Typography variant="caption" color="text.secondary">{t('itemsFailed')}</Typography>
                  </Box>
                )}
              </Box>
              {s.errors.length > 0 && (
                <Box sx={{ maxHeight: t => t.spacing(25), overflowY: 'auto' }}>
                  {s.errors.map((err, i) => (
                    <Box key={i} sx={{ p: 1, borderBottom: 1, borderColor: 'divider' }}>
                      <Typography variant="body2" sx={{ fontWeight: 500 }}>{err.repo_full_name}</Typography>
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{err.old_path} <ArrowForwardIcon fontSize="small" /> {err.new_path}</Typography>
                      <Typography variant="caption" sx={{ color: 'error.main', display: 'block' }}>{err.error}</Typography>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          ) : (
            <Typography variant="body2">{t('dockUpdatedNoMigration')}</Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button variant="contained" onClick={onDone}>{t('close')}</Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open={true} onClose={(_, reason) => { if (submitting) return; if (reason === 'backdropClick') return; onClose(); }} disableEscapeKeyDown={submitting} maxWidth="md" fullWidth>
      <DialogTitle>{t('editPreviewTitle')}</DialogTitle>
      <DialogContent>
        {preview.has_running_tasks && (
          <Box sx={{ p: 1, px: 1.5, bgcolor: 'custom.warningSubtle', borderRadius: 1, mb: 1.5, border: 1, borderColor: 'warning.main' }}>
            <Typography variant="body2" sx={{ color: 'warning.main', display: 'flex', alignItems: 'center', gap: 0.5 }}><WarningOutlinedIcon fontSize="small" /> {t('runningTaskWarning')}</Typography>
          </Box>
        )}

        <Box sx={{ mb: 1.5 }}>
          {preview.root_path_changed && (
            <Typography variant="body2" sx={{ mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
              <Typography component="strong" fontWeight="bold">{t('rootPath')}:</Typography> <Typography component="code" variant="fontMono">{preview.old_root_path}</Typography> <ArrowForwardIcon fontSize="small" /> <Typography component="code" variant="fontMono">{preview.new_root_path}</Typography>
            </Typography>
          )}
          {preview.naming_strategy_changed && (
            <Typography variant="body2" sx={{ mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
              <Typography component="strong" fontWeight="bold">{t('namingStrategy')}:</Typography> <Typography component="code" variant="fontMono">{preview.old_naming_strategy}</Typography> <ArrowForwardIcon fontSize="small" /> <Typography component="code" variant="fontMono">{preview.new_naming_strategy}</Typography>
            </Typography>
          )}
        </Box>

        {preview.affected_items.length > 0 ? (
          <TableContainer sx={{ mb: 1.5 }}>
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t('repository')}</TableCell>
                  <TableCell>{t('oldPath')}</TableCell>
                  <TableCell>{t('newPath')}</TableCell>
                  <TableCell>{t('files')}</TableCell>
                  <TableCell>{t('size')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {preview.affected_items.map(item => (
                  <TableRow key={item.item_id}>
                    <TableCell>{item.repo_full_name}</TableCell>
                    <TableCell sx={(theme) => ({ maxWidth: theme.spacing(25), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
                      <Typography variant="fontMono" noWrap>
                        {item.old_path}
                      </Typography>
                    </TableCell>
                    <TableCell sx={(theme) => ({ maxWidth: theme.spacing(25), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>
                      <Typography variant="fontMono" noWrap>
                        {item.new_path}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption">
                        {item.is_custom_path ? '—' : item.truncated ? `${item.file_count}+` : item.file_count > 0 ? item.file_count : '—'}
                      </Typography>
                    </TableCell>
                    <TableCell>
                      <Typography variant="caption">
                        {item.is_custom_path ? '—' : item.truncated ? '—' : formatSize(item.total_size)}
                      </Typography>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        ) : (
          <Box sx={{ textAlign: 'center', py: 3, mb: 1.5 }}>
            <Typography variant="body2" color="text.secondary">{t('noAffectedItems')}</Typography>
          </Box>
        )}

        {preview.items_needing_migration > 0 && !preview.has_running_tasks && (
          <Box sx={{ mb: 1.5 }}>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('migrationOptions')}</Typography>
            <RadioGroup
              value={moveFiles ? 'move' : 'dontMove'}
              onChange={e => setMoveFiles(e.target.value === 'move')}
              sx={{ mt: 0.5 }}
            >
              <FormControlLabel
                value="move"
                control={<Radio size="small" />}
                label={
                  <Box>
                    <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>{t('moveFiles')}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t('moveFilesHint')}</Typography>
                  </Box>
                }
              />
              <FormControlLabel
                value="dontMove"
                control={<Radio size="small" />}
                label={
                  <Box>
                    <Typography component="span" variant="body2" sx={{ fontWeight: 600 }}>{t('dontMoveFiles')}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>{t('dontMoveFilesHint')}</Typography>
                  </Box>
                }
              />
            </RadioGroup>
          </Box>
        )}

        {preview.items_needing_migration > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
            {t('itemsNeedingMigration')}: <Typography component="strong" fontWeight="bold">{preview.items_needing_migration}</Typography>
            {preview.total_files_to_move > 0 && ` · ${preview.total_files_to_move} ${t('files')} · ${formatSize(preview.total_size_to_move)}`}
          </Typography>
        )}
      </DialogContent>
      {submitError && (
        <Box sx={{ p: 1, px: 1.5, mx: 2, bgcolor: 'custom.dangerSubtle', borderRadius: 1, border: 1, borderColor: 'error.main' }}>
          <Typography variant="body2" sx={{ color: 'error.main' }}>{submitError}</Typography>
        </Box>
      )}
      <DialogActions>
        <Button onClick={onClose} disabled={submitting}>{t('cancel')}</Button>
        <Button variant="contained" onClick={handleConfirm} disabled={submitting || preview.has_running_tasks}>
          {submitting ? t('saving') : t('confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
