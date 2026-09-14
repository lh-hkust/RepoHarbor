import { useState, useEffect, useCallback, useRef } from 'react';
import {
  PieChart, Pie, Cell, Tooltip, Legend,
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  BarChart, Bar,
} from 'recharts';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useChartTheme } from '../hooks/useChartTheme';
import type {
  StorageStats, DockStorageStats, DiskUsageResponse, DockDiskUsage,
  StorageOverview, StorageTrendPoint, StorageByPlatformItem, StorageTopRepoItem,
  StorageAnalysisDockRepoItem, SyncItem,
} from '../domain';
import type { TranslationKey } from '../i18n';

type Tab = 'overview' | 'trend';

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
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
  platformData, topRepos,
}: {
  stats: StorageStats | null;
  overview: StorageOverview | null;
  diskUsage: DiskUsageResponse | null;
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  onRefresh: () => void;
  refreshing: boolean;
  onDockClick: (dockId: string, dockName: string) => void;
  platformData: StorageByPlatformItem[];
  topRepos: StorageTopRepoItem[];
}) {
  const [showAllRepos, setShowAllRepos] = useState(false);
  const [showAllDocks, setShowAllDocks] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<string | null>(null);
  const [platformRepos, setPlatformRepos] = useState<StorageTopRepoItem[]>([]);
  const [reposLoading, setReposLoading] = useState(false);
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();
  const { ref: donutRef, width: donutWidth } = useContainerWidth<HTMLDivElement>();

  if (!stats) return <div className="ss-skeleton" style={{ height: '200px' }} />;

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
    } catch {
      setPlatformRepos([]);
    } finally {
      setReposLoading(false);
    }
  };

  const topReposToShow = showAllRepos ? topRepos : topRepos.slice(0, 5);
  const docksToShow = showAllDocks ? stats.docks : stats.docks.slice(0, 5);

  return (
    <>
      <div className="ss-toolbar">
        {overview?.last_snapshot_at && (
          <span className="ss-snapshot-badge">
            {overview.snapshot_age_seconds != null && overview.snapshot_age_seconds < 60
              ? t('storageDataFresh')
              : `${t('storageLastSnapshot')}: ${overview.last_snapshot_at.substring(11, 19)}`}
          </span>
        )}
        <button className="btn btn-sm ss-refresh-btn" onClick={onRefresh} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      {/* Section 1+2: 磁盘概览 + 关键统计 (2fr 3fr grid) */}
      <div className="ss-overview-top-row">
        {/* Section 1: 磁盘概览 */}
        <div className="ss-overview-section">
          <div className="ss-disk-overview-card">
            <div className="ss-donut-wrapper" ref={donutRef} role="img" aria-label={t('storageUsed') + ': ' + Math.round(overallUsedPercent) + '%'}>
              {pieData.length > 0 && donutWidth > 0 && (
                <PieChart width={donutWidth} height={160}>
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
                    <Cell fill={overallUsedPercent > 90 ? theme.danger : overallUsedPercent > 75 ? theme.warning : theme.colors[0]} />
                    <Cell fill={theme.surface3} />
                  </Pie>
                  <Tooltip
                    formatter={(value: any) => formatSize(Number(value))}
                    contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
                  />
                </PieChart>
              )}
              <div className="donut-chart-center">
                <span className="donut-percent" style={{ color: overallUsedPercent > 90 ? 'var(--danger)' : overallUsedPercent > 75 ? 'var(--warning)' : 'var(--accent)' }}>{Math.round(overallUsedPercent)}%</span>
                <span className="donut-label">{t('storageUsed')}</span>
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
        </div>

        {/* Section 2: 关键统计 */}
        <div className="ss-key-stats-section">
          <h3 className="ss-section-heading">{t('storageKeyStats')}</h3>
          <div className="ss-stat-cards-grid ss-stat-cards-grid-6">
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
            <StatIcon type="sync" />
            <div className="ss-stat-card-body">
              <span className="ss-stat-label">{t('storageTotalSyncItems')}</span>
              <span className="ss-stat-value">{stats.total_sync_items}</span>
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
            <StatIcon type="cache" />
            <div className="ss-stat-card-body">
              <span className="ss-stat-label">{t('storageCacheSize')}</span>
              <span className="ss-stat-value">{formatSize(stats.cache_size)}</span>
            </div>
          </div>
          <div className="ss-stat-card">
            <StatIcon type="size" />
            <div className="ss-stat-card-body">
              <span className="ss-stat-label">{t('storageProgramData')}</span>
              <span className="ss-stat-value">{formatSize(overview?.program_data_size ?? 0)}</span>
            </div>
          </div>
        </div>
        </div>
      </div>

      {/* Section 2.5: 源码/制品分类汇总 */}
      <div className="ss-source-release-summary">
        <div className="ss-source-release-card">
          <div className="ss-source-release-header">
            <span className="ss-source-release-dot" style={{ background: theme.colors[0] }} />
            <span className="ss-source-release-title">{t('sourceSize')}</span>
          </div>
          <div className="ss-source-release-value">{formatSize(stats.sync_items_size.source_size)}</div>
          <div className="ss-source-release-count">{t('storageSourceCount')}: {stats.sync_items_size.source_count}</div>
        </div>
        <div className="ss-source-release-card">
          <div className="ss-source-release-header">
            <span className="ss-source-release-dot" style={{ background: theme.colors[1] }} />
            <span className="ss-source-release-title">{t('releaseSize')}</span>
          </div>
          <div className="ss-source-release-value">{formatSize(stats.sync_items_size.release_size)}</div>
          <div className="ss-source-release-count">{t('storageReleaseCount')}: {stats.sync_items_size.release_count}</div>
        </div>
      </div>

      {/* Section 3: 缓存/程序数据 (2-3 column grid) */}
      <div className="ss-info-cards-grid">
        {diskUsage?.cache && (
          <div className="ss-cache-section">
            <h3 className="ss-section-heading">{t('storageCacheDir')}</h3>
            {overview?.cache_dir_path && (
              <div className="ss-path-text">📁 {overview.cache_dir_path}</div>
            )}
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
                {cachePartitionPercent > 0 && (
                  <div className="ss-cache-partition-info">
                    {t('storageDiskUsage')}: {cachePartitionPercent.toFixed(1)}%
                  </div>
                )}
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

        <div className="ss-cache-section">
          <h3 className="ss-section-heading">{t('storageProgramData')}</h3>
          {overview?.data_dir_path && (
            <div className="ss-path-text">📁 {overview.data_dir_path}</div>
          )}
          <div className="ss-cache-card">
              <div className="ss-cache-info">
                <div className="ss-cache-stat">
                  <span className="ss-cache-label">{t('storageTotalSize')}</span>
                  <span className="ss-cache-value">{formatSize(programDataSize)}</span>
                </div>
                <div className="ss-cache-stat">
                  <span className="ss-cache-label">{t('storageUsed')}</span>
                  <span className="ss-cache-value">{overview ? formatSize(overview.disk_used_bytes) : '—'}</span>
                </div>
                <div className="ss-cache-stat">
                  <span className="ss-cache-label">{t('storageAvailable')}</span>
                  <span className="ss-cache-value">{overview ? formatSize(overview.disk_available_bytes) : '—'}</span>
                </div>
                <div className="ss-cache-stat">
                  <span className="ss-cache-label">{t('diskUsageTotal')}</span>
                  <span className="ss-cache-value">{overview ? formatSize(overview.disk_total_bytes) : '—'}</span>
                </div>
              </div>
              <div className="ss-cache-bar-section">
                {programDataPercent > 0 && (
                  <div className="ss-cache-partition-info">
                    {t('storageDiskUsage')}: {programDataPercent.toFixed(1)}%
                  </div>
                )}
                <div className="ss-usage-bar-header">
                  <span className="ss-usage-label">{t('storageDiskUsage')}</span>
                  <span className="ss-usage-percent" style={{ color: 'var(--accent)' }}>
                    {Math.round(programDataPercent)}%
                  </span>
                </div>
                <div className="ss-usage-bar-track ss-cache-bar-track">
                  <div
                    className="ss-usage-bar-fill"
                    style={{ width: `${programDataPercent}%`, background: 'var(--accent)' }}
                  />
                </div>
              </div>
            </div>
          </div>
      </div>

      {/* Section 4: 平台分布 */}
      {platformData.length > 0 && (
        <div className="ss-platform-section">
          <h3 className="ss-section-heading">{t('storagePlatformTitle')}</h3>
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
                  formatter={(value: any, name: any) => [formatSize(Number(value)), name]}
                />
                <Legend
                  wrapperStyle={{ fontSize: 12, paddingTop: 8 }}
                  formatter={(value: string) => <span style={{ color: theme.textColor }}>{value}</span>}
                />
                <Bar dataKey="source_size" name={t('sourceSize')} stackId="a" fill={theme.colors[0]} radius={[0, 6, 6, 0]} onClick={(data: any) => handlePlatformClick(data.platform)} cursor="pointer" />
                <Bar dataKey="release_size" name={t('releaseSize')} stackId="a" fill={theme.colors[1]} radius={[0, 6, 6, 0]} onClick={(data: any) => handlePlatformClick(data.platform)} cursor="pointer" />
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
        </div>
      )}

      {/* Section 5: Top-5 仓库 */}
      {topRepos.length > 0 && (
        <div className="ss-top-repos-section">
          <div className="ss-section-heading-row">
            <h3 className="ss-section-heading">{t('storageTopRepos')}</h3>
            {topRepos.length > 5 && (
              <button className="ss-expand-link" onClick={() => setShowAllRepos(!showAllRepos)}>
                {showAllRepos ? t('storageCollapseAll') : t('storageViewAll')}
              </button>
            )}
          </div>
          <div className="ss-top-repos-list">
            {topReposToShow.map((repo, i) => (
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
        </div>
      )}

      {/* Section 6: 渡口列表 */}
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
          <div className="ss-section-heading-row">
            <h3 className="ss-section-heading">{t('settingsDocks')}</h3>
            {stats.docks.length > 5 && (
              <button className="ss-expand-link" onClick={() => setShowAllDocks(!showAllDocks)}>
                {showAllDocks ? t('storageCollapseAll') : t('storageExpandAll')}
              </button>
            )}
          </div>
          <div className="ss-dock-list">
            {docksToShow.map((dock: DockStorageStats) => (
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
    </>
  );
}

type TrendScope = 'global' | 'dock' | 'repo';

function TrendTab({
  t, theme, initialData, docks,
}: {
  t: (key: TranslationKey) => string;
  theme: ReturnType<typeof useChartTheme>;
  initialData?: StorageTrendPoint[];
  docks: DockStorageStats[];
}) {
  const [trendData, setTrendData] = useState<StorageTrendPoint[]>(initialData ?? []);
  const [range, setRange] = useState<number | undefined>(30);
  const [loading, setLoading] = useState(!(initialData && initialData.length > 0));
  const [refreshing, setRefreshing] = useState(false);
  const [scope, setScope] = useState<TrendScope>('global');
  const [selectedDockId, setSelectedDockId] = useState<string | undefined>(undefined);
  const skipFirstFetch = useRef(!!(initialData && initialData.length > 0));
  const { ref: chartRef, width: chartWidth } = useContainerWidth<HTMLDivElement>();
  const { ref: countChartRef, width: countChartWidth } = useContainerWidth<HTMLDivElement>();

  const fetchTrend = useCallback(async (days?: number, dockId?: string) => {
    setRefreshing(true);
    setLoading(true);
    try {
      const data = await api.getStorageTrend(days, dockId);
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
    const dockId = (scope === 'dock' || scope === 'repo') ? selectedDockId : undefined;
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
    { label: 'storageTrendByRepo', value: 'repo' },
  ];

  const renderAnomalyDot = (props: any) => {
    const { cx, cy, payload } = props;
    if (payload?.anomaly) {
      return <circle cx={cx} cy={cy} r={5} fill="var(--danger)" stroke="var(--danger)" strokeWidth={2} />;
    }
    return null;
  };

  const sizeSeries = [
    { key: 'total_dock_path_size', label: t('storageDockPathSize'), color: theme.colors[0], gradientId: 'colorDockPath' },
    { key: 'total_source_size', label: t('sourceSize'), color: theme.colors[1], gradientId: 'colorSource' },
    { key: 'total_release_size', label: t('releaseSize'), color: theme.colors[2] ?? theme.colors[1], gradientId: 'colorRelease' },
  ];

  const countSeries = [
    { key: 'total_files_count', label: t('storageFiles'), color: theme.colors[0], gradientId: 'colorFilesCount' },
    { key: 'total_sync_items_count', label: t('storageSyncItemsCount'), color: theme.colors[1], gradientId: 'colorSyncItemsCount' },
  ];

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
        <div className="ss-scope-selector">
          {scopeOptions.map(opt => (
            <button
              key={opt.value}
              className={`ss-range-btn ${scope === opt.value ? 'active' : ''}`}
              onClick={() => {
                if (opt.disabled) return;
                setScope(opt.value);
                if ((opt.value === 'dock' || opt.value === 'repo') && !selectedDockId && docks.length > 0) {
                  setSelectedDockId(docks[0].dock_id);
                }
              }}
              disabled={opt.disabled}
              style={opt.disabled ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
              title={opt.disabled ? t('storageTrendByRepo') : undefined}
            >
              {t(opt.label)}
            </button>
          ))}
          {(scope === 'dock' || scope === 'repo') && (
            <select
              className="ss-dock-select"
              value={selectedDockId ?? ''}
              onChange={(e) => setSelectedDockId(e.target.value || undefined)}
            >
              <option value="">{t('storageTrendSelectDock')}</option>
              {docks.map(d => (
                <option key={d.dock_id} value={d.dock_id}>{d.dock_name}</option>
              ))}
            </select>
          )}
        </div>
        <button className="btn btn-sm ss-refresh-btn" onClick={() => fetchTrend(range, (scope === 'dock' || scope === 'repo') ? selectedDockId : undefined)} disabled={refreshing}>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ transform: refreshing ? 'rotate(360deg)' : 'none', transition: 'transform 600ms ease' }}>
            <polyline points="23 4 23 10 17 10" />
            <polyline points="1 20 1 14 7 14" />
            <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
          </svg>
          {t('storageRefresh')}
        </button>
      </div>

      {/* Chart 1: Storage Size Trends — container always mounted */}
      <div className="ss-chart-container" ref={chartRef}>
        <h4 className="ss-section-heading">{t('storageTrendSizeTitle')}</h4>
        {loading ? (
          <div className="ss-skeleton" style={{ height: '320px' }} />
        ) : trendData.length === 0 ? (
          <div className="ss-empty-state">
            <p className="ss-empty-text">{t('storageNoTrendData')}</p>
          </div>
        ) : chartWidth > 0 && (
          <AreaChart width={chartWidth} height={320} data={trendData} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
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
              contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
              formatter={(value: any, name: any) => {
                const series = sizeSeries.find(s => s.key === name);
                return [formatSize(Number(value)), series ? series.label : name];
              }}
              labelFormatter={(label: any) => String(label)}
            />
            {sizeSeries.map(s => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                stroke={s.color}
                fill={`url(#${s.gradientId})`}
                strokeWidth={2}
                name={s.key}
                dot={renderAnomalyDot}
              />
            ))}
          </AreaChart>
        )}
        <div className="ss-trend-legend">
          {sizeSeries.map(s => (
            <div key={s.key} className="ss-trend-legend-item">
              <span className="ss-trend-legend-color" style={{ background: s.color }} />
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Chart 2: Count Trends — container always mounted */}
      <div className="ss-chart-container" ref={countChartRef} style={{ marginTop: '16px' }}>
        <h4 className="ss-section-heading">{t('storageTrendCountTitle')}</h4>
        {loading ? (
          <div className="ss-skeleton" style={{ height: '280px' }} />
        ) : trendData.length === 0 ? (
          <div className="ss-empty-state">
            <p className="ss-empty-text">{t('storageNoTrendData')}</p>
          </div>
        ) : countChartWidth > 0 && (
          <AreaChart width={countChartWidth} height={280} data={trendData} margin={{ top: 10, right: 20, bottom: 10, left: 10 }}>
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
              contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}
              formatter={(value: any, name: any) => {
                const series = countSeries.find(s => s.key === name);
                return [Number(value).toLocaleString(), series ? series.label : name];
              }}
              labelFormatter={(label: any) => String(label)}
            />
            {countSeries.map(s => (
              <Area
                key={s.key}
                type="monotone"
                dataKey={s.key}
                stroke={s.color}
                fill={`url(#${s.gradientId})`}
                strokeWidth={2}
                name={s.key}
                dot={renderAnomalyDot}
              />
            ))}
          </AreaChart>
        )}
        <div className="ss-trend-legend">
          {countSeries.map(s => (
            <div key={s.key} className="ss-trend-legend-item">
              <span className="ss-trend-legend-color" style={{ background: s.color }} />
              <span>{s.label}</span>
            </div>
          ))}
        </div>
      </div>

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
          <div className="ss-trend-growth">
            <div className="ss-trend-growth-item">
              <span className="ss-trend-growth-label">{t('storageTrendTotalGrowth')}</span>
              <span className="ss-trend-growth-value">{fmtSigned(totalGrowth)}</span>
            </div>
            <div className="ss-trend-growth-item">
              <span className="ss-trend-growth-label">{t('storageTrendDailyAvg')}</span>
              <span className="ss-trend-growth-value">{fmtSigned(dailyAvg)}{t('storageTrendPerDay')}</span>
            </div>
            <div className="ss-trend-growth-item">
              <span className="ss-trend-growth-label">{t('storageTrendFileGrowth')}</span>
              <span className="ss-trend-growth-value">{fmtSignedInt(totalFileGrowth)}</span>
            </div>
            <div className="ss-trend-growth-item">
              <span className="ss-trend-growth-label">{t('storageTrendFileGrowth')}{t('storageTrendPerDay')}</span>
              <span className="ss-trend-growth-value">{fmtSignedInt(Math.round(dailyFileAvg))}{t('storageTrendPerDay')}</span>
            </div>
            {last.growth_rate != null && (
              <div className="ss-trend-growth-item ss-trend-growth-secondary">
                <span className="ss-trend-growth-label">{t('storageTrendGrowthRate')}</span>
                <span className="ss-trend-growth-value">
                  {last.growth_rate > 0 ? '+' : ''}{last.growth_rate.toFixed(2)}%
                </span>
              </div>
            )}
          </div>
        );
      })()}

      {!loading && trendData.length > 0 && (() => {
        const detailRows = trendData.slice(-15).reverse();
        const fullData = trendData;
        return (
          <div className="ss-trend-detail-table">
            <h4 className="ss-section-heading">{t('storageTrendDailyDetail')}</h4>
            <div className="ss-trend-detail-scroll">
              <table className="ss-trend-detail-table-inner">
                <thead>
                  <tr>
                    <th>{t('storageTrendDate')}</th>
                    <th>{t('storageTrendStorageSize')}</th>
                    <th>{t('storageTrendGrowthAbsolute')}</th>
                    <th>{t('storageTrendGrowthRate')}</th>
                    <th>{t('storageTrendFileCount')}</th>
                    <th>{t('storageTrendFileGrowth')}</th>
                    <th>{t('storageTrendStatus')}</th>
                  </tr>
                </thead>
                <tbody>
                  {detailRows.map((row) => {
                    const fullIdx = fullData.indexOf(row);
                    const prev = fullIdx > 0 ? fullData[fullIdx - 1] : null;
                    const sizeGrowth = prev ? row.total_dock_path_size - prev.total_dock_path_size : null;
                    const fileGrowth = prev ? row.total_files_count - prev.total_files_count : null;
                    return (
                      <tr key={row.date}>
                        <td>{row.date}</td>
                        <td>{formatSize(row.total_dock_path_size)}</td>
                        <td>{sizeGrowth != null ? `${sizeGrowth >= 0 ? '+' : ''}${formatSize(sizeGrowth)}` : '—'}</td>
                        <td>{row.growth_rate != null ? `${row.growth_rate > 0 ? '+' : ''}${row.growth_rate.toFixed(2)}%` : '—'}</td>
                        <td>{row.total_files_count.toLocaleString()}</td>
                        <td>{fileGrowth != null ? `${fileGrowth >= 0 ? '+' : ''}${fileGrowth.toLocaleString()}` : '—'}</td>
                        <td>{row.anomaly ? <span className="ss-trend-status-anomaly">{t('storageTrendAnomaly')}</span> : <span className="ss-trend-status-normal">{t('storageTrendNormal')}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        );
      })()}

      {!loading && trendData.some((d: StorageTrendPoint) => d.anomaly) && (
        <div className="ss-trend-anomaly-warning">
          {t('storageTrendAnomalyDetected')}
        </div>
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
          <p className="ss-empty-text">{t('storageNoSyncItems')}</p>
        </div>
      ) : (
        <div className="ss-top-repos-list">
          {repos
            .sort((a, b) => b.total_size - a.total_size)
            .map((repo, i) => (
              <div key={`${repo.dock_id}-${repo.repo_owner}-${repo.repo_name}`} className="ss-top-repo-item">
                <span className="ss-top-repo-rank">#{i + 1}</span>
                <div className="ss-top-repo-info">
                  <span className="ss-top-repo-name">{repo.repo_owner}/{repo.repo_name}</span>
                  {repo.last_synced_at && (
                    <span className="ss-top-repo-meta">
                      <span className="ss-top-repo-dock">{t('storageLastSync')}: {new Date(repo.last_synced_at).toLocaleDateString()}</span>
                    </span>
                  )}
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
                  <div className="ss-top-repo-stat">
                    <span className="ss-top-repo-stat-label">{t('storageLastSync')}</span>
                    <span className="ss-top-repo-stat-value">
                      {repo.last_synced_at ? new Date(repo.last_synced_at).toLocaleDateString() : '—'}
                    </span>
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
  const [tab, setTab] = useState<Tab>('overview');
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

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await api.triggerStorageSnapshot();
    } catch {
      // ignore snapshot errors, still refresh data
    }
    await fetchOverviewData();
  };

  const handleDockClick = (dockId: string, dockName: string) => {
    setDrillDownDock({ id: dockId, name: dockName });
  };

  if (loading) return <div className="storage-stats-view"><div className="ss-skeleton" style={{ height: '300px' }} /></div>;
  if (error) return <div className="storage-stats-view"><p className="error">{error}</p></div>;

  const tabs: { key: Tab; label: TranslationKey }[] = [
    { key: 'overview', label: 'storageTabOverview' },
    { key: 'trend', label: 'storageTabTrend' },
  ];

  return (
    <div className="storage-stats-view">
      <div className="ss-header">
        <h2 className="ss-title">{t('storageStatsTitle')}</h2>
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

      <div className="settings-tabs">
        {tabs.map(tb => (
          <button
            key={tb.key}
            className={`settings-tab ${tab === tb.key ? 'active' : ''}`}
            onClick={() => { setTab(tb.key); setDrillDownDock(null); }}
          >
            {t(tb.label)}
          </button>
        ))}
      </div>

      {tab === 'overview' && (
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
            onRefresh={handleRefresh}
            refreshing={refreshing}
            onDockClick={handleDockClick}
            platformData={prefetchedPlatform}
            topRepos={prefetchedTopRepos}
          />
        )
      )}

      {tab === 'trend' && (
        <TrendTab t={t} theme={theme} initialData={prefetchedTrend} docks={stats?.docks ?? []} />
      )}
    </div>
  );
}
