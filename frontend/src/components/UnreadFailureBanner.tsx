import { useMemo, useState } from 'react';
import { Alert, Box, Button, IconButton } from '@mui/material';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import { useNavigate } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';

/**
 * FB-38: scheduler-triggered and manual sync failures share one silent path —
 * they land in the notification center with no toast and no active surface, so
 * an overnight scheduled failure stayed invisible the next morning until the
 * user thought to open the bell. This banner surfaces unread error-severity
 * notifications as a one-shot global alert next to the connection and startup
 * banners, with a direct jump to the notification center.
 *
 * It is deliberately separate from StartupErrorBanner (T12/ER-12): that banner
 * reports a failed startup data load, this one aggregates unread failure
 * notifications — independent semantics, mounted side by side.
 */
export function UnreadFailureBanner() {
  const { t } = useConfig();
  const { notifications, unreadErrorCount } = useNotifications();
  const navigate = useNavigate();

  // Dismissal is per batch, not global: dismissing snapshots the ids of the
  // unread error notifications visible right now into a session-local set,
  // and those ids stay hidden until they are read. The banner re-opens as
  // soon as an unread error id arrives that is not in the set (a new
  // failure), and clears naturally once everything is read. An id set is
  // used instead of a max-id/timestamp watermark because notification ids
  // (SSE event ids) are neither ordered nor lexicographically comparable.
  const [dismissedIds, setDismissedIds] = useState<ReadonlySet<string>>(() => new Set<string>());

  const unseenUnreadErrors = useMemo(
    () => notifications.filter(n => n.severity === 'error' && !n.read && !dismissedIds.has(n.id)),
    [notifications, dismissedIds],
  );

  if (unreadErrorCount === 0 || unseenUnreadErrors.length === 0) return null;

  const handleDismiss = () => {
    setDismissedIds(
      new Set(notifications.filter(n => n.severity === 'error' && !n.read).map(n => n.id)),
    );
  };

  return (
    <Alert
      role="alert"
      severity="error"
      sx={{ borderRadius: 0, alignItems: 'center' }}
      action={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Button color="inherit" size="small" onClick={() => navigate('/notifications')}>
            {t('unreadFailureBannerAction')}
          </Button>
          <IconButton
            size="small"
            color="inherit"
            aria-label={t('notificationDismiss')}
            onClick={handleDismiss}
          >
            <CloseOutlined fontSize="small" />
          </IconButton>
        </Box>
      }
    >
      {t('unreadFailureBannerText').replace('{count}', String(unreadErrorCount))}
    </Alert>
  );
}
