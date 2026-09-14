import { NavLink, useLocation } from 'react-router-dom';
import { useConfig } from '../context/ConfigContext';
import { useColorMode } from '../context/ColorModeContext';
import { api } from '../api';
import { Drawer, List, ListItem, ListItemButton, ListItemIcon, ListItemText, IconButton, Tooltip, Box, Typography } from '@mui/material';
import SvgIcon from '@mui/material/SvgIcon';
import { useState } from 'react';

export function Sidebar() {
  const { t, lang, setLang, docks, refresh, schedulerStatus, refreshScheduler } = useConfig();
  const { toggleColorMode, colorMode } = useColorMode();
  const location = useLocation();
  const isReposRoute = location.pathname.startsWith('/repositories');
  const [dragOverDockId, setDragOverDockId] = useState<string | null>(null);

  const handleToggleScheduler = async () => {
    if (!schedulerStatus) return;
    try {
      await api.toggleScheduler(!schedulerStatus.enabled);
      await refreshScheduler();
    } catch {}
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
    } catch {
      // ignore
    }
  };

  return (
    <Drawer
      variant="permanent"
      sx={{
        width: 240,
        flexShrink: 0,
        '& .MuiDrawer-paper': {
          width: 240,
          boxSizing: 'border-box',
        },
      }}
    >
      <Box sx={{ p: 2 }}>
        <Typography variant="h6">{t('appName')}</Typography>
        <Typography variant="caption" color="text.secondary">{t('appTagline')}</Typography>
      </Box>

      <List>
        <ListItem disablePadding>
          <ListItemButton
            component={NavLink}
            to="/dashboard"
            sx={{ '&.active': { bgcolor: 'action.selected' } }}
          >
            <ListItemIcon>
              <SvgIcon fontSize="small" viewBox="0 0 16 16">
                <path d="M1 3.5A1.5 1.5 0 012.5 2h11A1.5 1.5 0 0115 3.5v9a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9zm1.5 0v9h11v-9h-11zM3 5h3v3H3V5zm0 4h3v3H3V9zm4 0h6v3H7V9zm0-4h6v3H7V5z" />
              </SvgIcon>
            </ListItemIcon>
            <ListItemText primary={t('navDashboard')} />
          </ListItemButton>
        </ListItem>
        <ListItem disablePadding>
          <ListItemButton
            component={NavLink}
            to="/repositories"
            sx={{ '&.active': { bgcolor: 'action.selected' } }}
          >
            <ListItemIcon>
              <SvgIcon fontSize="small" viewBox="0 0 16 16">
                <path d="M2 2.5A2.5 2.5 0 014.5 0h7A2.5 2.5 0 0114 2.5v11.25a.75.75 0 01-1.05.68L8 12.5l-4.95 1.93A.75.75 0 012 13.75V2.5z" />
              </SvgIcon>
            </ListItemIcon>
            <ListItemText primary={t('navRepositories')} />
          </ListItemButton>
        </ListItem>
        <ListItem disablePadding>
          <ListItemButton
            component={NavLink}
            to="/tasks"
            sx={{ '&.active': { bgcolor: 'action.selected' } }}
          >
            <ListItemIcon>
              <SvgIcon fontSize="small" viewBox="0 0 16 16">
                <path d="M1.5 8a6.5 6.5 0 1113 0 6.5 6.5 0 01-13 0zM8 3a5 5 0 100 10A5 5 0 008 3z" />
                <path d="M7.25 1.5h1.5v3h-1.5v-3zM7.25 11.5h1.5v3h-1.5v-3zM1.5 7.25h3v1.5h-3v-1.5zM11.5 7.25h3v1.5h-3v-1.5z" />
              </SvgIcon>
            </ListItemIcon>
            <ListItemText primary={t('navTasks')} />
          </ListItemButton>
        </ListItem>
        <ListItem disablePadding>
          <ListItemButton
            component={NavLink}
            to="/settings"
            sx={{ '&.active': { bgcolor: 'action.selected' } }}
          >
            <ListItemIcon>
              <SvgIcon fontSize="small" viewBox="0 0 16 16">
                <path d="M8 4.754a3.246 3.246 0 100 6.492 3.246 3.246 0 000-6.492zM5.754 8a2.246 2.246 0 114.492 0 2.246 2.246 0 01-4.492 0z" />
                <path d="M9.796 1.343c-.527-1.79-3.065-1.79-3.592 0l-.094.319a.873.873 0 01-1.255.52l-.292-.16c-1.64-.892-3.43.902-2.54 2.541l.159.292a.873.873 0 01-.52 1.255l-.319.094c-1.79.527-1.79 3.065 0 3.592l.319.094a.873.873 0 01.52 1.255l-.16.292c-.892 1.64.902 3.43 2.541 2.54l.292-.159a.873.873 0 011.255.52l.094.319c.527 1.79 3.065 1.79 3.592 0l.094-.319a.873.873 0 011.255-.52l.292.16c1.64.892 3.43-.902 2.54-2.541l-.159-.292a.873.873 0 01.52-1.255l.319-.094c1.79-.527 1.79-3.065 0-3.592l-.319-.094a.873.873 0 01-.52-1.255l.16-.292c.892-1.64-.902-3.43-2.541-2.54l-.292.159a.873.873 0 01-1.255-.52l-.094-.319z" />
              </SvgIcon>
            </ListItemIcon>
            <ListItemText primary={t('navSettings')} />
          </ListItemButton>
        </ListItem>

        {isReposRoute && docks.length > 0 && (
          <Box sx={{ mt: 2 }}>
            <Typography variant="overline" color="text.secondary">{t('docksSection')}</Typography>
            <List>
              {docks.map(d => (
                <ListItem
                  key={d.id}
                  disablePadding
                  draggable
                  onDragOver={handleDragOver}
                  onDragEnter={() => handleDragEnter(d.id)}
                  onDragLeave={handleDragLeave}
                  onDrop={(e) => handleDrop(e, d.id)}
                  sx={{
                    ...(dragOverDockId === d.id && { bgcolor: 'action.selected' }),
                  }}
                >
                  <ListItemButton>{d.name}</ListItemButton>
                </ListItem>
              ))}
            </List>
          </Box>
        )}
      </List>

      <Box sx={{ p: 2, mt: 'auto' }}>
        {schedulerStatus && (
          <ListItem disablePadding>
            <ListItemButton
              onClick={handleToggleScheduler}
              sx={{ gap: 1 }}
            >
              <Box
                sx={{
                  width: 8,
                  height: 8,
                  minWidth: 8,
                  borderRadius: '50%',
                  bgcolor: schedulerStatus.enabled ? 'success.main' : 'text.disabled',
                }}
              />
              <Typography variant="caption">
                {t('schedulerItemsScheduled').replace('{count}', String(schedulerStatus.items_with_schedule))}
              </Typography>
            </ListItemButton>
          </ListItem>
        )}
        <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
          <IconButton
            size="small"
            onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}
          >
            <Tooltip title={lang === 'en' ? t('switchToChinese') : t('switchToEnglish')}>
              <Typography variant="caption">{lang === 'en' ? '中' : 'EN'}</Typography>
            </Tooltip>
          </IconButton>
          <IconButton size="small" onClick={toggleColorMode}>
            <Tooltip title={t('theme')}>
              <Typography variant="caption">{colorMode === 'dark' ? '☀' : '☾'}</Typography>
            </Tooltip>
          </IconButton>
        </Box>
      </Box>
    </Drawer>
  );
}
