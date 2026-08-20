import { useState } from 'react';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { RepositoryView } from './components/RepositoryView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { Toast } from './components/Toast';
import './styles/theme.css';

function AppInner() {
  const { view } = useConfig();
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-content">
        {view === 'repositories' && <RepositoryView onToast={setToast} />}
        {view === 'tasks' && <TaskHistoryView />}
        {view === 'settings' && <SettingsView onToast={setToast} />}
      </main>
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
