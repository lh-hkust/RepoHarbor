import Dialog from '@mui/material/Dialog';
import DialogTitle from '@mui/material/DialogTitle';
import DialogContent from '@mui/material/DialogContent';
import DialogActions from '@mui/material/DialogActions';
import { Alert, Button, Typography } from '@mui/material';
import { useConfig } from '../context/ConfigContext';

/**
 * ER-20 recovery confirmation. The dock `migration_failed` dead state is
 * cleared by `POST /api/docks/:id/recover`; this dialog explains what that
 * does (unlock editing/scheduling, keep the current file layout, no retry)
 * before the request is sent. Follows the app-wide destructive-action
 * confirm paradigm (error-colored solid confirm button).
 */
export function DockRecoverConfirmModal({
  dockName,
  onConfirm,
  onClose,
}: {
  dockName: string;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const { t } = useConfig();

  return (
    <Dialog open={true} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle>{t('dockRecoverConfirmTitle')}</DialogTitle>
      <DialogContent>
        <Typography variant="body2" sx={{ fontWeight: 600, mb: 2 }}>{dockName}</Typography>
        <Alert severity="warning">{t('dockRecoverConfirmBody')}</Alert>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t('cancel')}</Button>
        <Button color="error" variant="contained" onClick={onConfirm}>
          {t('dockRecoverButton')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
