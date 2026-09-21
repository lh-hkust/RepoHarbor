import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AppThemeProvider } from './components/AppThemeProvider';
import { EmotionCacheProvider } from './context/EmotionCacheProvider';
import { ErrorBoundary } from './components/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <EmotionCacheProvider>
      <AppThemeProvider>
        <ErrorBoundary>
          <HashRouter>
            <App />
          </HashRouter>
        </ErrorBoundary>
      </AppThemeProvider>
    </EmotionCacheProvider>
  </React.StrictMode>
);
