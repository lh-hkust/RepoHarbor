import type { ReactElement } from 'react';
import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from '@mui/material';
import AddCircleOutline from '@mui/icons-material/AddCircleOutline';
import ChangeCircle from '@mui/icons-material/ChangeCircle';
import DeleteOutline from '@mui/icons-material/DeleteOutline';
import { useConfig } from '../context/ConfigContext';
import type { PreviewChange, SyncException } from '../domain';
import { formatSyncException } from '../utils/syncExceptions';

/**
 * IN-08: source sync confirmation dialog. Mirrors the release flow
 * (ReleaseSyncPreviewModal): after the preview task completes, the user sees
 * the detected changes and must explicitly execute or cancel — source sync
 * no longer auto-applies changes the user never saw.
 *
 * U4a: preview-detected exceptions (mass deletion warnings etc.) render as a
 * warning block with their counts and item attribution, so the user can make
 * an informed decision instead of losing the preview behind an anonymous
 * "sync aborted" toast.
 *
 * T2: the item's repository attribution moved from the weak subtitle into
 * the dialog title (`owner/repo (branch) — Source Sync Preview`) — one
 * rendering point, one hierarchy level up.
 */
export function SourceSyncConfirmModal({
  changes,
  exceptions,
  itemName,
  onConfirm,
  onCancel,
}: {
  changes: PreviewChange[];
  /** Preview-detected exceptions rendered as a warning block before the changes. */
  exceptions?: SyncException[];
  /**
   * T2: repository attribution for the dialog title (DbItemNamer shape,
   * `owner/repo (branch)`), resolved by the caller view; falls back to the
   * hook's weak name when the item cannot be resolved.
   */
  itemName?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = useConfig();

  const added = changes.filter(c => c.kind === 'Add');
  const modified = changes.filter(c => c.kind === 'Modify');
  const deleted = changes.filter(c => c.kind === 'Delete');

  const sections: Array<{ label: string; list: PreviewChange[]; color: 'success' | 'info' | 'error'; icon: ReactElement }> = [
    { label: t('sourceSyncChangesToAdd'), list: added, color: 'success', icon: <AddCircleOutline fontSize="small" /> },
    { label: t('sourceSyncChangesToModify'), list: modified, color: 'info', icon: <ChangeCircle fontSize="small" /> },
    { label: t('sourceSyncChangesToDelete'), list: deleted, color: 'error', icon: <DeleteOutline fontSize="small" /> },
  ];

  return (
    <Dialog open={true} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>
        {itemName ? `${itemName} — ${t('sourceSyncConfirmTitle')}` : t('sourceSyncConfirmTitle')}
      </DialogTitle>
      <DialogContent>
        <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
          {t('sourceSyncConfirmHint')}
        </Typography>

        {exceptions && exceptions.length > 0 && (
          <Alert severity="warning" sx={{ mb: 3 }}>
            <AlertTitle>{t('exceptionsDetected')}</AlertTitle>
            {exceptions.map((exception, i) => (
              <Typography key={i} variant="body2" sx={{ wordBreak: 'break-word' }}>
                {formatSyncException(exception, t)}
              </Typography>
            ))}
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
              {t('sourceSyncExceptionsRisk')}
            </Typography>
          </Alert>
        )}

        {changes.length === 0 && (
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            {t('sourceSyncNoChanges')}
          </Typography>
        )}

        <Box sx={{ maxHeight: 320, overflowY: 'auto', mb: 3 }}>
          {sections.map(({ label, list, color, icon }) => (
            <Box key={label} sx={{ mb: 2 }}>
              <Chip size="small" color={color} icon={icon} label={`${label} (${list.length})`} />
              {list.length > 0 && (
                <TableContainer sx={{ mt: 1 }}>
                  <Table size="small" sx={{ width: '100%' }}>
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('tableFile')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {list.map((c, i) => (
                        <TableRow key={`${c.path}-${i}`}>
                          <TableCell sx={{ wordBreak: 'break-all' }}>{c.path}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              )}
            </Box>
          ))}
        </Box>
      </DialogContent>

      <DialogActions>
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="contained" onClick={onConfirm}>
          {t('confirmSync')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
