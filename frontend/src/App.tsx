import { useState } from 'react';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { RepositoryView } from './components/RepositoryView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { StorageStatsView } from './components/StorageStatsView';
import { SetupWizard } from './components/SetupWizard';
import { Toast } from './components/Toast';
import './styles/theme.css';

function AppInner() {
  const { view, settings, docks, refresh } = useConfig();
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [showWizard, setShowWizard] = useState(false);

  const shouldShowWizard = !settings?.wizard_completed && docks.length === 0;
  if (shouldShowWizard && !showWizard) {
    setShowWizard(true);
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <main className="main-content">
        {view === 'repositories' && <RepositoryView onToast={setToast} />}
        {view === 'tasks' && <TaskHistoryView />}
        {view === 'settings' && <SettingsView onToast={setToast} />}
        {view === 'storage-stats' && <StorageStatsView />}
      </main>
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
      {showWizard && shouldShowWizard && (
        <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
      )}
    </div>
  );
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
