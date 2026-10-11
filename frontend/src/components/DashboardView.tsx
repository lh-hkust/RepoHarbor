import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Box, Card, CardActionArea, CardContent, Typography, Button, IconButton, LinearProgress, List, ListItemButton, ListItem, Avatar, Alert, CircularProgress, Skeleton, Tooltip, useTheme, Dialog, DialogTitle, DialogContent, DialogActions } from '@mui/material';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import CheckCircleOutlined from '@mui/icons-material/CheckCircleOutlined';
import ErrorOutlined from '@mui/icons-material/ErrorOutlined';
import WarningOutlined from '@mui/icons-material/WarningOutlined';
import AssessmentOutlined from '@mui/icons-material/AssessmentOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import PowerSettingsNewOutlined from '@mui/icons-material/PowerSettingsNewOutlined';
import RadioButtonUncheckedOutlined from '@mui/icons-material/RadioButtonUncheckedOutlined';
import CloseOutlined from '@mui/icons-material/CloseOutlined';
import ListItemIcon from '@mui/material/ListItemIcon';
import { PageContainer } from './shared/PageContainer';
import { PageHeader } from './shared/PageHeader';
import RocketLaunchOutlined from '@mui/icons-material/RocketLaunchOutlined';
import { PieChart, Pie, Cell, ResponsiveContainer, LineChart, Line } from 'recharts';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useNotifications } from '../context/NotificationContext';
import type { DashboardSummary, DiskUsageResponse, StorageOverview, StorageTrendPoint } from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize, platformDisplayName } from '../utils/format';
import { formatRelativeTime } from '../utils/relativeTime';
import { logger } from '../utils/logger';
import { EmptyState } from './shared/EmptyState';
import { StatusDot } from './shared/StatusDot';
import type { StatusDotStatus } from './shared/StatusDot';

const taskStatusMap: Record<string, StatusDotStatus> = {
  success: 'synced',
  failed: 'error',
  running: 'syncing',
  pending: 'pending',
  cancelled: 'idle',
  interrupted: 'error',
};

type HealthLevel = 'good' | 'warning' | 'critical';

function getHealthLevel(hasFailedTasks: boolean, schedulerRunning: boolean, diskUsagePercent: number | null): HealthLevel {
  if (!schedulerRunning && hasFailedTasks) return 'critical';
  if (diskUsagePercent !== null && diskUsagePercent > 90) return 'critical';
  if (hasFailedTasks || !schedulerRunning) return 'warning';
  if (diskUsagePercent !== null && diskUsagePercent > 75) return 'warning';
  return 'good';
}

function getHealthTooltipParts(schedulerRunning: boolean, diskUsagePercent: number | null, failedCount: number, t: (key: TranslationKey) => string): string[] {
  const parts: string[] = [];
  if (failedCount > 0) parts.push(`${failedCount} ${t('dashboardFailedTasksUnit')}`);
  if (diskUsagePercent !== null) parts.push(`${t('dashboardDiskUsage')} ${diskUsagePercent.toFixed(0)}%`);
  parts.push(schedulerRunning ? t('dashboardSchedulerRunning') : t('dashboardSchedulerStopped'));
  return parts;
}

