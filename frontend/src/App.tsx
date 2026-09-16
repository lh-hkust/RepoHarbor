import { useState, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Box } from '@mui/material';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { Sidebar } from './components/Sidebar';
import { RepositoryView } from './components/RepositoryView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { StorageStatsView } from './components/StorageStatsView';
import { SetupWizard } from './components/SetupWizard';
import { Toast } from './components/Toast';

function AppInner() {
  const { settings, docks, refresh } = useConfig();
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [showWizard, setShowWizard] = useState(false);

  const shouldShowWizard = !settings?.wizard_completed && docks.length === 0;
  useEffect(() => {
    if (shouldShowWizard && !showWizard) {
      setShowWizard(true);
    }
  }, [shouldShowWizard, showWizard]);

  return (
    <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <Sidebar />
      <Box component="main" sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Box sx={{ flex: 1, overflowY: 'auto' }}>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/dashboard" element={<StorageStatsView />}>
              <Route path=":tab" element={null} />
            </Route>
            <Route path="/repositories" element={<RepositoryView onToast={setToast} />} />
            <Route path="/tasks" element={<TaskHistoryView />} />
            <Route path="/settings" element={<SettingsView onToast={setToast} />}>
              <Route path=":tab" element={null} />
            </Route>
            <Route path="/storage-stats" element={<Navigate to="/dashboard" replace />}>
              <Route path=":tab" element={null} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Box>
      </Box>
      {toast && <Toast {...toast} onDismiss={() => setToast(null)} />}
      {showWizard && shouldShowWizard && (
        <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
      )}
    </Box>
  );
}

function RootRedirect() {
  const { settings, docks } = useConfig();
  if (!settings && docks.length === 0) {
    return <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }} />;
  }
  const landing = settings?.default_landing_page || 'dashboard';
  const validPages = ['dashboard', 'repositories', 'tasks', 'settings'];
  const target = validPages.includes(landing) ? landing : 'dashboard';
  return <Navigate to={`/${target}`} replace />;
}

export default function App() {
  return <ConfigProvider><AppInner /></ConfigProvider>;
}
