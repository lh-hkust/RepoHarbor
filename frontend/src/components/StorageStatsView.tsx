import { useState, useEffect, useCallback, useRef, useId } from 'react';
import { useNavigate, Link as RouterLink } from 'react-router-dom';
import {
  PieChart, Pie, Cell, Tooltip, Legend,
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  BarChart, Bar, ResponsiveContainer,
} from 'recharts';
import { Box, Card, CardContent, Typography, Button, Chip, LinearProgress, CircularProgress, Tabs, Tab, Select, MenuItem, TableContainer, Table, TableHead, TableBody, TableRow, TableCell, Alert, Tooltip as MuiTooltip, Breadcrumbs } from '@mui/material';
import { EmptyState, StatusDot } from './shared';
import { PageContainer } from './shared/PageContainer';
import RefreshIcon from '@mui/icons-material/Refresh';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import WarningIcon from '@mui/icons-material/Warning';
import InsertDriveFileOutlined from '@mui/icons-material/InsertDriveFileOutlined';
import DnsOutlined from '@mui/icons-material/DnsOutlined';
import DescriptionOutlined from '@mui/icons-material/DescriptionOutlined';
import StorageOutlined from '@mui/icons-material/StorageOutlined';
import CachedOutlined from '@mui/icons-material/CachedOutlined';
import SourceOutlined from '@mui/icons-material/SourceOutlined';
import SyncOutlined from '@mui/icons-material/SyncOutlined';
import NavigateNextIcon from '@mui/icons-material/NavigateNext';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import { api } from '../api';
import { ApiRequestError } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useChartTheme } from '../hooks/useChartTheme';
import { formatSize, platformDisplayName } from '../utils/format';
import type {
  StorageStats, DockStorageStats, DiskUsageResponse, DockDiskUsage,
  StorageOverview, StorageTrendPoint, StorageByPlatformItem, StorageTopRepoItem,
  StorageAnalysisDockRepoItem, SyncItem,
} from '../domain';
import type { TranslationKey } from '../i18n';
import { logger } from '../utils/logger';
import { useSseReconnect } from '../hooks/useSseReconnect';

type StatsTab = 'overview' | 'trend';

function getChartTooltipStyle(theme: ReturnType<typeof useChartTheme>) {
  return {
    background: theme.surface3,
    border: 'none',
    borderRadius: 4,
    color: theme.textColor,
  } as const;
}

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    const update = () => setWidth(el.clientWidth);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  return { ref, width };
}

function StatIcon({ type }: { type: 'dock' | 'files' | 'size' | 'cache' | 'repos' | 'sync' }) {
  const icons: Record<string, JSX.Element> = {
    dock: <DnsOutlined />,
    files: <DescriptionOutlined />,
    size: <StorageOutlined />,
    cache: <CachedOutlined />,
    repos: <SourceOutlined />,
    sync: <SyncOutlined />,
  };
  return <Box sx={{ color: 'text.secondary' }}>{icons[type]}</Box>;
}

function DockCard({
  dock, diskUsage, t, onClick,
}: {
  dock: DockStorageStats;
  diskUsage?: DockDiskUsage;
  t: (key: TranslationKey) => string;
  onClick?: () => void;
}) {
  const usedPercent = diskUsage && diskUsage.total_bytes > 0
    ? (diskUsage.used_bytes / diskUsage.total_bytes) * 100
    : 0;
  const isLow = usedPercent > 90;
  const barColor = usedPercent > 90 ? 'error' : usedPercent > 75 ? 'warning' : 'primary';

  return (
    <Card sx={{ cursor: onClick ? 'pointer' : 'default', '&:hover': { transform: 'translateY(-1px)' } }} onClick={onClick}>
      <Box sx={{ height: 6, bgcolor: 'divider', borderRadius: '6px 6px 0 0' }} />
      <CardContent sx={{ p: 2 }}>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
          <MuiTooltip title={t('storageRoot')}>
            <Typography variant="subtitle2">{dock.dock_name}</Typography>
          </MuiTooltip>
          {dock.last_synced_at && (
            <Typography variant="caption" color="text.secondary">{new Date(dock.last_synced_at).toLocaleDateString()}</Typography>
          )}
        </Box>
        {diskUsage?.root_path && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }} title={diskUsage.root_path}>{diskUsage.root_path}</Typography>
        )}
        <Box sx={{ display: 'flex', gap: 2, mb: 1 }}>
          <Box>
            <Typography variant="caption" color="text.secondary">{t('storageItems')}</Typography>
            <Typography variant="body2">{dock.sync_items_count}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary">{t('storageFiles')}</Typography>
            <Typography variant="body2">{dock.dock_path_size.files_count.toLocaleString()}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageDockPathSize')}<MuiTooltip title={t('storageDockPathSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            <Typography variant="body2">
              {formatSize(dock.dock_path_size.total_size)}
              {dock.dock_path_size.total_size !== dock.sync_items_size.total && (
                <Box component="span" title={t('storageSizeDiffHint')} sx={{ ml: 0.5, display: 'inline-flex', verticalAlign: 'middle' }}><WarningIcon sx={{ fontSize: 'small', color: 'warning.main' }} /></Box>
              )}
            </Typography>
          </Box>
        </Box>
        <Box sx={{ display: 'flex', gap: 2, mb: 1 }}>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('sourceSize')}<MuiTooltip title={t('sourceSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            <Typography variant="body2">{formatSize(dock.sync_items_size.source_size)}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('releaseSize')}<MuiTooltip title={t('releaseSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            <Typography variant="body2">{formatSize(dock.sync_items_size.release_size)}</Typography>
          </Box>
          <Box>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageSyncItemsSize')}<MuiTooltip title={t('storageSyncItemsSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            <Typography variant="body2">{formatSize(dock.sync_items_size.total)}</Typography>
          </Box>
        </Box>
        {diskUsage && (
          <Box sx={{ mt: 1 }}>
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
              <Typography variant="caption" color="text.secondary">{t('storageDiskUsage')}</Typography>
              <Typography variant="caption" color={`${barColor}.main`}>{Math.round(usedPercent)}%</Typography>
            </Box>
            <LinearProgress variant="determinate" value={usedPercent} color={barColor} sx={{ height: 8, borderRadius: 4 }} />
            <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 0.5 }}>
              <Typography variant="caption">{t('storageUsed')}: {formatSize(diskUsage.used_bytes)}</Typography>
              <Typography variant="caption">{t('storageAvailable')}: {formatSize(diskUsage.available_bytes)}</Typography>
            </Box>
            {isLow && (
              <Typography variant="caption" color="error.main" sx={{ mt: 0.5, display: 'block' }}>{t('diskUsageLowSpaceWarning')}</Typography>
            )}
          </Box>
        )}
      </CardContent>
    </Card>
  );
}

