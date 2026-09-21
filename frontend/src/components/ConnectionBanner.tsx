import { Alert, Button, Collapse, CircularProgress, IconButton, Box, Typography } from '@mui/material';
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
  const { t } = useConfig();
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
    if (collapsed) {
      return (
        <Box
          sx={{
            position: 'fixed',
            bottom: 0,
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

    return (
      <Collapse in={!collapsed} sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}>
        <Alert
          severity="warning"
          icon={<CircularProgress size={20} />}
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
