import { useState, useEffect } from 'react';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { ViewContainer } from './views/ViewContainer';
import { DockModal } from './components/DockModal';
import { RepositoryModal } from './components/RepositoryModal';
import { SettingsModal } from './components/SettingsModal';
import { Toast } from './components/Toast';
import { api } from './api';
import './styles/theme.css';

function AppInner() {
  const { settings } = useConfig();
  const [showDockModal, setShowDockModal] = useState(false);
  const [showRepoModal, setShowRepoModal] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  useEffect(() => {
    const theme = settings?.theme || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    document.documentElement.setAttribute('data-theme', theme);
  }, [settings?.theme]);

  const toggleTheme = async () => {
    const current = document.documentElement.getAttribute('data-theme');
    const next = current === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    await api.updateSettings({ theme: next });
  };

  return (
    <div className="app">
      <div className="toolbar">
        <div className="toolbar-left">
          <button className="btn btn-primary" onClick={() => setShowDockModal(true)}>+ 渡口</button>
          <button className="btn btn-primary" onClick={() => setShowRepoModal(true)}>+ 仓库</button>
        </div>
        <div className="toolbar-right">
          <button className="btn" onClick={toggleTheme}>Theme</button>
          <button className="btn" onClick={() => setShowSettings(true)}>Settings</button>
        </div>
      </div>
      <ViewContainer onToast={setToast} />
      {showDockModal && <DockModal onClose={() => setShowDockModal(false)} onToast={setToast} />}
      {showRepoModal && <RepositoryModal onClose={() => setShowRepoModal(false)} onToast={setToast} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
