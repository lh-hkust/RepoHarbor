import { Drawer, Box, Typography, Button, IconButton, List, ListItem, ListItemButton, ListItemText, Chip, Divider, ListItemIcon, Tabs, Tab, Badge, FormControlLabel, Switch, Collapse, Paper, Dialog, DialogTitle, DialogContent, DialogContentText, DialogActions } from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import ErrorOutlineIcon from '@mui/icons-material/ErrorOutline';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import LockIcon from '@mui/icons-material/Lock';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import SettingsIcon from '@mui/icons-material/Settings';
import NotificationsNoneIcon from '@mui/icons-material/NotificationsNone';
import { useNotifications } from '../context/NotificationContext';
import type { Notification, NotificationType } from '../context/NotificationContext';
import { useConfig } from '../context/ConfigContext';
import { useNavigate } from 'react-router-dom';
import { EmptyState } from './shared/EmptyState';
import { useState } from 'react';
import type { TranslationKey } from '../i18n';

function formatRelativeTime(timestamp: string, t: (key: TranslationKey) => string): string {
  const seconds = Math.floor((Date.now() - new Date(timestamp).getTime()) / 1000);
  if (seconds < 60) return t('notificationJustNow');
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t('notificationMinutesAgo').replace('{count}', String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t('notificationHoursAgo').replace('{count}', String(hours));
  const days = Math.floor(hours / 24);
  return t('notificationDaysAgo').replace('{count}', String(days));
}

function getNotificationIcon(type: Notification['type']) {
  switch (type) {
    case 'sync_failed': return <ErrorOutlineIcon color="error" fontSize="small" />;
    case 'sync_completed': return <CheckCircleOutlineIcon color="success" fontSize="small" />;
    case 'auth_failed': return <LockIcon color="error" fontSize="small" />;
    case 'disk_warning': return <WarningAmberIcon color="warning" fontSize="small" />;
    case 'quota_exceeded': return <WarningAmberIcon color="warning" fontSize="small" />;
    default: return <InfoOutlinedIcon color="info" fontSize="small" />;
  }
}

function getNotificationCategory(type: NotificationType): 'sync' | 'disk' | 'auth' | 'other' {
  switch (type) {
    case 'sync_started':
    case 'sync_completed':
    case 'sync_failed':
    case 'sync_partial':
    case 'sync_progress':
      return 'sync';
    case 'disk_warning':
    case 'quota_exceeded':
      return 'disk';
    case 'auth_failed':
      return 'auth';
    default:
      return 'other';
  }
}

export function NotificationDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useConfig();
  const { notifications, markAsRead, markAllAsRead, clearAll, dismissNotification, notificationSettings, updateSettings, filter, setFilter, unreadCount } = useNotifications();
  const navigate = useNavigate();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [showClearConfirm, setShowClearConfirm] = useState(false);

  const handleNotificationClick = (id: string, actionRoute?: string) => {
    markAsRead(id);
    if (actionRoute) {
      onClose();
      navigate(actionRoute);
    }
  };

  const filteredNotifications = notifications.filter(n => {
    if (filter === 'unread' && n.read) return false;
    if (filter === 'read' && !n.read) return false;
    const category = getNotificationCategory(n.type);
    if (category === 'sync' && !notificationSettings.showSyncEvents) return false;
    if (category === 'disk' && !notificationSettings.showDiskWarnings) return false;
    if (category === 'auth' && !notificationSettings.showAuthEvents) return false;
    return true;
  });

  return (
    <Drawer
      anchor="right"
      open={open}
      onClose={onClose}
      sx={{
        '& .MuiDrawer-paper': { width: 400, boxSizing: 'border-box' },
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', px: 2, py: 1.5 }}>
        <Typography variant="h6">{t('notifications')}</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center' }}>
          <IconButton size="small" onClick={() => setSettingsOpen(prev => !prev)}>
            <SettingsIcon fontSize="small" />
          </IconButton>
          <IconButton size="small" onClick={onClose}>
            <CloseIcon fontSize="small" />
          </IconButton>
        </Box>
      </Box>
      <Divider />
      <Tabs
        value={filter}
        onChange={(_, value) => setFilter(value)}
        sx={{ px: 1 }}
      >
        <Tab label={t('all')} value="all" />
        <Tab
          label={
            <Badge badgeContent={unreadCount} color="primary" sx={{ '& .MuiBadge-badge': { right: -8, top: 4 } }}>
              <span>{t('unread')}</span>
            </Badge>
          }
          value="unread"
        />
        <Tab label={t('read')} value="read" />
      </Tabs>
      <Divider />
      {filteredNotifications.length > 0 && (
        <Box sx={{ display: 'flex', gap: 1, px: 2, py: 1 }}>
          <Button size="small" startIcon={<DoneAllIcon />} onClick={markAllAsRead}>
            {t('notificationMarkAllRead')}
          </Button>
          <Button size="small" color="error" onClick={() => setShowClearConfirm(true)}>
            {t('notificationClearAll')}
          </Button>
        </Box>
      )}
      {filteredNotifications.length === 0 ? (
        <Box sx={{ flex: 1, display: 'flex', alignItems: 'center' }}>
          <EmptyState
            icon={<NotificationsNoneIcon sx={{ fontSize: 64, color: 'text.disabled' }} />}
            title={filter === 'unread' ? t('noUnreadNotifications') : filter === 'read' ? t('noReadNotifications') : t('noNotifications')}
            description={t('allCaughtUp')}
          />
        </Box>
      ) : (
        <List sx={{ flex: 1, overflow: 'auto' }}>
          {filteredNotifications.map((n) => (
            <Box key={n.id}>
              <ListItem
                alignItems="flex-start"
                disablePadding
                sx={{ py: 0 }}
                secondaryAction={
                  <IconButton edge="end" size="small" onClick={() => dismissNotification(n.id)}>
                    <CloseIcon sx={{ fontSize: 16 }} />
                  </IconButton>
                }
              >
                <ListItemButton
                  alignItems="flex-start"
                  onClick={() => handleNotificationClick(n.id, n.actionRoute)}
                  sx={{ py: 1.5 }}
                >
                <ListItemIcon sx={{ minWidth: 36, mt: 0.5 }}>
                  {getNotificationIcon(n.type)}
                </ListItemIcon>
                <ListItemText
                  primary={
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                      <Typography variant="body2" sx={{ fontWeight: n.read ? 400 : 700 }}>
                        {n.title}
                      </Typography>
                      {!n.read && <Chip size="small" color="primary" label="" sx={{ height: 8, minWidth: 8, width: 8 }} />}
                    </Box>
                  }
                  secondary={
                    <Box component="span" sx={{ display: 'block' }}>
                      <Typography variant="body2" color="text.secondary" component="span">
                        {n.message}
                      </Typography>
                      <Typography variant="caption" color="text.disabled" component="span" sx={{ display: 'block', mt: 0.5 }}>
                        {formatRelativeTime(n.timestamp, t)}
                      </Typography>
                      {n.actionLabel && n.actionRoute && (
                        <Button
                          size="small"
                          variant="outlined"
                          sx={{ mt: 1 }}
                          onClick={(e: React.MouseEvent) => {
                            e.stopPropagation();
                            handleNotificationClick(n.id, n.actionRoute);
                          }}
                        >
                          {n.actionLabel}
                        </Button>
                      )}
                    </Box>
                  }
                />
                </ListItemButton>
              </ListItem>
              <Divider component="li" />
            </Box>
          ))}
        </List>
      )}
      <Collapse in={settingsOpen}>
        <Paper sx={{ p: 2 }} variant="outlined" square>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <SettingsIcon fontSize="small" color="action" />
            <Typography variant="subtitle2">{t('notificationSettings')}</Typography>
          </Box>
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={notificationSettings.showSyncEvents}
                onChange={(_, checked) => updateSettings({ showSyncEvents: checked })}
              />
            }
            label={t('syncEvents')}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={notificationSettings.showDiskWarnings}
                onChange={(_, checked) => updateSettings({ showDiskWarnings: checked })}
              />
            }
            label={t('diskWarnings')}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={notificationSettings.showAuthEvents}
                onChange={(_, checked) => updateSettings({ showAuthEvents: checked })}
              />
            }
            label={t('authEvents')}
          />
          <FormControlLabel
            control={
              <Switch
                size="small"
                checked={notificationSettings.emailDigest}
                onChange={(_, checked) => updateSettings({ emailDigest: checked })}
              />
            }
            label={t('emailDigest')}
          />
        </Paper>
      </Collapse>
      <Dialog open={showClearConfirm} onClose={() => setShowClearConfirm(false)}>
        <DialogTitle>{t('notificationClearConfirm')}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('notificationClearConfirmDesc')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowClearConfirm(false)}>{t('cancel')}</Button>
          <Button color="error" onClick={() => { clearAll(); setShowClearConfirm(false); }}>
            {t('notificationClearAll')}
          </Button>
        </DialogActions>
      </Dialog>
    </Drawer>
  );
}
