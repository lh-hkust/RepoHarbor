import { useEffect, useRef, useState } from 'react';
import { Alert, Box, Button, CircularProgress, IconButton, Typography } from '@mui/material';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import { useConfig } from '../context/ConfigContext';

/**
 * ER-12: a failed startup refresh used to raise a transient toast, so a user
 * who looked away never learned the backend was down and had no way back.
 * This banner stays next to the connection banner until the startup data
 * loads again through its retry button; dismissing hides only the current
 * failure — the next failure re-opens the banner.
 */
export function StartupErrorBanner() {
  const { t, startupError, retryStartup } = useConfig();
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const previousError = useRef<string | null>(startupError);

  useEffect(() => {
    // A fresh failure (an error after null, or different error text)
    // re-opens the banner even after the previous failure was dismissed.
    if (startupError !== null && previousError.current !== startupError) {
      setDismissed(false);
    }
    previousError.current = startupError;
  }, [startupError]);

  if (startupError === null || dismissed) return null;

  const handleRetry = async () => {
    setBusy(true);
    try {
      await retryStartup();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Alert
      role="alert"
      severity="error"
      sx={{ borderRadius: 0, alignItems: 'center' }}
      action={
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <Button
            color="inherit"
            size="small"
            onClick={handleRetry}
            disabled={busy}
            startIcon={busy ? <CircularProgress size={16} color="inherit" /> : null}
          >
            {t('retryNow')}
          </Button>
          <IconButton
            size="small"
            color="inherit"
            aria-label={t('notificationDismiss')}
            onClick={() => setDismissed(true)}
          >
            <CloseOutlined fontSize="small" />
          </IconButton>
        </Box>
      }
    >
      {t('errorStartupLoadFailed')}
      <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }}>
        {startupError}
      </Typography>
    </Alert>
  );
}
