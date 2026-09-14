import { useState } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  FormControlLabel,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableRow,
  Typography,
} from '@mui/material';
import { useConfig } from '../context/ConfigContext';
import type { ReleaseSyncPreview } from '../domain';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ReleaseSyncPreviewModal({
  preview,
  previewId,
  onConfirm,
  onCancel,
}: {
  preview: ReleaseSyncPreview;
  previewId: string;
  onConfirm: (previewId: string) => void;
  onCancel: () => void;
}) {
  const { t } = useConfig();
  const [confirmed, setConfirmed] = useState(false);

  const canConfirm = !preview.requires_secondary_confirmation || confirmed;

  return (
    <Dialog open={true} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>{t('releaseSyncPreviewTitle')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          {t('releaseSyncPreviewHint')}
        </Typography>

        {preview.checksum_protection_enabled && (
          <Box sx={{ p: 1.5, bgcolor: 'custom.surface2', borderRadius: 1, mb: 3 }}>
            <Typography variant="body2" color="text.secondary">
              {t('checksumProtectionNotice')}
            </Typography>
          </Box>
        )}

        <Box sx={{ maxHeight: 300, overflowY: 'auto', mb: 3 }}>
          <Box sx={{ mb: 3 }}>
            <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', mb: 1 }}>
              {t('filesToDownload')} ({preview.total_download_count})
            </Typography>
            {preview.to_download.length === 0 ? (
              <Typography variant="body2" color="text.secondary">{t('noFilesToDownload')}</Typography>
            ) : (
              <TableContainer>
                <Table size="small" sx={{ width: '100%' }}>
                  <TableBody>
                    {preview.to_download.map((f, i) => (
                      <TableRow key={i}>
                        <TableCell sx={{ wordBreak: 'break-all' }}>{f.path}</TableCell>
                        <TableCell sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatSize(f.size)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>

          <Box>
            <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'block', mb: 1 }}>
              {t('filesToDelete')} ({preview.total_delete_count})
            </Typography>
            {preview.to_delete.length === 0 ? (
              <Typography variant="body2" color="text.secondary">{t('noFilesToDelete')}</Typography>
            ) : (
              <TableContainer>
                <Table size="small" sx={{ width: '100%' }}>
                  <TableBody>
                    {preview.to_delete.map((f, i) => (
                      <TableRow key={i}>
                        <TableCell sx={{ wordBreak: 'break-all' }}>{f.path}</TableCell>
                        <TableCell sx={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{formatSize(f.size)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            )}
          </Box>
        </Box>

        <Box sx={{ p: 1.5, bgcolor: 'custom.surface2', borderRadius: 1, mb: 3 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
            <Typography variant="body2" color="text.secondary">{t('totalDownloadSize')}</Typography>
            <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>{formatSize(preview.total_download_size)}</Typography>
          </Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
            <Typography variant="body2" color="text.secondary">{t('totalDeleteSize')}</Typography>
            <Typography variant="body2" sx={{ fontFamily: 'monospace' }}>{formatSize(preview.total_delete_size)}</Typography>
          </Box>
        </Box>

        {preview.requires_secondary_confirmation && (
          <Box sx={{ mb: 3 }}>
            <Alert severity="error" sx={{ mb: 1 }}>
              {t('secondaryConfirmationWarning')}
            </Alert>
            <FormControlLabel
              control={<Checkbox checked={confirmed} onChange={e => setConfirmed(e.target.checked)} size="small" />}
              label={t('iUnderstandTheRisks')}
            />
          </Box>
        )}
      </DialogContent>

      <DialogActions>
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button
          variant="contained"
          disabled={!canConfirm}
          onClick={() => onConfirm(previewId)}
        >
          {t('confirmSync')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
