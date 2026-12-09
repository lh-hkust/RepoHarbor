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
  CircularProgress,
} from '@mui/material';
import ErrorOutlinedIcon from '@mui/icons-material/ErrorOutlined';
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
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
  onCancel?: () => void;
  /** Show the per-item failure list (name + reason). Defaults to true. */
  showItemDetails?: boolean;
}

export function BatchProgressDialog({
  open,
  title,
  total,
  completed,
  failed,
  onRetry,
  onClose,
  onCancel,
  showItemDetails = true,
}: BatchProgressDialogProps) {
  const { t } = useConfig();

  const progress = total > 0 ? Math.round((completed / total) * 100) : 0;
  const allDone = total > 0 && completed + failed.length >= total;
  const hasFailures = failed.length > 0;

  return (
    <Dialog open={open} onClose={allDone ? onClose : undefined} maxWidth="sm" fullWidth>
      <DialogTitle>{title}</DialogTitle>
      <DialogContent>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
          <Box>
            <LinearProgress
              variant="determinate"
              value={progress}
              sx={allDone && !hasFailures ? { '& .MuiLinearProgress-bar': { bgcolor: 'success.main' } } : undefined}
            />
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mt: 0.5 }}>
              {allDone ? (
                <CheckCircleOutlinedIcon color="success" fontSize="small" />
              ) : (
                <CircularProgress size={16} thickness={4} />
              )}
              <Typography variant="body2" color="text.secondary">
                {completed}/{total} {t('batchProgressCompleted')}
              </Typography>
            </Box>
          </Box>

          {hasFailures && (
            <Alert severity="error">
              <AlertTitle>{t('batchProgressFailedCount').replace('{count}', String(failed.length))}</AlertTitle>
            </Alert>
          )}

          {hasFailures && showItemDetails && (
            <List dense sx={{ maxHeight: 200, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
              {failed.map((item) => (
                <ListItem key={item.id} alignItems="flex-start">
                  <ListItemIcon sx={{ minWidth: 36 }}>
                    <ErrorOutlinedIcon color="error" fontSize="small" />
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
        {!allDone && onCancel && (
          <Button variant="outlined" onClick={onCancel}>
            {t('batchProgressCancel')}
          </Button>
        )}
        {hasFailures && (
          <Button variant="contained" onClick={onRetry} disabled={!allDone}>
            {t('batchProgressRetryFailed')}
          </Button>
        )}
        <Button variant="outlined" onClick={onClose} disabled={!allDone}>
          {t('batchProgressClose')}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
