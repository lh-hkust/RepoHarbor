import { Alert, Button, Collapse, CircularProgress } from '@mui/material';
import { useState, useEffect } from 'react';
import type { ConnectionState } from '../hooks/useSseReconnect';

interface Props {
  state: ConnectionState;
  onRetry: () => void;
}

export function ConnectionBanner({ state, onRetry }: Props) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (state === 'reconnecting') {
      setCollapsed(false);
      const timer = setTimeout(() => setCollapsed(true), 5000);
      return () => clearTimeout(timer);
    }
  }, [state]);

  if (state === 'connected') return null;

  if (state === 'reconnecting') {
    return (
      <Collapse in={!collapsed} sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}>
        <Alert severity="warning" icon={<CircularProgress size={20} />}>
          正在重新连接...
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
          立即重试
        </Button>
      }
    >
      服务不可用，请检查服务是否运行
    </Alert>
  );
}
