import React, { useState, useCallback } from 'react';
import { Box, Typography, Button, Alert, Collapse, Container } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useNavigate } from 'react-router-dom';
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
}

class ErrorBoundaryInner extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo) {
    logger.error('error boundary: caught render error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return <ErrorFallback error={this.state.error} routeLevel={this.props.routeLevel} onRetry={this.props.onRetry} />;
    }
    return this.props.children;
  }
}

function ErrorFallback({ error, routeLevel, onRetry }: { error: Error | null; routeLevel?: boolean; onRetry?: () => void }) {
  const [showDetails, setShowDetails] = useState(false);
  const navigate = useNavigate();
  const { t } = useConfig();

  const handleGoHome = useCallback(() => {
    navigate('/');
  }, [navigate]);

  const handleRetry = useCallback(() => {
    if (onRetry) {
      onRetry();
    } else {
      window.location.reload();
    }
  }, [onRetry]);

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
                {error?.stack ? '\n\n' + error.stack : ''}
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
                {error?.stack ? '\n\n' + error.stack : ''}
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
