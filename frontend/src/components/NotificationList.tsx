import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box, List, ListItem, ListItemAvatar, ListItemText, IconButton, Button,
  Chip, Dialog, DialogTitle, DialogContent, DialogActions, Typography,
  ListSubheader, CircularProgress, Alert, Tooltip, Stack,
} from '@mui/material';
import DoneAllIcon from '@mui/icons-material/DoneAll';
import DeleteSweepIcon from '@mui/icons-material/DeleteSweep';
// VI-14: severity icons use the outlined family app-wide.
import CheckCircleOutlinedIcon from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlinedIcon from '@mui/icons-material/ErrorOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import WarningOutlinedIcon from '@mui/icons-material/WarningOutlined';
import { useTheme } from '@mui/material/styles';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import type { NotificationType, NotificationSeverity, Notification } from '../context/NotificationContext';

type FilterCategory = 'sync' | 'disk' | 'auth' | 'system' | 'release';

const typeToCategory: Record<NotificationType, FilterCategory> = {
  sync_started: 'sync',
  sync_completed: 'sync',
  sync_failed: 'sync',
  sync_partial: 'sync',
  sync_progress: 'sync',
  disk_warning: 'disk',
  quota_exceeded: 'disk',
  auth_failed: 'auth',
  dock_created: 'system',
  dock_deleted: 'system',
  system_update: 'system',
  release_found: 'release',
  release_updated: 'release',
};

const categoryLabelKey: Record<FilterCategory, 'notificationFilterSync' | 'notificationFilterDisk' | 'notificationFilterAuth' | 'notificationFilterSystem' | 'notificationFilterRelease'> = {
  sync: 'notificationFilterSync',
  disk: 'notificationFilterDisk',
  auth: 'notificationFilterAuth',
  system: 'notificationFilterSystem',
  release: 'notificationFilterRelease',
};

const severityIcon: Record<NotificationSeverity, typeof CheckCircleOutlinedIcon> = {
  success: CheckCircleOutlinedIcon,
  error: ErrorOutlinedIcon,
  info: InfoOutlinedIcon,
  warning: WarningOutlinedIcon,
};

const allCategories: FilterCategory[] = ['sync', 'disk', 'auth', 'system', 'release'];

function isSameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function getDateGroup(timestamp: string, now: Date): 'today' | 'yesterday' | 'earlier' {
  const d = new Date(timestamp);
  if (isSameDay(d, now)) return 'today';
  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameDay(d, yesterday)) return 'yesterday';
  return 'earlier';
}

interface NotificationListProps {
  showHeader?: boolean;
  onNavigate?: () => void;
}