function OverviewTab({
  stats, overview, overviewError, onRetryOverview, diskUsage, t, theme,
  onDockClick, onRepoClick, platformData, platformError, onRetryPlatform,
  topRepos, topReposError, onRetryTopRepos, selectedPlatform, setSelectedPlatform,
  lastCacheCleanup, cacheTtlDays,
}: {
  stats: StorageStats | null;
  overview: StorageOverview | null;
  overviewError: string | null;
  onRetryOverview: () => void;
  diskUsage: DiskUsageResponse | null;
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  onDockClick: (dockId: string, dockName: string) => void;
  onRepoClick: (repoId: string) => void;
  platformData: StorageByPlatformItem[];
  platformError: string | null;
  onRetryPlatform: () => void;
  topRepos: StorageTopRepoItem[];
  topReposError: string | null;
  onRetryTopRepos: () => void;
  selectedPlatform: string | null;
  setSelectedPlatform: (platform: string | null) => void;
  lastCacheCleanup: string | null;
  cacheTtlDays: number | null;
}) {
  const [showAllRepos, setShowAllRepos] = useState(false);
  const [showAllDocks, setShowAllDocks] = useState(false);
  const [platformRepos, setPlatformRepos] = useState<StorageTopRepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();
  const { ref: donutRef, width: donutWidth } = useContainerWidth<HTMLDivElement>();

  if (!stats) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>;

  const overallUsedPercent = diskUsage && diskUsage.total_bytes > 0
    ? (diskUsage.used_bytes / diskUsage.total_bytes) * 100
    : 0;
  const cacheUsedPercent = diskUsage?.cache && diskUsage.cache.total_bytes > 0
    ? (diskUsage.cache.used_bytes / diskUsage.cache.total_bytes) * 100
    : 0;
  const programDataSize = overview?.program_data_size ?? 0;
  const programDataPercent = diskUsage && diskUsage.total_bytes > 0 && programDataSize > 0
    ? (programDataSize / diskUsage.total_bytes) * 100
    : 0;
  const cachePartitionPercent = diskUsage && diskUsage.total_bytes > 0 && stats.cache_size > 0
    ? (stats.cache_size / diskUsage.total_bytes) * 100
    : 0;

  const pieData = diskUsage
    ? [
        { name: t('storageUsed'), value: diskUsage.used_bytes },
        { name: t('storageAvailable'), value: diskUsage.available_bytes },
      ]
    : [];

  const handlePlatformClick = async (platform: string) => {
    if (selectedPlatform === platform) {
      setSelectedPlatform(null);
      return;
    }
    setSelectedPlatform(platform);
    setReposLoading(true);
    try {
      const data = await api.getStorageTopRepos(100);
      setPlatformRepos(data.filter((r: StorageTopRepoItem) => r.platform === platform));
    } catch (e) {
      logger.error('storage stats: platform repos fetch failed:', e);
      setPlatformRepos([]);
    } finally {
      setReposLoading(false);
    }
  };

  const topReposToShow = showAllRepos ? topRepos : topRepos.slice(0, 5);
  const docksToShow = showAllDocks ? stats.docks : stats.docks.slice(0, 5);

  const cacheBarColor = cacheUsedPercent > 90 ? 'error' : cacheUsedPercent > 75 ? 'warning' : 'info';
  const programDataBarColor = programDataPercent > 90 ? 'error' : programDataPercent > 75 ? 'warning' : 'info';

  return (
    <>
      {overviewError && (
        <Alert severity="error" sx={{ mb: 2 }}
          action={<Button color="inherit" variant="outlined" size="small" onClick={onRetryOverview}>{t('retry')}</Button>}>
          {t('storageOverviewLoadError')}
        </Alert>
      )}
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        {overview?.last_snapshot_at && (
          <Typography variant="caption" color="text.secondary">
            {overview.snapshot_age_seconds != null && overview.snapshot_age_seconds < 60
              ? t('storageDataFresh')
              : `${t('storageLastSnapshot')}: ${overview.last_snapshot_at.substring(11, 19)}`}
          </Typography>
        )}
      </Box>

      <Box sx={{ display: 'flex', flexDirection: { xs: 'column', md: 'row' }, gap: 2, mb: 2, alignItems: 'flex-start' }}>
        <Box sx={{ flex: { md: 2 }, minWidth: 0 }}>
          <Card>
            <CardContent sx={{ p: 2 }}>
              <Box sx={{ position: 'relative', display: 'flex', justifyContent: 'center' }} ref={donutRef} role="img" aria-label={t('storageUsed') + ': ' + Math.round(overallUsedPercent) + '%'}>
                {pieData.length > 0 && donutWidth > 0 && (
                  <PieChart width={donutWidth} height={140}>
                    <Pie
                      data={pieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={62}
                      paddingAngle={2}
                      dataKey="value"
                      startAngle={90}
                      endAngle={-270}
                    >
                      <Cell fill={overallUsedPercent > 90 ? theme.danger : overallUsedPercent > 75 ? theme.warning : theme.colors[0]} />
                      <Cell fill={theme.surface3} />
                    </Pie>
                    <Tooltip
                      formatter={(value) => formatSize(Number(Array.isArray(value) ? value[0] : value))}
                      contentStyle={getChartTooltipStyle(theme)}
                    />
                  </PieChart>
                )}
                <Box sx={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', textAlign: 'center' }}>
                  <Typography variant="h4" color={overallUsedPercent > 90 ? 'error.main' : overallUsedPercent > 75 ? 'warning.main' : 'primary.main'}>{Math.round(overallUsedPercent)}%</Typography>
                  <Typography variant="caption" color="text.secondary">{t('storageUsed')}</Typography>
                </Box>
              </Box>
              <Box sx={{ mt: 1, display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">{t('storageUsed')}</Typography>
                  <Typography variant="body2">{diskUsage ? formatSize(diskUsage.used_bytes) : '—'}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">{t('storageAvailable')}</Typography>
                  <Typography variant="body2">{diskUsage ? formatSize(diskUsage.available_bytes) : '—'}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="body2" color="text.secondary">{t('diskUsageTotal')}</Typography>
                  <Typography variant="body2">{diskUsage ? formatSize(diskUsage.total_bytes) : '—'}</Typography>
                </Box>
              </Box>
            </CardContent>
          </Card>
        </Box>

        <Box sx={{ flex: { md: 3 }, minWidth: 0 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>{t('storageKeyStats')}</Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 1.5 }}>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="dock" />
                <Box>
                  <Typography variant="caption" color="text.secondary">{t('storageTotalDocks')}</Typography>
                  <Typography variant="h4">{stats.total_docks}</Typography>
                </Box>
              </CardContent>
            </Card>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="repos" />
                <Box>
                  <Typography variant="caption" color="text.secondary">{t('storageTotalRepos')}</Typography>
                  <Typography variant="h4">{overview?.total_repos ?? stats.total_repos}</Typography>
                </Box>
              </CardContent>
            </Card>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="sync" />
                <Box>
                  <Typography variant="caption" color="text.secondary">{t('storageTotalSyncItems')}</Typography>
                  <Typography variant="h4">{stats.total_sync_items}</Typography>
                </Box>
              </CardContent>
            </Card>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="size" />
                <Box>
                  <Typography variant="caption" color="text.secondary">{t('storageTotalSize')}</Typography>
                  <Typography variant="h4">{formatSize(stats.dock_path_size.total_size)}</Typography>
                </Box>
              </CardContent>
            </Card>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="cache" />
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageCacheSize')}<MuiTooltip title={t('storageCacheHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
                  <Typography variant="h4">{formatSize(stats.cache_size)}</Typography>
                </Box>
              </CardContent>
            </Card>
            <Card>
              <CardContent sx={{ display: 'flex', gap: 1, alignItems: 'center', p: 2 }}>
                <StatIcon type="size" />
                <Box>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageProgramData')}<MuiTooltip title={t('storageProgramDataHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
                  <Typography variant="h4">{formatSize(overview?.program_data_size ?? 0)}</Typography>
                </Box>
              </CardContent>
            </Card>
          </Box>
        </Box>
      </Box>

      <Box sx={{ display: 'flex', gap: 2, mb: 2 }}>
        <Card sx={{ flex: 1, borderLeft: `3px solid ${theme.gridColor}` }}>
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: theme.colors[0] }} />
              <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('sourceSize')}<MuiTooltip title={t('sourceSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            </Box>
            <Typography variant="h4">{formatSize(stats.sync_items_size.source_size)}</Typography>
            <Typography variant="caption" color="text.secondary">{t('storageSourceCount')}: {stats.sync_items_size.source_count}</Typography>
          </CardContent>
        </Card>
        <Card sx={{ flex: 1, borderLeft: `3px solid ${theme.gridColor}` }}>
          <CardContent sx={{ p: 2 }}>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
              <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: theme.colors[1] }} />
              <Typography variant="body2" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('releaseSize')}<MuiTooltip title={t('releaseSizeHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
            </Box>
            <Typography variant="h4">{formatSize(stats.sync_items_size.release_size)}</Typography>
            <Typography variant="caption" color="text.secondary">{t('storageReleaseCount')}: {stats.sync_items_size.release_count}</Typography>
          </CardContent>
        </Card>
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', md: '1fr 1fr' }, gap: 2, mb: 2 }}>
        {diskUsage?.cache && (
          <Card>
            <CardContent sx={{ p: 2 }}>
              <Typography variant="h6" sx={{ mb: 1 }}>{t('storageCacheDir')}</Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', mb: 1 }}>
                {t('storageCacheAutoClean')}
                <MuiTooltip title={t('storageCacheHint')}>
                  <InfoOutlinedIcon fontSize="small" sx={{ ml: 0.5, color: 'text.disabled' }} />
                </MuiTooltip>
              </Typography>
              {overview?.cache_dir_path && (
                <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}><InsertDriveFileOutlined sx={{ fontSize: 'small' }} /> {overview.cache_dir_path}</Typography>
              )}
              <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', justifyContent: 'space-between', mb: 1 }}>
                <Box component="span" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
                  {t('lastCacheCleanup')}
                  <MuiTooltip title={cacheTtlDays ? `${t('settingsHelpCacheTtlDays')} (${cacheTtlDays}d)` : t('settingsHelpCacheTtlDays')}>
                    <InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} />
                  </MuiTooltip>
                </Box>
                <Typography component="span" variant="caption">
                  {lastCacheCleanup ? new Date(lastCacheCleanup).toLocaleString() : t('neverCleaned')}
                </Typography>
              </Typography>
              <Box sx={{ display: 'flex', gap: 2 }}>
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageCacheSize')}<MuiTooltip title={t('storageCacheHint')}><InfoOutlinedIcon sx={{ fontSize: 12, color: 'text.disabled' }} /></MuiTooltip></Typography>
                    <Typography variant="body2">{formatSize(stats.cache_size)}</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="caption" color="text.secondary">{t('storageUsed')}</Typography>
                    <Typography variant="body2">{formatSize(diskUsage.cache.used_bytes)}</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="caption" color="text.secondary">{t('storageAvailable')}</Typography>
                    <Typography variant="body2">{formatSize(diskUsage.cache.available_bytes)}</Typography>
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                    <Typography variant="caption" color="text.secondary">{t('diskUsageTotal')}</Typography>
                    <Typography variant="body2">{formatSize(diskUsage.cache.total_bytes)}</Typography>
                  </Box>
                </Box>
                <Box sx={{ flex: 1 }}>
                  {cachePartitionPercent > 0 && (
                    <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
                      {t('storageDiskUsage')}: {cachePartitionPercent.toFixed(1)}%
                    </Typography>
                  )}
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">{t('storageDiskUsage')}</Typography>
                    <Typography variant="caption" color={`${cacheBarColor}.main`}>
                      {Math.round(cacheUsedPercent)}%
                    </Typography>
                  </Box>
                  <LinearProgress variant="determinate" value={cacheUsedPercent} color={cacheBarColor} sx={{ height: 8, borderRadius: 4 }} />
                </Box>
              </Box>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardContent sx={{ p: 2 }}>
            <Typography variant="h6" sx={{ mb: 1, display: 'flex', alignItems: 'center', gap: 0.5 }}>{t('storageProgramData')}<MuiTooltip title={t('storageProgramDataHint')}><InfoOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled' }} /></MuiTooltip></Typography>
            {overview?.data_dir_path && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mb: 1 }}><InsertDriveFileOutlined sx={{ fontSize: 'small' }} /> {overview.data_dir_path}</Typography>
            )}
            <Box sx={{ display: 'flex', gap: 2 }}>
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="caption" color="text.secondary">{t('storageTotalSize')}</Typography>
                  <Typography variant="body2">{formatSize(programDataSize)}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="caption" color="text.secondary">{t('storageUsed')}</Typography>
                  <Typography variant="body2">{overview ? formatSize(overview.disk_used_bytes) : '—'}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="caption" color="text.secondary">{t('storageAvailable')}</Typography>
                  <Typography variant="body2">{overview ? formatSize(overview.disk_available_bytes) : '—'}</Typography>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between' }}>
                  <Typography variant="caption" color="text.secondary">{t('diskUsageTotal')}</Typography>
                  <Typography variant="body2">{overview ? formatSize(overview.disk_total_bytes) : '—'}</Typography>
                </Box>
              </Box>
              <Box sx={{ flex: 1 }}>
                {programDataPercent > 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ mb: 0.5, display: 'block' }}>
                    {t('storageDiskUsage')}: {programDataPercent.toFixed(1)}%
                  </Typography>
                )}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">{t('storageDiskUsage')}</Typography>
                  <Typography variant="caption" color={`${programDataBarColor}.main`}>
                    {Math.round(programDataPercent)}%
                  </Typography>
                </Box>
                <LinearProgress variant="determinate" value={programDataPercent} color={programDataBarColor} sx={{ height: 8, borderRadius: 4, animation: programDataPercent > 90 ? 'pulse 2s ease-in-out infinite' : 'none' }} />
              </Box>
            </Box>
          </CardContent>
        </Card>
      </Box>

      {platformError && (
        <Alert severity="error" sx={{ mb: 2 }}
          action={<Button color="inherit" variant="outlined" size="small" onClick={onRetryPlatform}>{t('retry')}</Button>}>
          {t('storagePlatformLoadError')}
        </Alert>
      )}
      {platformData.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Typography variant="h6" sx={{ mb: 1 }}>{t('storagePlatformTitle')}</Typography>
          <Box sx={{ width: '100%', overflow: 'hidden' }} ref={chartRef}>
            {chartWidth > 0 && (
              <BarChart width={chartWidth} height={Math.max(200, platformData.length * 50)} data={platformData} layout="vertical" margin={{ top: 10, right: 20, bottom: 10, left: 80 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.gridColor} horizontal={false} />
                <XAxis
                  type="number"
                  stroke={theme.axisColor}
                  tick={{ fill: theme.textColor, fontSize: 12 }}
                  tickFormatter={(v: number) => formatSize(v)}
                />
                <YAxis
                  type="category"
                  dataKey="platform"
                  stroke={theme.axisColor}
                  tick={{ fill: theme.textColor, fontSize: 12 }}
                  width={80}
                />
                <Tooltip
                  contentStyle={getChartTooltipStyle(theme)}
                  formatter={(value, name) => [formatSize(Number(Array.isArray(value) ? value[0] : value)), name ?? '']}
                />
                <Legend
                  wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                  formatter={(value) => <span style={{ color: theme.textColor }}>{value}</span>}
                />
                <Bar dataKey="source_size" name={t('sourceSize')} stackId="a" fill={theme.colors[0]} radius={[0, 6, 6, 0]} onClick={(data) => handlePlatformClick((data as { platform?: string }).platform ?? '')} cursor="pointer" />
                <Bar dataKey="release_size" name={t('releaseSize')} stackId="a" fill={theme.colors[1]} radius={[0, 6, 6, 0]} onClick={(data) => handlePlatformClick((data as { platform?: string }).platform ?? '')} cursor="pointer" />
              </BarChart>
            )}
          </Box>

          <Box>
            <Box sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr', gap: 1, pb: 1, borderBottom: 1, borderColor: 'divider' }}>
              <Typography variant="caption">{t('storageTopRepoPlatform')}</Typography>
              <Typography variant="caption">{t('storagePlatformTotalSize')}</Typography>
              <Typography variant="caption">{t('storagePlatformSourceSize')}</Typography>
              <Typography variant="caption">{t('storagePlatformReleaseSize')}</Typography>
              <Typography variant="caption">{t('storagePlatformRepoCount')}</Typography>
            </Box>
            {platformData.map((item, i) => (
              <Box
                key={item.platform}
                sx={{ display: 'grid', gridTemplateColumns: '2fr 1fr 1fr 1fr 1fr', gap: 1, py: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' }, ...(selectedPlatform === item.platform ? { bgcolor: 'action.selected' } : {}) }}
                onClick={() => handlePlatformClick(item.platform)}
              >
                <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                  <Box component="span" sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: theme.colors[i % theme.colors.length] }} />
                  <Typography variant="body2">{platformDisplayName(item.platform)}</Typography>
                </Box>
                <Typography variant="body2">{formatSize(item.total_size)}</Typography>
                <Typography variant="body2">{formatSize(item.source_size)}</Typography>
                <Typography variant="body2">{formatSize(item.release_size)}</Typography>
                <Typography variant="body2">{item.repo_count}</Typography>
              </Box>
            ))}
          </Box>

          {selectedPlatform && (
            <Box sx={{ mt: 2 }}>
              <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('storageTopRepos')} - {platformDisplayName(selectedPlatform)}</Typography>
              {reposLoading ? (
                <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>
              ) : platformRepos.length === 0 ? (
                <EmptyState title={t('storageNoTopRepos')} />
              ) : (
                <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                  {platformRepos.map((repo, i) => (
                    <Box key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} role="button" tabIndex={0} onClick={() => onRepoClick(repo.repo_id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRepoClick(repo.repo_id); } }}>
                      <Typography variant="body2" color="text.secondary" sx={{ minWidth: 32 }}>#{i + 1}</Typography>
                      <Box sx={{ flex: 1 }}>
                        <Typography variant="body2">{repo.repo_owner}/{repo.repo_name}</Typography>
                        <Box sx={{ display: 'flex', gap: 1 }}>
                          <Typography variant="caption" color="text.secondary">{platformDisplayName(repo.platform)}</Typography>
                          <Typography variant="caption" color="text.secondary">{repo.dock_name}</Typography>
                        </Box>
                      </Box>
                      <Box sx={{ display: 'flex', gap: 2 }}>
                        <Box>
                          <Typography variant="caption" color="text.secondary">{t('size')}</Typography>
                          <Typography variant="body2">{formatSize(repo.storage_size)}</Typography>
                        </Box>
                        <Box>
                          <Typography variant="caption" color="text.secondary">{t('storageSyncItemsCount')}</Typography>
                          <Typography variant="body2">{repo.sync_items_count}</Typography>
                        </Box>
                      </Box>
                    </Box>
                  ))}
                </Box>
              )}
            </Box>
          )}
        </Box>
      )}

      {topReposError && (
        <Alert severity="error" sx={{ mb: 2 }}
          action={<Button color="inherit" variant="outlined" size="small" onClick={onRetryTopRepos}>{t('retry')}</Button>}>
          {t('storageTopReposLoadError')}
        </Alert>
      )}
      {topRepos.length > 0 && (
        <Box sx={{ mb: 2 }}>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="h6">{t('storageTopRepos')}</Typography>
            {topRepos.length > 5 && (
              <Button variant="outlined" size="small" onClick={() => setShowAllRepos(!showAllRepos)}>
                {showAllRepos ? t('storageCollapseAll') : t('storageViewAll')}
              </Button>
            )}
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
            {topReposToShow.map((repo, i) => (
              <Box key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} role="button" tabIndex={0} onClick={() => onRepoClick(repo.repo_id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRepoClick(repo.repo_id); } }}>
                <Typography variant="body2" color="text.secondary" sx={{ minWidth: 32 }}>#{i + 1}</Typography>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2">{repo.repo_owner}/{repo.repo_name}</Typography>
                  <Box sx={{ display: 'flex', gap: 1 }}>
                    <Typography variant="caption" color="text.secondary">{platformDisplayName(repo.platform)}</Typography>
                    <Typography variant="caption" color="text.secondary">{repo.dock_name}</Typography>
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('size')}</Typography>
                    <Typography variant="body2">{formatSize(repo.storage_size)}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('storageSyncItemsCount')}</Typography>
                    <Typography variant="body2">{repo.sync_items_count}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('storageSourceCount')}</Typography>
                    <Typography variant="body2">{repo.source_count}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('storageReleaseCount')}</Typography>
                    <Typography variant="body2">{repo.release_count}</Typography>
                  </Box>
                </Box>
              </Box>
            ))}
          </Box>
        </Box>
      )}

      {stats.docks.length === 0 ? (
        <EmptyState
          icon={<DnsOutlined sx={{ fontSize: 48 }} />}
          title={t('storageNoDocks')}
          description={t('storageNoDocksHint')}
        />
      ) : (
        <Box>
          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
            <Typography variant="h6">{t('docks')}</Typography>
            {stats.docks.length > 5 && (
              <Button variant="outlined" size="small" onClick={() => setShowAllDocks(!showAllDocks)}>
                {showAllDocks ? t('storageCollapseAll') : t('storageExpandAll')}
              </Button>
            )}
          </Box>
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
            {docksToShow.map((dock: DockStorageStats) => (
              <DockCard
                key={dock.dock_id}
                dock={dock}
                diskUsage={diskUsage?.docks.find(d => d.dock_id === dock.dock_id)}
                t={t}
                onClick={() => onDockClick(dock.dock_id, dock.dock_name)}
              />
            ))}
          </Box>
        </Box>
      )}
    </>
  );
}

