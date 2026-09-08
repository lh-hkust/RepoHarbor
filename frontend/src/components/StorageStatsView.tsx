import { useState, useEffect } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import { DiskUsageBar } from './DiskUsageBar';
import type { StorageStats, DockStorageStats, DiskUsageResponse } from '../domain';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StorageStatsView() {
  const { t } = useConfig();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedDock, setExpandedDock] = useState<string | null>(null);
  const [diskUsage, setDiskUsage] = useState<DiskUsageResponse | null>(null);

  useEffect(() => {
    api.getStorageStats()
      .then(setStats)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
    api.getDiskUsage()
      .then(setDiskUsage)
      .catch(() => {});
  }, []);

  if (loading) return <div className="storage-stats-view"><p>{t('loading')}</p></div>;
  if (error) return <div className="storage-stats-view"><p className="error">{error}</p></div>;
  if (!stats) return null;

  return (
    <div className="storage-stats-view">
      <h2 className="view-title">{t('storageStatsTitle')}</h2>

      <div className="stats-summary">
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalDocks')}</span>
          <span className="stat-value">{stats.total_docks}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalFiles')}</span>
          <span className="stat-value">{stats.total_files.toLocaleString()}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalSize')}</span>
          <span className="stat-value">{formatSize(stats.total_size)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageCacheSize')}</span>
          <span className="stat-value">{formatSize(stats.cache_size)}</span>
        </div>
      </div>

      {stats.docks.length === 0 ? (
        <p className="empty-hint">{t('storageNoDocks')}</p>
      ) : (
        <div className="dock-stats-grid">
          {stats.docks.map((dock: DockStorageStats) => (
            <div
              key={dock.dock_id}
              className="dock-stat-card"
              onClick={() => setExpandedDock(expandedDock === dock.dock_id ? null : dock.dock_id)}
            >
              <div className="dock-stat-header">
                <span className="dock-name">{dock.dock_name}</span>
                <span className="dock-files">{dock.files_count.toLocaleString()} {t('files')}</span>
              </div>
              <div className="dock-stat-details">
                <span>{t('syncItems')}: {dock.sync_items_count}</span>
                <span>{t('size')}: {formatSize(dock.total_size)}</span>
                {dock.last_synced_at && (
                  <span>{t('lastSynced')}: {new Date(dock.last_synced_at).toLocaleString()}</span>
                )}
              </div>
              {diskUsage?.docks.find(d => d.dock_id === dock.dock_id) && (
                <div className="mt-2">
                  <DiskUsageBar
                    usage={diskUsage.docks.find(d => d.dock_id === dock.dock_id)!}
                    label={t('diskUsageTitle')}
                  />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
