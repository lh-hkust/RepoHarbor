import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardActionArea, CardContent, Typography, Button, IconButton, LinearProgress, List, ListItem, Avatar, Alert, CircularProgress, Skeleton } from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import ErrorIcon from '@mui/icons-material/Error';
import WarningIcon from '@mui/icons-material/Warning';
import PowerSettingsNewIcon from '@mui/icons-material/PowerSettingsNew';
import { PieChart, Pie, Cell, ResponsiveContainer } from 'recharts';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { DashboardSummary } from '../domain';
import { formatSize } from '../utils/format';
import { EmptyState } from './shared/EmptyState';
import { StatusDot } from './shared/StatusDot';
import type { StatusDotStatus } from './shared/StatusDot';
import { logger } from '../utils/logger';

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

type HealthLevel = 'good' | 'warning' | 'critical';

function getHealthLevel(hasFailedTasks: boolean, schedulerRunning: boolean): HealthLevel {
  if (!schedulerRunning && hasFailedTasks) return 'critical';
  if (hasFailedTasks || !schedulerRunning) return 'warning';
  return 'good';
}

export function DashboardView() {
  const { t, settings, docks, schedulerStatus, refreshScheduler } = useConfig();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [togglingScheduler, setTogglingScheduler] = useState(false);
  const inFlight = useRef(false);

  const fetchData = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const summary = await api.getDashboardSummary();
      setData(summary);
      await refreshScheduler();
      setError(false);
    } catch (e) {
      logger.error('dashboard: failed to fetch data:', e);
      setError(true);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, [refreshScheduler]);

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

  const handleToggleScheduler = useCallback(async () => {
    const currentEnabled = schedulerStatus?.enabled ?? false;
    setTogglingScheduler(true);
    try {
      await api.toggleScheduler(!currentEnabled);
      await fetchData();
      refreshScheduler();
    } catch (e) {
      logger.error('dashboard: scheduler toggle failed:', e);
    } finally {
      setTogglingScheduler(false);
    }
  }, [schedulerStatus, fetchData, refreshScheduler]);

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

  const schedulerRunning = schedulerStatus?.enabled ?? false;
  const hasFailedTasks = data.status_counts.failed > 0;
  const healthLevel = getHealthLevel(hasFailedTasks, schedulerRunning);

  const statCards = [
    { label: t('dashboardFailed'), value: data.status_counts.failed, color: 'error.main' as const, path: '/repositories?filter=failed' },
    { label: t('dashboardTotal'), value: data.status_counts.total, color: undefined, path: '/repositories' },
    { label: t('dashboardSuccess'), value: data.status_counts.success, color: 'success.main' as const, path: '/repositories?filter=success' },
    { label: t('dashboardInProgress'), value: data.status_counts.in_progress, color: undefined, path: '/tasks' },
  ];

  const healthConfig: Record<HealthLevel, { icon: typeof CheckCircleIcon; color: string; bg: string; label: string; path: string }> = {
    good: { icon: CheckCircleIcon, color: 'success.main', bg: 'success.light', label: t('dashboardHealthGood'), path: '/tasks' },
    warning: { icon: WarningIcon, color: 'warning.main', bg: 'warning.light', label: t('dashboardHealthWarning'), path: hasFailedTasks ? '/tasks?filter=failed' : '/settings' },
    critical: { icon: ErrorIcon, color: 'error.main', bg: 'error.light', label: t('dashboardHealthCritical'), path: '/tasks?filter=failed' },
  };
  const HealthIcon = healthConfig[healthLevel].icon;

  const storageData = data.storage_summary.total_size > 0
    ? [{ name: 'Used', value: data.storage_summary.total_size }, { name: 'Free', value: Math.max(0, 1) }]
    : [];
  const STORAGE_COLORS = ['#1976d2', '#e0e0e0'];

  return (
    <Box sx={{ maxWidth: 1200, mx: 'auto' }}>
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

      <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: { xs: 'wrap', md: 'nowrap' } }}>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', flex: { xs: '1 1 100%', md: '1 1 auto' } }}>
          {statCards.map(card => (
            <Card key={card.label} sx={{ minWidth: 120, flex: '1 1 120px', '&:hover': { boxShadow: 3 } }}>
              <CardActionArea onClick={() => navigate(card.path)}>
                <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                  <Typography variant="h3" color={card.color}>{card.value}</Typography>
                  <Typography variant="body2" color="text.secondary">{card.label}</Typography>
                </CardContent>
              </CardActionArea>
            </Card>
          ))}
        </Box>
        <Card sx={{ flex: { xs: '1 1 100%', md: '0 0 280px' }, '&:hover': { boxShadow: 3 } }}>
          <CardActionArea onClick={() => navigate(healthConfig[healthLevel].path)} sx={{ height: '100%' }}>
            <CardContent sx={{ p: 2, '&:last-child': { pb: 2 }, display: 'flex', alignItems: 'center', gap: 1.5, height: '100%' }}>
              <Avatar sx={{ bgcolor: healthConfig[healthLevel].bg, color: healthConfig[healthLevel].color }}>
                <HealthIcon />
              </Avatar>
              <Box>
                <Typography variant="subtitle1">{t('dashboardSystemHealth')}</Typography>
                <Typography variant="body2" color={healthConfig[healthLevel].color}>{healthConfig[healthLevel].label}</Typography>
              </Box>
            </CardContent>
          </CardActionArea>
        </Card>
      </Box>

      <Box sx={{ mb: 3 }}>
        <Typography variant="h2" sx={{ mb: 1 }}>{t('dashboardRecentTasks')}</Typography>
        {data.recent_tasks.length === 0 ? (
          <EmptyState title={t('dashboardNoTasks')} />
        ) : (
          <List>
            {data.recent_tasks
              .filter((task, idx, arr) => {
                const firstIdx = arr.findIndex(t => t.repo_name === task.repo_name);
                return idx === firstIdx;
              })
              .map(task => {
              const dockName = docks.find(d => d.id === task.task_id?.split('-')[0])?.name;
              return (
                <ListItem key={task.task_id} onClick={() => navigate(`/tasks?task_id=${task.task_id}`)} sx={{ cursor: 'pointer', py: 0.5, px: 0, alignItems: 'center', gap: 1 }}>
                  <StatusDot status={taskStatusMap[task.status] ?? 'idle'} size="small" />
                  <Typography variant="body2" sx={{ flex: '0 1 auto' }}>{task.repo_name}</Typography>
                  <Typography variant="caption" color="text.secondary">{task.status}</Typography>
                  {dockName && <Typography variant="caption" color="text.secondary">· {dockName}</Typography>}
                  {task.executed_at && (
                    <Typography variant="caption" color="text.secondary">· {formatRelativeTime(task.executed_at)}</Typography>
                  )}
                </ListItem>
              );
            })}
          </List>
        )}
      </Box>

      <Card sx={{ mb: 3, '&:hover': { boxShadow: 3 } }}>
        <CardActionArea onClick={() => navigate('/storage-stats')}>
          <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
            <Typography variant="h2">{t('dashboardStorage')}</Typography>
            {data.storage_summary.total_size === 0 ? (
              <EmptyState title={t('dashboardNoStorage')} />
            ) : (
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mt: 1 }}>
                {storageData.length > 0 && (
                  <Box sx={{ width: 80, height: 80, flexShrink: 0 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={storageData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={28} outerRadius={38} paddingAngle={0}>
                          {storageData.map((_, idx) => (
                            <Cell key={idx} fill={STORAGE_COLORS[idx % STORAGE_COLORS.length]} />
                          ))}
                        </Pie>
                      </PieChart>
                    </ResponsiveContainer>
                  </Box>
                )}
                <Box sx={{ flex: 1 }}>
                  <Typography variant="h3">{formatSize(data.storage_summary.total_size)}</Typography>
                  {data.storage_summary.per_platform.map(p => (
                    <Box key={p.platform} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5 }}>
                      <Typography variant="caption" sx={{ width: 60 }}>{p.platform}</Typography>
                      <LinearProgress variant="determinate" value={p.percentage} sx={{ flex: 1 }} />
                      <Typography variant="caption">{p.percentage.toFixed(1)}%</Typography>
                    </Box>
                  ))}
                </Box>
              </Box>
            )}
          </CardContent>
        </CardActionArea>
      </Card>

      <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
        <Button variant="contained" size="small" onClick={() => navigate('/repositories')}>{t('dashboardGoToRepositories')}</Button>
        <Button variant="outlined" size="small" onClick={() => navigate('/tasks')}>{t('dashboardGoToTasks')}</Button>
        <Button
          variant="outlined"
          size="small"
          onClick={handleToggleScheduler}
          disabled={togglingScheduler}
          startIcon={togglingScheduler ? <CircularProgress size={16} /> : <PowerSettingsNewIcon />}
        >
          {schedulerRunning ? t('dashboardSchedulerRunning') : t('dashboardSchedulerStopped')}
        </Button>
        {hasFailedTasks && (
          <Button variant="outlined" size="small" color="error" onClick={() => navigate('/tasks?filter=failed')}>
            {t('dashboardRetryFailed')}
          </Button>
        )}
      </Box>
    </Box>
  );
}
