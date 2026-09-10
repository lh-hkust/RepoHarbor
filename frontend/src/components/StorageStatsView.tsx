import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, Navigate, NavLink } from 'react-router-dom';
import {
  PieChart, Pie, Cell, ResponsiveContainer, Tooltip,
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  BarChart, Bar,
} from 'recharts';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useChartTheme } from '../hooks/useChartTheme';
import type {
  StorageStats, DockStorageStats, DiskUsageResponse, DockDiskUsage,
  StorageOverview, StorageTrendPoint, StorageByPlatformItem, StorageTopRepoItem,
  StorageAnalysisDockRepoItem,
} from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize } from '../utils/format';

type Tab = 'overview' | 'ranking' | 'trend' | 'platform';

function useContainerWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!ref.current) return;
    const el = ref.current;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setWidth(el.clientWidth));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  return { ref, width };
}

function StatIcon({ type }: { type: 'dock' | 'files' | 'size' | 'cache' | 'repos' | 'sync' }) {
  const icons: Record<string, JSX.Element> = {
    dock: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="6" rx="1" />
        <rect x="3" y="14" width="18" height="6" rx="1" />
        <line x1="7" y1="7" x2="7" y2="7" />
        <line x1="7" y1="17" x2="7" y2="17" />
      </svg>
    ),
    files: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
        <polyline points="14 2 14 8 20 8" />
        <line x1="8" y1="13" x2="16" y2="13" />
        <line x1="8" y1="17" x2="14" y2="17" />
      </svg>
    ),
    size: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <ellipse cx="12" cy="5" rx="9" ry="3" />
        <path d="M3 5v14c0 1.66 4.03 3 9 3s9-1.34 9-3V5" />
        <path d="M3 12c0 1.66 4.03 3 9 3s9-1.34 9-3" />
      </svg>
    ),
    cache: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M22 12h-4l-3 9L9 3l-3 9H2" />
      </svg>
    ),
    repos: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.45 5.45 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.45 5.45 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22" />
      </svg>
    ),
    sync: (
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <polyline points="23 4 23 10 17 10" />
        <polyline points="1 20 1 14 7 14" />
        <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
      </svg>
    ),
  };
  return <div className="stat-card-icon">{icons[type]}</div>;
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
  const barColor = usedPercent > 90 ? 'var(--danger)' : usedPercent > 75 ? 'var(--warning)' : 'var(--accent)';

  return (
    <div className="ss-dock-card" onClick={onClick} style={onClick ? { cursor: 'pointer' } : undefined}>
      <div className="ss-dock-accent-bar" style={{ background: barColor }} />
      <div className="ss-dock-card-body">
        <div className="ss-dock-card-header">
          <span className="ss-dock-name">{dock.dock_name}</span>
          {dock.last_synced_at && (
            <span className="ss-dock-synced">{new Date(dock.last_synced_at).toLocaleDateString()}</span>
          )}
        </div>
        {diskUsage?.root_path && (
          <div className="ss-dock-path" title={diskUsage.root_path}>{diskUsage.root_path}</div>
        )}
        <div className="ss-dock-stats-row">
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('storageItems')}</span>
            <span className="ss-mini-value">{dock.sync_items_count}</span>
          </div>
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('storageFiles')}</span>
            <span className="ss-mini-value">{dock.dock_path_size.files_count.toLocaleString()}</span>
          </div>
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('storageDockPathSize')}</span>
            <span className="ss-mini-value">
              {formatSize(dock.dock_path_size.total_size)}
              {dock.dock_path_size.total_size !== dock.sync_items_size.total && (
                <span className="ss-size-diff-warning" title={t('storageSizeDiffHint')}>⚠</span>
              )}
            </span>
          </div>
        </div>
        <div className="ss-dock-stats-row">
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('sourceSize')}</span>
            <span className="ss-mini-value">{formatSize(dock.sync_items_size.source_size)}</span>
          </div>
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('releaseSize')}</span>
            <span className="ss-mini-value">{formatSize(dock.sync_items_size.release_size)}</span>
          </div>
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('storageSyncItemsSize')}</span>
            <span className="ss-mini-value">{formatSize(dock.sync_items_size.total)}</span>
          </div>
        </div>
        {diskUsage && (
          <div className="ss-disk-usage-section">
            <div className="ss-usage-bar-header">
              <span className="ss-usage-label">{t('storageDiskUsage')}</span>
              <span className="ss-usage-percent" style={{ color: barColor }}>{Math.round(usedPercent)}%</span>
            </div>
            <div className="ss-usage-bar-track">
              <div
                className="ss-usage-bar-fill"
                style={{ width: `${usedPercent}%`, background: barColor }}
              />
            </div>
            <div className="ss-usage-detail">
              <span>{t('storageUsed')}: {formatSize(diskUsage.used_bytes)}</span>
              <span>{t('storageAvailable')}: {formatSize(diskUsage.available_bytes)}</span>
            </div>
            {isLow && (
              <div className="ss-low-warning">{t('diskUsageLowSpaceWarning')}</div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function OverviewTab({
  stats, overview, diskUsage, t, theme, onRefresh, refreshing, onDockClick,
}: {
  stats: StorageStats | null;
  overview: StorageOverview | null;
  diskUsage: DiskUsageResponse | null;
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  onRefresh: () => void;
  refreshing: boolean;
  onDockClick: (dockId: string, dockName: string) => void;
}) {
  if (!stats) return <div className="ss-skeleton" style={{ height: '200px' }} />;

  const overallUsedPercent = diskUsage && diskUsage.total_bytes > 0
    ? (diskUsage.used_bytes / diskUsage.total_bytes) * 100
    : 0;
  const cacheUsedPercent = diskUsage?.cache && diskUsage.cache.total_bytes > 0
    ? (diskUsage.cache.used_bytes / diskUsage.cache.total_bytes) * 100
    : 0;

  const pieData = diskUsage
    ? [
        { name: t('storageUsed'), value: diskUsage.used_bytes },
        { name: t('storageAvailable'), value: diskUsage.available_bytes },
      ]
    : [];

  const { ref: distRef, width: distWidth } = useContainerWidth<HTMLDivElement>();

  return (
    <>
      <div className="ss-toolbar">
        <button className="btn btn-sm ss-refresh-btn" onClick={onRefresh} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      <div className="ss-overview-section">
        <div className="ss-disk-overview-card">
          <div className="ss-donut-wrapper" role="img" aria-label={t('storageUsed') + ': ' + Math.round(overallUsedPercent) + '%'}>
            {pieData.length > 0 && (
              <ResponsiveContainer width={160} height={160}>
                <PieChart>
                  <Pie
                    data={pieData}
                    cx="50%"
                    cy="50%"
                    innerRadius={50}
                    outerRadius={70}
                    paddingAngle={2}
                    dataKey="value"
                    startAngle={90}
                    endAngle={-270}
                  >
                    <Cell fill={overallUsedPercent > 90 ? 'var(--danger)' : overallUsedPercent > 75 ? 'var(--warning)' : theme.colors[0]} />
                    <Cell fill="var(--surface-3)" />
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => formatSize(Number(value))}
                    contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                  />
                </PieChart>
              </ResponsiveContainer>
            )}
            <div className="donut-chart-center">
              <span className="donut-percent" style={{ color: overallUsedPercent > 90 ? 'var(--danger)' : overallUsedPercent > 75 ? 'var(--warning)' : 'var(--accent)' }}>{Math.round(overallUsedPercent)}%</span>
              <span className="donut-label">{t('storageUsed')}</span>
              {diskUsage && (
                <span className="donut-sublabel">{formatSize(diskUsage.used_bytes)}</span>
              )}
            </div>
          </div>
          <div className="ss-disk-overview-details">
            <h3 className="ss-section-heading">{t('storageOverview')}</h3>
            <div className="ss-disk-detail-row">
              <span className="ss-detail-label">{t('storageUsed')}</span>
              <span className="ss-detail-value">{diskUsage ? formatSize(diskUsage.used_bytes) : '—'}</span>
            </div>
            <div className="ss-disk-detail-row">
              <span className="ss-detail-label">{t('storageAvailable')}</span>
              <span className="ss-detail-value">{diskUsage ? formatSize(diskUsage.available_bytes) : '—'}</span>
            </div>
            <div className="ss-disk-detail-row">
              <span className="ss-detail-label">{t('diskUsageTotal')}</span>
              <span className="ss-detail-value">{diskUsage ? formatSize(diskUsage.total_bytes) : '—'}</span>
            </div>
          </div>
        </div>

        <div className="ss-distribution-grid" ref={distRef}>
          <div className="ss-chart-card">
            <h4 className="ss-chart-card-title">{t('sourceSize')} / {t('releaseSize')}</h4>
            {distWidth > 0 && (
              <PieChart width={distWidth} height={200}>
                <Pie
                  data={[
                    { name: t('sourceSize'), value: stats.sync_items_size.source_size },
                    { name: t('releaseSize'), value: stats.sync_items_size.release_size },
                  ]}
                  cx="50%"
                  cy="50%"
                  outerRadius={70}
                  dataKey="value"
                  startAngle={90}
                  endAngle={-270}
                >
                  <Cell fill={theme.colors[2]} />
                  <Cell fill={theme.colors[3]} />
                </Pie>
                <Tooltip
                  formatter={(value: any) => formatSize(Number(value))}
                  contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                />
              </PieChart>
            )}
            <div className="ss-trend-legend">
              <div className="ss-trend-legend-item">
                <span className="ss-trend-legend-color" style={{ background: theme.colors[2] }} />
                <span>{t('sourceSize')}: {formatSize(stats.sync_items_size.source_size)}</span>
              </div>
              <div className="ss-trend-legend-item">
                <span className="ss-trend-legend-color" style={{ background: theme.colors[3] }} />
                <span>{t('releaseSize')}: {formatSize(stats.sync_items_size.release_size)}</span>
              </div>
            </div>
          </div>

          <div className="ss-chart-card">
            <h4 className="ss-chart-card-title">{t('settingsDocks')}</h4>
            {stats.docks.length > 0 ? (
              distWidth > 0 && (
                <PieChart width={distWidth} height={200}>
                  <Pie
                    data={stats.docks.map(d => ({ name: d.dock_name, value: d.dock_path_size.total_size }))}
                    cx="50%"
                    cy="50%"
                    outerRadius={70}
                    dataKey="value"
                    startAngle={90}
                    endAngle={-270}
                  >
                    {stats.docks.map((_, i) => (
                      <Cell key={i} fill={theme.colors[i % theme.colors.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => formatSize(Number(value))}
                    contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                  />
                </PieChart>
              )
            ) : (
              <div className="ss-empty-state" style={{ height: 200 }}>
                <p className="ss-empty-text">{t('storageNoDocks')}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="ss-stat-cards-grid">
        <div className="ss-stat-card">
          <StatIcon type="dock" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalDocks')}</span>
            <span className="ss-stat-value">{stats.total_docks}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="repos" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalRepos')}</span>
            <span className="ss-stat-value">{overview?.total_repos ?? stats.total_repos}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="files" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalFiles')}</span>
            <span className="ss-stat-value">{stats.dock_path_size.files_count.toLocaleString()}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="size" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalSize')}</span>
            <span className="ss-stat-value">{formatSize(stats.dock_path_size.total_size)}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="sync" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalSyncItems')}</span>
            <span className="ss-stat-value">{stats.total_sync_items}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="cache" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageCacheSize')}</span>
            <span className="ss-stat-value">{formatSize(stats.cache_size)}</span>
          </div>
        </div>
      </div>

      {stats.docks.length === 0 ? (
        <div className="ss-empty-state">
          <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="ss-empty-icon">
            <rect x="3" y="4" width="18" height="6" rx="1" />
            <rect x="3" y="14" width="18" height="6" rx="1" />
          </svg>
          <p className="ss-empty-text">{t('storageNoDocks')}</p>
          <p className="ss-empty-hint">{t('storageNoDocksHint')}</p>
        </div>
      ) : (
        <div className="ss-docks-section">
          <h3 className="ss-section-heading">{t('settingsDocks')}</h3>
          <div className="ss-dock-grid">
            {stats.docks.map((dock: DockStorageStats) => (
              <DockCard
                key={dock.dock_id}
                dock={dock}
                diskUsage={diskUsage?.docks.find(d => d.dock_id === dock.dock_id)}
                t={t}
                onClick={() => onDockClick(dock.dock_id, dock.dock_name)}
              />
            ))}
          </div>
        </div>
      )}

      {diskUsage?.cache && (
        <div className="ss-cache-section">
          <h3 className="ss-section-heading">{t('storageCacheDir')}</h3>
          <p className="ss-cache-hint">{t('storageCacheHint')}</p>
          <div className="ss-cache-card">
            <div className="ss-cache-info">
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageCacheSize')}</span>
                <span className="ss-cache-value">{formatSize(stats.cache_size)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageUsed')}</span>
                <span className="ss-cache-value">{formatSize(diskUsage.cache.used_bytes)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageAvailable')}</span>
                <span className="ss-cache-value">{formatSize(diskUsage.cache.available_bytes)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('diskUsageTotal')}</span>
                <span className="ss-cache-value">{formatSize(diskUsage.cache.total_bytes)}</span>
              </div>
            </div>
            <div className="ss-cache-bar-section">
              <div className="ss-usage-bar-header">
                <span className="ss-usage-label">{t('storageDiskUsage')}</span>
                <span className="ss-usage-percent" style={{ color: cacheUsedPercent > 90 ? 'var(--danger)' : cacheUsedPercent > 75 ? 'var(--warning)' : 'var(--accent)' }}>
                  {Math.round(cacheUsedPercent)}%
                </span>
              </div>
              <div className="ss-usage-bar-track ss-cache-bar-track">
                <div
                  className="ss-usage-bar-fill"
                  style={{
                    width: `${cacheUsedPercent}%`,
                    background: cacheUsedPercent > 90 ? 'var(--danger)' : cacheUsedPercent > 75 ? 'var(--warning)' : 'var(--accent)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {overview && overview.program_data_size > 0 && (
        <div className="ss-program-data-section">
          <h3 className="ss-section-heading">{t('storageProgramData')}</h3>
          <div className="ss-program-data-card">
            <div className="ss-program-data-info">
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageProgramDataSize')}</span>
                <span className="ss-cache-value">{formatSize(overview.program_data_size)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageCacheSize')}</span>
                <span className="ss-cache-value">{formatSize(overview.cache_size)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('diskUsageTotal')}</span>
                <span className="ss-cache-value">{formatSize(overview.disk_total_bytes)}</span>
              </div>
              <div className="ss-cache-stat">
                <span className="ss-cache-label">{t('storageUsed')}</span>
                <span className="ss-cache-value">{formatSize(overview.disk_used_bytes)}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function TrendTab({
  t, theme, initialData,
}: {
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  initialData?: StorageTrendPoint[];
}) {
  const [trendData, setTrendData] = useState<StorageTrendPoint[]>(initialData ?? []);
  const [range, setRange] = useState<number | undefined>(30);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [metric, setMetric] = useState<'dock_path' | 'sync_items' | 'source' | 'release' | 'files' | 'items_count'>('dock_path');
  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();

  const fetchTrend = useCallback(async (days?: number) => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageTrend(days);
      setTrendData(data);
    } catch {
      setTrendData([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    fetchTrend(range);
  }, [range, fetchTrend]);

  const ranges: { label: TranslationKey; value: number | undefined }[] = [
    { label: 'storageTrendRange7d', value: 7 },
    { label: 'storageTrendRange30d', value: 30 },
    { label: 'storageTrendRange90d', value: 90 },
    { label: 'storageTrendRangeAll', value: undefined },
  ];

  const metrics: { key: typeof metric; label: TranslationKey; dataKey: string; colorIdx: number }[] = [
    { key: 'dock_path', label: 'storageDockPathSize', dataKey: 'total_dock_path_size', colorIdx: 0 },
    { key: 'sync_items', label: 'storageSyncItemsSize', dataKey: 'total_sync_items_size', colorIdx: 1 },
    { key: 'source', label: 'sourceSize', dataKey: 'total_source_size', colorIdx: 2 },
    { key: 'release', label: 'releaseSize', dataKey: 'total_release_size', colorIdx: 3 },
    { key: 'files', label: 'storageFiles', dataKey: 'total_files_count', colorIdx: 4 },
    { key: 'items_count', label: 'storageItems', dataKey: 'total_sync_items_count', colorIdx: 5 },
  ];

  const currentMetric = metrics.find(m => m.key === metric)!;
  const isSizeMetric = metric === 'dock_path' || metric === 'sync_items' || metric === 'source' || metric === 'release';

  const renderAnomalyDot = (props: any) => {
    const { cx, cy, payload } = props;
    if (payload?.anomaly) {
      return <circle cx={cx} cy={cy} r={5} fill="var(--danger)" stroke="var(--danger)" strokeWidth={2} />;
    }
    return null;
  };

  return (
    <>
      <div className="ss-toolbar">
        <div className="ss-range-selector">
          {ranges.map(r => (
            <button
              key={r.label}
              className={`ss-range-btn ${range === r.value ? 'active' : ''}`}
              onClick={() => setRange(r.value)}
            >
              {t(r.label)}
            </button>
          ))}
        </div>
        <select className="ss-filter-select" value={metric} onChange={e => setMetric(e.target.value as typeof metric)}>
          {metrics.map(m => (
            <option key={m.key} value={m.key}>{t(m.label)}</option>
          ))}
        </select>
        <button className="btn btn-sm ss-refresh-btn" onClick={() => fetchTrend(range)} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      {loading ? (
        <div className="ss-skeleton" style={{ height: '320px' }} />
      ) : trendData.length === 0 ? (
        <div className="ss-empty-state">
          <p className="ss-empty-text">{t('storageNoTrendData')}</p>
        </div>
      ) : (
        <div className="ss-chart-container" ref={chartRef}>
          {chartWidth > 0 && (
            <AreaChart width={chartWidth} height={320} data={trendData} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
              <defs>
                <linearGradient id="colorMetric" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor={theme.colors[currentMetric.colorIdx]} stopOpacity={0.8} />
                  <stop offset="95%" stopColor={theme.colors[currentMetric.colorIdx]} stopOpacity={0.1} />
                </linearGradient>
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
                tickFormatter={isSizeMetric ? (v: number) => formatSize(v) : (v: number) => v.toLocaleString()}
              />
              <Tooltip
                contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                formatter={(value: any) => isSizeMetric ? formatSize(Number(value)) : Number(value).toLocaleString()}
                labelFormatter={(label: any) => String(label)}
              />
              <Area
                type="monotone"
                dataKey={currentMetric.dataKey}
                stroke={theme.colors[currentMetric.colorIdx]}
                fill="url(#colorMetric)"
                strokeWidth={2}
                name={currentMetric.dataKey}
                dot={renderAnomalyDot}
              />
            </AreaChart>
          )}

          <div className="ss-trend-legend">
            <div className="ss-trend-legend-item">
              <span className="ss-trend-legend-color" style={{ background: theme.colors[currentMetric.colorIdx] }} />
              <span>{t(currentMetric.label)}</span>
            </div>
          </div>

          {trendData.length > 0 && (() => {
            const last = trendData[trendData.length - 1];
            return last.growth_rate != null ? (
              <div className="ss-trend-growth">
                <span className="ss-trend-growth-label">{t('storageTrendGrowthRate')}</span>
                <span className="ss-trend-growth-value">
                  {last.growth_rate > 0 ? '+' : ''}
                  {last.growth_rate.toFixed(2)}%
                </span>
              </div>
            ) : (
              <div className="ss-trend-growth">
                <span className="ss-trend-growth-label">{t('storageTrendGrowthRate')}</span>
                <span className="ss-trend-growth-value">—</span>
              </div>
            );
          })()}

          {trendData.some((d: StorageTrendPoint) => d.anomaly) && (
            <div className="ss-trend-anomaly-warning">
              {t('storageTrendAnomalyDetected')}
            </div>
          )}
        </div>
      )}
    </>
  );
}

function PlatformTab({
  t, theme, initialData,
}: {
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  initialData?: StorageByPlatformItem[];
}) {
  const [platformData, setPlatformData] = useState<StorageByPlatformItem[]>(initialData ?? []);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [platformRepos, setPlatformRepos] = useState<StorageTopRepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();

  const fetchPlatform = useCallback(async () => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageByPlatform();
      setPlatformData(data);
    } catch {
      setPlatformData([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    fetchPlatform();
  }, [fetchPlatform]);

  const handlePlatformClick = async (platform: string) => {
    if (selectedPlatform === platform) {
      setSelectedPlatform(null);
      return;
    }
    setSelectedPlatform(platform);
    setReposLoading(true);
    try {
      const data = await api.getStorageTopRepos(100);
      setPlatformRepos(data.filter(r => r.platform === platform));
    } catch {
      setPlatformRepos([]);
    } finally {
      setReposLoading(false);
    }
  };

  return (
    <>
      <div className="ss-toolbar">
        <span className="ss-platform-click-hint">{t('storagePlatformClickHint')}</span>
        <button className="btn btn-sm ss-refresh-btn" onClick={fetchPlatform} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      {loading ? (
        <div className="ss-skeleton" style={{ height: '200px' }} />
      ) : platformData.length === 0 ? (
        <div className="ss-empty-state">
          <p className="ss-empty-text">{t('storageNoPlatformData')}</p>
        </div>
      ) : (
        <>
          <div className="ss-chart-container" ref={chartRef}>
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
                  contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                  formatter={(value: any) => formatSize(Number(value))}
                />
                <Bar dataKey="total_size" name={t('storagePlatformTotalSize')} radius={[0, 4, 4, 0]} onClick={(data: any) => handlePlatformClick(data.platform)} cursor="pointer">
                  {platformData.map((item, index) => (
                    <Cell key={index} fill={selectedPlatform === item.platform ? 'var(--accent)' : theme.colors[index % theme.colors.length]} />
                  ))}
                </Bar>
              </BarChart>
            )}
          </div>

          <div className="ss-platform-table">
            <div className="ss-platform-table-header">
              <span>{t('storageTopRepoPlatform')}</span>
              <span>{t('storagePlatformTotalSize')}</span>
              <span>{t('storagePlatformSourceSize')}</span>
              <span>{t('storagePlatformReleaseSize')}</span>
              <span>{t('storagePlatformRepoCount')}</span>
            </div>
            {platformData.map((item, i) => (
              <div
                key={item.platform}
                className={`ss-platform-table-row ${selectedPlatform === item.platform ? 'selected' : ''}`}
                onClick={() => handlePlatformClick(item.platform)}
                style={{ cursor: 'pointer' }}
              >
                <span className="ss-platform-name">
                  <span className="ss-platform-color-dot" style={{ background: theme.colors[i % theme.colors.length] }} />
                  {item.platform}
                </span>
                <span className="ss-platform-value">{formatSize(item.total_size)}</span>
                <span className="ss-platform-value">{formatSize(item.source_size)}</span>
                <span className="ss-platform-value">{formatSize(item.release_size)}</span>
                <span className="ss-platform-value">{item.repo_count}</span>
              </div>
            ))}
          </div>

          {selectedPlatform && (
            <div className="ss-platform-repos">
              <h4 className="ss-section-heading">{t('storageTopRepos')} - {selectedPlatform}</h4>
              {reposLoading ? (
                <div className="ss-skeleton" style={{ height: '100px' }} />
              ) : platformRepos.length === 0 ? (
                <div className="ss-empty-state">
                  <p className="ss-empty-text">{t('storageNoTopRepos')}</p>
                </div>
              ) : (
                <div className="ss-top-repos-list">
                  {platformRepos.map((repo, i) => (
                    <div key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} className="ss-top-repo-item">
                      <span className="ss-top-repo-rank">#{i + 1}</span>
                      <div className="ss-top-repo-info">
                        <span className="ss-top-repo-name">{repo.repo_owner}/{repo.repo_name}</span>
                        <div className="ss-top-repo-meta">
                          <span className="ss-top-repo-platform">{repo.platform}</span>
                          <span className="ss-top-repo-dock">{repo.dock_name}</span>
                        </div>
                      </div>
                      <div className="ss-top-repo-stats">
                        <div className="ss-top-repo-stat">
                          <span className="ss-top-repo-stat-label">{t('size')}</span>
                          <span className="ss-top-repo-stat-value">{formatSize(repo.storage_size)}</span>
                        </div>
                        <div className="ss-top-repo-stat">
                          <span className="ss-top-repo-stat-label">{t('storageSyncItemsCount')}</span>
                          <span className="ss-top-repo-stat-value">{repo.sync_items_count}</span>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </>
  );
}

function RankingTab({
  t, theme, initialData,
}: {
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  initialData?: StorageTopRepoItem[];
}) {
  const [topRepos, setTopRepos] = useState<StorageTopRepoItem[]>(initialData ?? []);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [search, setSearch] = useState('');
  const [platformFilter, setPlatformFilter] = useState('');
  const [sortBy, setSortBy] = useState<'size' | 'name'>('size');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [limit, setLimit] = useState(20);
  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();

  const fetchTopRepos = useCallback(async () => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageTopRepos(limit);
      setTopRepos(data);
    } catch {
      setTopRepos([]);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [limit]);

  useEffect(() => {
    if (skipFirstFetch.current) {
      skipFirstFetch.current = false;
      return;
    }
    fetchTopRepos();
  }, [fetchTopRepos]);

  const platforms = Array.from(new Set(topRepos.map((r: StorageTopRepoItem) => r.platform)));

  const filtered = topRepos
    .filter((r: StorageTopRepoItem) => !platformFilter || r.platform === platformFilter)
    .filter((r: StorageTopRepoItem) => !search ||
      r.repo_name.toLowerCase().includes(search.toLowerCase()) ||
      r.repo_owner.toLowerCase().includes(search.toLowerCase()))
    .sort((a: StorageTopRepoItem, b: StorageTopRepoItem) => {
      if (sortBy === 'size') {
        return sortOrder === 'desc' ? b.storage_size - a.storage_size : a.storage_size - b.storage_size;
      }
      return sortOrder === 'desc'
        ? b.repo_name.localeCompare(a.repo_name)
        : a.repo_name.localeCompare(b.repo_name);
    });

  return (
    <>
      <div className="ss-toolbar">
        <div className="ss-ranking-filters">
          <input
            type="text"
            className="ss-search-input"
            placeholder={t('storageTopRepoSearch')}
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          <select className="ss-filter-select" value={platformFilter} onChange={e => setPlatformFilter(e.target.value)}>
            <option value="">{t('storageAllPlatforms')}</option>
            {platforms.map(p => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select className="ss-filter-select" value={sortBy} onChange={e => setSortBy(e.target.value as 'size' | 'name')}>
            <option value="size">{t('sortBySize')}</option>
            <option value="name">{t('sortByName')}</option>
          </select>
          <select className="ss-filter-select" value={sortOrder} onChange={e => setSortOrder(e.target.value as 'asc' | 'desc')}>
            <option value="desc">{t('sortDesc')}</option>
            <option value="asc">{t('sortAsc')}</option>
          </select>
          <select className="ss-filter-select" value={limit} onChange={e => setLimit(Number(e.target.value))}>
            <option value={10}>10</option>
            <option value={20}>20</option>
            <option value={50}>50</option>
            <option value={100}>100</option>
          </select>
        </div>
        <button className="btn btn-sm ss-refresh-btn" onClick={fetchTopRepos} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      {loading ? (
        <div className="ss-skeleton" style={{ height: '200px' }} />
      ) : filtered.length === 0 ? (
        <div className="ss-empty-state">
          <p className="ss-empty-text">{t('storageNoTopRepos')}</p>
        </div>
      ) : (
        <>
          <div className="ss-chart-container" ref={chartRef}>
            {chartWidth > 0 && (
              <BarChart width={chartWidth} height={Math.max(200, Math.min(filtered.length, 15) * 40)} data={filtered.slice(0, 15)} layout="vertical" margin={{ top: 10, right: 20, bottom: 10, left: 120 }}>
                <CartesianGrid strokeDasharray="3 3" stroke={theme.gridColor} horizontal={false} />
                <XAxis
                  type="number"
                  stroke={theme.axisColor}
                  tick={{ fill: theme.textColor, fontSize: 12 }}
                  tickFormatter={(v: number) => formatSize(v)}
                />
                <YAxis
                  type="category"
                  dataKey={(d: any) => `${d.repo_owner}/${d.repo_name}`}
                  stroke={theme.axisColor}
                  tick={{ fill: theme.textColor, fontSize: 11 }}
                  width={120}
                  tickFormatter={(v: string) => v.length > 20 ? v.slice(0, 18) + '…' : v}
                />
                <Tooltip
                  contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                  formatter={(value: any) => formatSize(Number(value))}
                />
                <Bar dataKey="storage_size" name={t('size')} radius={[0, 4, 4, 0]}>
                  {filtered.slice(0, 15).map((_, index) => (
                    <Cell key={index} fill={theme.colors[index % theme.colors.length]} />
                  ))}
                </Bar>
              </BarChart>
            )}
          </div>

          <div className="ss-top-repos-list">
          {filtered.map((repo: StorageTopRepoItem, i: number) => (
            <div key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} className="ss-top-repo-item">
              <span className="ss-top-repo-rank">#{i + 1}</span>
              <div className="ss-top-repo-info">
                <span className="ss-top-repo-name">{repo.repo_owner}/{repo.repo_name}</span>
                <div className="ss-top-repo-meta">
                  <span className="ss-top-repo-platform">{repo.platform}</span>
                  <span className="ss-top-repo-dock">{repo.dock_name}</span>
                </div>
              </div>
              <div className="ss-top-repo-stats">
                <div className="ss-top-repo-stat">
                  <span className="ss-top-repo-stat-label">{t('size')}</span>
                  <span className="ss-top-repo-stat-value">{formatSize(repo.storage_size)}</span>
                </div>
                <div className="ss-top-repo-stat">
                  <span className="ss-top-repo-stat-label">{t('storageSyncItemsCount')}</span>
                  <span className="ss-top-repo-stat-value">{repo.sync_items_count}</span>
                </div>
                <div className="ss-top-repo-stat">
                  <span className="ss-top-repo-stat-label">{t('storageSourceCount')}</span>
                  <span className="ss-top-repo-stat-value">{repo.source_count}</span>
                </div>
                <div className="ss-top-repo-stat">
                  <span className="ss-top-repo-stat-label">{t('storageReleaseCount')}</span>
                  <span className="ss-top-repo-stat-value">{repo.release_count}</span>
                </div>
              </div>
            </div>
          ))}
        </div>
        </>
      )}
    </>
  );
}

function DockDrillDown({
  dockId, dockName, t, onBack,
}: {
  dockId: string;
  dockName: string;
  t: (key: TranslationKey) => string;
  onBack: () => void;
}) {
  const [repos, setRepos] = useState<StorageAnalysisDockRepoItem[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchRepos = async () => {
      setLoading(true);
      try {
        const data = await api.getStorageAnalysis({ group_by: 'dock_repo', dock_id: dockId });
        if (Array.isArray(data)) {
          setRepos(data as StorageAnalysisDockRepoItem[]);
        } else {
          setRepos([]);
        }
      } catch {
        setRepos([]);
      } finally {
        setLoading(false);
      }
    };
    fetchRepos();
  }, [dockId]);

  return (
    <>
      <div className="ss-toolbar">
        <button className="btn btn-sm ss-back-btn" onClick={onBack}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="15 18 9 12 15 6" />
          </svg>
          {t('storageBackToOverview')}
        </button>
        <h3 className="ss-drilldown-title">
          {t('storageDockRepos').replace('{name}', dockName)}
        </h3>
      </div>

      {loading ? (
        <div className="ss-skeleton" style={{ height: '200px' }} />
      ) : repos.length === 0 ? (
        <div className="ss-empty-state">
          <p className="ss-empty-text">{t('storageNoData')}</p>
        </div>
      ) : (
        <div className="ss-top-repos-list">
          {/* TODO: Add repo click drill-down to show detailed storage breakdown as a future enhancement */}
          {repos
            .sort((a: StorageAnalysisDockRepoItem, b: StorageAnalysisDockRepoItem) => b.total_size - a.total_size)
            .map((repo: StorageAnalysisDockRepoItem, i: number) => (
              <div key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} className="ss-top-repo-item">
                <span className="ss-top-repo-rank">#{i + 1}</span>
                <div className="ss-top-repo-info">
                  <span className="ss-top-repo-name">{repo.repo_owner}/{repo.repo_name}</span>
                </div>
                <div className="ss-top-repo-stats">
                  <div className="ss-top-repo-stat">
                    <span className="ss-top-repo-stat-label">{t('size')}</span>
                    <span className="ss-top-repo-stat-value">{formatSize(repo.total_size)}</span>
                  </div>
                  <div className="ss-top-repo-stat">
                    <span className="ss-top-repo-stat-label">{t('sourceSize')}</span>
                    <span className="ss-top-repo-stat-value">{formatSize(repo.source_size)}</span>
                  </div>
                  <div className="ss-top-repo-stat">
                    <span className="ss-top-repo-stat-label">{t('releaseSize')}</span>
                    <span className="ss-top-repo-stat-value">{formatSize(repo.release_size)}</span>
                  </div>
                </div>
              </div>
            ))}
        </div>
      )}
    </>
  );
}

export function StorageStatsView() {
  const { t } = useConfig();
  const theme = useChartTheme();
  const { tab } = useParams<{ tab: string }>();
  const validTabs: Tab[] = ['overview', 'ranking', 'trend', 'platform'];
  const currentTab: Tab = validTabs.includes(tab as Tab) ? (tab as Tab) : 'overview';
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [overview, setOverview] = useState<StorageOverview | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [snapshotting, setSnapshotting] = useState(false);
  const [drillDownDock, setDrillDownDock] = useState<{ id: string; name: string } | null>(null);
  const [prefetchedTrend, setPrefetchedTrend] = useState<StorageTrendPoint[]>([]);
  const [prefetchedPlatform, setPrefetchedPlatform] = useState<StorageByPlatformItem[]>([]);
  const [prefetchedTopRepos, setPrefetchedTopRepos] = useState<StorageTopRepoItem[]>([]);

  const fetchOverviewData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [s, o, d] = await Promise.all([
        api.getStorageStats(),
        api.getStorageOverview().catch(() => null),
        api.getDiskUsage().catch(() => null),
      ]);
      setStats(s);
      setOverview(o);
      setDiskUsage(d);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchOverviewData();
    api.getStorageTrend(30).then(setPrefetchedTrend).catch(() => {});
    api.getStorageByPlatform().then(setPrefetchedPlatform).catch(() => {});
    api.getStorageTopRepos(20).then(setPrefetchedTopRepos).catch(() => {});
  }, [fetchOverviewData]);

  const handleSnapshot = async () => {
    setSnapshotting(true);
    try {
      await api.triggerStorageSnapshot();
    } catch {
      // ignore
    } finally {
      setSnapshotting(false);
    }
  };

  const handleDockClick = (dockId: string, dockName: string) => {
    setDrillDownDock({ id: dockId, name: dockName });
  };

if (tab && !validTabs.includes(tab as Tab)) {
    return <Navigate to="/storage-stats/overview" replace />;
  }

  if (loading) return (
    <>
      <div className="main-header">
        <span className="main-header-title">{t('storageStatsTitle')}</span>
      </div>
      <div className="main-body">
        <div className="ss-skeleton" style={{ height: '300px' }} />
      </div>
    </>
  );
  if (error) return (
    <>
      <div className="main-header">
        <span className="main-header-title">{t('storageStatsTitle')}</span>
      </div>
      <div className="main-body">
        <p className="error">{error}</p>
      </div>
    </>
  );

  const tabs: { key: Tab; label: TranslationKey }[] = [
    { key: 'overview', label: 'storageTabOverview' },
    { key: 'ranking', label: 'storageTabRanking' },
    { key: 'trend', label: 'storageTabTrend' },
    { key: 'platform', label: 'storageTabPlatform' },
  ];

  return (
<>
      <div className="main-header">
        <span className="main-header-title">{t('storageStatsTitle')}</span>
        <div className="main-header-actions">
          <button
            className="btn btn-sm ss-snapshot-btn"
            onClick={handleSnapshot}
            disabled={snapshotting}
            title={t('storageSnapshot')}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z" />
              <circle cx="12" cy="13" r="4" />
            </svg>
            {t('storageSnapshot')}
          </button>
        </div>
      </div>

      <div className="main-body">
        <div className="storage-stats-view">
          <div className="settings-tabs">
            {tabs.map(tb => (
              <NavLink
                key={tb.key}
                to={`/storage-stats/${tb.key}`}
                className={({ isActive }) => `settings-tab ${isActive ? 'active' : ''}`}
              >
                {t(tb.label)}
              </NavLink>
            ))}
          </div>

          {currentTab === 'overview' && (
            drillDownDock ? (
              <DockDrillDown
                dockId={drillDownDock.id}
                dockName={drillDownDock.name}
                t={t}
                onBack={() => setDrillDownDock(null)}
              />
            ) : (
              <OverviewTab
                stats={stats}
                overview={overview}
                diskUsage={diskUsage}
                t={t}
                theme={theme}
                onRefresh={fetchOverviewData}
                refreshing={refreshing}
                onDockClick={handleDockClick}
              />
            )
          )}

          {currentTab === 'ranking' && (
            <RankingTab t={t} theme={theme} initialData={prefetchedTopRepos} />
          )}

          {currentTab === 'trend' && (
            <TrendTab t={t} theme={theme} initialData={prefetchedTrend} />
          )}

          {currentTab === 'platform' && (
            <PlatformTab t={t} theme={theme} initialData={prefetchedPlatform} />
          )}
        </div>
      </div>
    </>
  );
}
