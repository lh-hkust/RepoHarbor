import { useState, useEffect, useCallback } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { StorageStats, DockStorageStats, DiskUsageResponse, DockDiskUsage } from '../domain';

function formatSize(bytes: number): string {
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(1024));
  return `${(bytes / Math.pow(1024, i)).toFixed(2)} ${units[i]}`;
}

function DonutChart({ percent, size = 140, stroke = 14 }: { percent: number; size?: number; stroke?: number }) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (percent / 100) * circumference;
  const color = percent > 90 ? 'var(--danger)' : percent > 75 ? 'var(--warning)' : 'var(--accent)';

  return (
    <div className="donut-chart" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--surface-3)"
          strokeWidth={stroke}
        />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
          style={{ transition: 'stroke-dashoffset 600ms ease, stroke 300ms ease' }}
        />
      </svg>
      <div className="donut-chart-center">
        <span className="donut-percent" style={{ color }}>{Math.round(percent)}%</span>
        <span className="donut-label">Used</span>
      </div>
    </div>
  );
}

function StatIcon({ type }: { type: 'dock' | 'files' | 'size' | 'cache' }) {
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
  };
  return <div className="stat-card-icon">{icons[type]}</div>;
}

function DockCard({ dock, diskUsage, t }: { dock: DockStorageStats; diskUsage?: DockDiskUsage; t: (key: any) => string }) {
  const usedPercent = diskUsage && diskUsage.total_bytes > 0
    ? (diskUsage.used_bytes / diskUsage.total_bytes) * 100
    : 0;
  const isLow = usedPercent > 90;
  const barColor = usedPercent > 90 ? 'var(--danger)' : usedPercent > 75 ? 'var(--warning)' : 'var(--accent)';

  return (
    <div className="ss-dock-card">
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
            <span className="ss-mini-value">{dock.files_count.toLocaleString()}</span>
          </div>
          <div className="ss-dock-mini-stat">
            <span className="ss-mini-label">{t('size')}</span>
            <span className="ss-mini-value">{formatSize(dock.total_size)}</span>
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

export function StorageStatsView() {
  const { t } = useConfig();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchData = useCallback(async () => {
    setRefreshing(true);
    try {
      const [s, d] = await Promise.all([
        api.getStorageStats(),
        api.getDiskUsage().catch(() => null),
      ]);
      setStats(s);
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
    fetchData();
  }, [fetchData]);

  if (loading) return <div className="storage-stats-view"><p>{t('loading')}</p></div>;
  if (error) return <div className="storage-stats-view"><p className="error">{error}</p></div>;
  if (!stats) return null;

  const overallUsedPercent = diskUsage && diskUsage.total_bytes > 0
    ? (diskUsage.used_bytes / diskUsage.total_bytes) * 100
    : 0;
  const cacheUsedPercent = diskUsage?.cache && diskUsage.cache.total_bytes > 0
    ? (diskUsage.cache.used_bytes / diskUsage.cache.total_bytes) * 100
    : 0;

  return (
    <div className="storage-stats-view">
      <div className="ss-header">
        <h2 className="ss-title">{t('storageStatsTitle')}</h2>
        <button className="btn btn-sm ss-refresh-btn" onClick={fetchData} disabled={refreshing}>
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
          <div className="ss-donut-wrapper">
            <DonutChart percent={overallUsedPercent} />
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

      <div className="ss-stat-cards-grid">
        <div className="ss-stat-card">
          <StatIcon type="dock" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalDocks')}</span>
            <span className="ss-stat-value">{stats.total_docks}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="files" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalFiles')}</span>
            <span className="ss-stat-value">{stats.total_files.toLocaleString()}</span>
          </div>
        </div>
        <div className="ss-stat-card">
          <StatIcon type="size" />
          <div className="ss-stat-card-body">
            <span className="ss-stat-label">{t('storageTotalSize')}</span>
            <span className="ss-stat-value">{formatSize(stats.total_size)}</span>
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
              />
            ))}
          </div>
        </div>
      )}

      {diskUsage?.cache && (
        <div className="ss-cache-section">
          <h3 className="ss-section-heading">{t('storageCacheDir')}</h3>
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
    </div>
  );
}