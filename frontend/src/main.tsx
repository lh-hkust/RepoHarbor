import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AppThemeProvider } from './components/AppThemeProvider';
import { ConfigProvider } from './context/ConfigContext';
import { EmotionCacheProvider } from './context/EmotionCacheProvider';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <EmotionCacheProvider>
      <ConfigProvider>
        <AppThemeProvider>
          <HashRouter>
            <App />
          </HashRouter>
        </AppThemeProvider>
      </ConfigProvider>
    </EmotionCacheProvider>
  </React.StrictMode>
);
