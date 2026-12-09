import { NavLink, useNavigate } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import { api } from '../api';
import {
  Drawer, List, ListItem, ListItemButton, ListItemIcon, ListItemText,
  IconButton, Tooltip, Box, Typography, Badge, Switch,
  Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions, Button,
  Menu, MenuItem, Divider, Snackbar, Alert, useMediaQuery, useTheme, ListSubheader,
} from '@mui/material';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import SyncAltOutlined from '@mui/icons-material/SyncAltOutlined';
import DockOutlined from '@mui/icons-material/DockOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import NotificationsOutlined from '@mui/icons-material/NotificationsOutlined';
import KeyboardOutlined from '@mui/icons-material/KeyboardOutlined';
import MenuIcon from '@mui/icons-material/Menu';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import { useState, useEffect, useRef, Fragment } from 'react';
import { useNotifications } from '../context/NotificationContext';
import { NotificationDrawer } from './NotificationDrawer';
import { DockList } from './DockList';
import { logger } from '../utils/logger';

const DRAWER_WIDTH = 240;
const COLLAPSED_WIDTH = 64;

export function Sidebar({ hideDockList = false }: { hideDockList?: boolean } = {}) {
  const theme = useTheme();
  const navigate = useNavigate();
  const { t, lang, setLang, docks, repositories, refresh, schedulerStatus, refreshScheduler } = useConfig();
  const { toggleColorMode, colorMode } = useColorMode();
  const { unreadCount } = useNotifications();
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState(() => {
    try {
      return localStorage.getItem('repoharbor:sidebar-expanded') === 'true';
    } catch {
      return false;
    }
  });
  const [userCollapsed, setUserCollapsed] = useState(() => {
    try {
      return localStorage.getItem('repoharbor:sidebar-collapsed') === 'true';
    } catch {
      return false;
    }
  });

  const [schedulerEnabled, setSchedulerEnabled] = useState(schedulerStatus?.enabled ?? false);
  const [confirmDisableOpen, setConfirmDisableOpen] = useState(false);
  const [runningTaskCount, setRunningTaskCount] = useState(0);
  const [runningTaskBadge, setRunningTaskBadge] = useState(0);
  const [contextMenu, setContextMenu] = useState<{ dockId: string; x: number; y: number } | null>(null);
  const [deleteDockId, setDeleteDockId] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<{ open: boolean; message: string; undoData: { id: string; prevDockId: string }[] | null }>({
    open: false, message: '', undoData: null,
  });
  const [schedulerErrorToast, setSchedulerErrorToast] = useState<{ open: boolean; attemptedChecked: boolean }>({
    open: false, attemptedChecked: false,
  });
  const undoDataRef = useRef<{ id: string; prevDockId: string }[] | null>(null);

  useEffect(() => {
    if (schedulerStatus) setSchedulerEnabled(schedulerStatus.enabled);
  }, [schedulerStatus]);

  useEffect(() => {
    try {
      localStorage.setItem('repoharbor:sidebar-expanded', String(expanded));
    } catch {
      // ignore localStorage errors
    }
  }, [expanded]);

  useEffect(() => {
    let cancelled = false;
    const fetchBadgeData = async () => {
      try {
        const resp = await api.listTasksFiltered({ status: 'running' });
        if (!cancelled) setRunningTaskBadge(resp.total);
      } catch (err) {
        logger.error('sidebar: failed to fetch running task count:', err);
      }
    };
    fetchBadgeData();
    const interval = setInterval(fetchBadgeData, 30000);
    return () => { cancelled = true; clearInterval(interval); };
  }, []);

  const isSmallScreen = useMediaQuery(theme.breakpoints.down('md'));
  const isMediumScreen = useMediaQuery(theme.breakpoints.down('lg'));
  const isMediumOnly = isMediumScreen && !isSmallScreen;
  const isCollapsed = isMediumOnly ? !expanded : userCollapsed;

  const handleToggleCollapse = () => {
    const next = !userCollapsed;
    setUserCollapsed(next);
    try {
      localStorage.setItem('repoharbor:sidebar-collapsed', String(next));
    } catch {
      // ignore localStorage errors
    }
  };

  const handleToggleScheduler = async (_e: React.ChangeEvent<HTMLInputElement>, checked: boolean) => {
    if (!schedulerStatus) return;
    if (!checked) {
      try {
        const resp = await api.listTasksFiltered({ status: 'running' });
        if (resp.total > 0) {
          setRunningTaskCount(resp.total);
          setConfirmDisableOpen(true);
          return;
        }
      } catch (err) {
        logger.error('sidebar: failed to check running tasks:', err);
      }
    }
    setSchedulerEnabled(checked);
    try {
      await api.toggleScheduler(checked);
      await refreshScheduler();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: checked ? t('schedulerEnabledToast') : t('schedulerDisabledToast'), type: 'success' },
      }));
    } catch (err) {
      setSchedulerEnabled(!checked);
      logger.error('sidebar: failed to toggle scheduler:', err);
      setSchedulerErrorToast({ open: true, attemptedChecked: checked });
    }
  };

  const handleConfirmDisable = async () => {
    setConfirmDisableOpen(false);
    setSchedulerEnabled(false);
    try {
      await api.toggleScheduler(false);
      await refreshScheduler();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('schedulerDisabledToast'), type: 'success' },
      }));
    } catch (err) {
      setSchedulerEnabled(true);
      logger.error('sidebar: failed to disable scheduler:', err);
      setSchedulerErrorToast({ open: true, attemptedChecked: false });
    }
  };

  const handleRetrySchedulerToggle = async () => {
    const { attemptedChecked } = schedulerErrorToast;
    setSchedulerErrorToast({ open: false, attemptedChecked: false });
    await handleToggleScheduler({} as React.ChangeEvent<HTMLInputElement>, attemptedChecked);
  };

  const handleUndoMove = async () => {
    const data = undoDataRef.current;
    if (!data) return;
    setUndoToast(prev => ({ ...prev, open: false }));
    try {
      for (const item of data) {
        await api.moveSyncItem(item.id, item.prevDockId, false);
      }
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('undo'), type: 'success' },
      }));
    } catch (err) {
      logger.error('sidebar: failed to undo move:', err);
    }
    undoDataRef.current = null;
  };

  const handleContextMenu = (e: React.MouseEvent, dockId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenu({ dockId, x: e.clientX, y: e.clientY });
  };

  const handleDeleteDock = async () => {
    if (!deleteDockId) return;
    try {
      await api.deleteDock(deleteDockId);
      await refresh();
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('dockDeleted'), type: 'success' },
      }));
    } catch (err) {
      logger.error('sidebar: failed to delete dock:', err);
      window.dispatchEvent(new CustomEvent('repoharbor-toast', {
        detail: { message: t('deleteFailed'), type: 'error' },
      }));
    }
    setDeleteDockId(null);
  };

  const handleNavClick = () => { if (isSmallScreen) setMobileOpen(false); };

  const drawerWidth = isCollapsed ? COLLAPSED_WIDTH : DRAWER_WIDTH;
  const dirtyRepoCount = repositories.filter(r => r.has_dirty_items).length;

  const navGroups = [
    {
      label: t('sidebarGroupCore'),
      items: [
        { icon: <DashboardOutlined fontSize="small" />, label: t('navDashboard'), to: '/dashboard' },
        { icon: <FolderOutlined fontSize="small" />, label: t('navRepositories'), to: '/repositories', badge: { count: dirtyRepoCount, color: 'warning' as const, tooltip: t('sidebarDirtyBadgeTooltip').replace('{count}', String(dirtyRepoCount)) } },
        { icon: <SyncAltOutlined fontSize="small" />, label: t('navSyncConfigurations'), to: '/sync-items' },
        { icon: <SyncOutlined fontSize="small" />, label: t('navTaskHistory'), to: '/tasks', badge: { count: runningTaskBadge, color: 'info' as const } },
      ],
    },
    {
      label: t('sidebarGroupManagement'),
      items: [
        { icon: <DockOutlined fontSize="small" />, label: t('navDocks'), to: '/docks' },
      ],
    },
    {
      label: t('sidebarGroupAnalysis'),
      items: [
        { icon: <StorageOutlined fontSize="small" />, label: t('navStorageStats'), to: '/storage-stats' },
      ],
    },
    {
      label: t('sidebarGroupSystem'),
      items: [
        { icon: <SettingsOutlined fontSize="small" />, label: t('navSettings'), to: '/settings' },
      ],
    },
  ];

  // VI-12: the running-task badge uses the canonical running=info blue;
  // red badges are reserved for unread notifications (attention) only.
  const renderNavItem = (item: { icon: React.ReactNode; label: string; to: string; badge?: { count: number; color: 'error' | 'warning' | 'info'; tooltip?: string } }) => {
    const showBadge = item.badge && item.badge.count > 0;
    const badgeContent = showBadge ? (item.badge!.count > 99 ? '99+' : item.badge!.count) : 0;
    const iconWithBadge = showBadge ? (
      <Badge badgeContent={badgeContent} color={item.badge!.color} overlap="circular" anchorOrigin={{ vertical: 'top', horizontal: 'right' }}>
        {item.icon}
      </Badge>
    ) : item.icon;
    // UF-10: explain what the warning badge counts; without it the yellow
    // number on the Reposories entry is unattributable.
    const badgeIcon = showBadge && item.badge!.tooltip ? (
      <Tooltip title={item.badge!.tooltip} enterDelay={300}>
        <Box component="span" sx={{ display: 'inline-flex', lineHeight: 0 }}>{iconWithBadge}</Box>
      </Tooltip>
    ) : iconWithBadge;

    return (
      <ListItem disablePadding>
        {isCollapsed ? (
          <Tooltip title={item.label} placement="right" enterDelay={300}>
            <ListItemButton component={NavLink} to={item.to} onClick={handleNavClick} sx={{ pl: 2 }}>
              <ListItemIcon sx={{ minWidth: 32 }}>{badgeIcon}</ListItemIcon>
            </ListItemButton>
          </Tooltip>
        ) : (
          <ListItemButton component={NavLink} to={item.to} onClick={handleNavClick} sx={{ pl: 2 }}>
            <ListItemIcon sx={{ minWidth: 32 }}>{badgeIcon}</ListItemIcon>
            <ListItemText primary={item.label} />
          </ListItemButton>
        )}
      </ListItem>
    );
  };

  const sidebarContent = (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: isCollapsed ? 'center' : 'space-between', px: isCollapsed ? 1 : 2, py: 2 }}>
        {!isCollapsed && (
          <Box sx={{ display: 'flex', flexDirection: 'column' }}>
            <Typography variant="h6" sx={{ letterSpacing: '-0.02em' }}>{t('appName')}</Typography>
            {/* VI-13: secondary, not disabled — the tagline is real text and
                must stay readable in dark mode. */}
            <Typography variant="caption" sx={{ color: 'text.secondary' }}>{t('appTagline')}</Typography>
          </Box>
        )}
        {isMediumOnly && (
          <IconButton onClick={() => setExpanded(!expanded)} size="small" aria-label={t('ariaToggleSidebar')}>
            {expanded ? <ChevronLeft /> : <ChevronRight />}
          </IconButton>
        )}
      </Box>

      <List sx={{ flex: 1, px: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
        {navGroups.map((group, groupIdx) => (
          <Fragment key={group.label}>
            {groupIdx > 0 && <Divider sx={{ my: 0.5 }} />}
            {/* VI-13: group labels are text, not disabled chrome. */}
            {!isCollapsed && (
              <ListSubheader sx={{ bgcolor: 'transparent', lineHeight: '28px', fontSize: '0.6875rem', fontWeight: 500, color: 'text.secondary', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                {group.label}
              </ListSubheader>
            )}
            {group.items.map(renderNavItem)}
          </Fragment>
        ))}

        {!hideDockList && (
          <DockList
            docks={docks}
            isCollapsed={isCollapsed}
            onNavigate={handleNavClick}
            onContextMenu={handleContextMenu}
            onKebabClick={handleContextMenu}
            t={t}
            navigate={navigate}
            onRefresh={refresh}
          />
        )}
      </List>

      <Box sx={{ px: 1, py: 1, mt: 'auto', borderTop: 1, borderColor: 'custom.borderSubtle' }}>
        <ListItem disablePadding sx={{ pl: 2 }}>
          <Tooltip title={t('schedulerToggleTooltip')}>
            <Box
              sx={{
                display: 'flex',
                flexDirection: 'row',
                alignItems: 'center',
                gap: 1,
                py: 0.5,
                width: '100%',
                opacity: schedulerStatus ? 1 : 0.5,
              }}
            >
              <Switch
                size="small"
                checked={schedulerEnabled}
                onChange={(e) => schedulerStatus && handleToggleScheduler(e, e.target.checked)}
                disabled={!schedulerStatus}
              />
              {!isCollapsed && (
                <Typography variant="caption">
                  {t('schedulerStatus')}
                </Typography>
              )}
            </Box>
          </Tooltip>
        </ListItem>
        <Box sx={{ display: 'flex', flexDirection: isCollapsed ? 'column' : 'row', gap: 1, mt: 1, px: 0.5, alignItems: 'center' }}>
          <IconButton size="small" onClick={() => setNotifOpen(true)}>
            <Tooltip title={t('notifications')}>
              <Badge badgeContent={unreadCount > 0 ? unreadCount : 0} color="error" overlap="rectangular">
                <NotificationsOutlined fontSize="small" />
              </Badge>
            </Tooltip>
          </IconButton>
          <IconButton size="small" onClick={() => window.dispatchEvent(new Event('toggle-shortcuts-help'))}>
            <Tooltip title={t('appShortcutHelp')}>
              <KeyboardOutlined fontSize="small" />
            </Tooltip>
          </IconButton>
          <IconButton size="small" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>
            <Tooltip title={lang === 'en' ? t('switchToChinese') : t('switchToEnglish')}>
              <Typography variant="caption">{lang === 'en' ? '中' : 'EN'}</Typography>
            </Tooltip>
          </IconButton>
          <IconButton size="small" onClick={toggleColorMode}>
            <Tooltip title={t('theme')}>
              {colorMode === 'dark' ? <LightModeOutlined fontSize="small" /> : <DarkModeOutlined fontSize="small" />}
            </Tooltip>
          </IconButton>
        </Box>
        {!isMediumScreen && (
          <Box sx={{ display: 'flex', justifyContent: isCollapsed ? 'center' : 'flex-end', px: 1, pb: 1 }}>
            <Tooltip title={userCollapsed ? t('expandSidebar') : t('collapseSidebar')} placement={isCollapsed ? 'right' : 'top'}>
              <IconButton size="small" onClick={handleToggleCollapse}>
                {userCollapsed ? <ChevronRight /> : <ChevronLeft />}
              </IconButton>
            </Tooltip>
          </Box>
        )}
      </Box>

      {/* §2 A7: Confirm disable scheduler dialog */}
      <Dialog open={confirmDisableOpen} onClose={() => setConfirmDisableOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('confirmDisableScheduler')}</DialogTitle>
        <DialogContent>
          <DialogContentText>
            {t('confirmDisableSchedulerMsg').replace('{count}', String(runningTaskCount))}
          </DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setConfirmDisableOpen(false); }}>{t('cancel')}</Button>
          {/* VI-11: destructive confirm buttons are error contained app-wide
              (matches DashboardView's disable-scheduler confirm). */}
          <Button onClick={handleConfirmDisable} color="error" variant="contained">{t('confirm')}</Button>
        </DialogActions>
      </Dialog>

      {/* §6 A33: Context menu */}
      <Menu
        open={!!contextMenu}
        onClose={() => setContextMenu(null)}
        anchorReference="anchorPosition"
        anchorPosition={contextMenu ? { top: contextMenu.y, left: contextMenu.x } : undefined}
      >
        <MenuItem onClick={() => { if (contextMenu) navigate(`/docks/${contextMenu.dockId}`); setContextMenu(null); }}>
          <ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>
          <ListItemText>{t('editDock')}</ListItemText>
        </MenuItem>
        <MenuItem onClick={() => { if (contextMenu) setDeleteDockId(contextMenu.dockId); setContextMenu(null); }}>
          <ListItemIcon><DeleteOutlined fontSize="small" /></ListItemIcon>
          <ListItemText>{t('deleteDock')}</ListItemText>
        </MenuItem>
        <Divider />
        <MenuItem onClick={() => { if (contextMenu) { handleToggleScheduler({} as React.ChangeEvent<HTMLInputElement>, !schedulerEnabled); } setContextMenu(null); }}>
          <ListItemIcon><SyncOutlined fontSize="small" /></ListItemIcon>
          <ListItemText>{t('toggleSchedulerMenu')}</ListItemText>
        </MenuItem>
      </Menu>

      {/* Delete dock confirm */}
      <Dialog open={!!deleteDockId} onClose={() => setDeleteDockId(null)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('deleteDock')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('dockDeleteConfirmMessage')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDockId(null)}>{t('cancel')}</Button>
          <Button onClick={handleDeleteDock} color="error" variant="contained">{t('delete')}</Button>
        </DialogActions>
      </Dialog>

      {/* §3 A11: Undo toast */}
      <Snackbar
        open={undoToast.open}
        autoHideDuration={6000}
        onClose={() => setUndoToast(prev => ({ ...prev, open: false }))}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity="success"
          onClose={() => setUndoToast(prev => ({ ...prev, open: false }))}
          action={
            <Button color="inherit" size="small" onClick={handleUndoMove}>
              {t('undo')}
            </Button>
          }
        >
          {undoToast.message}
        </Alert>
      </Snackbar>

      {/* Scheduler error toast with retry */}
      <Snackbar
        open={schedulerErrorToast.open}
        autoHideDuration={6000}
        onClose={() => setSchedulerErrorToast({ open: false, attemptedChecked: false })}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}
      >
        <Alert
          severity="error"
          onClose={() => setSchedulerErrorToast({ open: false, attemptedChecked: false })}
          action={
            <Button color="inherit" size="small" onClick={handleRetrySchedulerToggle}>
              {t('retry')}
            </Button>
          }
        >
          {t('schedulerToggleFailed')}
        </Alert>
      </Snackbar>
    </>
  );

  if (isSmallScreen) {
    return (
      <>
        <IconButton
          onClick={() => setMobileOpen(true)}
          sx={{ position: 'sticky', top: 8, left: 8, zIndex: theme.zIndex.drawer + 1, bgcolor: 'background.paper' }}
          aria-label={t('ariaOpenMenu')}
        >
          <MenuIcon />
        </IconButton>
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{ '& .MuiDrawer-paper': { width: DRAWER_WIDTH, boxSizing: 'border-box', display: 'flex', flexDirection: 'column' } }}
        >
          {sidebarContent}
        </Drawer>
        <NotificationDrawer open={notifOpen} onClose={() => setNotifOpen(false)} />
      </>
    );
  }

  return (
    <>
      <Drawer
        variant="permanent"
        sx={{
          width: drawerWidth,
          flexShrink: 0,
          '& .MuiDrawer-paper': {
            width: drawerWidth,
            boxSizing: 'border-box',
            display: 'flex',
            flexDirection: 'column',
          },
        }}
      >
        {sidebarContent}
      </Drawer>
      <NotificationDrawer open={notifOpen} onClose={() => setNotifOpen(false)} />
    </>
  );
}
