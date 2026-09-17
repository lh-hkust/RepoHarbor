import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardActionArea, CardContent, Typography, Button, IconButton, LinearProgress, List, ListItem, ListItemAvatar, ListItemText, Avatar, Alert, CircularProgress, Skeleton } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import SyncIcon from '@mui/icons-material/Sync';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { DashboardSummary, SyncTask } from '../domain';
import { formatSize } from '../utils/format';
import { EmptyState } from './shared/EmptyState';
import { StatusDot } from './shared/StatusDot';
import type { StatusDotStatus } from './shared/StatusDot';

function formatRelativeTime(timestamp: string): string {
  const now = Date.now();
  const then = new Date(timestamp).getTime();
  const diffSecs = Math.floor((now - then) / 1000);
  const diffMins = Math.floor(diffSecs / 60);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffSecs < 60) return `${diffSecs} second${diffSecs !== 1 ? 's' : ''} ago`;
  if (diffMins < 60) return `${diffMins} minute${diffMins !== 1 ? 's' : ''} ago`;
  if (diffHours < 24) return `${diffHours} hour${diffHours !== 1 ? 's' : ''} ago`;
  return `${diffDays} day${diffDays !== 1 ? 's' : ''} ago`;
}

const taskStatusMap: Record<string, StatusDotStatus> = {
  success: 'synced',
  failed: 'error',
  running: 'syncing',
  pending: 'pending',
};