export function DashboardView({ onToast }: { onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t, settings, docks, repositories, allSyncItems, schedulerStatus, refreshScheduler } = useConfig();
  const { onSyncEvent } = useNotifications();
  const navigate = useNavigate();
  const theme = useTheme();
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [diskData, setDiskData] = useState<DiskUsageResponse | null>(null);
  const [storageOverview, setStorageOverview] = useState<StorageOverview | null>(null);
  const [trend, setTrend] = useState<StorageTrendPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [wizardBannerDismissed, setWizardBannerDismissed] = useState(false);
  const [healthBannerDismissed, setHealthBannerDismissed] = useState(false);
  const [showRefreshBanner, setShowRefreshBanner] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const [togglingScheduler, setTogglingScheduler] = useState(false);
  const [showSchedulerConfirm, setShowSchedulerConfirm] = useState(false);
  const [checklistDismissed, setChecklistDismissed] = useState(() => {
    try { return (localStorage.getItem('repoharbor:checklistDismissed') ?? localStorage.getItem('repoharbor_checklist_dismissed')) === 'true'; } catch { return false; }
  });
  const inFlight = useRef(false);

  const fetchData = useCallback(async () => {
    if (inFlight.current) {
      setRefreshing(true);
      return;
    }
    inFlight.current = true;
    setRefreshing(true);
    try {
      const [summary, disk, overview, trendData] = await Promise.all([
        api.getDashboardSummary(),
        api.getDiskUsage(),
        api.getStorageOverview(),
        api.getStorageTrend(7),
      ]);
      setData(summary);
      setDiskData(disk);
      setStorageOverview(overview);
      setTrend(trendData);
      await refreshScheduler();
      setError(false);
      setLastUpdated(new Date().toISOString());
    } catch (e) {
      logger.error('dashboard: failed to fetch data:', e);
      setError(true);
    } finally {
      setLoading(false);
      setRefreshing(false);
      setTimeout(() => setShowRefreshBanner(false), 1000);
    }
  }, [refreshScheduler]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') fetchData();
    }, 30000);
    const tickInterval = setInterval(() => forceTick(v => v + 1), 15000);
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        setShowRefreshBanner(true);
        fetchData();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(interval);
      clearInterval(tickInterval);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [fetchData]);

  useEffect(() => {
    const unsubscribe = onSyncEvent((eventType) => {
      if (eventType === 'sync_completed' || eventType === 'sync_failed' || eventType === 'sync_partial') {
        fetchData();
      }
    });
    return unsubscribe;
  }, [onSyncEvent, fetchData]);

  useEffect(() => {
    if (docks.length > 0 && repositories.length > 0 && allSyncItems.length > 0 && (data?.status_counts.total ?? 0) > 0) {
      setChecklistDismissed(true);
      try { localStorage.setItem('repoharbor:checklistDismissed', 'true'); } catch { /* ignore */ }
    }
  }, [docks.length, repositories.length, allSyncItems.length, data?.status_counts.total]);

  const handleToggleScheduler = useCallback(async () => {
    const currentEnabled = schedulerStatus?.enabled ?? false;
    if (currentEnabled && data && data.status_counts.in_progress > 0) {
      setShowSchedulerConfirm(true);
      return;
    }
    setTogglingScheduler(true);
    try {
      await api.toggleScheduler(!currentEnabled);
      await fetchData();
      refreshScheduler();
    } catch (e) {
      logger.error('dashboard: scheduler toggle failed:', e);
      onToast({ message: t('dashboardSchedulerToggleFailed'), type: 'error' });
    } finally {
      setTogglingScheduler(false);
    }
  }, [schedulerStatus, fetchData, refreshScheduler, onToast, t, data]);

  const handleConfirmDisableScheduler = useCallback(async () => {
    setShowSchedulerConfirm(false);
    setTogglingScheduler(true);
    try {
      await api.toggleScheduler(false);
      await fetchData();
      refreshScheduler();
    } catch (e) {
      logger.error('dashboard: scheduler toggle failed:', e);
      onToast({ message: t('dashboardSchedulerToggleFailed'), type: 'error' });
    } finally {
      setTogglingScheduler(false);
    }
  }, [fetchData, refreshScheduler, onToast, t]);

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
  const diskUsagePercent = diskData && diskData.total_bytes > 0 ? (diskData.used_bytes / diskData.total_bytes) * 100 : null;
  const healthLevel = getHealthLevel(hasFailedTasks, schedulerRunning, diskUsagePercent);
  const setupStage = docks.length === 0 ? 0
    : repositories.length === 0 ? 1
    : allSyncItems.length === 0 ? 2
    : data.status_counts.total === 0 ? 3
    : 4;

  const taskStatusLabel: Record<string, string> = {
    success: t('taskStatusSuccess'),
    failed: t('taskStatusFailed'),
    running: t('taskStatusRunning'),
    pending: t('taskStatusPending'),
    cancelled: t('taskStatusCancelled'),
    interrupted: t('taskStatusInterrupted'),
  };

  const statCards = [
    { label: t('dashboardFailedLabel'), value: data.status_counts.failed, color: 'error.main' as const, path: '/repositories?filter=failed', icon: <ErrorOutlined sx={{ color: 'error.main', fontSize: 20 }} /> },
    { label: t('dashboardTotalLabel'), value: data.status_counts.total, color: undefined, path: '/repositories', icon: <AssessmentOutlined sx={{ fontSize: 20 }} /> },
    { label: t('dashboardSuccessLabel'), value: data.status_counts.success, color: 'success.main' as const, path: '/repositories?filter=success', icon: <CheckCircleOutlined sx={{ color: 'success.main', fontSize: 20 }} /> },
    { label: t('dashboardInProgressLabel'), value: data.status_counts.in_progress, color: undefined, path: '/tasks', icon: <SyncOutlined sx={{ color: 'info.main', fontSize: 20 }} /> },
  ];

  const healthConfig: Record<HealthLevel, { icon: typeof CheckCircleOutlined; color: string; bg: string; label: string; path: string }> = {
    good: { icon: CheckCircleOutlined, color: 'success.main', bg: 'success.light', label: t('dashboardHealthGood'), path: '/tasks' },
    warning: { icon: WarningOutlined, color: 'warning.main', bg: 'warning.light', label: t('dashboardHealthWarning'), path: hasFailedTasks ? '/tasks?filter=failed' : '/tasks' },
    critical: { icon: ErrorOutlined, color: 'error.main', bg: 'error.light', label: t('dashboardHealthCritical'), path: '/tasks?filter=failed' },
  };
  const HealthIcon = healthConfig[healthLevel].icon;
  const healthTooltipParts = getHealthTooltipParts(schedulerRunning, diskUsagePercent, data.status_counts.failed, t);

  const diskUsedBytes = diskData?.used_bytes ?? 0;
  const diskTotalBytes = diskData?.total_bytes ?? 1;
  const diskPercent = diskTotalBytes > 0 ? (diskUsedBytes / diskTotalBytes) * 100 : 0;
  const donutData = diskTotalBytes > 0
    ? [{ name: t('storageUsed'), value: diskUsedBytes }, { name: t('storageAvailable'), value: Math.max(0, diskTotalBytes - diskUsedBytes) }]
    : [];

  const daysUntilFull = storageOverview?.days_until_full ?? null;
  const syncSuccessRate = data.sync_success_rate ?? 0;

  const trendGrowth = trend.length >= 2
    ? trend[trend.length - 1].total_dock_path_size - trend[0].total_dock_path_size
    : 0;
  const storageColors = [theme.palette.primary.main, theme.palette.mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)'];
  const sparklineData = trend.map((p, i) => ({ x: i, y: p.total_dock_path_size }));

  const recentTasks = data.recent_tasks;
  const visibleTasks = recentTasks.slice(0, 5);

  return (
    <PageContainer>
      {/* Header with refresh button + timestamp (2-2, 2-3) */}
      <PageHeader
        title={t('dashboardTitle')}
        actions={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {lastUpdated && (
              <Typography variant="caption" color="text.secondary">
                {t('dashboardLastUpdated')}: {formatRelativeTime(lastUpdated, t)}
              </Typography>
            )}
            <IconButton size="small" aria-label={t('ariaRefresh')} onClick={fetchData} disabled={refreshing}>
              {refreshing ? <CircularProgress size={20} /> : <RefreshOutlined />}
            </IconButton>
          </Box>
        }
      />

      {/* Background tab return banner (2-4) */}
      {showRefreshBanner && (
        <Alert severity="info" sx={{ mb: 2 }}>{t('dashboardRefreshing')}</Alert>
      )}

      {/* Wizard skipped banner */}
      {settings?.wizard_completed === 'true' && docks.length === 0 && !wizardBannerDismissed && (
        <Alert severity="info" sx={{ mb: 3 }} onClose={() => setWizardBannerDismissed(true)}
          action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate('/docks')}>{t('docks')}</Button>}>
          {t('wizardSkippedBanner')}
        </Alert>
      )}

      {/* Health banner if warning/critical (2-7) */}
      {healthLevel !== 'good' && !healthBannerDismissed && (
        <Alert severity={healthLevel === 'critical' ? 'error' : 'warning'} sx={{ mb: 3 }}
          icon={<HealthIcon />}
          onClose={() => setHealthBannerDismissed(true)}
          action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate(healthConfig[healthLevel].path)}>{t('dashboardViewDetails')}</Button>}>
          {healthConfig[healthLevel].label}
        </Alert>
      )}

      {/* Getting Started checklist (ONB-019) */}
      {settings?.wizard_completed === 'true' && !checklistDismissed && setupStage >= 1 && setupStage <= 3 && (
        <Card sx={{ mb: 3 }}>
          <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
              <Typography variant="h2">{t('gettingStartedTitle')}</Typography>
              <IconButton size="small" aria-label={t('close')} onClick={() => {
                setChecklistDismissed(true);
                try { localStorage.setItem('repoharbor:checklistDismissed', 'true'); } catch { /* ignore */ }
              }}>
                <CloseOutlined />
              </IconButton>
            </Box>
            <List>
              {[
                { label: t('gettingStartedCreateDock'), done: docks.length > 0, path: '/docks' },
                { label: t('gettingStartedAddRepo'), done: repositories.length > 0, path: '/repositories' },
                { label: t('gettingStartedCreateSyncItem'), done: allSyncItems.length > 0, path: '/sync-items' },
                { label: t('gettingStartedFirstSync'), done: data.status_counts.total > 0, path: '/tasks' },
              ].map((item, idx) => (
                <ListItem key={idx} disablePadding={item.done ? false : true} aria-label={`${item.label} ${item.done ? t('completedState') : t('notCompletedState')}`}>
                  {item.done ? (
                    <>
                      <ListItemIcon sx={{ minWidth: 36 }}>
                        <CheckCircleOutlined color="success" />
                      </ListItemIcon>
                      <Typography variant="body2" sx={{ textDecoration: 'line-through', color: 'text.secondary' }}>
                        {item.label}
                      </Typography>
                    </>
                  ) : (
                    <ListItemButton onClick={() => navigate(item.path)}>
                      <ListItemIcon sx={{ minWidth: 36 }}>
                        <RadioButtonUncheckedOutlined color="disabled" />
                      </ListItemIcon>
                      <Typography variant="body2">
                        {item.label}
                      </Typography>
                    </ListItemButton>
                  )}
                </ListItem>
              ))}
            </List>
          </CardContent>
        </Card>
      )}

      {/* Empty state for fresh install (2-15) */}
      {setupStage === 0 ? (
        <EmptyState
          icon={<RocketLaunchOutlined sx={{ fontSize: 64, color: 'primary.main' }} />}
          title={t('dashboardNoReposTitle')}
          description={t('dashboardNoReposDescription')}
          action={<Button variant="contained" onClick={() => navigate('/docks')}>{t('createDock')}</Button>}
        />
      ) : (
        <>
          {setupStage === 1 && (
            <Alert severity="info" sx={{ mb: 3 }} action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate('/repositories')}>{t('addRepo')}</Button>}>
              {t('gettingStartedAddRepo')}
            </Alert>
          )}
          {setupStage === 2 && (
            <Alert severity="info" sx={{ mb: 3 }} action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate('/sync-items')}>{t('syncItems')}</Button>}>
              {t('gettingStartedCreateSyncItem')}
            </Alert>
          )}
          {setupStage === 3 && (
            <Alert severity="info" sx={{ mb: 3 }} action={<Button color="inherit" variant="outlined" size="small" onClick={() => navigate('/tasks')}>{t('tasks')}</Button>}>
              {t('gettingStartedFirstSync')}
            </Alert>
          )}
          {/* Status cards row (2-7, 2-13, 2-17) */}
          <Box sx={{ display: 'flex', gap: 2, mb: 3, flexWrap: { xs: 'wrap', md: 'nowrap' } }}>
            <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', flex: { xs: '1 1 100%', md: '1 1 auto' } }}>
              {statCards.map(card => (
                <Card key={card.label} sx={{ minWidth: 120, flex: { xs: '1 1 100%', md: '1 1 150px' }, minHeight: 100, '&:hover': { boxShadow: 3 } }}>
                  <CardActionArea onClick={() => navigate(card.path)}>
                    <CardContent sx={{ p: 2, '&:last-child': { pb: 2 }, display: 'flex', alignItems: 'center', gap: 1 }}>
                      {card.icon}
                      <Box>
                        <Typography variant="h3" color={card.color}>{card.value}</Typography>
                        <Typography variant="body2" color="text.secondary">{card.label}</Typography>
                      </Box>
                    </CardContent>
                  </CardActionArea>
                </Card>
              ))}
            </Box>
            {/* Health card (2-7: good = inline, warning/critical = banner above) */}
            {healthLevel === 'good' && (
              <Card sx={{ flex: { xs: '1 1 100%', md: '0 0 280px' }, minHeight: 100, '&:hover': { boxShadow: 3 } }}>
                <Tooltip title={healthTooltipParts.join(' · ')}>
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
                </Tooltip>
              </Card>
            )}
          </Box>

          <Box sx={{ mb: 2 }}>
            <Typography variant="body2" color={schedulerRunning ? 'success.main' : 'warning.main'}>
              {t('schedulerStatus')}: {schedulerRunning ? t('schedulerActive') : t('schedulerPaused')}
            </Typography>
          </Box>

          {/* Storage summary (2-8: above recent tasks, 2-1: donut, 2-18: platform labels, 2-21: sparkline, 2-22: sync rate, 2-23: days until full) */}
          <Card sx={{ mb: 3, '&:hover': { boxShadow: 3 } }}>
            <CardActionArea onClick={() => navigate('/storage-stats')}>
              <CardContent sx={{ p: 2, '&:last-child': { pb: 2 } }}>
                <Typography variant="h2">{t('dashboardStorage')}</Typography>
                {data.storage_summary.total_size === 0 && !diskData ? (
                  <EmptyState title={t('dashboardNoStorage')} />
                ) : (
                  <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, mt: 1, flexWrap: 'wrap' }}>
                    {/* Donut chart (2-1) */}
                    {donutData.length > 0 && (
                      <Box sx={{ width: 120, height: 120, flexShrink: 0, position: 'relative' }}>
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={donutData} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={55} paddingAngle={2}>
                              {donutData.map((_, idx) => (
                                <Cell key={idx} fill={storageColors[idx % storageColors.length]} />
                              ))}
                            </Pie>
                          </PieChart>
                        </ResponsiveContainer>
                        <Box sx={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', textAlign: 'center' }}>
                          <Typography variant="h6">{diskPercent.toFixed(0)}%</Typography>
                        </Box>
                      </Box>
                    )}
                    <Box sx={{ flex: 1, minWidth: 200 }}>
                      <Typography variant="h3">{formatSize(diskUsedBytes)}</Typography>
                      <Typography variant="body2" color="text.secondary">
                        {t('dashboardUsedOf')} {formatSize(diskTotalBytes)}
                      </Typography>

                      {/* Sparkline (2-21) */}
                      {sparklineData.length >= 2 && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                          <Box sx={{ width: 100, height: 30 }}>
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={sparklineData}>
                                <Line type="monotone" dataKey="y" stroke={trendGrowth >= 0 ? theme.palette.success.main : theme.palette.error.main} strokeWidth={1.5} dot={false} />
                              </LineChart>
                            </ResponsiveContainer>
                          </Box>
                          <Typography variant="caption" sx={{ color: trendGrowth >= 0 ? 'success.main' : 'error.main' }}>
                            {trendGrowth >= 0 ? '+' : ''}{formatSize(Math.abs(trendGrowth))} (7d)
                          </Typography>
                        </Box>
                      )}

                      {/* Sync success rate (2-22) */}
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                        <Typography variant="caption" color="text.secondary">{t('dashboardSyncSuccessRate')}:</Typography>
                        <Typography variant="caption" fontWeight={600}>
                          {data.status_counts.total === 0 ? '—' : `${syncSuccessRate.toFixed(1)}%`}
                        </Typography>
                      </Box>

                      {/* Days until full (2-23) */}
                      {daysUntilFull !== null && (
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                          <Typography variant="caption" color="text.secondary">{t('dashboardDaysUntilFull')}:</Typography>
                          <Typography variant="caption" fontWeight={600} color={daysUntilFull < 30 ? 'error.main' : daysUntilFull < 90 ? 'warning.main' : 'text.secondary'}>
                            {t('dashboardEstDays').replace('{count}', String(daysUntilFull))}
                          </Typography>
                          {daysUntilFull < 30 && <WarningOutlined sx={{ fontSize: 14, color: 'error.main' }} />}
                        </Box>
                      )}

                      {/* Platform breakdown (2-18: platform label width) */}
                      {data.storage_summary.per_platform.map(p => (
                        <Box key={p.platform} sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.5, mt: 0.5 }}>
                          <Tooltip title={platformDisplayName(p.platform)}>
                            <Typography variant="caption" sx={(theme) => ({ minWidth: theme.spacing(7.5), maxWidth: theme.spacing(15), overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' })}>{platformDisplayName(p.platform)}</Typography>
                          </Tooltip>
                          <LinearProgress variant="determinate" value={p.percentage} sx={{ flex: 1 }} />
                          <Typography variant="caption">{formatSize(p.size)}</Typography>
                        </Box>
                      ))}
                    </Box>
                  </Box>
                )}
              </CardContent>
            </CardActionArea>
          </Card>

          {/* Recent tasks (2-8: after storage, 2-11: progressive disclosure, 2-12: no dedup, 2-16: dividers, 2-19: keyboard) */}
          <Box sx={{ mb: 3 }}>
            <Typography variant="h2" sx={{ mb: 1 }}>{t('dashboardRecentTasks')}</Typography>
            {recentTasks.length === 0 ? (
              <EmptyState title={t('dashboardNoTasks')} />
            ) : (
              <>
                <List>
                  {visibleTasks.map((task, idx) => {
                    const dockName = task.dock_id ? docks.find(d => d.id === task.dock_id)?.name : undefined;
                    return (
                      <ListItem key={task.task_id} divider={idx < visibleTasks.length - 1} disablePadding>
                        <ListItemButton onClick={() => navigate(`/tasks?task_id=${task.task_id}`)} sx={{ py: 1, px: 0, alignItems: 'center', gap: 1 }}>
                          <StatusDot status={taskStatusMap[task.status] ?? 'idle'} size="small" />
                          <Typography variant="body2" sx={{ flex: '0 1 auto' }}>{task.repo_name}</Typography>
                          <Typography variant="caption" color="text.secondary">{taskStatusLabel[task.status] ?? task.status}</Typography>
                          {dockName && <Typography variant="caption" color="text.secondary">· {dockName}</Typography>}
                          {task.executed_at && (
                            <Typography variant="caption" color="text.secondary">· {formatRelativeTime(task.executed_at, t)}</Typography>
                          )}
                        </ListItemButton>
                      </ListItem>
                    );
                  })}
                </List>
                {recentTasks.length > 5 && (
                  <Button size="small" onClick={() => navigate('/tasks')} sx={{ mt: 1 }}>{t('dashboardViewAll')}</Button>
                )}
              </>
            )}
          </Box>

          {/* Action buttons (2-6: view failed, 2-5: scheduler toggle) */}
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <Button variant="contained" size="small" onClick={() => navigate('/repositories')}>{t('dashboardGoToRepositories')}</Button>
            <Button variant="outlined" size="small" onClick={() => navigate('/tasks')}>{t('dashboardGoToTasks')}</Button>
            <Button
              variant="outlined"
              size="small"
              onClick={handleToggleScheduler}
              disabled={togglingScheduler}
              startIcon={togglingScheduler ? <CircularProgress size={16} /> : <PowerSettingsNewOutlined />}
            >
              {schedulerRunning ? t('dashboardSchedulerRunning') : t('dashboardSchedulerStopped')}
            </Button>
            {hasFailedTasks && (
              <Button variant="outlined" size="small" color="error" onClick={() => navigate('/tasks?filter=failed')}>
                {t('dashboardViewFailed')}
              </Button>
            )}
          </Box>
        </>
      )}
      <Dialog open={showSchedulerConfirm} onClose={() => setShowSchedulerConfirm(false)}>
        <DialogTitle>{t('confirmDisableScheduler')}</DialogTitle>
        <DialogContent>
          <Typography>{t('confirmDisableSchedulerMsg').replace('{count}', String(data?.status_counts.in_progress ?? 0))}</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setShowSchedulerConfirm(false)}>{t('cancel')}</Button>
          <Button color="error" variant="contained" onClick={handleConfirmDisableScheduler}>{t('confirmDisableScheduler')}</Button>
        </DialogActions>
      </Dialog>
    </PageContainer>
  );
}
