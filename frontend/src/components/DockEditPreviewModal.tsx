import { useState } from 'react';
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
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import { api } from '../api';
import type { DockEditPreview, DockUpdateResponse } from '../domain';
import { formatSize } from '../utils/format';
import WarningIcon from '@mui/icons-material/Warning';
import ArrowForwardIcon from '@mui/icons-material/ArrowForward';

interface Props {
  preview: DockEditPreview;
  dockId: string;
  patch: { name?: string; root_path?: string; naming_strategy?: string; default_proxy?: string | null; default_sync_frequency?: string | null };
  onDone: () => void;
  onClose: () => void;
}

export function DockEditPreviewModal({ preview, dockId, patch, onDone, onClose }: Props) {
  const { t } = useConfig();
  const [moveFiles, setMoveFiles] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<DockUpdateResponse | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleConfirm = async () => {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const res = await api.updateDock(dockId, { ...patch, move_files: moveFiles });
      setResult(res);
      if (res.migration_summary) {
        const s = res.migration_summary;
        if (s.items_failed > 0) {
          // keep modal open to show errors
        } else {
          setTimeout(() => { onDone(); }, 100);
        }
      } else {
        setTimeout(() => { onDone(); }, 100);
      }
    } catch (e) {
      setSubmitError(e instanceof Error ? e.message : String(e));
    }
    setSubmitting(false);
  };

  if (result) {
    const s = result.migration_summary;
    return (
      <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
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
                <Box sx={{ maxHeight: '200px', overflowY: 'auto' }}>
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
          <Button variant="contained" onClick={onClose}>{t('close')}</Button>
        </DialogActions>
      </Dialog>
    );
  }

  return (
    <Dialog open={true} onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle>{t('editPreviewTitle')}</DialogTitle>
      <DialogContent>
        {preview.has_running_tasks && (
          <Box sx={{ p: 1, px: 1.5, bgcolor: 'custom.warningSubtle', borderRadius: 1, mb: 1.5, border: 1, borderColor: 'warning.main' }}>
            <Typography variant="body2" sx={{ color: 'warning.main', display: 'flex', alignItems: 'center', gap: 0.5 }}><WarningIcon fontSize="small" /> {t('runningTaskWarning')}</Typography>
          </Box>
        )}

        <Box sx={{ mb: 1.5 }}>
          {preview.root_path_changed && (
            <Typography variant="body2" sx={{ mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
              <strong>{t('rootPath')}:</strong> <code>{preview.old_root_path}</code> <ArrowForwardIcon fontSize="small" /> <code>{preview.new_root_path}</code>
            </Typography>
          )}
          {preview.naming_strategy_changed && (
            <Typography variant="body2" sx={{ mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5, flexWrap: 'wrap' }}>
              <strong>{t('namingStrategy')}:</strong> <code>{preview.old_naming_strategy}</code> <ArrowForwardIcon fontSize="small" /> <code>{preview.new_naming_strategy}</code>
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
                    <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <Typography variant="fontMono" sx={{ fontSize: '0.6875rem' }}>
                        {item.old_path}
                      </Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      <Typography variant="fontMono" sx={{ fontSize: '0.6875rem' }}>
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
            {t('itemsNeedingMigration')}: <strong>{preview.items_needing_migration}</strong>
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
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button variant="contained" onClick={handleConfirm} disabled={submitting || preview.has_running_tasks}>
          {submitting ? t('saving') : t('confirm')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
