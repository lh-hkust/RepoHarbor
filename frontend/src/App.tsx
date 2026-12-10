import { useState, useEffect, useCallback, useRef } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { DndContext, DragOverlay, pointerWithin } from '@dnd-kit/core';
import type { DragStartEvent, DragEndEvent } from '@dnd-kit/core';
import { snapCenterToCursor } from '@dnd-kit/modifiers';
import { AnimatePresence } from 'framer-motion';
import { Box, Dialog, DialogTitle, DialogContent, DialogActions, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Typography, IconButton, Snackbar, Alert, Button, useMediaQuery, useTheme, Chip, RadioGroup, Radio, FormControlLabel, Checkbox, FormControl } from '@mui/material';
import { Close } from '@mui/icons-material';
import { useConfig } from './context/ConfigContext';
import { toastError } from './utils/errorMapping';
import { useDragSensors } from './hooks/useDragSensors';
import { NotificationProvider } from './context/NotificationContext';
import { ProgressProvider, useProgress } from './context/ProgressContext';
import { Sidebar } from './components/Sidebar';
import { DockBar, isDockBarVisible } from './components/DockBar';
import { RepositoryView } from './components/RepositoryView';
import { SyncItemManagementView } from './components/SyncItemManagementView';
import { DockCenterView } from './components/DockCenterView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { DashboardView } from './components/DashboardView';
import { StorageStatsView } from './components/StorageStatsView';
import { DockListView } from './components/DockListView';
import { DockIcon } from './components/DockIcon';
import { SetupWizard } from './components/SetupWizard';
import { NotificationPage } from './components/NotificationPage';
import { ToastQueue } from './components/Toast';
import type { ToastItem, ToastType } from './components/Toast';
import { useKeyboardShortcuts } from './hooks';
import { ConnectionBanner } from './components/ConnectionBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useNotifications } from './context/NotificationContext';
import { api, ApiRequestError } from './api';
import { logger } from './utils/logger';
import { formatSize } from './utils/format';

export type ToastFn = (t: { message: string; type: ToastType; action?: { label: string; route?: string } }) => void;

type ActiveDragData = {
  type: 'repo' | 'dock';
  repoId?: string;
  repoName?: string;
  platform?: string;
  dockId?: string;
  dockName?: string;
  dockSize?: number;
} | null;

function ShortcutsHelpDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useConfig();
  const shortcuts: { keys: string; description: string }[] = [
    { keys: 'g d', description: t('appShortcutDashboard') },
    { keys: 'g s', description: t('appShortcutStorage') },
    { keys: 'g r', description: t('appShortcutRepositories') },
    { keys: 'g i', description: t('appShortcutSyncItems') },
    { keys: 'g t', description: t('appShortcutTasks') },
    { keys: 'g c', description: t('appShortcutSettings') },
    { keys: 'g k', description: t('appShortcutDocks') },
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
                    <Typography component="kbd" sx={(theme) => ({ ...theme.typography.fontMono, fontWeight: 600, bgcolor: 'custom.surface2', px: 1, borderRadius: 0.5 })}>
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
  const theme = useTheme();
  const { settings, docks, refresh, t, useDockBar, setUseDockBar, dockBarPromptShown, setDockBarPromptShown } = useConfig();
  const navigate = useNavigate();
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [showWizard, setShowWizard] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const [activeDragItem, setActiveDragItem] = useState<ActiveDragData>(null);
  const [conflictMoveData, setConflictMoveData] = useState<{
    items: Array<{ itemId: string; dockId: string; dockName: string }>;
    sourceDockName?: string;
    sourceDockPath?: string;
    targetDockPath?: string;
    conflictFiles?: string[];
  } | null>(null);
  const [conflictMoveMode, setConflictMoveMode] = useState<'skip' | 'config-only' | 'overwrite'>('skip');
  const [conflictApplyAll, setConflictApplyAll] = useState(false);
  const toastId = useRef(0);
  const isLargeScreen = useMediaQuery(theme.breakpoints.up('lg'));

  // Pointer drags activate after 8px; touch drags after a 250ms long-press
  // (5px tolerance) so taps and scrolling keep working.
  const sensors = useDragSensors();

  useKeyboardShortcuts(navigate);

  const { cleanupAllEventSources } = useProgress();
  useEffect(() => {
    return () => cleanupAllEventSources();
  }, [cleanupAllEventSources]);

  const { connectionState, pollingFailed } = useNotifications();

  const showDockBarPrompt = isLargeScreen && !useDockBar && !dockBarPromptShown && docks.length > 0;

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragItem(event.active.data.current as ActiveDragData);
  }, []);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    setActiveDragItem(null);
    const { active, over } = event;
    if (!over) return;
    const activeData = active.data.current as ActiveDragData;
    const overData = over.data.current as ActiveDragData;
    if (activeData?.type === 'repo' && overData?.type === 'dock' && overData.dockId) {
      const repoId = activeData.repoId!;
      const dockId = overData.dockId!;
      const dockName = docks.find(d => d.id === dockId)?.name ?? dockId;
      try {
        const allItems = await api.listSyncItems({ repo_id: repoId });
        const itemsToMove = allItems.filter(item => item.dock_id !== dockId);
        // IN-01: dragging a repo onto a dock only migrates the repo's sync
        // items from other docks (config-only move). When there is nothing to
        // migrate, report an honest no-op instead of a "moved 0 items"
        // success toast.
        if (itemsToMove.length === 0) {
          window.dispatchEvent(new CustomEvent('repoharbor-toast', {
            detail: { message: t('dragMovedNoneToast').replace('{dockName}', dockName), type: 'info' },
          }));
          return;
        }
        await Promise.all(itemsToMove.map(item => api.moveSyncItem(item.id, dockId, false)));
        await refresh();
        window.dispatchEvent(new CustomEvent('repoharbor-toast', {
          detail: { message: t('movedItemsToast').replace('{count}', String(itemsToMove.length)).replace('{dockName}', dockName), type: 'success' },
        }));
      } catch (err) {
        if (err instanceof ApiRequestError && err.errorCategory === 'conflict') {
          const allItems = await api.listSyncItems({ repo_id: repoId }).catch(() => []);
          const conflictItems = allItems.filter(item => item.dock_id !== dockId);
          if (conflictItems.length > 0) {
            const targetDock = docks.find(d => d.id === dockId);
            const sourceDock = docks.find(d => d.id === conflictItems[0].dock_id);
            setConflictMoveData({
              items: conflictItems.map(item => ({ itemId: item.id, dockId, dockName })),
              sourceDockName: sourceDock?.name,
              sourceDockPath: sourceDock?.root_path,
              targetDockPath: targetDock?.root_path,
              conflictFiles: conflictItems.map(item => item.source_path).filter(Boolean),
            });
            setConflictMoveMode('skip');
            setConflictApplyAll(false);
            return;
          }
        }
        logger.error('dnd: failed to move sync items:', err);
        window.dispatchEvent(new CustomEvent('repoharbor-toast', {
          detail: toastError(t, err, 'moveFailedToast'),
        }));
      }
    }
  }, [docks, refresh, t]);

  const handleConfirmConflictMove = useCallback(async () => {
    if (!conflictMoveData) return;
    const itemsToProcess = conflictApplyAll
      ? conflictMoveData.items
      : [conflictMoveData.items[0]];

    if (conflictMoveMode === 'skip') {
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: {
          message: t('conflictSkipSuccessToast').replace('{count}', String(itemsToProcess.length)),
          type: 'info',
        },
      }));
      if (conflictApplyAll || conflictMoveData.items.length <= 1) {
        setConflictMoveData(null);
      } else {
        setConflictMoveData({
          ...conflictMoveData,
          items: conflictMoveData.items.slice(1),
        });
      }
      return;
    }

    const moveFiles = conflictMoveMode === 'overwrite';

    // ER-09: allSettled never rejects — count real outcomes instead of
    // reporting the request count as success.
    const results = await Promise.allSettled(
      itemsToProcess.map(item => api.moveSyncItem(item.itemId, item.dockId, moveFiles)),
    );
    const succeeded = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - succeeded;
    await refresh();
    if (failed > 0) {
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: {
          message: t('batchCompletedPartial')
            .replace('{success}', String(succeeded))
            .replace('{failed}', String(failed)),
          type: 'warning',
        },
      }));
    } else {
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: {
          message: t('movedItemsToast')
            .replace('{count}', String(succeeded))
            .replace('{dockName}', conflictMoveData.items[0].dockName),
          type: 'success',
        },
      }));
    }
    const firstFailure = results.find(r => r.status === 'rejected');
    if (firstFailure && firstFailure.status === 'rejected') {
      logger.error('dnd: failed to move sync items after conflict:', firstFailure.reason);
    }

    if (conflictApplyAll || conflictMoveData.items.length <= 1) {
      setConflictMoveData(null);
    } else {
      setConflictMoveData({
        ...conflictMoveData,
        items: conflictMoveData.items.slice(1),
      });
    }
  }, [conflictMoveData, conflictMoveMode, conflictApplyAll, refresh, t]);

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
    setToasts(prev => {
      const next = [...prev, { id: toastId.current, message: t.message, type: t.type, action: t.action }];
      if (next.length <= 5) return next;
      const nonError = next.filter(i => i.type !== 'error');
      const errorToasts = next.filter(i => i.type === 'error');
      while (nonError.length + errorToasts.length > 5 && nonError.length > 0) {
        nonError.shift();
      }
      return [...errorToasts, ...nonError];
    });
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts(prev => prev.filter(t => t.id !== id));
  }, []);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const message = detail.i18n ? t(detail.message) : detail.message;
      addToast({ message, type: detail.type, action: detail.action });
    };
    window.addEventListener('repoharbor-toast', handleToast);
    return () => window.removeEventListener('repoharbor-toast', handleToast);
  }, [addToast, t]);

  const shouldShowWizard = !settings?.wizard_completed && docks.length === 0;
  useEffect(() => {
    if (shouldShowWizard && !showWizard) {
      setShowWizard(true);
    }
  }, [shouldShowWizard, showWizard]);

  return (
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={handleDragStart} onDragEnd={handleDragEnd}>
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
        <ConnectionBanner state={connectionState} onRetry={() => window.location.reload()} />
        <Box sx={{ display: 'flex', flex: 1, overflow: 'hidden', minHeight: 0 }}>
        <Sidebar />
        <Box component="main" sx={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden', minHeight: 0, paddingLeft: { xs: 7, md: 0 } }}>
          {pollingFailed && (
            <Alert severity="warning" sx={{ borderRadius: 0 }}>
              {t('pollingFailedBanner')}
            </Alert>
          )}
          <Box sx={{ flex: 1, overflowY: 'auto', minHeight: 0 }}>
            <Routes>
              <Route path="/" element={<RootRedirect />} />
              <Route path="/dashboard" element={<ErrorBoundary routeLevel><DashboardView onToast={addToast} /></ErrorBoundary>} />
              <Route path="/repositories" element={<ErrorBoundary routeLevel><RepositoryView onToast={addToast} /></ErrorBoundary>} />
              <Route path="/sync-items" element={<ErrorBoundary routeLevel><SyncItemManagementView onToast={addToast} /></ErrorBoundary>} />
              <Route path="/docks" element={<ErrorBoundary routeLevel><DockListView /></ErrorBoundary>} />
              <Route path="/docks/:dockId" element={<ErrorBoundary routeLevel><DockCenterView onToast={addToast} /></ErrorBoundary>} />
              <Route path="/tasks" element={<ErrorBoundary routeLevel><TaskHistoryView /></ErrorBoundary>} />
              <Route path="/notifications" element={<ErrorBoundary routeLevel><NotificationPage /></ErrorBoundary>} />
              <Route path="/settings" element={<ErrorBoundary routeLevel><SettingsView onToast={addToast} /></ErrorBoundary>}>
                <Route path=":tab" element={null} />
              </Route>
              <Route path="/storage-stats" element={<ErrorBoundary routeLevel><StorageStatsView onToast={addToast} /></ErrorBoundary>}>
                <Route path=":tab" element={null} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Box>
          <AnimatePresence>
            {isDockBarVisible({ useDockBar, activeDragItem }) && (
              <DockBar docks={docks} t={t} />
            )}
          </AnimatePresence>
        </Box>
        </Box>
        <DragOverlay modifiers={[snapCenterToCursor]} style={{ zIndex: 1400 }}>
          {activeDragItem?.type === 'repo' && (
            <Box sx={(theme) => ({ p: 1.5, borderRadius: 1, bgcolor: 'background.paper', boxShadow: 3, display: 'flex', alignItems: 'center', gap: 1, maxWidth: theme.spacing(37.5) })}>
              <Chip label={activeDragItem.platform} size="small" sx={{ bgcolor: 'action.selected', fontWeight: 500 }} />
              <Typography variant="body2" sx={{ fontWeight: 500 }}>{activeDragItem.repoName}</Typography>
            </Box>
          )}
          {activeDragItem?.type === 'dock' && (
            <Box sx={(theme) => ({ p: 1.5, borderRadius: 1, bgcolor: 'background.paper', boxShadow: 3, display: 'flex', alignItems: 'center', gap: 1, maxWidth: theme.spacing(37.5) })}>
              <DockIcon name={activeDragItem.dockName ?? ''} size={32} allNames={docks.map(d => d.name)} />
              <Box sx={{ display: 'flex', flexDirection: 'column' }}>
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{activeDragItem.dockName}</Typography>
                {activeDragItem.dockSize !== undefined && (
                  <Typography variant="caption" color="text.secondary">{formatSize(activeDragItem.dockSize)}</Typography>
                )}
              </Box>
            </Box>
          )}
        </DragOverlay>
        <Snackbar
          open={showDockBarPrompt}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
          sx={{ bottom: 24 }}
        >
          <Alert
            severity="info"
            action={
              <>
                <Button color="inherit" size="small" onClick={() => { setUseDockBar(true); setDockBarPromptShown(true); }}>
                  {t('tryDockBarAction')}
                </Button>
                <Button color="inherit" size="small" onClick={() => setDockBarPromptShown(true)}>
                  {t('later')}
                </Button>
              </>
            }
          >
            {t('tryDockBarHint')}
          </Alert>
        </Snackbar>
        <ToastQueue items={toasts} onDismiss={dismissToast} />
        {showWizard && shouldShowWizard && (
          <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
        )}
        <Dialog
          open={Boolean(conflictMoveData)}
          onClose={() => setConflictMoveData(null)}
          maxWidth="sm"
          fullWidth
        >
          <DialogTitle>{t('pathConflictMoveTitle')}</DialogTitle>
          <DialogContent>
            <Alert severity="warning" sx={{ mb: 2 }}>
              {t('pathConflictMoveMessage')}
            </Alert>
            {conflictMoveData?.conflictFiles && conflictMoveData.conflictFiles.length > 0 ? (
              <Box sx={{ mb: 2 }}>
                {conflictMoveData.targetDockPath && (
                  <Typography variant="body2" sx={{ mb: 1 }}>
                    <strong>{t('conflictTargetPath')}:</strong> {conflictMoveData.targetDockPath}
                  </Typography>
                )}
                <TableContainer>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>{t('conflictFilePath')}</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {conflictMoveData.conflictFiles.map((file) => (
                        <TableRow key={file}>
                          <TableCell>{file}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Box>
            ) : (
              <Box sx={{ mb: 2 }}>
                {conflictMoveData?.sourceDockName && (
                  <Typography variant="body2" color="text.secondary">
                    {t('conflictSourceDock')}: {conflictMoveData.sourceDockName}
                    {conflictMoveData.sourceDockPath ? ` (${conflictMoveData.sourceDockPath})` : ''}
                  </Typography>
                )}
                <Typography variant="body2" color="text.secondary">
                  {t('conflictTargetDock')}: {conflictMoveData?.items[0]?.dockName ?? ''}
                  {conflictMoveData?.targetDockPath ? ` (${conflictMoveData.targetDockPath})` : ''}
                </Typography>
              </Box>
            )}
            <FormControl component="fieldset">
              <RadioGroup
                value={conflictMoveMode}
                onChange={(e) => setConflictMoveMode(e.target.value as 'skip' | 'config-only' | 'overwrite')}
              >
                <FormControlLabel
                  value="skip"
                  control={<Radio size="small" />}
                  label={t('conflictSkipFiles')}
                />
                <FormControlLabel
                  value="config-only"
                  control={<Radio size="small" />}
                  label={t('conflictMoveConfigOnly')}
                />
                <FormControlLabel
                  value="overwrite"
                  control={<Radio size="small" />}
                  label={t('conflictOverwriteFiles')}
                />
              </RadioGroup>
            </FormControl>
            {conflictMoveMode === 'overwrite' && (
              <Alert severity="error" sx={{ mt: 1, fontSize: '0.75rem' }}>
                {t('conflictOverwriteWarning')}
              </Alert>
            )}
            {conflictMoveData && conflictMoveData.items.length > 1 && (
              <FormControlLabel
                sx={{ mt: 1, display: 'flex' }}
                control={
                  <Checkbox
                    size="small"
                    checked={conflictApplyAll}
                    onChange={(e) => setConflictApplyAll(e.target.checked)}
                  />
                }
                label={t('conflictApplyToAll')}
              />
            )}
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConflictMoveData(null)}>{t('conflictMoveCancel')}</Button>
            <Button variant="contained" onClick={handleConfirmConflictMove}>{t('conflictMoveConfirm')}</Button>
          </DialogActions>
        </Dialog>
        <ShortcutsHelpDialog open={showShortcutsHelp} onClose={() => setShowShortcutsHelp(false)} />
      </Box>
    </DndContext>
  );
}

function RootRedirect() {
  const { settings, docks } = useConfig();
  if (!settings && docks.length === 0) {
    return <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%' }} />;
  }
  const landing = settings?.default_landing_page || 'dashboard';
  const validPages = ['dashboard', 'repositories', 'sync-items', 'tasks', 'settings', 'docks'];
  const target = validPages.includes(landing) ? landing : 'dashboard';
  return <Navigate to={`/${target}`} replace />;
}

export default function App() {
  return <ProgressProvider><NotificationProvider><AppInner /></NotificationProvider></ProgressProvider>;
}
