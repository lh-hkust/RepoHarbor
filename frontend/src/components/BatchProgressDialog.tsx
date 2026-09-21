import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Box,
  Typography,
  LinearProgress,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Alert,
  AlertTitle,
} from '@mui/material';
import ErrorIcon from '@mui/icons-material/Error';
import { useConfig } from '../context/ConfigContext';

export interface BatchFailedItem {
  id: string;
  name: string;
  reason: string;
}

interface BatchProgressDialogProps {
  open: boolean;
  title: string;
  total: number;
  completed: number;
  failed: BatchFailedItem[];
  onRetry: () => void;
  onClose: () => void;
}

export function BatchProgressDialog({
  open,
  title,
  total,
  completed,
  failed,
  onRetry,
  onClose,
}: BatchProgressDialogProps) {
  const { t } = useConfig();

  const progress = total > 0 ? Math.round((completed / total) * 100) : 0;
  const allDone = completed + failed.length >= total;
  const hasFailures = failed.length > 0;

  return (
    <Dialog open={open} onClose={allDone ? onClose : undefined} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <Box>
            <LinearProgress variant="determinate" value={progress} />
            <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
              {completed}/{total} {t('batchProgressCompleted')}
            </Typography>
          </Box>

          {hasFailures && (
            <Alert severity="error">
              <AlertTitle>{t('batchProgressFailedCount').replace('{count}', String(failed.length))}</AlertTitle>
            </Alert>
          )}

          {hasFailures && (
            <List dense sx={{ maxHeight: 200, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
              {failed.map((item) => (
                <ListItem key={item.id} alignItems="flex-start">
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <ErrorIcon color="error" fontSize="small" />
                  </ListItemIcon>
                  <ListItemText
                    primary={item.name}
                    secondary={item.reason}
                    primaryTypographyProps={{ variant: 'body2' }}
                    secondaryTypographyProps={{ variant: 'caption', color: 'error.main' }}
                  />
                </ListItem>
              ))}
            </List>
          )}

          {!hasFailures && allDone && (
            <Alert severity="success">
              {t('batchProgressAllSuccess')}
            </Alert>
          )}
        </Box>
      </DialogContent>
      <DialogActions>
        {hasFailures && (
          <Button variant="outlined" onClick={onRetry} disabled={!allDone}>
            {t('batchProgressRetryFailed')}
          </Button>
        )}
        <Button variant="contained" onClick={onClose} disabled={!allDone}>
          {t('batchProgressClose')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
