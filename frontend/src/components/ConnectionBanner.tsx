import { Alert, Button, CircularProgress, IconButton, Box, Typography } from '@mui/material';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import { useState, useEffect } from 'react';
import type { ConnectionState } from '../hooks/useSseReconnect';
import { useConfig } from '../context/ConfigContext';
import { StatusDot } from './shared/StatusDot';

interface Props {
  state: ConnectionState;
  onRetry: () => void;
}

export function ConnectionBanner({ state, onRetry }: Props) {
  const { t, useDockBar } = useConfig();
  const [collapsed, setCollapsed] = useState(false);
  const [showRetry, setShowRetry] = useState(false);

  useEffect(() => {
    if (state === 'reconnecting') {
      setCollapsed(false);
      setShowRetry(false);
      const timer = setTimeout(() => setShowRetry(true), 30000);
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

  const isHidden = state === 'connected';
  const bannerStyle = {
    position: 'fixed' as const,
    top: 0,
    left: 0,
    right: 0,
    zIndex: 1300,
    minHeight: 48,
    transform: isHidden ? 'translateY(-100%)' : 'translateY(0)',
    opacity: isHidden ? 0 : 1,
    pointerEvents: isHidden ? 'none' as const : 'auto' as const,
    transition: 'transform 0.3s ease, opacity 0.3s ease',
  };

  if (state === 'reconnecting' && collapsed) {
    return (
      <Box
        sx={{
          position: 'fixed',
          bottom: useDockBar ? 100 : 0,
          left: 0,
          right: 0,
          zIndex: 1300,
          display: 'flex',
          alignItems: 'center',
          gap: 0.5,
          px: 2,
          py: 0.5,
          bgcolor: 'background.paper',
          borderTop: 1,
          borderColor: 'divider',
        }}
      >
        <StatusDot status="idle" size="small" />
        <Typography variant="caption" color="text.secondary">
          {t('reconnectingCollapsed')}
        </Typography>
      </Box>
    );
  }

  if (state === 'lost') {
    return (
      <Alert
        role="alert"
        severity="error"
        sx={bannerStyle}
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

  if (state === 'reconnecting') {
    return (
      <Alert
        role="status"
        severity="warning"
        icon={<CircularProgress size={20} />}
        sx={bannerStyle}
        action={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {showRetry && (
              <Button color="inherit" size="small" onClick={onRetry}>
                {t('retryNow')}
              </Button>
            )}
            <IconButton
              size="small"
              color="inherit"
              onClick={() => setCollapsed(true)}
            >
              <CloseOutlined fontSize="small" />
            </IconButton>
          </Box>
        }
      >
        {t('reconnecting')}
      </Alert>
    );
  }

  if (state === 'paused') {
    return (
      <Alert
        role="status"
        severity="info"
        sx={bannerStyle}
      >
        {t('servicePaused')}
      </Alert>
    );
  }

  return (
    <Alert
      severity="success"
      sx={bannerStyle}
      aria-hidden={isHidden}
    />
  );
}