export function DashboardView() {
  const { t, settings, docks } = useConfig();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [activities, setActivities] = useState<SyncTask[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const inFlight = useRef(false);

  const fetchData = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const [summary, taskList] = await Promise.all([
        api.getDashboardSummary(),
        api.listTasksFiltered({ limit: 10 }),
      ]);
      setData(summary);
      setActivities(taskList.tasks);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
      setActivityLoading(false);
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchData();
    }, 30000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') fetchData();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchData]);

  if (loading) return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Skeleton variant="text" width={120} height={40} />
        <Skeleton variant="circular" width={32} height={32} />
      </Box>
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
        <CircularProgress />
      </Box>
      <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        {[0, 1, 2, 3].map(i => (
          <Card key={i} sx={{ minWidth: 120 }}>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
              <Skeleton variant="rectangular" height={32} width={48} />
              <Skeleton variant="text" width={60} />
            </CardContent>
          </Card>
        ))}
      </Box>
      <Skeleton variant="rectangular" height={200} sx={{ mb: 3 }} />
      <Skeleton variant="rectangular" height={120} />
    </Box>
  );

  if (error) return (
    <Box>
      <Alert severity="error" sx={{ mb: 2 }}
        action={<Button color="inherit" variant="outlined" size="small" onClick={fetchData}>{t('retry')}</Button>}>
        {t('dashboardError')}
      </Alert>
    </Box>
  );

  if (!data) return null;

  const statCards = [
    { label: t('dashboardFailed'), value: data.status_counts.failed, color: 'error.main' as const, path: '/repositories?filter=failed' },
    { label: t('dashboardTotal'), value: data.status_counts.total, color: undefined, path: '/repositories' },
    { label: t('dashboardSuccess'), value: data.status_counts.success, color: 'success.main' as const, path: '/repositories?filter=success' },
    { label: t('dashboardInProgress'), value: data.status_counts.in_progress, color: undefined, path: '/tasks' },
  ];

  return (
    <Box>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
        <Typography variant="h1">{t('dashboardTitle')}</Typography>
        <IconButton size="small" aria-label="refresh" onClick={fetchData}><RefreshIcon /></IconButton>
      </Box>

      {settings?.wizard_completed === 'true' && docks.length === 0 && !bannerDismissed && (
        <Alert severity="info" sx={{ mb: 3 }} onClose={() => setBannerDismissed(true)}
          action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate('/settings/docks')}>{t('settingsDocks')}</Button>}>
          {t('wizardSkippedBanner')}
        </Alert>
      )}

      <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: 'wrap' }}>
        {statCards.map(card => (
          <Card key={card.label} sx={{ minWidth: 120, '&:hover': { boxShadow: 3 } }}>
            <CardActionArea onClick={() => navigate(card.path)}>
              <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                <Typography variant="h3" color={card.color}>{card.value}</Typography>
                <Typography variant="body2" color="text.secondary">{card.label}</Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h2">{t('dashboardRecentTasks')}</Typography>
        {data.recent_tasks.length === 0 ? (
          <EmptyState title={t('dashboardNoTasks')} />
        ) : (
          <List>
            {data.recent_tasks.map(task => (
              <ListItem key={task.task_id} onClick={() => navigate(`/tasks?task_id=${task.task_id}`)} sx={{ cursor: 'pointer', py: 0.5, px: 0 }}>
                <StatusDot status={taskStatusMap[task.status] ?? 'idle'} size="small" />
                <Typography variant="body2" sx={{ ml: 1 }}>{task.repo_name}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{task.status}</Typography>
                <Typography variant="caption" color="text.secondary" sx={{ ml: 1 }}>{task.executed_at}</Typography>
              </ListItem>
            ))}
          </List>
        )}
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h6" sx={{ mb: 1 }}>Recent Activity</Typography>
        {activityLoading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}>
            <CircularProgress />
          </Box>
        ) : activities.length === 0 ? (
          <EmptyState title="No recent activity" />
        ) : (
          <Box sx={{ maxHeight: 400, overflow: 'auto' }}>
            <List>
              {activities.map(task => {
                const dockName = docks.find(d => d.id === task.dock_id)?.name;
                const primary = task.repo_name
                  ? `${task.repo_name} - ${task.source}`
                  : `Task ${task.id}`;
                const timestamp = task.started_at || task.created_at;
                const secondary = [
                  dockName,
                  timestamp ? formatRelativeTime(timestamp) : null,
                ].filter(Boolean).join(' · ');

                let icon;
                let iconColor: string;
                if (task.status === 'success') {
                  icon = <CheckCircleIcon />;
                  iconColor = 'success.main';
                } else if (task.status === 'failed') {
                  icon = <ErrorIcon />;
                  iconColor = 'error.main';
                } else {
                  icon = <SyncIcon />;
                  iconColor = 'primary.main';
                }

                return (
                  <ListItem key={task.id} alignItems="flex-start" sx={{ px: 0 }}>
                    <ListItemAvatar>
                      <Avatar sx={{ bgcolor: 'background.paper', color: iconColor }}>
                        {icon}
                      </Avatar>
                    </ListItemAvatar>
                    <ListItemText
                      primary={primary}
                      secondary={secondary}
                    />
                  </ListItem>
                );
              })}
            </List>
          </Box>
        )}
      </Box>

      <Card sx={{ mb: 3, '&:hover': { boxShadow: 3 } }}>
        <CardActionArea onClick={() => navigate('/storage-stats')}>
          <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
            <Typography variant="h2">{t('dashboardStorage')}</Typography>
            {data.storage_summary.total_size === 0 ? (
              <EmptyState title={t('dashboardNoStorage')} />
            ) : (
              <Box>
                <Typography variant="h3">{formatSize(data.storage_summary.total_size)}</Typography>
                {data.storage_summary.per_platform.map(p => (
                  <Box key={p.platform} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
                    <Typography variant="caption">{p.platform}</Typography>
                    <LinearProgress variant="determinate" value={p.percentage} sx={{ flex: 1 }} />
                    <Typography variant="caption">{p.percentage.toFixed(1)}%</Typography>
                  </Box>
                ))}
              </Box>
            )}
          </CardContent>
        </CardActionArea>
      </Card>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="contained" size="small" onClick={() => navigate('/repositories')}>{t('dashboardAddSync')}</Button>
        <Button variant="outlined" size="small" onClick={() => navigate('/tasks')}>{t('dashboardSyncAll')}</Button>
        <Button variant="outlined" size="small" onClick={() => navigate('/tasks')}>{t('dashboardViewTasks')}</Button>
      </Box>
    </Box>
  );
}
