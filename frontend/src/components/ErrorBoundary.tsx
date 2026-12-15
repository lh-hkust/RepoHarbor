import React, { useState, useCallback, useEffect, useRef, useContext } from 'react';
import { Box, Typography, Button, Collapse, Container } from '@mui/material';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import { useInRouterContext, useLocation } from 'react-router-dom';
import { ConfigContext } from '../context/ConfigContext';
import { getTranslator } from '../i18n';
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

/**
 * The route "Go Home" navigates to: the root route, whose RootRedirect picks
 * the landing page from the default_landing_page setting.
 */
const ROOT_HASH = '#/';

// Used when no ConfigProvider is mounted, as at the root boundary: English
// is the app's fallback language, the same chain getTranslator falls back on.
const fallbackT = getTranslator('en');

/**
 * Resets the boundary once the route changes, so a crashed view can be left
 * through the sidebar. It reads router state, so the fallback only mounts it
 * inside a <Router>.
 */
function RouteChangeReset({ onReset }: { onReset: () => void }) {
  const { pathname } = useLocation();
  const prevPathRef = useRef(pathname);
  useEffect(() => {
    if (prevPathRef.current !== pathname) {
      prevPathRef.current = pathname;
      onReset();
    }
  }, [pathname, onReset]);
  return null;
}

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

  handleRetry = () => {
    this.setState(prev => ({ hasError: false, error: null, retryCount: prev.retryCount + 1 }));
  };

  resetError = () => {
    this.setState({ hasError: false, error: null, retryCount: 0 });
  };

  render() {
    if (this.state.hasError) {
      return (
        <ErrorFallback
          error={this.state.error}
          routeLevel={this.props.routeLevel}
          onRetry={this.props.onRetry}
          retryCount={this.state.retryCount}
          onResetError={this.resetError}
          onInternalRetry={this.handleRetry}
        />
      );
    }
    return this.props.children;
  }
}

function ErrorFallback({
  error,
  routeLevel,
  onRetry,
  retryCount,
  onResetError,
  onInternalRetry,
}: {
  error: Error | null;
  routeLevel?: boolean;
  onRetry?: () => void;
  retryCount: number;
  onResetError: () => void;
  onInternalRetry: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  // The root boundary in main.tsx wraps the providers and the router, so when
  // it catches an error neither context exists. Both are optional here: a
  // fallback that throws leaves a blank page.
  const inRouter = useInRouterContext();
  const config = useContext(ConfigContext);
  const t = config?.t ?? fallbackT;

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
    // The hash without its query and fragment parts, e.g. `#/repositories?x=1`;
    // an empty hash is the root route as well.
    const currentRoute = window.location.hash.slice(1).split(/[?#]/)[0];
    const alreadyHome = currentRoute === '' || currentRoute === '/';
    if (!alreadyHome) {
      // HashRouter follows hash changes, so a route-level boundary navigates
      // without a router hook.
      window.location.hash = ROOT_HASH;
    }
    // The router only reacts to an actual hash change: when the root route is
    // already current, or no router is mounted (the root boundary), the
    // boundary itself has to re-render the app on the root route.
    if (alreadyHome || !inRouter) {
      onResetError();
    }
  }, [inRouter, onResetError]);

  const maxedOut = retryCount >= MAX_RETRIES;

  const handleRetry = useCallback(() => {
    if (onRetry) {
      onRetry();
    } else {
      onInternalRetry();
    }
  }, [onRetry, onInternalRetry]);

  const stackTrace = import.meta.env.DEV ? (error?.stack ? '\n\n' + error.stack : '') : '';

  const content = (
    <>
      {inRouter && <RouteChangeReset onReset={onResetError} />}
      <ErrorOutlineIcon sx={{ fontSize: 64, color: 'error.main' }} />
      <Typography variant="h5">{t('errorBoundaryTitle')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ textAlign: 'center' }}>
        {t('errorBoundaryDescription')}
      </Typography>
      <Box sx={{ display: 'flex', gap: 2, mt: 1 }}>
        <Button variant="outlined" onClick={handleGoHome}>
          {t('errorBoundaryGoHome')}
        </Button>
        <Button variant="contained" onClick={handleRetry} disabled={maxedOut}>
          {maxedOut
            ? t('errorBoundaryMaxRetries')
            : t('errorBoundaryRetryWithCount').replace('{n}', String(retryCount + 1)).replace('{max}', String(MAX_RETRIES))}
        </Button>
      </Box>
      <Box sx={{ mt: 2, width: '100%', maxWidth: 600 }}>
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
    </>
  );

  if (routeLevel) {
    return (
      <Box sx={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '50vh',
        py: 4,
        gap: 2,
      }}>
        {content}
      </Box>
    );
  }

  return (
    <Container maxWidth="sm">
      <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', py: 8, gap: 2 }}>
        {content}
      </Box>
    </Container>
  );
}

export function ErrorBoundary({ children, routeLevel, onRetry }: { children: React.ReactNode; routeLevel?: boolean; onRetry?: () => void }) {
  return <ErrorBoundaryInner routeLevel={routeLevel} onRetry={onRetry}>{children}</ErrorBoundaryInner>;
}
