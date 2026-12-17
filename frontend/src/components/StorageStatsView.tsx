import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Box,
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
  Typography,
} from '@mui/material';
import MoreVertIcon from '@mui/icons-material/MoreVert';
import RefreshIcon from '@mui/icons-material/Refresh';
import CameraAltIcon from '@mui/icons-material/CameraAlt';
import CloseOutlinedIcon from '@mui/icons-material/CloseOutlined';
import WarningOutlinedIcon from '@mui/icons-material/WarningOutlined';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import DnsOutlined from '@mui/icons-material/DnsOutlined';
import { EmptyState } from './shared';
import { PageContainer } from './shared/PageContainer';
import { PageHeader } from './shared/PageHeader';
import { StorageCacheActions } from './storage/StorageCacheActions';
import { StorageCompositionChart } from './storage/StorageCompositionChart';
import { StorageDiskDonut } from './storage/StorageDiskDonut';
import { StorageDockList } from './storage/StorageDockList';
import { StorageKpiStrip, buildStorageKpis } from './storage/StorageKpiStrip';
import { StoragePlatformChart } from './storage/StoragePlatformChart';
import { StorageRepoBarChart } from './storage/StorageRepoBarChart';
import { StorageTrendSparkline } from './storage/StorageTrendSparkline';
import { StorageTrendPanel } from './storage/StorageTrendPanel';
import type { StorageBlockStatus } from './storage/StorageChartCard';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type {
  StorageStats,
  StorageOverview,
  DiskUsageResponse,
  StorageTrendPoint,
  StorageByPlatformItem,
  StorageTopRepoItem,
  StorageAnalysisDockRepoItem,
  Settings,
} from '../domain';
import type { TranslationKey } from '../i18n';
import { logger } from '../utils/logger';
import { diskScanFreshness } from '../utils/storageMetrics';
import { truncateDiskScanPath } from '../utils/diskScanProgress';
import { useDiskScan } from '../hooks/useDiskScan';
import { useChartTheme } from '../hooks/useChartTheme';
import type { ChartSeriesKey } from '../hooks/useChartTheme';

type StatsTab = 'overview' | 'trend';

/**
 * The colour key at the top of the legend popover: every chart role of the
 * page with its label, in legend order. A colour is never the only carrier of
 * a meaning (G12), so each dot is followed by its text.
 */
const LEGEND_COLOR_KEY: ReadonlyArray<{ key: ChartSeriesKey; label: TranslationKey }> = [
  { key: 'source', label: 'storagePlatformSourceSize' },
  { key: 'release', label: 'storagePlatformReleaseSize' },
  { key: 'cache', label: 'storageCacheShort' },
  { key: 'programData', label: 'storageProgramData' },
  { key: 'otherFiles', label: 'storageOtherFilesShort' },
  // The whole is the primary colour, the colour of the "RepoHarbor usage" KPI
  // card; the label names that role, not the disk usage card of the page.
  { key: 'total', label: 'storageDiskRepoHarborUsage' },
  { key: 'anomaly', label: 'storageTrendAnomalyPoint' },
];

/**
 * Storage statistics page (v2 overview): the first screen is eight KPI cards
 * followed by three charts (disk usage, RepoHarbor usage breakdown, 30-day
 * trend) and a detail row (repository ranking, platform distribution, dock
 * list). The page owns every request of the overview tab and hands the
 * results to purely presentational blocks; the trend tab keeps its own panel.
 */
