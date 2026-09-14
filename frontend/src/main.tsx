import React from 'react';
import ReactDOM from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import App from './App';
import { AppThemeProvider } from './components/AppThemeProvider';
import { EmotionCacheProvider } from './context/EmotionCacheProvider';
import './styles/theme.css';
import './styles/mui-bridge.css';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <EmotionCacheProvider>
      <AppThemeProvider>
        <HashRouter>
          <App />
        </HashRouter>
      </AppThemeProvider>
    </EmotionCacheProvider>
  </React.StrictMode>
);
