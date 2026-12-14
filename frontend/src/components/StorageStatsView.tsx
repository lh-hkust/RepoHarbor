import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
  Card,
  CardContent,
  Typography,
  Button,
  Chip,
  LinearProgress,
  CircularProgress,
  Tabs,
  Tab,
  Alert,
  Tooltip as MuiTooltip,
  IconButton,
  Menu,
  MenuItem,
  Popover,
} from '@mui/material';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import RefreshIcon from '@mui/icons-material/Refresh';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import WarningOutlinedIcon from '@mui/icons-material/WarningOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DnsOutlined from '@mui/icons-material/DnsOutlined';
import { EmptyState, SectionHeader } from './shared';
import { PageContainer } from './shared/PageContainer';
import { PageHeader } from './shared/PageHeader';
import { StorageDiskRows } from './storage/StorageDiskRows';
import { StorageRepoRanking } from './storage/StorageRepoRanking';
import { StorageSecondaryRows } from './storage/StorageSecondaryRows';
import { StorageTrendPanel } from './storage/StorageTrendPanel';
import { api } from '../api';
import { ApiRequestError } from '../api';
import { useConfig } from '../context/ConfigContext';
import type {
  StorageStats,
  DockStorageStats,
  DiskUsageResponse,
  StorageOverview,
  StorageTrendPoint,
  StorageByPlatformItem,
  Settings,
} from '../domain';
import type { TranslationKey } from '../i18n';
import { logger } from '../utils/logger';
import { useSseReconnect } from '../hooks/useSseReconnect';

type StatsTab = 'overview' | 'trend';
type SharedStatus = 'loading' | 'error' | 'ready';