export function NotificationList({ showHeader = false, onNavigate }: NotificationListProps) {
  const { t } = useConfig();
  const {
    notifications, unreadCount, markAsRead, markAllAsRead, clearAll,
    hasMore, loadingMore, loadMoreError, loadMore, dismissNotification,
  } = useNotifications();

  const theme = useTheme();
  const severityColor: Record<NotificationSeverity, string> = {
    success: theme.palette.success.main,
    error: theme.palette.error.main,
    info: theme.palette.info.main,
    warning: theme.palette.warning.main,
  };

  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [categoryFilter, setCategoryFilter] = useState<Set<FilterCategory>>(new Set());

  const toggleCategory = (cat: FilterCategory) => {
    setCategoryFilter(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const clearCategoryFilter = () => setCategoryFilter(new Set());

  const filtered = useMemo(() => {
    if (categoryFilter.size === 0) return notifications;
    return notifications.filter(n => categoryFilter.has(typeToCategory[n.type]));
  }, [notifications, categoryFilter]);

  const grouped = useMemo(() => {
    const now = new Date();
    const groups: { today: Notification[]; yesterday: Notification[]; earlier: Notification[] } = {
      today: [], yesterday: [], earlier: [],
    };
    for (const n of filtered) {
      const g = getDateGroup(n.timestamp, now);
      groups[g].push(n);
    }
    return groups;
  }, [filtered]);

  const readCount = notifications.length - unreadCount;

  const navigate = useNavigate();

  const handleAction = (n: Notification) => {
    if (!n.read) markAsRead(n.id);
    // T17 (FB-24): the action button actually routes to the notification's
    // target (task detail, storage stats, settings) instead of no-op / just
    // closing the drawer. `onNavigate` remains as the drawer-close hook so
    // the bell drawer still dismisses itself after navigating.
    if (n.actionRoute) {
      navigate(n.actionRoute);
      onNavigate?.();
    }
  };

  const handleClearAll = () => {
    clearAll();
    setClearDialogOpen(false);
  };

  const handleClearReadOnly = () => {
    clearAll({ readOnly: true });
    setClearDialogOpen(false);
  };

  const renderNotification = (n: Notification) => {
    const Icon = severityIcon[n.severity];
    const color = severityColor[n.severity];
    return (
      <ListItem
        key={n.id}
        sx={{
          alignItems: 'flex-start',
          bgcolor: n.read ? 'transparent' : 'action.hover',
          borderRadius: 1,
          mb: 0.5,
        }}
        secondaryAction={
          <IconButton edge="end" size="small" onClick={() => dismissNotification(n.id)} aria-label={t('notificationDismiss')}>
            <DeleteSweepIcon fontSize="small" />
          </IconButton>
        }
      >
        <ListItemAvatar sx={{ minWidth: 40 }}>
          <Icon sx={{ color, fontSize: 20, mt: 0.5 }} />
        </ListItemAvatar>
        <ListItemText
          primary={
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              {!n.read && (
                <Box
                  component="span"
                  sx={{
                    width: 8, height: 8, borderRadius: '50%', bgcolor: 'primary.main',
                    display: 'inline-block', flexShrink: 0,
                  }}
                  aria-label={t('notificationUnreadDot')}
                  role="img"
                />
              )}
              <Typography variant="body2" component="span" sx={{ fontWeight: n.read ? 400 : 600 }}>
                {n.title}
              </Typography>
            </Box>
          }
          secondary={
            <Box component="span">
              <Typography variant="caption" color="text.secondary" component="span">
                {(() => {
                  const diff = Date.now() - new Date(n.timestamp).getTime();
                  const mins = Math.floor(diff / 60000);
                  if (mins < 1) return t('notificationJustNow');
                  if (mins < 60) return t('notificationMinutesAgo').replace('{count}', String(mins));
                  const hours = Math.floor(mins / 60);
                  if (hours < 24) return t('notificationHoursAgo').replace('{count}', String(hours));
                  const days = Math.floor(hours / 24);
                  return t('notificationDaysAgo').replace('{count}', String(days));
                })()}
              </Typography>
              {n.message && (
                <Typography variant="body2" color="text.secondary" component="div" sx={{ mt: 0.25 }}>
                  {n.message}
                </Typography>
              )}
              {n.actionLabel && n.actionRoute && (
                <Button
                  size="small"
                  sx={{ mt: 0.5, textTransform: 'none' }}
                  onClick={() => handleAction(n)}
                >
                  {n.actionLabel}
                </Button>
              )}
            </Box>
          }
        />
      </ListItem>
    );
  };

  const groupConfig: { key: 'today' | 'yesterday' | 'earlier'; label: string; items: Notification[] }[] = [
    { key: 'today', label: t('notificationGroupToday'), items: grouped.today },
    { key: 'yesterday', label: t('notificationGroupYesterday'), items: grouped.yesterday },
    { key: 'earlier', label: t('notificationGroupEarlier'), items: grouped.earlier },
  ];

  return (
    <Box>
      {showHeader && (
        <Alert severity="info" sx={{ mb: 1 }}>
          {t('notificationFilterDisplayOnly')}
        </Alert>
      )}
      {showHeader && (
        <Stack direction="row" spacing={1} sx={{ mb: 2, flexWrap: 'wrap', gap: 1 }}>
          <Chip
            label={t('notificationFilterAllTypes')}
            size="small"
            color={categoryFilter.size === 0 ? 'primary' : 'default'}
            variant={categoryFilter.size === 0 ? 'filled' : 'outlined'}
            onClick={() => clearCategoryFilter()}
          />
          {allCategories.map(cat => {
            const active = categoryFilter.has(cat);
            return (
              <Chip
                key={cat}
                label={t(categoryLabelKey[cat])}
                size="small"
                color={active ? 'primary' : 'default'}
                variant={active ? 'filled' : 'outlined'}
                onClick={() => toggleCategory(cat)}
              />
            );
          })}
        </Stack>
      )}

      {showHeader && (
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1.5 }}>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button
              size="small"
              startIcon={<DoneAllIcon />}
              onClick={() => markAllAsRead()}
              disabled={unreadCount === 0}
            >
              {t('notificationMarkAllRead')}
            </Button>
            <Button
              size="small"
              color="error"
              startIcon={<DeleteSweepIcon />}
              onClick={() => setClearDialogOpen(true)}
              disabled={notifications.length === 0}
            >
              {t('notificationClearAll')}
            </Button>
          </Box>
          <Typography variant="caption" color="text.secondary">
            {unreadCount} {t('notificationUnreadLabel')} / {notifications.length}
          </Typography>
        </Box>
      )}

      {filtered.length === 0 ? (
        <Box sx={{ textAlign: 'center', py: 4 }}>
          <Typography color="text.secondary">{t('noNotifications')}</Typography>
        </Box>
      ) : (
        <List sx={{ p: 0 }}>
          {groupConfig.map(group =>
            group.items.length > 0 ? (
              <Box key={group.key} sx={{ mb: 1 }}>
                {/* VI-13: date group labels are text, not disabled chrome. */}
                <ListSubheader sx={{ bgcolor: 'transparent', lineHeight: '32px', fontSize: '0.75rem', fontWeight: 600, color: 'text.secondary' }}>
                  {group.label}
                </ListSubheader>
                {group.items.map(renderNotification)}
              </Box>
            ) : null
          )}
        </List>
      )}

      {hasMore && (
        <Box sx={{ textAlign: 'center', py: 2 }}>
          {loadingMore ? (
            <CircularProgress size={20} />
          ) : loadMoreError ? (
            <Tooltip title={t('notificationLoadMoreError')}>
              <Button size="small" onClick={() => loadMore()}>{t('notificationLoadMore')}</Button>
            </Tooltip>
          ) : (
            <Button size="small" onClick={() => loadMore()}>{t('notificationLoadMore')}</Button>
          )}
        </Box>
      )}

      <Dialog open={clearDialogOpen} onClose={() => setClearDialogOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle>{t('notificationClearConfirm')}</DialogTitle>
        <DialogContent>
          <Alert severity="warning" sx={{ mt: 1 }}>
            {t('notificationClearConfirmDesc')}
          </Alert>
          {unreadCount > 0 && (
            <Alert severity="error" sx={{ mt: 1 }}>
              {t('notificationClearUnreadWarning').replace('{count}', String(unreadCount))}
            </Alert>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setClearDialogOpen(false)}>{t('cancel')}</Button>
          {readCount > 0 && (
            <Button onClick={handleClearReadOnly} color="primary">
              {t('notificationClearKeepUnread')} ({readCount})
            </Button>
          )}
          <Button onClick={handleClearAll} color="error" variant="contained">
            {t('notificationClearAll')} ({notifications.length})
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
