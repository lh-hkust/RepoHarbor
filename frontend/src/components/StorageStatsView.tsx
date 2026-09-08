import { useState, useEffect, useMemo } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { StorageStats, DockStorageStats } from '../domain';
import { formatSize, SIZE_RANGES } from '../utils/format';

export function StorageStatsView() {
  const { t } = useConfig();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedDock, setExpandedDock] = useState<string | null>(null);
  const [dockSortBy, setDockSortBy] = useState<'size' | 'name'>('size');
  const [dockSortOrder, setDockSortOrder] = useState<'asc' | 'desc'>('desc');
  const [dockSizeRangeIndex, setDockSizeRangeIndex] = useState(0);

  useEffect(() => {
    api.getStorageStats()
      .then(setStats)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  const sortedFilteredDocks = useMemo(() => {
    if (!stats) return [];
    const range = SIZE_RANGES[dockSizeRangeIndex];
    let docks = stats.docks.filter(d => {
      if (range.min !== undefined && d.total_size < range.min) return false;
      if (range.max !== undefined && d.total_size >= range.max) return false;
      return true;
    });
    docks = [...docks].sort((a, b) => {
      let cmp: number;
      if (dockSortBy === 'size') {
        cmp = a.total_size - b.total_size;
      } else {
        cmp = a.dock_name.localeCompare(b.dock_name);
      }
      return dockSortOrder === 'asc' ? cmp : -cmp;
    });
    return docks;
  }, [stats, dockSortBy, dockSortOrder, dockSizeRangeIndex]);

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
        <div className="stat-card">
          <span className="stat-label">{t('sourceSize')}</span>
          <span className="stat-value">{formatSize(stats.source_size)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('releaseSize')}</span>
          <span className="stat-value">{formatSize(stats.release_size)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('sourceCount')}</span>
          <span className="stat-value">{stats.source_count}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('releaseCount')}</span>
          <span className="stat-value">{stats.release_count}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('scannedAt')}</span>
          <span className="stat-value">{new Date(stats.scanned_at).toLocaleString()}</span>
        </div>
      </div>

      {stats.docks.length === 0 ? (
        <p className="empty-hint">{t('storageNoDocks')}</p>
      ) : (
        <>
          <div className="flex-row gap-2" style={{ marginBottom: 'var(--space-3)', flexWrap: 'wrap', alignItems: 'center' }}>
            <button
              className="btn btn-sm"
              onClick={() => setDockSortBy(dockSortBy === 'size' ? 'name' : 'size')}
            >
              {dockSortBy === 'size' ? t('sortBySize') : t('sortByName')}
            </button>
            <button
              className="btn btn-sm"
              onClick={() => setDockSortOrder(dockSortOrder === 'asc' ? 'desc' : 'asc')}
            >
              {dockSortOrder === 'asc' ? t('sortAsc') : t('sortDesc')}
            </button>
            <span className="text-tertiary text-xs">{t('sizeRange')}:</span>
            {SIZE_RANGES.map((range, idx) => (
              <button
                key={idx}
                className={`btn btn-sm ${dockSizeRangeIndex === idx ? 'btn-primary' : ''}`}
                onClick={() => setDockSizeRangeIndex(idx)}
              >
                {idx === 0 ? t('allSizes') : range.label}
              </button>
            ))}
          </div>

          <div className="dock-stats-grid">
            {sortedFilteredDocks.map((dock: DockStorageStats) => (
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
                  <span>{t('sourceSize')}: {formatSize(dock.source_size)} ({dock.source_count})</span>
                  <span>{t('releaseSize')}: {formatSize(dock.release_size)} ({dock.release_count})</span>
                  {dock.last_synced_at && (
                    <span>{t('lastSynced')}: {new Date(dock.last_synced_at).toLocaleString()}</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}