type TrendScope = 'global' | 'dock';

function TrendTab({
  t, theme, initialData, docks, trendError, onRetryTrend, onTrendSuccess,
}: {
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  initialData?: StorageTrendPoint[];
  docks: DockStorageStats[];
  trendError: string | null;
  onRetryTrend: () => void;
  onTrendSuccess: () => void;
}) {
  const [trendData, setTrendData] = useState<StorageTrendPoint[]>(initialData ?? []);
  const [range, setRange] = useState<number | undefined>(30);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState<TrendScope>('global');
  const [selectedDockId, setSelectedDockId] = useState<string | undefined>(undefined);
  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const uid = useId().replace(/:/g, '_');

  const fetchTrend = useCallback(async (days?: number, dockId?: string) => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageTrend(days, dockId);
      setTrendData(data);
      onTrendSuccess();
    } catch (e) {
      logger.error('storage stats: trend fetch failed:', e);
      setTrendData([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [onTrendSuccess]);

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    const dockId = scope === 'dock' ? selectedDockId : undefined;
    fetchTrend(range, dockId);
  }, [range, scope, selectedDockId, fetchTrend]);

  const ranges: { label: TranslationKey; value: number | undefined }[] = [
    { label: 'storageTrendRange7d', value: 7 },
    { label: 'storageTrendRange30d', value: 30 },
    { label: 'storageTrendRange90d', value: 90 },
    { label: 'storageTrendRangeAll', value: undefined },
  ];

  const scopeOptions: { label: TranslationKey; value: TrendScope; disabled?: boolean }[] = [
    { label: 'storageTrendGlobal', value: 'global' },
    { label: 'storageTrendByDock', value: 'dock' },
  ];

  const renderAnomalyDot = (props: { cx?: number; cy?: number; payload?: { anomaly?: boolean } }) => {
    const { cx, cy, payload } = props;
    if (payload?.anomaly) {
      return <circle cx={cx} cy={cy} r={5} fill={theme.danger} stroke={theme.danger} strokeWidth={2} />;
    }
    return null;
  };

  const sizeSeries = [
    { key: 'total_dock_path_size', label: t('storageDockPathSize'), color: theme.colors[0], gradientId: `${uid}-colorDockPath` },
    { key: 'total_source_size', label: t('sourceSize'), color: theme.colors[1], gradientId: `${uid}-colorSource` },
    { key: 'total_release_size', label: t('releaseSize'), color: theme.colors[2] ?? theme.colors[1], gradientId: `${uid}-colorRelease` },
  ];

  const countSeries = [
    { key: 'total_files_count', label: t('storageFiles'), color: theme.colors[0], gradientId: `${uid}-colorFilesCount` },
    { key: 'total_sync_items_count', label: t('storageSyncItemsCount'), color: theme.colors[1], gradientId: `${uid}-colorSyncItemsCount` },
  ];

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', gap: 0.5 }}>
          {ranges.map(r => (
            <Button
              key={r.label}
              size="small"
              variant={range === r.value ? 'contained' : 'outlined'}
              onClick={() => setRange(r.value)}
            >
              {t(r.label)}
            </Button>
          ))}
        </Box>
        <Box sx={{ display: 'flex', gap: 0.5, alignItems: 'center' }}>
          {scopeOptions.map(opt => (
            <Button
              key={opt.value}
              size="small"
              variant={scope === opt.value ? 'contained' : 'outlined'}
              onClick={() => {
                if (opt.disabled) return;
                setScope(opt.value);
                if (opt.value === 'dock' && !selectedDockId && docks.length > 0) {
                  setSelectedDockId(docks[0].dock_id);
                }
              }}
              disabled={opt.disabled}
              sx={{ ...(opt.disabled ? { opacity: 0.4, cursor: 'not-allowed' } : {}) }}
            >
              {t(opt.label)}
            </Button>
          ))}
          {scope === 'dock' && (
            <Select
              size="small"
              value={selectedDockId ?? ''}
              onChange={(e) => setSelectedDockId(e.target.value || undefined)}
            >
              <MenuItem value="">{t('storageTrendSelectDock')}</MenuItem>
              {docks.map(d => (
                <MenuItem key={d.dock_id} value={d.dock_id}>{d.dock_name}</MenuItem>
              ))}
            </Select>
          )}
        </Box>
        <Button variant="outlined" size="small" startIcon={<RefreshIcon />} onClick={() => fetchTrend(range, scope === 'dock' ? selectedDockId : undefined)} disabled={refreshing}>
          {t('storageRefresh')}
        </Button>
      </Box>

      {trendError && !loading && (
        <Alert severity="error" sx={{ mb: 2 }}
          action={<Button color="inherit" variant="outlined" size="small" onClick={onRetryTrend}>{t('retry')}</Button>}>
          {t('storageTrendLoadError')}
        </Alert>
      )}

      <Box sx={{ width: '100%', overflow: 'hidden' }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('storageTrendSizeTitle')}</Typography>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>
        ) : trendData.length < 2 ? (
          <Box sx={{ height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px dashed ${theme.axisColor}`, borderRadius: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('needMoreData')}</Typography>
          </Box>
        ) : (
          <ResponsiveContainer width="100%" height={320}>
            <AreaChart data={trendData} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
              <defs>
                {sizeSeries.map(s => (
                  <linearGradient key={s.gradientId} id={s.gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={s.color} stopOpacity={0.8} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.1} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={theme.gridColor} />
              <XAxis
                dataKey="date"
                stroke={theme.axisColor}
                tick={{ fill: theme.textColor, fontSize: 12 }}
                tickFormatter={(v: string) => v.slice(5)}
              />
              <YAxis
                stroke={theme.axisColor}
                tick={{ fill: theme.textColor, fontSize: 12 }}
                tickFormatter={(v: number) => formatSize(v)}
              />
              <Tooltip
                contentStyle={getChartTooltipStyle(theme)}
                formatter={(value, name) => {
                  const series = sizeSeries.find(s => s.key === name);
                  return [formatSize(Number(Array.isArray(value) ? value[0] : value)), series ? series.label : (name ?? '')];
                }}
                labelFormatter={(label) => String(label)}
              />
              {sizeSeries.map((s, idx) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  stroke={s.color}
                  fill={`url(#${s.gradientId})`}
                  strokeWidth={2}
                  strokeDasharray={theme.getDashPattern(idx)}
                  name={s.key}
                  dot={renderAnomalyDot}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
        <Box sx={{ display: 'flex', gap: 2, mt: 1, flexWrap: 'wrap' }}>
          {sizeSeries.map(s => (
            <Box key={s.key} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <StatusDot size="large" color={s.color} />
              <Typography variant="caption">{s.label}</Typography>
            </Box>
          ))}
        </Box>
      </Box>

      <Box sx={{ width: '100%', overflow: 'hidden', mt: 2 }}>
        <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('storageTrendCountTitle')}</Typography>
        {loading ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>
        ) : trendData.length < 2 ? (
          <Box sx={{ height: 280, display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px dashed ${theme.axisColor}`, borderRadius: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('needMoreData')}</Typography>
          </Box>
        ) : (
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={trendData} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
              <defs>
                {countSeries.map(s => (
                  <linearGradient key={s.gradientId} id={s.gradientId} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor={s.color} stopOpacity={0.8} />
                    <stop offset="95%" stopColor={s.color} stopOpacity={0.1} />
                  </linearGradient>
                ))}
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={theme.gridColor} />
              <XAxis
                dataKey="date"
                stroke={theme.axisColor}
                tick={{ fill: theme.textColor, fontSize: 12 }}
                tickFormatter={(v: string) => v.slice(5)}
              />
              <YAxis
                stroke={theme.axisColor}
                tick={{ fill: theme.textColor, fontSize: 12 }}
              />
              <Tooltip
                contentStyle={getChartTooltipStyle(theme)}
                formatter={(value, name) => {
                  const series = countSeries.find(s => s.key === name);
                  return [Number(Array.isArray(value) ? value[0] : value).toLocaleString(), series ? series.label : (name ?? '')];
                }}
                labelFormatter={(label) => String(label)}
              />
              {countSeries.map((s, idx) => (
                <Area
                  key={s.key}
                  type="monotone"
                  dataKey={s.key}
                  stroke={s.color}
                  fill={`url(#${s.gradientId})`}
                  strokeWidth={2}
                  strokeDasharray={theme.getDashPattern(idx)}
                  name={s.key}
                  dot={renderAnomalyDot}
                />
              ))}
            </AreaChart>
          </ResponsiveContainer>
        )}
        <Box sx={{ display: 'flex', gap: 2, mt: 1, flexWrap: 'wrap' }}>
          {countSeries.map(s => (
            <Box key={s.key} sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
              <StatusDot size="large" color={s.color} />
              <Typography variant="caption">{s.label}</Typography>
            </Box>
          ))}
        </Box>
      </Box>

      {!loading && trendData.length > 0 && (() => {
        const first = trendData[0];
        const last = trendData[trendData.length - 1];
        const totalGrowth = last.total_dock_path_size - first.total_dock_path_size;
        const days = trendData.length > 1 ? trendData.length - 1 : 1;
        const dailyAvg = totalGrowth / days;
        const totalFileGrowth = last.total_files_count - first.total_files_count;
        const dailyFileAvg = totalFileGrowth / days;
        const fmtSigned = (v: number) => `${v >= 0 ? '+' : ''}${formatSize(v)}`;
        const fmtSignedInt = (v: number) => `${v >= 0 ? '+' : ''}${v.toLocaleString()}`;
        return (
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mt: 2 }}>
            <Box>
              <Typography variant="caption" color="text.secondary">{t('storageTrendTotalGrowth')}</Typography>
              <Typography variant="body2">{fmtSigned(totalGrowth)}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">{t('storageTrendDailyAvg')}</Typography>
              <Typography variant="body2">{fmtSigned(dailyAvg)}{t('storageTrendPerDay')}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">{t('storageTrendFileGrowth')}</Typography>
              <Typography variant="body2">{fmtSignedInt(totalFileGrowth)}</Typography>
            </Box>
            <Box>
              <Typography variant="caption" color="text.secondary">{t('storageTrendFileGrowth')}{t('storageTrendPerDay')}</Typography>
              <Typography variant="body2">{fmtSignedInt(Math.round(dailyFileAvg))}{t('storageTrendPerDay')}</Typography>
            </Box>
            {last.growth_rate != null && (
              <Box>
                <Typography variant="caption" color="text.secondary">{t('storageTrendGrowthRate')}</Typography>
                <Typography variant="body2">
                  {last.growth_rate > 0 ? '+' : ''}{last.growth_rate.toFixed(2)}%
                </Typography>
              </Box>
            )}
          </Box>
        );
      })()}

      {!loading && trendData.length > 0 && (() => {
        const detailRows = trendData.slice(-15).reverse();
        const fullData = trendData;
        return (
          <Box sx={{ mt: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>{t('storageTrendDailyDetail')}</Typography>
            <TableContainer>
              <Table size="small" sx={{ '& .MuiTableCell-head': { fontWeight: 600 } }}>
                <TableHead>
                  <TableRow>
                    <TableCell>{t('storageTrendDate')}</TableCell>
                    <TableCell>{t('storageTrendStorageSize')}</TableCell>
                    <TableCell>{t('storageTrendGrowthAbsolute')}</TableCell>
                    <TableCell>{t('storageTrendGrowthRate')}</TableCell>
                    <TableCell>{t('storageTrendFileCount')}</TableCell>
                    <TableCell>{t('storageTrendFileGrowth')}</TableCell>
                    <TableCell>{t('storageTrendStatus')}</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {detailRows.map((row) => {
                    const fullIdx = fullData.indexOf(row);
                    const prev = fullIdx > 0 ? fullData[fullIdx - 1] : null;
                    const sizeGrowth = prev ? row.total_dock_path_size - prev.total_dock_path_size : null;
                    const fileGrowth = prev ? row.total_files_count - prev.total_files_count : null;
                    return (
                      <TableRow key={row.date}>
                        <TableCell>{row.date}</TableCell>
                        <TableCell>{formatSize(row.total_dock_path_size)}</TableCell>
                        <TableCell>{sizeGrowth != null ? `${sizeGrowth >= 0 ? '+' : ''}${formatSize(sizeGrowth)}` : '—'}</TableCell>
                        <TableCell>{row.growth_rate != null ? `${row.growth_rate > 0 ? '+' : ''}${row.growth_rate.toFixed(2)}%` : '—'}</TableCell>
                        <TableCell>{row.total_files_count.toLocaleString()}</TableCell>
                        <TableCell>{fileGrowth != null ? `${fileGrowth >= 0 ? '+' : ''}${fileGrowth.toLocaleString()}` : '—'}</TableCell>
                        <TableCell>{row.anomaly ? <Chip size="small" color="error" label={t('storageTrendAnomaly')} /> : <Chip size="small" color="success" label={t('storageTrendNormal')} />}</TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        );
      })()}

      {!loading && trendData.some((d: StorageTrendPoint) => d.anomaly) && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {t('storageTrendAnomalyDetected')}
        </Alert>
      )}
    </>
  );
}

function DockDrillDown({
  dockId, dockName, t, onBack, onRepoClick,
}: {
  dockId: string;
  dockName: string;
  t: (key: TranslationKey) => string;
  onBack: () => void;
  onRepoClick: (repoId: string) => void;
}) {
  const [repos, setRepos] = useState<(StorageAnalysisDockRepoItem & { last_synced_at: string | null })[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchRepos = async () => {
      setLoading(true);
      try {
        const [analysisData, syncItems] = await Promise.all([
          api.getStorageAnalysis({ group_by: 'dock_repo', dock_id: dockId }),
          api.listSyncItems({ dock_id: dockId }),
        ]);

        const lastSyncedByRepo = new Map<string, string | null>();
        for (const item of syncItems as SyncItem[]) {
          if (item.repo_id) {
            const existing = lastSyncedByRepo.get(item.repo_id);
            if (item.last_synced_at && (!existing || item.last_synced_at > existing)) {
              lastSyncedByRepo.set(item.repo_id, item.last_synced_at);
            }
          }
        }

        if (Array.isArray(analysisData)) {
          const merged = (analysisData as StorageAnalysisDockRepoItem[]).map((repo) => ({
            ...repo,
            last_synced_at: lastSyncedByRepo.get(repo.repo_id) ?? null,
          }));
          setRepos(merged);
        } else {
          setRepos([]);
        }
      } catch (e) {
        logger.error('storage stats: dock drill-down fetch failed:', e);
        setRepos([]);
      } finally {
        setLoading(false);
      }
    };
    fetchRepos();
  }, [dockId]);

  return (
    <>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2, flexWrap: 'wrap' }}>
        <Button variant="outlined" size="small" startIcon={<ArrowBackIcon />} onClick={onBack}>
          {t('storageBackToOverview')}
        </Button>
        <Button variant="outlined" size="small" component={RouterLink} to={`/docks/${encodeURIComponent(dockId)}`}>
          {t('manageDocks')}
        </Button>
        <Typography variant="h6">
          <MuiTooltip title={t('storageRoot')}>
            <span>{t('storageDockRepos').replace('{name}', dockName)}</span>
          </MuiTooltip>
        </Typography>
      </Box>

      {loading ? (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 3 }}>
          <CircularProgress size={20} />
          <Typography variant="body2" color="text.secondary">
            {t('storageLoadingDockRepos')}
          </Typography>
        </Box>
      ) : repos.length === 0 ? (
        <EmptyState title={t('storageNoSyncItems')} />
      ) : (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
          {repos
            .sort((a, b) => b.total_size - a.total_size)
            .map((repo, i) => (
              <Box key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} sx={{ display: 'flex', alignItems: 'center', gap: 1, p: 1, borderRadius: 1, cursor: 'pointer', '&:hover': { bgcolor: 'action.hover' } }} role="button" tabIndex={0} onClick={() => onRepoClick(repo.repo_id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onRepoClick(repo.repo_id); } }}>
                <Typography variant="body2" color="text.secondary" sx={{ minWidth: 32 }}>#{i + 1}</Typography>
                <Box sx={{ flex: 1 }}>
                  <Typography variant="body2">{repo.repo_owner}/{repo.repo_name}</Typography>
                  {repo.last_synced_at && (
                    <Box sx={{ display: 'flex', gap: 1 }}>
                      <Typography variant="caption" color="text.secondary">{t('storageLastSync')}: {new Date(repo.last_synced_at).toLocaleDateString()}</Typography>
                    </Box>
                  )}
                </Box>
                <Box sx={{ display: 'flex', gap: 2 }}>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('size')}</Typography>
                    <Typography variant="body2">{formatSize(repo.total_size)}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('sourceSize')}</Typography>
                    <Typography variant="body2">{formatSize(repo.source_size)}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('releaseSize')}</Typography>
                    <Typography variant="body2">{formatSize(repo.release_size)}</Typography>
                  </Box>
                  <Box>
                    <Typography variant="caption" color="text.secondary">{t('storageLastSync')}</Typography>
                    <Typography variant="body2">
                      {repo.last_synced_at ? new Date(repo.last_synced_at).toLocaleDateString() : '—'}
                    </Typography>
                  </Box>
                </Box>
              </Box>
            ))}
        </Box>
      )}
    </>
  );
}

