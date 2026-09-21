import { Alert, Button, Collapse, CircularProgress } from '@mui/material';
import { useState, useEffect } from 'react';
import type { ConnectionState } from '../hooks/useSseReconnect';
import { useConfig } from '../context/ConfigContext';

interface Props {
  state: ConnectionState;
  onRetry: () => void;
}

export function ConnectionBanner({ state, onRetry }: Props) {
  const { t } = useConfig();
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (state === 'reconnecting') {
      setCollapsed(false);
      const timer = setTimeout(() => setCollapsed(true), 5000);
      return () => clearTimeout(timer);
    }
  }, [state]);

  useEffect(() => {
    if (state !== 'lost') return;
    const interval = setInterval(() => {
      onRetry();
    }, 60000);
    return () => clearInterval(interval);
  }, [state, onRetry]);

  if (state === 'connected') return null;

  if (state === 'paused') {
    return (
      <Alert
        severity="info"
        sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}
      >
        {t('servicePaused')}
      </Alert>
    );
  }

  if (state === 'reconnecting') {
    return (
      <Collapse in={!collapsed} sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}>
        <Alert severity="warning" icon={<CircularProgress size={20} />}>
          {t('reconnecting')}
        </Alert>
      </Collapse>
    );
  }

  // lost
  return (
    <Alert
      severity="error"
      sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}
      action={
        <Button color="inherit" size="small" onClick={onRetry}>
          {t('retryNow')}
        </Button>
      }
    >
      {t('serviceUnavailable')}
    </Alert>
  );
}
