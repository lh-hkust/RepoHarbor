import { useState, useEffect, useCallback, useMemo } from 'react';
import type { ReactNode } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { DndContext, DragOverlay, pointerWithin } from '@dnd-kit/core';
import type { DragCancelEvent, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { snapCenterToCursor } from '@dnd-kit/modifiers';
import { AnimatePresence } from 'framer-motion';
import { Box, Dialog, DialogTitle, DialogContent, DialogActions, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Typography, IconButton, Snackbar, Alert, Button, useMediaQuery, useTheme, Chip, RadioGroup, Radio, FormControlLabel, Checkbox, FormControl } from '@mui/material';
import { Close } from '@mui/icons-material';
import { useConfig } from './context/ConfigContext';
import { useDragSensors } from './hooks/useDragSensors';
import { useDragSession } from './hooks/useDockDrop';
import { collectionDragCancel, collectionDragEnd, collectionDragStart } from './hooks/useCollectionMembership';
import { NotificationProvider } from './context/NotificationContext';
import { ProgressProvider, useProgress } from './context/ProgressContext';
import { GuidedTourProvider } from './tours/GuidedTourProvider';
import { Sidebar } from './components/Sidebar';
import { DockBar, isDockBarVisible } from './components/DockBar';
import { RepositoryView } from './components/RepositoryView';
import { SyncItemManagementView } from './components/SyncItemManagementView';
import { DockCenterView } from './components/DockCenterView';
import { CollectionsCenterView } from './components/CollectionsCenterView';
import { TaskHistoryView } from './components/TaskHistoryView';
import { SettingsView } from './components/SettingsView';
import { DashboardView } from './components/DashboardView';
import { StorageStatsView } from './components/StorageStatsView';
import { DockListView } from './components/DockListView';
import { DockIcon } from './components/DockIcon';
import { SetupWizard } from './components/SetupWizard';
import { NotificationPage } from './components/NotificationPage';
import { ToastQueue } from './components/Toast';
import type { ToastType } from './components/Toast';
import { useToastQueue } from './hooks/useToastQueue';
import { useKeyboardShortcuts } from './hooks';
import { ConnectionBanner } from './components/ConnectionBanner';
import { StartupErrorBanner } from './components/StartupErrorBanner';
import { UnreadFailureBanner } from './components/UnreadFailureBanner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useNotifications } from './context/NotificationContext';
import { formatSize } from './utils/format';
import { normalizeItemType } from './domain';
import type { SyncItem } from './domain';
import { createSyncItemLookup, getSyncItemBranchDisplayValue } from './utils/syncItemFilter';

export type ToastFn = (t: { message: string; type: ToastType; action?: { label: string; route?: string }; retryAfter?: number; group?: string }) => void;

/** Data of the item being dragged; `null` when no drag is in progress. */
type ActiveDragData = {
  type: 'repo' | 'dock';
  repoId?: string;
  repoName?: string;
  platform?: string;
  /** CT4: every checked row when the drag started from a checked row (§5.2). */
  repoIds?: string[];
  dockId?: string;
  dockName?: string;
  dockSize?: number;
};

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

/**
 * T13: a repository dropped onto a dock wants to migrate sync items that
 * carry local files. Before any request is sent, this dialog previews the
 * items and asks for the move mode the row's move menu already offers.
 * Closing it any way — the buttons, Escape or the backdrop — cancels the
 * migration without a request, the same closing semantics the conflict
 * dialog uses for its follow-up in this same drop flow.
 */
export function DropModeDialog({
  open,
  items,
  dockName,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  items: SyncItem[];
  dockName: string;
  onConfirm: (mode: 'item-only' | 'with-files') => void;
  onCancel: () => void;
}) {
  const { t, repositories } = useConfig();
  // Every drop starts from the menu's default: move the item only.
  const [mode, setMode] = useState<'item-only' | 'with-files'>('item-only');
  useEffect(() => {
    if (open) setMode('item-only');
  }, [open]);
  const itemLookup = useMemo(() => createSyncItemLookup(repositories, []), [repositories]);

  return (
    <Dialog open={open} onClose={onCancel} maxWidth="sm" fullWidth>
      <DialogTitle>{t('dropModeDialogTitle')}</DialogTitle>
      <DialogContent>
        <Alert severity="info" sx={{ mb: 2 }}>
          {t('dropModeDialogHint').replace('{count}', String(items.length)).replace('{dockName}', dockName)}
        </Alert>
        <TableContainer sx={{ mb: 2 }}>
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell>{t('repo')}</TableCell>
                <TableCell>{t('type')}</TableCell>
                <TableCell>{t('branch')}</TableCell>
                <TableCell>{t('localPathOverride')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {items.map(item => (
                <TableRow key={item.id}>
                  <TableCell>{itemLookup.getRepoFullName(item.repo_id) ?? item.repo_id}</TableCell>
                  <TableCell>{t(normalizeItemType(item.item_type) === 'source' ? 'source' : 'releases')}</TableCell>
                  <TableCell>{getSyncItemBranchDisplayValue(item) || '—'}</TableCell>
                  <TableCell>{item.source_path || '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        {/* The same two-mode radio the row's move menu uses. */}
        <FormControl component="fieldset">
          <RadioGroup
            value={mode}
            onChange={(e) => setMode(e.target.value as 'item-only' | 'with-files')}
          >
            <FormControlLabel value="item-only" control={<Radio size="small" />} label={t('moveItemOnly')} />
            <Typography variant="caption" color="text.secondary" sx={{ ml: 3, mb: 0.5 }}>{t('moveItemOnlyHint')}</Typography>
            <FormControlLabel value="with-files" control={<Radio size="small" />} label={t('moveWithFiles')} />
            <Typography variant="caption" color="text.secondary" sx={{ ml: 3 }}>{t('moveWithFilesHint')}</Typography>
          </RadioGroup>
        </FormControl>
      </DialogContent>
      <DialogActions>
        <Button onClick={onCancel}>{t('cancel')}</Button>
        <Button variant="contained" onClick={() => onConfirm(mode)}>{t('confirm')}</Button>
      </DialogActions>
    </Dialog>
  );
}

function AppInner() {
  const theme = useTheme();
  const { settings, docks, refresh, t, useDockBar, setUseDockBar, dockBarPromptShown, setDockBarPromptShown } = useConfig();
  const navigate = useNavigate();
  // T3: the toast queue (state, ids, aggregation and the 5-toast cap) lives
  // in useToastQueue so the short-window merge is hook-testable.
  const { toasts, addToast, dismissToast } = useToastQueue(t);
  const [showWizard, setShowWizard] = useState(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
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

  // UF-28: the pin on the drag-floated bar is the in-place way to make it
  // persistent. The toast confirms the lasting effect and where to undo it.
  const handlePinDockBar = useCallback(() => {
    setUseDockBar(true);
    window.dispatchEvent(new CustomEvent('repoharbor-toast', {
      detail: { message: t('dockBarPinnedToast'), type: 'info' },
    }));
  }, [setUseDockBar, t]);

  // T18: the drag session (item being dragged, the drop lifecycle with its
  // migration request, result toasts, the move-mode choice for drops with
  // local files and the conflict follow-up) lives in useDragSession;
  // `dockDrop` keeps the dock bar on screen until the drop has landed and
  // its result is visible.
  const {
    activeDragItem,
    dockDrop,
    handleDragStart: sessionDragStart,
    handleDragEnd: sessionDragEnd,
    handleDragCancel: sessionDragCancel,
    conflictMoveData,
    conflictMoveMode,
    setConflictMoveMode,
    conflictApplyAll,
    setConflictApplyAll,
    handleConfirmConflictMove,
    handleConflictCancel,
    dropModeData,
    handleConfirmDropMode,
    handleCancelDropMode,
  } = useDragSession<ActiveDragData>({ docks, refresh, t });

  // CT4 (§5.2, R6b): the fleet tree nodes are droppables of this App-level
  // context, so the drag end dispatches by `over.data.type`. A drop on a
  // `collection` node is announced on the window bus — the repositories
  // page's fleet panel performs the membership add (pure metadata, zero
  // moveSyncItem requests) or the tree nest/sort; every other target is
  // delegated to the dock drag session unchanged, so the dock bar keeps
  // its exact current behavior. A fleet tree drag never starts the session
  // at all (no dock bar, no ghost).
  const handleDragStart = useCallback((event: DragStartEvent) => {
    collectionDragStart(event, sessionDragStart);
  }, [sessionDragStart]);
  const handleDragEnd = useCallback((event: DragEndEvent) => {
    collectionDragEnd(event, sessionDragEnd, sessionDragCancel);
  }, [sessionDragEnd, sessionDragCancel]);
  const handleDragCancel = useCallback((event: DragCancelEvent) => {
    collectionDragCancel(event, sessionDragCancel);
  }, [sessionDragCancel]);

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

  // The live countdown suffix for rate-limit toasts (T12); one formatter
  // shared by every toast so the ticks stay in the Toast components.
  const formatRetryIn = useCallback((seconds: number) => t('toastRetryIn').replace('{seconds}', () => String(seconds)), [t]);

  useEffect(() => {
    const handleToast = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      const message = detail.i18n ? t(detail.message) : detail.message;
      addToast({ message, type: detail.type, action: detail.action, retryAfter: detail.retryAfter });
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
    <DndContext sensors={sensors} collisionDetection={pointerWithin} onDragStart={handleDragStart} onDragEnd={handleDragEnd} onDragCancel={handleDragCancel}>
      <Box sx={{ display: 'flex', flexDirection: 'column', height: '100vh', overflow: 'hidden' }}>
        <ConnectionBanner state={connectionState} onRetry={() => window.location.reload()} />
        <StartupErrorBanner />
        <UnreadFailureBanner />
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
              {/* CT5 (§5.1): the fleet center page — inside the App-level
                  DndContext so its fleet tree nodes stay drop targets of the
                  same drag dispatch (R6b), unchanged. */}
              <Route path="/collections" element={<ErrorBoundary routeLevel><CollectionsCenterView onToast={addToast} /></ErrorBoundary>} />
              <Route path="/tasks" element={<ErrorBoundary routeLevel><TaskHistoryView onToast={addToast} /></ErrorBoundary>} />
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
            {isDockBarVisible({ useDockBar, activeDragItem, dockDrop }) && (
              <DockBar docks={docks} t={t} dockDrop={dockDrop} onPin={useDockBar ? undefined : handlePinDockBar} />
            )}
          </AnimatePresence>
        </Box>
        </Box>
        <DragOverlay modifiers={[snapCenterToCursor]} style={{ zIndex: 1400 }}>
          {activeDragItem?.type === 'repo' && (
            <Box sx={(theme) => ({ p: 1.5, borderRadius: 1, bgcolor: 'background.paper', boxShadow: 3, display: 'flex', alignItems: 'center', gap: 1, maxWidth: theme.spacing(37.5) })}>
              <Chip label={activeDragItem.platform} size="small" sx={{ bgcolor: 'action.selected', fontWeight: 500 }} />
              {activeDragItem.repoIds && activeDragItem.repoIds.length > 1 ? (
                // §5.2 multi-select: the ghost reports how many checked
                // repositories the drop will take in.
                <Typography variant="body2" sx={{ fontWeight: 500 }}>
                  {t('collectionDragMultiCount').replace('{count}', String(activeDragItem.repoIds.length))}
                </Typography>
              ) : (
                <Typography variant="body2" sx={{ fontWeight: 500 }}>{activeDragItem.repoName}</Typography>
              )}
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
        <ToastQueue items={toasts} onDismiss={dismissToast} formatRetryIn={formatRetryIn} />
        {showWizard && shouldShowWizard && (
          <SetupWizard onComplete={async () => { setShowWizard(false); await refresh(); }} />
        )}
        <Dialog
          open={Boolean(conflictMoveData)}
          onClose={handleConflictCancel}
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
            <Button onClick={handleConflictCancel}>{t('conflictMoveCancel')}</Button>
            <Button variant="contained" onClick={handleConfirmConflictMove}>{t('conflictMoveConfirm')}</Button>
          </DialogActions>
        </Dialog>
        <DropModeDialog
          open={Boolean(dropModeData)}
          items={dropModeData?.items ?? []}
          dockName={dropModeData?.dockName ?? ''}
          onConfirm={handleConfirmDropMode}
          onCancel={handleCancelDropMode}
        />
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

/**
 * Mounts the guided tours. They wait as long as the setup wizard is due
 * (the condition of `shouldShowWizard` in AppInner): the wizard is a dialog
 * that a tour would float above.
 */
function GuidedTours({ children }: { children: ReactNode }) {
  const { settings, docks } = useConfig();
  const suspend = !settings?.wizard_completed && docks.length === 0;
  return <GuidedTourProvider suspend={suspend}>{children}</GuidedTourProvider>;
}

export default function App() {
  return <ProgressProvider><NotificationProvider><GuidedTours><AppInner /></GuidedTours></NotificationProvider></ProgressProvider>;
}