export function StorageStatsView({ onToast }: { onToast?: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void }) {
  const { t } = useConfig();
  const navigate = useNavigate();
  const chartTheme = useChartTheme();
  const [tab, setTab] = useState<StatsTab>('overview');
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [platforms, setPlatforms] = useState<StorageByPlatformItem[] | null>(null);
  const [platformsStatus, setPlatformsStatus] = useState<StorageBlockStatus>('loading');
  // The global 30-day trend feeds the sparkline, the growth and forecast
  // cards, and is handed to the trend tab as its initial data. null = pending.
  const [prefetchedTrend, setPrefetchedTrend] = useState<StorageTrendPoint[] | null>(null);
  const [repos, setRepos] = useState<StorageTopRepoItem[]>([]);
  const [reposStatus, setReposStatus] = useState<StorageBlockStatus>('loading');
  const [drillRepos, setDrillRepos] = useState<StorageAnalysisDockRepoItem[]>([]);
  const [drillStatus, setDrillStatus] = useState<StorageBlockStatus>('loading');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [sharedLoaded, setSharedLoaded] = useState(false);
  const [overviewFailed, setOverviewFailed] = useState(false);
  const [diskUsageFailed, setDiskUsageFailed] = useState(false);
  // A failed trend request keeps an empty trend (the KPI cards read it) and
  // raises this flag, so the sparkline can tell a failure from a range that
  // simply has no snapshots.
  const [trendFailed, setTrendFailed] = useState(false);
  const [consecutiveFailures, setConsecutiveFailures] = useState(0);
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [drillDockId, setDrillDockId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [menuAnchorEl, setMenuAnchorEl] = useState<HTMLElement | null>(null);
  const [legendAnchorEl, setLegendAnchorEl] = useState<HTMLElement | null>(null);
  const autoRefreshRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // The page owns the shared storage data (Q2): /api/stats/storage,
  // /api/stats/storage-overview, /api/disk-usage and /api/settings are fetched
  // once per refresh cycle and handed to the KPI strip and the chart blocks.
  // The page-level loading / error state is gated on the storage stats
  // request only; the other shared requests feed the block-level status props.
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

  // The ranking is fetched without relying on the backend default limit
  // (limit=1000 explicitly, Q6) so the shares cover the whole dataset, and
  // together with its growth so the 7-day / 30-day rankings read the same
  // response instead of a second request.
  const fetchTopRepos = useCallback(async () => {
    setReposStatus('loading');
    try {
      const data = await api.getStorageTopRepos(1000, undefined, true);
      setRepos(data);
      setReposStatus('ready');
    } catch (e) {
      logger.warn('storage stats: top repos fetch failed:', e);
      setRepos([]);
      setReposStatus('error');
    }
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
      await fetchTopRepos();
      try {
        const trend = await api.getStorageTrend(30);
        setPrefetchedTrend(trend);
        setTrendFailed(false);
      } catch (e) {
        logger.warn('storage stats: 30-day trend prefetch failed:', e);
        setPrefetchedTrend([]);
        setTrendFailed(true);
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
  }, [fetchPlatforms, fetchTopRepos]);

  // Per-dock drill-down (group_by=dock_repository) shown in place of the
  // ranking while a dock is inspected; re-fetched on every data refresh.
  useEffect(() => {
    if (!drillDockId) return;
    let cancelled = false;
    setDrillStatus('loading');
    api.getStorageAnalysis({ group_by: 'dock_repository', dock_id: drillDockId })
      .then((data) => {
        if (cancelled) return;
        setDrillRepos(Array.isArray(data) ? (data as StorageAnalysisDockRepoItem[]) : []);
        setDrillStatus('ready');
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        logger.warn('storage stats: dock repos fetch failed:', e);
        setDrillRepos([]);
        setDrillStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [drillDockId, refreshKey]);

  // Every ended scan, whether it succeeded, succeeded with read errors or
  // failed, refreshes the page through the silent cycle: a failed scan may
  // have written the snapshot of some docks already.
  const handleScanFinished = useCallback(() => {
    setRefreshKey(prev => prev + 1);
    void fetchSharedData(true);
  }, [fetchSharedData]);

  // The scan block follows the scan started here and the one a schedule or
  // another page started that is already running: its events arrive over the
  // stream, and its state is read back on entry and whenever the stream
  // returns.
  const scan = useDiskScan({ onFinished: handleScanFinished });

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
      // Auto refresh waits for a scan to end: its end refreshes the page itself.
      if (scan.busy) return;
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
  }, [fetchSharedData, consecutiveFailures, scan.busy]);

  // Starts a scan and follows it. The hook reports a refused or failed request
  // as a notice, and a scan that ends as a notice or as refreshed data. The
  // success notice follows the answer of the request rather than a change of
  // the scan block: the service starts the scan before it answers, so the
  // scan's first event may have put the page on the scan by the time the
  // answer arrives.
  const { startScan } = scan;
  const handleScan = useCallback(async () => {
    if (await startScan()) onToast?.({ message: t('storageSnapshotTriggered'), type: 'success' });
  }, [startScan, t, onToast]);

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
    // the overview and settings so the cache card shows the new size.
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
  // source reads "Real-time statistics (not scanned yet)" in the header menu
  // and in the freshness line instead of a snapshot label.
  const freshness = diskScanFreshness(overview?.snapshot_taken_at);
  const realtimeSource = freshness.kind === 'notScanned';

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

  // The freshness line beside the tabs is the one place the data source is
  // explained on the page (timed snapshot, or real-time before the first scan).
  const freshnessText = freshness.kind === 'timed'
    ? t('storageFreshnessScan').replace('{time}', freshness.takenAt)
    : freshness.kind === 'notScanned'
      ? t('storageFreshnessRealtime')
      : undefined;

  // Block-level states: the shared requests settle together; a failed
  // request keeps its block in the error state with a retry entry.
  const sharedStatus: StorageBlockStatus = !sharedLoaded ? 'loading' : 'ready';
  const diskStatus: StorageBlockStatus = diskUsageFailed ? 'error' : sharedStatus;
  const overviewStatus: StorageBlockStatus = overviewFailed ? 'error' : sharedStatus;
  const trendStatus: StorageBlockStatus = prefetchedTrend === null ? 'loading' : trendFailed ? 'error' : 'ready';

  const noDocks = stats !== null && stats.docks.length === 0;
  const docks = stats?.docks ?? [];
  const kpis = buildStorageKpis({ t, stats, overview, diskUsage, settings, trend: prefetchedTrend });
  const drillDockName = docks.find((dock) => dock.dock_id === drillDockId)?.dock_name ?? drillDockId ?? '';

  const legendButton = (
    <IconButton aria-label={t('storageLegendAndScope')} onClick={(e) => setLegendAnchorEl(e.currentTarget)} size="small">
      <InfoOutlinedIcon />
    </IconButton>
  );

  // Copy of the scan block. The translator returns the raw template, so the
  // page fills the placeholders itself, as the rest of this page does.
  const scanSample = scan.sample;
  const scanHeading = scanSample === null ? '' : t('storageScanCurrentDock')
    .replace('{dock}', scanSample.dockName ?? scanSample.dockId ?? '')
    .replace('{current}', String(scanSample.dockIndex ?? scanSample.docksDone))
    .replace('{total}', String(scanSample.docksTotal));
  const scanFilesLine = scanSample === null ? '' : t('storageScanFilesScanned')
    .replace('{files}', scan.filesLabel ?? '')
    .replace('{size}', scan.sizeLabel ?? '');
  // A failure names its reason, a completion with read errors their count.
  const scanNotice = scan.notice;
  const scanNoticeText = scanNotice === null
    ? ''
    : scanNotice.key === 'storageScanFailed'
      ? t('storageScanFailed').replace('{reason}', scanNotice.reasonKey === null ? '' : t(scanNotice.reasonKey))
      : scanNotice.key === 'storageScanCompletedWithErrors'
        ? t('storageScanCompletedWithErrors').replace('{count}', String(scanNotice.count ?? 0))
        : t(scanNotice.key);
  // The dock being walked is named while the scan walks and while it writes.
  const scanWalksADock = scan.status === 'scanning' || scan.status === 'finalizing';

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
              startIcon={scan.busy ? <CircularProgress size={16} /> : <CameraAltIcon />}
              onClick={handleScan}
              disabled={scan.busy}
              aria-busy={scan.busy}
            >
              {scan.busy ? t('storageScanInProgress') : t('storageScanDisk')}
            </Button>
          </Box>
        }
      />

      {/* The scan block sits below the header and ahead of the data warnings:
          the scan that runs, or else the notice the last one left. */}
      {scan.busy && (
        <Box data-testid="storage-scan-progress" sx={{ mb: 2 }}>
          <LinearProgress
            variant={scan.percent === null ? 'indeterminate' : 'determinate'}
            value={scan.percent === null ? undefined : scan.percent}
            aria-label={t('storageScanInProgress')}
            aria-valuenow={scan.percent === null ? undefined : scan.percent}
            aria-valuemax={scan.percent === null ? undefined : 100}
            aria-valuetext={scan.percent === null ? undefined : `${scan.percent}%`}
          />
          <Box sx={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 1, mt: 0.5 }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {scan.status === 'requesting' && (
                <Typography variant="body2" color="text.secondary">{t('storageScanInProgressHint')}</Typography>
              )}
              {scan.status === 'waiting' && (
                <Typography variant="body2" color="text.secondary">{t('storageScanWaiting')}</Typography>
              )}
              {scanSample !== null && scanWalksADock && (
                <>
                  <Typography variant="body2" aria-live="polite">{scanHeading}</Typography>
                  <Typography variant="body2" color="text.secondary">{scanFilesLine}</Typography>
                  {/* The path is relative to the dock root; the tooltip holds all of it. */}
                  {scan.status === 'scanning' && scanSample.currentPath !== null && (
                    <MuiTooltip title={scanSample.currentPath}>
                      <Typography component="div" variant="caption" noWrap sx={{ fontFamily: 'monospace', color: 'text.secondary' }}>
                        {truncateDiskScanPath(scanSample.currentPath)}
                      </Typography>
                    </MuiTooltip>
                  )}
                </>
              )}
            </Box>
            {scan.percent !== null && (
              <Box sx={{ flexShrink: 0, textAlign: 'right' }}>
                <Typography variant="body2">{scan.percent}%</Typography>
                {scan.etaLabel !== null && (
                  <Typography variant="caption" color="text.secondary">
                    {t('storageScanEta').replace('{eta}', scan.etaLabel)}
                  </Typography>
                )}
              </Box>
            )}
          </Box>
        </Box>
      )}

      {scanNotice !== null && (
        <Alert
          severity={scanNotice.kind}
          data-testid="storage-scan-notice"
          sx={{ mb: 2 }}
          action={
            <>
              {scanNotice.kind === 'error' && (
                <Button color="inherit" size="small" onClick={handleScan}>{t('retry')}</Button>
              )}
              <IconButton size="small" aria-label={t('close')} onClick={scan.dismissNotice}>
                <CloseOutlinedIcon />
              </IconButton>
            </>
          }
        >
          {scanNoticeText}
          {/* The service's own error text; it only ever holds relative paths. */}
          {scanNotice.detail !== null && <div>{scanNotice.detail}</div>}
        </Alert>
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
        {freshnessText && (
          <Typography variant="caption" color="text.secondary" data-testid="storage-freshness-line" noWrap>
            {freshnessText}
          </Typography>
        )}
      </Box>

      {tab === 'overview' && (
        noDocks ? (
          // C18: with no docks the page shows a full-page empty state with the
          // create-dock entry instead of the blocks.
          <EmptyState
            icon={<DnsOutlined sx={{ fontSize: 48 }} />}
            title={t('storageNoDocks')}
            description={t('storageNoDocksHint')}
            action={<Button variant="contained" onClick={() => navigate('/docks')}>{t('createDock')}</Button>}
          />
        ) : (
          <Box data-testid="storage-overview" sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {/* Row 1: eight KPI cards. */}
            <Box data-testid="storage-region-kpis">
              <StorageKpiStrip
                items={kpis}
                placeholder={t('storageStatsUnavailable')}
                actions={{
                  cache: (
                    <StorageCacheActions
                      t={t}
                      size="small"
                      triggerLabel={t('storageKpiClearCache')}
                      cacheSize={overview?.cache_size ?? stats?.cache_size ?? null}
                      onCleared={handleCacheCleared}
                    />
                  ),
                }}
              />
            </Box>

            {/* Row 2: three charts of equal height (single column below lg). */}
            <Box
              data-testid="storage-region-charts"
              sx={{
                display: 'grid',
                gap: 2,
                alignItems: 'stretch',
                gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'repeat(3, minmax(0, 1fr))' },
              }}
            >
              <StorageDiskDonut
                t={t}
                diskUsage={diskUsage}
                stats={stats}
                overview={overview}
                settings={settings}
                status={diskStatus}
                onRetry={() => fetchSharedData()}
              />
              <StorageCompositionChart
                t={t}
                stats={stats}
                overview={overview}
                status={overviewStatus}
                onRetry={() => fetchSharedData()}
              />
              <StorageTrendSparkline
                t={t}
                trend={prefetchedTrend}
                status={trendStatus}
                onOpenTrend={() => setTab('trend')}
              />
            </Box>

            {/* Row 3: repository ranking (2/3) next to platform distribution
                and the dock list (1/3); single column below lg. */}
            <Box
              data-testid="storage-region-detail"
              sx={{
                display: 'grid',
                gap: 2,
                alignItems: 'start',
                gridTemplateColumns: { xs: 'minmax(0, 1fr)', lg: 'minmax(0, 2fr) minmax(0, 1fr)' },
              }}
            >
              <StorageRepoBarChart
                t={t}
                repos={repos}
                status={reposStatus}
                onRetry={fetchTopRepos}
                onRepoClick={handleRepoClick}
                platform={selectedPlatform}
                onPlatformChange={setSelectedPlatform}
                titleAction={legendButton}
                drill={
                  drillDockId === null ? null : {
                    dockName: drillDockName,
                    repos: drillRepos,
                    status: drillStatus,
                    onBack: () => setDrillDockId(null),
                    onRetry: () => setRefreshKey((prev) => prev + 1),
                  }
                }
              />
              <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <StoragePlatformChart
                  t={t}
                  platforms={platforms}
                  status={platformsStatus}
                  onRetry={fetchPlatforms}
                  platform={selectedPlatform}
                  onPlatformChange={setSelectedPlatform}
                />
                <StorageDockList t={t} docks={docks} onViewDockRepos={setDrillDockId} />
              </Box>
            </Box>
          </Box>
        )
      )}

      {tab === 'trend' && (
        <StorageTrendPanel
          t={t}
          docks={docks}
          initialData={prefetchedTrend !== null && prefetchedTrend.length > 0 ? prefetchedTrend : undefined}
          refreshKey={refreshKey}
        />
      )}

      {/* Legend & definitions: a keyboard-openable list (02b section 6),
          opened from the info icon beside the ranking title. It opens with the
          colour key of the page's charts; the definitions below stay text. */}
      <Popover
        open={Boolean(legendAnchorEl)}
        anchorEl={legendAnchorEl}
        onClose={() => setLegendAnchorEl(null)}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <Box sx={{ p: 2, maxWidth: 340, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <Box
            data-testid="legend-color-key"
            sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 1.5, rowGap: 0.5, pb: 1, borderBottom: 1, borderColor: 'divider' }}
          >
            {LEGEND_COLOR_KEY.map(({ key, label }) => (
              <Box key={key} component="div" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.5 }}>
                {/* Same 8px dot as the shared LegendDot; the dot is decoration
                    and carries the test id, so it is drawn here rather than by
                    the shared component, which takes a colour only. */}
                <Box
                  component="span"
                  data-testid={`legend-dot-${key}`}
                  aria-hidden
                  sx={{ width: 8, height: 8, borderRadius: '50%', display: 'inline-block', bgcolor: chartTheme.series[key], flexShrink: 0 }}
                />
                <Typography variant="body2">{t(label)}</Typography>
              </Box>
            ))}
          </Box>
          <Typography variant="body2">{t('storageLegendRepoHarbor')}</Typography>
          <Typography variant="body2">{t('storageLegendOtherData')}</Typography>
          <Typography variant="body2">{t('storageLegendFree')}</Typography>
          <Typography variant="body2">{t('storageLegendComposition')}</Typography>
          <Typography variant="body2">{t('storageLegendLengthBar')}</Typography>
          <Typography variant="body2">{t('storageLegendGrowthBar')}</Typography>
        </Box>
      </Popover>
    </PageContainer>
  );
}