export function StorageStatsView({ onToast }: { onToast?: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t } = useConfig();
  const theme = useChartTheme();
  const navigate = useNavigate();
  const [tab, setTab] = useState<StatsTab>('overview');
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [scanInProgress, setScanInProgress] = useState(false);
  const [snapshotProgress, setSnapshotProgress] = useState<{ current: number; total: number; dockId: string } | null>(null);
  const [drillDownDock, setDrillDownDock] = useState<{ id: string; name: string } | null>(null);
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [prefetchedTrend, setPrefetchedTrend] = useState<StorageTrendPoint[]>([]);
  const [prefetchedPlatform, setPrefetchedPlatform] = useState<StorageByPlatformItem[]>([]);
  const [prefetchedTopRepos, setPrefetchedTopRepos] = useState<StorageTopRepoItem[]>([]);
  const [overviewError, setOverviewError] = useState<string | null>(null);
  const [trendError, setTrendError] = useState<string | null>(null);
  const [platformError, setPlatformError] = useState<string | null>(null);
  const [topReposError, setTopReposError] = useState<string | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [cacheSettings, setCacheSettings] = useState<{ lastCacheCleanup: string | null; cacheTtlDays: number | null }>({ lastCacheCleanup: null, cacheTtlDays: null });
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const fetchOverviewData = useCallback(async (silent = false): Promise<boolean> => {
    if (!silent) setRefreshing(true);
    try {
      const [s, d] = await Promise.all([
        api.getStorageStats(),
        api.getDiskUsage().catch((e: unknown) => { logger.warn('storage stats: disk usage fetch failed:', e); return null; }),
      ]);
      setStats(s);
      setDiskUsage(d);
      setError(null);
      setConsecutiveFailures(0);

      try {
        const o = await api.getStorageOverview();
        setOverview(o);
        setOverviewError(null);
      } catch (e: unknown) {
        setOverview(null);
        setOverviewError(e instanceof Error ? e.message : String(e));
      }
      return true;
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : String(e));
      setConsecutiveFailures(prev => prev + 1);
      return false;
    } finally {
      setLoading(false);
      if (!silent) setRefreshing(false);
    }
  }, []);

  const handleSseMessage = useCallback((data: unknown) => {
    const ev = data as Record<string, unknown>;
    if (ev.phase === 'snapshot' && typeof ev.current === 'number' && typeof ev.total === 'number') {
      setSnapshotProgress({
        current: ev.current,
        total: ev.total,
        dockId: typeof ev.dock_id === 'string' ? ev.dock_id : '',
      });
    }
    if (ev.item_id === 'snapshot' && typeof ev.duration_secs === 'number') {
      setScanInProgress(false);
      setSnapshotProgress(null);
      fetchOverviewData(true);
    }
  }, [fetchOverviewData]);

  useSseReconnect('/api/events/stream', handleSseMessage, ['sync_progress', 'sync_completed']);

  const fetchTrend = useCallback(async () => {
    try {
      const data = await api.getStorageTrend(30);
      setPrefetchedTrend(data);
      setTrendError(null);
    } catch (e: unknown) {
      setTrendError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  useEffect(() => {
    fetchOverviewData();
    fetchTrend();
    api.getStorageByPlatform().then(setPrefetchedPlatform).catch((e) => { logger.error('storage stats: platform prefetch failed:', e); });
    api.getStorageTopRepos(20).then(setPrefetchedTopRepos).catch((e) => { logger.error('storage stats: top repos prefetch failed:', e); });
  }, [fetchOverviewData, fetchTrend]);

  const fetchPlatform = useCallback(async () => {
    try {
      const data = await api.getStorageByPlatform();
      setPrefetchedPlatform(data);
      setPlatformError(null);
    } catch (e: unknown) {
      setPlatformError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const fetchTopRepos = useCallback(async () => {
    try {
      const data = await api.getStorageTopRepos(20);
      setPrefetchedTopRepos(data);
      setTopReposError(null);
    } catch (e: unknown) {
      setTopReposError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const clearTrendError = useCallback(() => setTrendError(null), []);

  useEffect(() => {
    fetchTrend();
    fetchPlatform();
    fetchTopRepos();
    api.getSettings().then(s => {
      setCacheSettings({
        lastCacheCleanup: s.last_cache_cleanup ?? null,
        cacheTtlDays: s.cache_ttl_days ?? null,
      });
    }).catch(e => { logger.warn('storage stats: settings fetch failed:', e); });
  }, [fetchOverviewData, fetchTrend, fetchPlatform, fetchTopRepos]);

  useEffect(() => {
    const getInterval = () => {
      if (consecutiveFailures >= 6) return 20 * 60 * 1000;
      if (consecutiveFailures >= 3) return 10 * 60 * 1000;
      return 5 * 60 * 1000;
    };

    const startTimer = () => {
      if (autoRefreshRef.current) clearInterval(autoRefreshRef.current);
      if (scanInProgress) return;
      autoRefreshRef.current = setInterval(() => {
        if (document.visibilityState === 'visible') {
          fetchOverviewData(true);
        }
      }, getInterval());
    };

    startTimer();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        fetchOverviewData(true);
        startTimer();
      } else {
        if (autoRefreshRef.current) {
          clearInterval(autoRefreshRef.current);
          autoRefreshRef.current = null;
        }
      }
    };

    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      if (autoRefreshRef.current) clearInterval(autoRefreshRef.current);
    };
  }, [fetchOverviewData, consecutiveFailures, scanInProgress]);

  const handleScan = async () => {
    setScanInProgress(true);
    setSnapshotProgress({ current: 0, total: 0, dockId: '' });
    try {
      await api.triggerStorageSnapshot();
      onToast?.({ message: t('storageSnapshotTriggered'), type: 'success' });
    } catch (e: unknown) {
      if (e instanceof ApiRequestError && e.status === 409) {
        onToast?.({ message: t('storageScanAlreadyInProgress'), type: 'info' });
      } else {
        logger.error('storage stats: snapshot failed:', e);
        onToast?.({ message: t('storageSnapshotFailed'), type: 'error' });
        setScanInProgress(false);
        setSnapshotProgress(null);
      }
    }
  };

  const handleRefreshData = async () => {
    const ok = await fetchOverviewData();
    if (!ok) {
      onToast?.({ message: t('storageRefreshFailed'), type: 'error' });
    }
  };

  const handleDockClick = (dockId: string, dockName: string) => {
    setDrillDownDock({ id: dockId, name: dockName });
  };

  const handleRepoClick = (repoId: string) => {
    navigate(`/sync-items?repo_id=${encodeURIComponent(repoId)}`);
  };

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>;
  if (error) return (
    <Box>
      <Alert severity="error" sx={{ mb: 2 }}
        action={<Button color="inherit" variant="outlined" size="small" onClick={() => fetchOverviewData()}>{t('retry')}</Button>}>
        {error}
      </Alert>
    </Box>
  );

  const dataSource = overview?.data_source ?? 'empty';
  const snapshotAge = overview?.snapshot_age_seconds;
  const isStale = snapshotAge != null && snapshotAge > 86400;

  const dataSourceChipColor: 'default' | 'info' | 'warning' = isStale
    ? 'warning'
    : dataSource === 'db' ? 'info'
    : dataSource === 'fallback' ? 'warning'
    : 'default';

  const dataSourceLabel: TranslationKey =
    dataSource === 'snapshot' ? 'storageSnapshot'
    : dataSource === 'db' ? 'storageDataSourceDB'
    : dataSource === 'fallback' ? 'storageDataSourceFallback'
    : 'storageDataSourceEmpty';

  const dataSourceTooltip: TranslationKey =
    dataSource === 'snapshot' ? 'storageDataSourceTooltip'
    : dataSource === 'db' ? 'storageDataSourceDBTooltip'
    : dataSource === 'fallback' ? 'storageDataSourceFallbackTooltip'
    : 'storageDataSourceEmptyTooltip';

  return (
    <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2 }}>
        <Typography variant="h1">{t('storageStatsTitle')}</Typography>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <MuiTooltip title={t(dataSourceTooltip)}>
            <Chip
              label={t(dataSourceLabel)}
              color={dataSourceChipColor}
              variant={dataSource === 'empty' ? 'outlined' : 'filled'}
              size="small"
              sx={dataSource === 'empty' ? { borderStyle: 'dashed' } : undefined}
            />
          </MuiTooltip>
          <Button
            variant="outlined"
            size="small"
            startIcon={refreshing ? <CircularProgress size={16} /> : <RefreshIcon />}
            onClick={handleRefreshData}
            disabled={refreshing}
          >
            {t('storageRefreshData')}
          </Button>
          <Button
            variant="contained"
            size="small"
            startIcon={scanInProgress ? <CircularProgress size={16} /> : <CameraAltIcon />}
            onClick={handleScan}
            disabled={scanInProgress}
          >
            {scanInProgress ? t('storageScanInProgress') : t('storageScanDisk')}
          </Button>
        </Box>
      </Box>

      {scanInProgress && (
        <Box sx={{ mb: 2 }}>
          {snapshotProgress && snapshotProgress.total > 0 ? (
            <>
              <LinearProgress
                variant="determinate"
                value={snapshotProgress.total > 0 ? (snapshotProgress.current / snapshotProgress.total) * 100 : 0}
                aria-label={t('storageScanInProgress')}
                aria-valuenow={snapshotProgress.current}
                aria-valuemax={snapshotProgress.total}
                aria-valuetext={`${snapshotProgress.current} / ${snapshotProgress.total}`}
              />
              <Alert severity="info" sx={{ mt: 1 }}>
                {t('storageScanDockProgress')
                  .replace('{current}', String(snapshotProgress.current))
                  .replace('{total}', String(snapshotProgress.total))}
              </Alert>
            </>
          ) : (
            <>
              <LinearProgress aria-label={t('storageScanInProgress')} />
              <Alert severity="info" sx={{ mt: 1 }}>
                {t('storageScanInProgressHint')}
              </Alert>
            </>
          )}
        </Box>
      )}

      {consecutiveFailures >= 3 && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {t('storageConnectionRetrying')}
        </Alert>
      )}

      {isStale && (
        <Alert severity="warning" icon={<WarningIcon />} sx={{ mb: 2 }}>
          {t('storageSnapshotStaleWarning')}
        </Alert>
      )}

      <Breadcrumbs separator={<NavigateNextIcon fontSize="small" />} maxItems={3} sx={{ mb: 2 }}>
        <Typography
          variant="body2"
          color="primary"
          sx={{ cursor: 'pointer' }}
          onClick={() => { setDrillDownDock(null); setSelectedPlatform(null); }}
        >
          {t('storageStatsTitle')}
        </Typography>
        {tab === 'overview' && drillDownDock && (
          <Typography variant="body2" color="text.primary">
            {t('storageTabOverview')} / {t('dock')}: {drillDownDock.name}
          </Typography>
        )}
        {tab === 'trend' && (
          <Typography variant="body2" color="text.primary">
            {t('storageTabTrend')}
          </Typography>
        )}
        {selectedPlatform && (
          <Chip
            label={`${t('platform')}: ${platformDisplayName(selectedPlatform)}`}
            size="small"
            onDelete={() => setSelectedPlatform(null)}
          />
        )}
      </Breadcrumbs>

      <Tabs value={tab} onChange={(_, v: StatsTab) => setTab(v)}>
        <Tab value="overview" label={t('storageTabOverview')} />
        <Tab value="trend" label={t('storageTabTrend')} />
      </Tabs>

      {tab === 'overview' && (
        drillDownDock ? (
          <DockDrillDown
            dockId={drillDownDock.id}
            dockName={drillDownDock.name}
            t={t}
            onBack={() => setDrillDownDock(null)}
            onRepoClick={handleRepoClick}
          />
        ) : (
          <OverviewTab
            stats={stats}
            overview={overview}
            overviewError={overviewError}
            onRetryOverview={() => fetchOverviewData()}
            diskUsage={diskUsage}
            t={t}
            theme={theme}
            onDockClick={handleDockClick}
            onRepoClick={handleRepoClick}
            platformData={prefetchedPlatform}
            platformError={platformError}
            onRetryPlatform={fetchPlatform}
            topRepos={prefetchedTopRepos}
            topReposError={topReposError}
            onRetryTopRepos={fetchTopRepos}
            selectedPlatform={selectedPlatform}
            setSelectedPlatform={setSelectedPlatform}
            lastCacheCleanup={cacheSettings.lastCacheCleanup}
            cacheTtlDays={cacheSettings.cacheTtlDays}
          />
        )
      )}

      {tab === 'trend' && (
        <TrendTab
          t={t}
          theme={theme}
          initialData={prefetchedTrend}
          docks={stats?.docks ?? []}
          trendError={trendError}
          onRetryTrend={fetchTrend}
          onTrendSuccess={clearTrendError}
        />
      )}
    </PageContainer>
  );
}