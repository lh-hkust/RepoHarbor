import { NavLink } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import { api } from '../api';
import { Drawer, List, ListItem, ListItemButton, ListItemIcon, ListItemText, IconButton, Tooltip, Box, Typography, Badge, Collapse, useMediaQuery, useTheme } from '@mui/material';
import DashboardOutlined from '@mui/icons-material/DashboardOutlined';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import FolderOutlined from '@mui/icons-material/FolderOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import SyncAltOutlined from '@mui/icons-material/SyncAltOutlined';
import SettingsOutlined from '@mui/icons-material/SettingsOutlined';
import NotificationsOutlined from '@mui/icons-material/NotificationsOutlined';
import KeyboardOutlined from '@mui/icons-material/KeyboardOutlined';
import Menu from '@mui/icons-material/Menu';
import ChevronLeft from '@mui/icons-material/ChevronLeft';
import ChevronRight from '@mui/icons-material/ChevronRight';
import ExpandLess from '@mui/icons-material/ExpandLess';
import ExpandMore from '@mui/icons-material/ExpandMore';
import LightModeOutlined from '@mui/icons-material/LightModeOutlined';
import DarkModeOutlined from '@mui/icons-material/DarkModeOutlined';
import { useState, useMemo } from 'react';
import type { DockListItem } from '../domain';
import { useNotifications } from '../context/NotificationContext';
import { NotificationDrawer } from './NotificationDrawer';

const DRAWER_WIDTH = 240;
const COLLAPSED_WIDTH = 64;