export function StorageStatsView({ onToast }: { onToast?: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t } = useConfig();
  const navigate = useNavigate();
  const [tab, setTab] = useState<StatsTab>('overview');
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [platforms, setPlatforms] = useState<StorageByPlatformItem[] | null>(null);
  const [platformsStatus, setPlatformsStatus] = useState<'loading' | 'error' | 'ready'>('loading');
  const [trendByDock, setTrendByDock] = useState<Record<string, StorageTrendPoint[] | null>>({});
  const [prefetchedTrend, setPrefetchedTrend] = useState<StorageTrendPoint[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const [diskUsageFailed, setDiskUsageFailed] = useState(false);
  const [scanInProgress, setScanInProgress] = useState(false);
  const [snapshotProgress, setSnapshotProgress] = useState<{ current: number; total: number; dockId: string } | null>(null);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [drillDockId, setDrillDockId] = useState<string | null>(null);
  // The ranking notifies the page of dock filter changes; the value itself is
  // not needed by the page (2.3.2), so only the setter is bound.
  const [, setDockFilter] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [menuAnchorEl, setMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [legendAnchorEl, setLegendAnchorEl] = useState<HTMLElement | null>(null);
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // The page owns the shared storage data (Q2): /api/stats/storage,
  // /api/stats/storage-overview, /api/disk-usage and /api/settings are fetched
  // once per refresh cycle and passed to the disk rows and secondary rows.
  // The page-level loading / error state is gated on the storage stats request
  // only; the other shared requests feed the block-level status props.
  const fetchPlatforms = useCallback(async () => {
    setPlatformsStatus('loading');
    try {
      const data = await api.getStorageByPlatform();
      setPlatforms(data);
      setPlatformsStatus('ready');
    } catch (e) {
      logger.warn('storage stats: platform distribution fetch failed:', e);
      setPlatforms(null);
      setPlatformsStatus('error');
    }
  }, []);

  const fetchDockTrends = useCallback(async (docks: DockStorageStats[]) => {
    const entries = await Promise.all(
      docks.map(async (dock) => {
        try {
          const data = await api.getStorageTrend(30, dock.dock_id);
          return [dock.dock_id, data] as const;
        } catch (e) {
          logger.warn('storage stats: per-dock trend fetch failed:', e);
          return [dock.dock_id, null] as const;
        }
      }),
    );
    setTrendByDock(Object.fromEntries(entries));
  }, []);

  const fetchSharedData = useCallback(async (silent = false): Promise<boolean> => {
    if (!silent) setRefreshing(true);
    try {
      const s = await api.getStorageStats();
      setStats(s);
      setError(null);
      setConsecutiveFailures(0);

      try {
        const o = await api.getStorageOverview();
        setOverview(o);
        setOverviewFailed(false);
      } catch (e) {
        logger.warn('storage stats: storage overview fetch failed:', e);
        setOverview(null);
        setOverviewFailed(true);
      }
      try {
        const d = await api.getDiskUsage();
        setDiskUsage(d);
        setDiskUsageFailed(false);
      } catch (e) {
        logger.warn('storage stats: disk usage fetch failed:', e);
        setDiskUsage(null);
        setDiskUsageFailed(true);
      }
      try {
        const st = await api.getSettings();
        setSettings(st);
      } catch (e) {
        logger.warn('storage stats: settings fetch failed:', e);
        setSettings(null);
      }
      setSharedLoaded(true);

      await fetchPlatforms();
      await fetchDockTrends(s.docks);
      try {
        const trend = await api.getStorageTrend(30);
        setPrefetchedTrend(trend);
      } catch (e) {
        logger.warn('storage stats: 30-day trend prefetch failed:', e);
        setPrefetchedTrend([]);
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
  }, [fetchPlatforms, fetchDockTrends]);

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
      setRefreshKey(prev => prev + 1);
      void fetchSharedData(true);
    }
  }, [fetchSharedData]);

  useSseReconnect('/api/events/stream', handleSseMessage, ['sync_progress', 'sync_completed']);

  useEffect(() => {
    void fetchSharedData();
  }, [fetchSharedData]);

  // The tour anchors of this page are mounted only once the initial load
  // has landed without an error: while loading the page early-returns a
  // spinner, and on error an alert. The guided tours are told so here, and
  // their due-tour check re-runs; the event is idempotent, so a re-dispatch
  // (a retry that succeeds after an error) is harmless.
  useEffect(() => {
    if (loading || error) return;
    window.dispatchEvent(new CustomEvent('repoharbor-tour-anchors-ready'));
  }, [loading, error]);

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
          setRefreshKey(prev => prev + 1);
          void fetchSharedData(true);
        }
      }, getInterval());
    };

    startTimer();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        setRefreshKey(prev => prev + 1);
        void fetchSharedData(true);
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
  }, [fetchSharedData, consecutiveFailures, scanInProgress]);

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
    const ok = await fetchSharedData();
    setRefreshKey(prev => prev + 1);
    if (!ok) {
      onToast?.({ message: t('storageRefreshFailed'), type: 'error' });
    }
  };

  const handleRepoClick = (repoId: string) => {
    navigate(`/sync-items?repo_id=${encodeURIComponent(repoId)}`);
  };

  const handleCacheCleared = useCallback(() => {
    // The clear-cache endpoint already refreshed the settings row; re-fetch
    // the overview and settings so the reclaimable row shows the new size.
    void (async () => {
      try {
        const o = await api.getStorageOverview();
        setOverview(o);
        setOverviewFailed(false);
      } catch (e) {
        logger.warn('storage stats: storage overview fetch failed:', e);
        setOverview(null);
        setOverviewFailed(true);
      }
      try {
        const st = await api.getSettings();
        setSettings(st);
      } catch (e) {
        logger.warn('storage stats: settings fetch failed:', e);
        setSettings(null);
      }
    })();
  }, []);

  if (loading) return <Box sx={{ display: 'flex', justifyContent: 'center', py: 3 }}><CircularProgress /></Box>;
  if (error) return (
    <Box>
      <Alert severity="error" sx={{ mb: 2 }}
        action={<Button color="inherit" variant="outlined" size="small" onClick={() => fetchSharedData()}>{t('retry')}</Button>}>
        {error}
      </Alert>
    </Box>
  );

  const dataSource = overview?.data_source ?? 'empty';
  const snapshotAge = overview?.snapshot_age_seconds;
  const isStale = snapshotAge != null && snapshotAge > 86400;
  // C11: no snapshot yet (the backend falls back to a live traversal) — the
  // source reads "Real-time statistics (not scanned yet)" in both the header
  // menu and the disk rows instead of a snapshot label.
  const realtimeSource = overview?.snapshot_taken_at === null;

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

  const sharedStatus: SharedStatus = !sharedLoaded
    ? 'loading'
    : overviewFailed || diskUsageFailed ? 'error'
    : 'ready';

  const noDocks = stats !== null && stats.docks.length === 0;
  const docks = stats?.docks ?? [];

  return (
    <PageContainer maxWidth={{ xs: '100%', sm: 720, md: 960, lg: 1200, xl: 1600 }}>
      {/* VI-02: page title goes through PageHeader like every other page. */}
      <PageHeader
        title={t('storageStatsTitle')}
        actions={
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            {/* R17: the secondary menu holds "Refresh data" and the data-source
                indicator; the only primary action is the scan button. */}
            <IconButton aria-label={t('storageMoreActions')} onClick={(e) => setMenuAnchorEl(e.currentTarget)}>
              <MoreVertIcon />
            </IconButton>
            <Menu
              anchorEl={menuAnchorEl}
              open={Boolean(menuAnchorEl)}
              onClose={() => setMenuAnchorEl(null)}
            >
              <MenuItem onClick={handleRefreshData} disabled={refreshing}>
                {refreshing ? <CircularProgress size={16} /> : <RefreshIcon fontSize="small" />}
                <Box component="span" sx={{ ml: 1 }}>{t('storageRefreshData')}</Box>
              </MenuItem>
              <Box sx={{ px: 2, py: 1 }}>
                <MuiTooltip title={realtimeSource ? undefined : t(dataSourceTooltip)}>
                  <Chip
                    label={realtimeSource ? t('storageFreshnessRealtime') : t(dataSourceLabel)}
                    color={dataSourceChipColor}
                    variant={dataSource === 'empty' ? 'outlined' : 'filled'}
                    size="small"
                    sx={dataSource === 'empty' ? { borderStyle: 'dashed' } : undefined}
                  />
                </MuiTooltip>
              </Box>
            </Menu>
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
        }
      />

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
        <Alert severity="warning" icon={<WarningOutlinedIcon />} sx={{ mb: 2 }}>
          {t('storageSnapshotStaleWarning')}
        </Alert>
      )}

      {/* data-tour anchor of the storage statistics feature tour: every step
          of that tour carries a target, so it stays pending through this
          page's initial data load and starts once the page has announced
          its anchors are ready (see tourRegistry). */}
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, gap: 1 }}>
        <Tabs value={tab} onChange={(_, v: StatsTab) => setTab(v)} data-tour="storage-stats-tabs">
          <Tab value="overview" label={t('storageTabOverview')} />
          <Tab value="trend" label={t('storageTabTrend')} />
        </Tabs>
        {/* Legend & definitions: a keyboard-openable plain-text list (02b
            section 6); the freshness line itself lives in the disk rows. */}
        <IconButton aria-label={t('storageLegendAndScope')} onClick={(e) => setLegendAnchorEl(e.currentTarget)}>
          <InfoOutlinedIcon />
        </IconButton>
        <Popover
          open={Boolean(legendAnchorEl)}
          anchorEl={legendAnchorEl}
          onClose={() => setLegendAnchorEl(null)}
          anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
          transformOrigin={{ vertical: 'top', horizontal: 'right' }}
        >
          <Box sx={{ p: 2, maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 1 }}>
            <Typography variant="body2">{t('storageLegendRepoHarbor')}</Typography>
            <Typography variant="body2">{t('storageLegendOtherData')}</Typography>
            <Typography variant="body2">{t('storageLegendFree')}</Typography>
            <Typography variant="body2">{t('storageLegendLengthBar')}</Typography>
          </Box>
        </Popover>
      </Box>

      {tab === 'overview' && (
        noDocks ? (
          // C18: with no docks the page shows a full-page empty state with the
          // create-dock entry instead of the grid.
          <EmptyState
            icon={<DnsOutlined sx={{ fontSize: 48 }} />}
            title={t('storageNoDocks')}
            description={t('storageNoDocksHint')}
            action={<Button variant="contained" onClick={() => navigate('/docks')}>{t('createDock')}</Button>}
          />
        ) : (
          <Box
            data-testid="storage-overview-grid"
            sx={{
              display: 'grid',
              gap: 2,
              gridTemplateColumns: {
                xs: 'minmax(0, 1fr)',
                md: 'repeat(2, minmax(0, 1fr))',
                lg: 'minmax(0, 5fr) minmax(0, 7fr)',
              },
              gridTemplateAreas: {
                xs: '"disk" "repos" "secondary"',
                md: '"disk repos" "secondary repos"',
                lg: '"disk repos" "secondary repos"',
              },
            }}
          >
            {/* The disk rows card is the only emphasised block on the page. */}
            <Card data-testid="storage-region-disk" sx={{ gridArea: 'disk', boxShadow: (theme) => theme.shadows[4] }}>
              <CardContent sx={{ p: 2 }}>
                <SectionHeader title={t('storageDisksAndDocksTitle')} />
                <StorageDiskRows
                  t={t}
                  diskUsage={diskUsage}
                  stats={stats}
                  overview={overview}
                  settings={settings}
                  trendByDock={trendByDock}
                  status={sharedStatus}
                  onRetry={() => fetchSharedData()}
                  onOpenTrend={() => setTab('trend')}
                  onViewDockRepos={(dockId) => setDrillDockId(dockId)}
                />
              </CardContent>
            </Card>
            <Box data-testid="storage-region-repos" sx={{ gridArea: 'repos', alignSelf: 'start' }}>
              <StorageRepoRanking
                t={t}
                docks={docks}
                refreshKey={refreshKey}
                platform={selectedPlatform}
                onPlatformChange={setSelectedPlatform}
                drillDockId={drillDockId}
                onDrillDockChange={setDrillDockId}
                onDockFilterChange={setDockFilter}
                onRepoClick={handleRepoClick}
              />
            </Box>
            <Card data-testid="storage-region-secondary" sx={{ gridArea: 'secondary' }}>
              <CardContent sx={{ p: 2 }}>
                <StorageSecondaryRows
                  t={t}
                  overview={overview}
                  diskUsage={diskUsage}
                  settings={settings}
                  status={sharedStatus}
                  platforms={platforms}
                  platformsStatus={platformsStatus}
                  onRetry={() => fetchSharedData()}
                  onPlatformsRetry={fetchPlatforms}
                  onCacheCleared={handleCacheCleared}
                  platform={selectedPlatform}
                  onPlatformChange={setSelectedPlatform}
                />
              </CardContent>
            </Card>
          </Box>
        )
      )}

      {tab === 'trend' && (
        <StorageTrendPanel
          t={t}
          docks={docks}
          initialData={prefetchedTrend.length > 0 ? prefetchedTrend : undefined}
          refreshKey={refreshKey}
        />
      )}
    </PageContainer>
  );
}
