import { useState, useEffect, useCallback, useRef } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Box, Dialog, DialogTitle, DialogContent, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Typography, IconButton } from '@mui/material';
import { Close } from '@mui/icons-material';
import { ConfigProvider, useConfig } from './context/ConfigContext';
import { NotificationProvider } from './context/NotificationContext';
import { Sidebar } from './components/Sidebar';
import { RepositoryView } from './components/RepositoryView';
import { SyncItemManagementView } from './components/SyncItemManagementView';
import { DockCenterView } from './components/DockCenterView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { DashboardView } from './components/DashboardView';
import { StorageStatsView } from './components/StorageStatsView';
import { SetupWizard } from './components/SetupWizard';
import { ToastQueue, type ToastItem, type ToastType } from './components/Toast';
import { useKeyboardShortcuts } from './hooks';
import { ConnectionBanner } from './components/ConnectionBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useNotifications } from './context/NotificationContext';

export type ToastFn = (t: { message: string; type: ToastType; action?: { label: string; route?: string } }) => void;

function ShortcutsHelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useConfig();
  const shortcuts: { keys: string; description: string }[] = [
    { keys: 'g d', description: t('appShortcutDashboard') },
    { keys: 'g s', description: t('appShortcutStorage') },
    { keys: 'g r', description: t('appShortcutRepositories') },
    { keys: 'g i', description: t('appShortcutSyncItems') },
    { keys: 'g t', description: t('appShortcutTasks') },
    { keys: 'g c', description: t('appShortcutSettings') },
    { keys: '?', description: t('appShortcutHelp') },
    { keys: 'Esc', description: t('appShortcutCloseDialogs') },
  ];
  return (
    <Dialog open={open} onClose={onClose} maxWidth="xs" fullWidth>
      <DialogTitle sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        {t('appKeyboardShortcuts')}
        <IconButton onClick={onClose} size="small"><Close /></IconButton>
      </DialogTitle>
      <DialogContent>
        <TableContainer>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('appShortcut')}</TableCell>
                <TableCell>{t('appShortcutDescription')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {shortcuts.map(row => (
                <TableRow key={row.keys}>
                  <TableCell>
                    <Typography component="kbd" sx={{ fontFamily: 'monospace', fontWeight: 600, bgcolor: 'custom.surface2', px: 1, borderRadius: 0.5 }}>
                      {row.keys}
                    </Typography>
                  </TableCell>
                  <TableCell>{row.description}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      </DialogContent>
    </Dialog>
  );
}

function AppInner() {
  const { settings, docks, refresh } = useConfig();
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [showWizard, setShowWizard] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const toastId = useRef(0);

  useKeyboardShortcuts(navigate);

  const { connectionState } = useNotifications();

  useEffect(() => {
    const toggleHelp = () => setShowShortcutsHelp(prev => !prev);
    const closeDialogs = () => setShowShortcutsHelp(false);
    window.addEventListener('toggle-shortcuts-help', toggleHelp);
    window.addEventListener('close-dialogs', closeDialogs);
    return () => {
      window.removeEventListener('toggle-shortcuts-help', toggleHelp);
      window.removeEventListener('close-dialogs', closeDialogs);
    };
  }, []);

  const addToast = useCallback<ToastFn>((t) => {
    toastId.current += 1;
    setToasts(prev => [...prev, { id: toastId.current, message: t.message, type: t.type, action: t.action }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  const shouldShowWizard = !settings?.wizard_completed && docks.length === 0;
  useEffect(() => {
    if (shouldShowWizard && !showWizard) {
      setShowWizard(true);
    }
  }, [shouldShowWizard, showWizard]);

  return (
    <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      <ConnectionBanner state={connectionState} onRetry={() => window.location.reload()} />
      <Sidebar />
      <Box component="main" sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        <Box sx={{ flex: 1, overflowY: 'auto' }}>
          <Routes>
            <Route path="/" element={<RootRedirect />} />
            <Route path="/dashboard" element={<ErrorBoundary routeLevel><DashboardView onToast={addToast} /></ErrorBoundary>} />
            <Route path="/repositories" element={<ErrorBoundary routeLevel><RepositoryView onToast={addToast} /></ErrorBoundary>} />
            <Route path="/sync-items" element={<ErrorBoundary routeLevel><SyncItemManagementView onToast={addToast} /></ErrorBoundary>} />
            <Route path="/docks/:dockId" element={<ErrorBoundary routeLevel><DockCenterView onToast={addToast} /></ErrorBoundary>} />
            <Route path="/tasks" element={<ErrorBoundary routeLevel><TaskHistoryView /></ErrorBoundary>} />
            <Route path="/settings" element={<ErrorBoundary routeLevel><SettingsView onToast={addToast} /></ErrorBoundary>}>
              <Route path=":tab" element={null} />
            </Route>
            <Route path="/storage-stats" element={<ErrorBoundary routeLevel><StorageStatsView onToast={addToast} /></ErrorBoundary>}>
              <Route path=":tab" element={null} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Box>
      </Box>
      <ToastQueue items={toasts} onDismiss={dismissToast} />
      {showWizard && shouldShowWizard && (
        <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
      )}
      <ShortcutsHelpDialog open={showShortcutsHelp} onClose={() => setShowShortcutsHelp(false)} />
    </Box>
  );
}

function RootRedirect() {
  const { settings, docks } = useConfig();
  if (!settings && docks.length === 0) {
    return <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }} />;
  }
  const landing = settings?.default_landing_page || 'dashboard';
  const validPages = ['dashboard', 'repositories', 'sync-items', 'tasks', 'settings'];
  const target = validPages.includes(landing) ? landing : 'dashboard';
  return <Navigate to={`/${target}`} replace />;
}

export default function App() {
  return <ConfigProvider><NotificationProvider><AppInner /></NotificationProvider></ConfigProvider>;
}