export function Sidebar() {
  const theme = useTheme();
  const { t, lang, setLang, docks, refresh, schedulerStatus, refreshScheduler } = useConfig();
  const { toggleColorMode, colorMode } = useColorMode();
  const { unreadCount } = useNotifications();
  const [dragOverDockId, setDragOverDockId] = useState<string | null>(null);
  const [dockAreaDragOver, setDockAreaDragOver] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());

  const isSmallScreen = useMediaQuery(theme.breakpoints.down('md'));
  const isMediumScreen = useMediaQuery(theme.breakpoints.down('lg'));
  const isMediumOnly = isMediumScreen && !isSmallScreen;
  const isCollapsed = isMediumOnly && !expanded;

  const groupedDocks = useMemo(() => {
    const map = new Map<string, DockListItem[]>();
    for (const d of docks) {
      const key = d.group_name || '__ungrouped__';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(d);
    }
    return Array.from(map.entries());
  }, [docks]);

  const handleToggleScheduler = async () => {
    if (!schedulerStatus) return;
    try {
      await api.toggleScheduler(!schedulerStatus.enabled);
      await refreshScheduler();
    } catch (err) {
      if (import.meta.env.DEV) console.error('Failed to toggle scheduler:', err);
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
  };

  const handleDragEnter = (dockId: string) => {
    setDragOverDockId(dockId);
  };

  const handleDragLeave = () => {
    setDragOverDockId(null);
  };

  const handleDrop = async (e: React.DragEvent, dockId: string) => {
    e.preventDefault();
    setDragOverDockId(null);
    const repoId = e.dataTransfer.getData('text/repo-id');
    if (!repoId) return;
    try {
      const allItems = await api.listSyncItems({ repo_id: repoId });
      for (const item of allItems) {
        if (item.dock_id !== dockId) {
          await api.moveSyncItem(item.id, dockId, false);
        }
      }
      await refresh();
    } catch (err) {
      if (import.meta.env.DEV) console.error('Failed to move sync items:', err);
    }
  };

  const handleNavClick = () => {
    if (isSmallScreen) setMobileOpen(false);
  };

  const drawerWidth = isCollapsed ? COLLAPSED_WIDTH : DRAWER_WIDTH;

  const navItems = [
    { icon: <DashboardOutlined fontSize="small" />, label: t('navDashboard'), to: '/dashboard' },
    { icon: <StorageOutlined fontSize="small" />, label: t('navStorageStats'), to: '/storage-stats' },
    { icon: <FolderOutlined fontSize="small" />, label: t('navRepositories'), to: '/repositories' },
    { icon: <SyncAltOutlined fontSize="small" />, label: t('navSyncItems'), to: '/sync-items' },
    { icon: <SyncOutlined fontSize="small" />, label: t('navTasks'), to: '/tasks' },
    { icon: <SettingsOutlined fontSize="small" />, label: t('navSettings'), to: '/settings' },
  ];

  const renderNavItem = (item: { icon: React.ReactNode; label: string; to: string }) => (
    <ListItem disablePadding>
      {isCollapsed ? (
        <Tooltip title={item.label} placement="right">
          <ListItemButton component={NavLink} to={item.to} onClick={handleNavClick}>
            <ListItemIcon sx={{ minWidth: 32 }}>{item.icon}</ListItemIcon>
          </ListItemButton>
        </Tooltip>
      ) : (
        <ListItemButton component={NavLink} to={item.to} onClick={handleNavClick}>
          <ListItemIcon sx={{ minWidth: 32 }}>{item.icon}</ListItemIcon>
          <ListItemText primary={item.label} />
        </ListItemButton>
      )}
    </ListItem>
  );

  const sidebarContent = (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: isCollapsed ? 'center' : 'space-between', px: isCollapsed ? 1 : 2, py: 2 }}>
        {!isCollapsed && (
          <Box sx={{ display: 'flex', flexDirection: 'column' }}>
            <Typography variant="h6" sx={{ letterSpacing: '-0.02em' }}>{t('appName')}</Typography>
            <Typography variant="caption" sx={{ color: 'text.disabled' }}>{t('appTagline')}</Typography>
          </Box>
        )}
        {isMediumOnly && (
          <IconButton onClick={() => setExpanded(!expanded)} size="small">
            {expanded ? <ChevronLeft /> : <ChevronRight />}
          </IconButton>
        )}
      </Box>

      <List sx={{ flex: 1, px: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
        {navItems.map(renderNavItem)}

        <Box
          sx={{ mt: 2 }}
          onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setDockAreaDragOver(true); }}
          onDragEnter={(e) => { e.preventDefault(); e.stopPropagation(); setDockAreaDragOver(true); }}
          onDragLeave={(e) => { e.preventDefault(); e.stopPropagation(); setDockAreaDragOver(false); }}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setDockAreaDragOver(false); }}
        >
          {!isCollapsed && <Typography variant="overline" sx={{ color: 'text.disabled', px: 1 }}>{t('docksSection')}</Typography>}
          {docks.length === 0 ? (
            <Box
              sx={{
                mx: 1,
                my: 1,
                p: 1.5,
                borderRadius: 1,
                border: '1px dashed',
                borderColor: dockAreaDragOver ? 'primary.main' : 'divider',
                textAlign: 'center',
                opacity: dockAreaDragOver ? 0.8 : 0.5,
                transition: 'all 0.2s',
              }}
            >
              <Typography variant="caption" color="text.secondary">
                {dockAreaDragOver ? t('dragRepoToDock') : t('noDocksHint')}
              </Typography>
            </Box>
          ) : (
            <List sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              {isCollapsed ? (
                docks.map(d => (
                  <ListItem
                    key={d.id}
                    disablePadding
                    draggable
                    onDragOver={handleDragOver}
                    onDragEnter={() => handleDragEnter(d.id)}
                    onDragLeave={handleDragLeave}
                    onDrop={(e) => handleDrop(e, d.id)}
                    sx={{
                      borderRadius: 1,
                      ...(dragOverDockId === d.id && {
                        bgcolor: 'custom.accentSubtle',
                        color: 'custom.accentText',
                        border: '1px dashed',
                        borderColor: 'primary.main',
                      }),
                    }}
                  >
                    <Tooltip title={d.name} placement="right">
                      <ListItemButton component={NavLink} to={`/docks/${d.id}`} onClick={handleNavClick}>
                        <ListItemIcon sx={{ minWidth: 32 }}>
                          <StorageOutlined fontSize="small" />
                        </ListItemIcon>
                      </ListItemButton>
                    </Tooltip>
                  </ListItem>
                ))
              ) : (
                groupedDocks.map(([groupKey, groupDocks]) => {
                    const isUngrouped = groupKey === '__ungrouped__';
                    const groupName = isUngrouped ? t('dockGroupUngrouped') : groupKey;
                    const isCollapsedGroup = collapsedGroups.has(groupKey);
                    const toggleCollapse = () => {
                      setCollapsedGroups(prev => {
                        const next = new Set(prev);
                        if (next.has(groupKey)) next.delete(groupKey);
                        else next.add(groupKey);
                        return next;
                      });
                    };

                    return (
                      <Box key={groupKey}>
                        <ListItemButton onClick={toggleCollapse} sx={{ borderRadius: 1, py: 0.5, minHeight: 32 }}>
                          {isCollapsedGroup ? <ExpandMore fontSize="small" /> : <ExpandLess fontSize="small" />}
                          <Typography variant="caption" sx={{ fontWeight: 600, ml: 0.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{groupName}</Typography>
                          <Badge badgeContent={groupDocks.length} color="default" sx={{ '& .MuiBadge-badge': { fontSize: '0.625rem', height: 16, minWidth: 16 } }} />
                        </ListItemButton>
                        <Collapse in={!isCollapsedGroup}>
                          <List sx={{ pl: 1 }}>
                            {groupDocks.map(d => (
                              <ListItem
                                key={d.id}
                                disablePadding
                                draggable
                                onDragOver={handleDragOver}
                                onDragEnter={() => handleDragEnter(d.id)}
                                onDragLeave={handleDragLeave}
                                onDrop={(e) => handleDrop(e, d.id)}
                                sx={{
                                  borderRadius: 1,
                                  ...(dragOverDockId === d.id && {
                                    bgcolor: 'custom.accentSubtle',
                                    color: 'custom.accentText',
                                    border: '1px dashed',
                                    borderColor: 'primary.main',
                                  }),
                                }}
                              >
                                <ListItemButton component={NavLink} to={`/docks/${d.id}`} onClick={handleNavClick} sx={{ pl: 2 }}>
                                  <ListItemText primary={d.name} primaryTypographyProps={{ variant: 'body2', noWrap: true }} />
                                </ListItemButton>
                              </ListItem>
                            ))}
                          </List>
                        </Collapse>
                      </Box>
                    );
                  })
              )}
            </List>
          )}
        </Box>
      </List>

      <Box sx={{ px: 1, py: 1, mt: 'auto', borderTop: 1, borderColor: 'custom.borderSubtle' }}>
        {schedulerStatus && (
          <ListItem disablePadding>
            <ListItemButton onClick={handleToggleScheduler} sx={{ gap: 1, borderRadius: 1, ...(isCollapsed && { justifyContent: 'center' }) }}>
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  minWidth: 8,
                  borderRadius: '50%',
                  bgcolor: schedulerStatus.enabled ? 'success.main' : 'text.disabled',
                }}
              />
              {!isCollapsed && (
                <Typography variant="caption">
                  {t('schedulerItemsScheduled').replace('{count}', String(schedulerStatus.items_with_schedule))}
                </Typography>
              )}
            </ListItemButton>
          </ListItem>
        )}
        <Box sx={{ display: 'flex', flexDirection: isCollapsed ? 'column' : 'row', gap: 0.5, mt: 1, px: 0.5, alignItems: 'center' }}>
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
      </Box>
    </>
  );

  if (isSmallScreen) {
    return (
      <>
        <IconButton
          onClick={() => setMobileOpen(true)}
          sx={{ position: 'fixed', top: 8, left: 8, zIndex: theme.zIndex.drawer + 1, bgcolor: 'background.paper' }}
        >
          <Menu />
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
