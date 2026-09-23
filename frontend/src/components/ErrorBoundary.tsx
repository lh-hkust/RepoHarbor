import React, { useState, useCallback, useEffect, useRef } from 'react';
import { Box, Typography, Button, Alert, Collapse, Container } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useNavigate, useLocation } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { logger } from '../utils/logger';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  routeLevel?: boolean;
  onRetry?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  retryCount: number;
}

const MAX_RETRIES = 3;

class ErrorBoundaryInner extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, retryCount: 0 };
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error('error boundary: caught render error:', error, errorInfo);
  }

  resetError = () => {
    this.setState({ hasError: false, error: null });
  };

  render() {
    if (this.state.hasError) {
      return <ErrorFallback error={this.state.error} routeLevel={this.props.routeLevel} onRetry={this.props.onRetry} retryCount={this.state.retryCount} onResetError={this.resetError} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ error, routeLevel, onRetry, retryCount, onResetError }: { error: Error | null; routeLevel?: boolean; onRetry?: () => void; retryCount: number; onResetError: () => void }) {
  const [showDetails, setShowDetails] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useConfig();

  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    if (prevPathRef.current !== location.pathname) {
      prevPathRef.current = location.pathname;
      onResetError();
    }
  }, [location.pathname, onResetError]);

  useEffect(() => {
    const handleUnhandledRejection = (e: PromiseRejectionEvent) => {
      logger.error('error boundary: unhandled promise rejection:', e.reason);
    };
    const handleError = (e: ErrorEvent) => {
      logger.error('error boundary: unhandled error:', e.error ?? e.message);
    };
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    window.addEventListener('error', handleError);
    return () => {
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.removeEventListener('error', handleError);
    };
  }, []);

  const handleGoHome = useCallback(() => {
    try {
      navigate('/');
    } catch {
      window.location.href = '/';
    }
  }, [navigate]);

  const handleRetry = useCallback(() => {
    if (onRetry) {
      onRetry();
    } else {
      if (retryCount >= MAX_RETRIES) {
        window.location.href = window.location.pathname;
        return;
      }
      window.location.reload();
    }
  }, [onRetry, retryCount]);

  const stackTrace = import.meta.env.DEV ? (error?.stack ? '\n\n' + error.stack : '') : '';

  if (routeLevel) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert
          severity="error"
          icon={<ErrorOutlineIcon />}
          action={
            <Box sx={{ display: 'flex', gap: 1 }}>
              <Button size="small" variant="outlined" onClick={handleGoHome}>
                {t('errorBoundaryGoHome')}
              </Button>
              <Button size="small" variant="contained" onClick={handleRetry}>
                {t('errorBoundaryReload')}
              </Button>
            </Box>
          }
        >
          {t('errorBoundaryTitle')}
        </Alert>
        <Box sx={{ mt: 1 }}>
          <Button
            size="small"
            endIcon={<ExpandMoreIcon />}
            onClick={() => setShowDetails(!showDetails)}
          >
            {t('errorBoundaryDetails')}
          </Button>
          <Collapse in={showDetails}>
            <Box sx={{ mt: 1, p: 1, bgcolor: 'background.paper', borderRadius: 1, overflow: 'auto' }}>
              <Typography variant="caption" component="pre" sx={{ whiteSpace: 'pre-wrap' }}>
                {error?.message}
                {stackTrace}
              </Typography>
            </Box>
          </Collapse>
        </Box>
      </Box>
    );
  }

  return (
    <Container maxWidth="sm">
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', py: 8, gap: 2 }}>
        <ErrorOutlineIcon sx={{ fontSize: 64, color: 'error.main' }} />
        <Typography variant="h5">{t('errorBoundaryTitle')}</Typography>
        <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
          {t('errorBoundaryDescription')}
        </Typography>
        <Box sx={{ display: 'flex', gap: 2, mt: 1 }}>
          <Button variant="outlined" onClick={handleGoHome}>
            {t('errorBoundaryGoHome')}
          </Button>
          <Button variant="contained" onClick={handleRetry}>
            {t('errorBoundaryReload')}
          </Button>
        </Box>
        <Box sx={{ mt: 2, width: '100%' }}>
          <Button
            size="small"
            endIcon={<ExpandMoreIcon />}
            onClick={() => setShowDetails(!showDetails)}
          >
            {t('errorBoundaryDetails')}
          </Button>
          <Collapse in={showDetails}>
            <Box sx={{ mt: 1, p: 1, bgcolor: 'background.paper', borderRadius: 1, overflow: 'auto' }}>
              <Typography variant="caption" component="pre" sx={{ whiteSpace: 'pre-wrap' }}>
                {error?.message}
                {stackTrace}
              </Typography>
            </Box>
          </Collapse>
        </Box>
      </Box>
    </Container>
  );
}

export function ErrorBoundary({ children, routeLevel, onRetry }: { children: React.ReactNode; routeLevel?: boolean; onRetry?: () => void }) {
  return <ErrorBoundaryInner routeLevel={routeLevel} onRetry={onRetry}>{children}</ErrorBoundaryInner>;
}
