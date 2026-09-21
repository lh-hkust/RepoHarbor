import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AppThemeProvider } from './components/AppThemeProvider';
import { ConfigProvider } from './context/ConfigContext';
import { EmotionCacheProvider } from './context/EmotionCacheProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import { logger } from './utils/logger';

window.addEventListener('error', (e) => {
  logger.error('unhandled error:', e.error);
});
window.addEventListener('unhandledrejection', (e) => {
  logger.error('unhandled rejection:', e.reason);
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <EmotionCacheProvider>
        <ConfigProvider>
          <AppThemeProvider>
            <HashRouter>
              <App />
            </HashRouter>
          </AppThemeProvider>
        </ConfigProvider>
      </EmotionCacheProvider>
    </ErrorBoundary>
  </React.StrictMode>
);
