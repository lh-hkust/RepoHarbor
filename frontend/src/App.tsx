import { useState, useEffect } from 'react';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { ItemList } from './components/ItemList';
import { DetailPanel } from './components/DetailPanel';
import { AddSourcesModal } from './components/AddSourcesModal';
import { SettingsModal } from './components/SettingsModal';
import { Toast } from './components/Toast';
import { api } from './api';
import './styles/theme.css';

function AppInner() {
  const { settings } = useConfig();
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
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
      <Sidebar onToast={setToast} />
      <div className="main">
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px' }}>
          <button className="btn btn-primary" onClick={() => setShowAdd(true)}>+ Add Sources</button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button className="btn" onClick={toggleTheme}>Toggle Theme</button>
            <button className="btn" onClick={() => setShowSettings(true)}>Settings</button>
          </div>
        </div>
        <ItemList onSelectItem={setSelectedItem} onToast={setToast} />
        <DetailPanel itemId={selectedItem} onToast={setToast} />
      </div>
      {showAdd && <AddSourcesModal onClose={() => setShowAdd(false)} onToast={setToast} />}
      {showSettings && <SettingsModal onClose={() => setShowSettings(false)} />}
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
