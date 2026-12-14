import { describe, it, expect, vi } from 'vitest';
import { screen, fireEvent } from '@testing-library/react';
import { renderWithTheme } from '../../test-utils';
import { StorageDiskRows } from '../../components/storage/StorageDiskRows';
import type { StorageDiskRowsProps } from '../../components/storage/StorageDiskRows';
import type {
  DiskUsageResponse,
  DockDiskUsage,
  Settings,
  StorageOverview,
  StorageStats,
  StorageTrendPoint,
} from '../../domain';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { pct1, signedSize } from '../../utils/storageMetrics';

// T4a-12: the component is pure and never imports the api module; the mock is
// hoisted at file level and is inert for every other case because nothing in
// the render path resolves the api module.
const mockApi = vi.hoisted(() => ({
  getDiskUsage: vi.fn(),
  getStorageStats: vi.fn(),
  getStorageOverview: vi.fn(),
  getSettings: vi.fn(),
  getStorageTrend: vi.fn(),
}));

vi.mock('../../api', () => ({ api: mockApi }));

const t = (key: TranslationKey): string => translations.en[key];

const diskUsage: DiskUsageResponse = {
  docks: [
    {
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      root_path: 'D:\\Test\\RepoHarbor',
      total_bytes: 720_000_000_000,
      used_bytes: 524_900_000_000,
      available_bytes: 195_300_000_000,
    },
  ],
  cache: {
    total_bytes: 200_000_000_000,
    used_bytes: 166_200_000_000,
    available_bytes: 33_800_000_000,
  },
  total_bytes: 720_000_000_000,
  used_bytes: 524_900_000_000,
  available_bytes: 195_300_000_000,
};

const stats: StorageStats = {
  total_docks: 1,
  total_repos: 0,
  total_sync_items: 2,
  dock_path_size: { files_count: 0, total_size: 0 },
  sync_items_size: { total: 0, source_size: 0, release_size: 0, source_count: 0, release_count: 0 },
  cache_size: 0,
  docks: [
    {
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      sync_items_count: 2,
      dock_path_size: { files_count: 54487, total_size: 9_218_448_318 },
      sync_items_size: {
        total: 8_300_000_000,
        source_size: 8_300_000_000,
        release_size: 0,
        source_count: 2,
        release_count: 0,
      },
      last_synced_at: null,
    },
  ],
  scanned_at: '',
};

const overview: StorageOverview = {
  total_docks: 1,
  total_repos: 0,
  total_sync_items: 2,
  program_data_size: 300_000_000,
  cache_size: 972_900_000,
  disk_total_bytes: 720_000_000_000,
  disk_used_bytes: 524_900_000_000,
  disk_available_bytes: 195_300_000_000,
  data_source: '',
  data_dir_path: 'C:\\Users\\me\\AppData\\Local\\RepoHarbor\\data',
  cache_dir_path: 'C:\\Users\\me\\AppData\\Local\\RepoHarbor\\cache',
  last_snapshot_at: '2026-12-14 12:00:00',
  snapshot_taken_at: '2026-12-13 14:17:18',
  snapshot_age_seconds: null,
  days_until_full: null,
};

function overviewWithSnapshot(takenAt: string | null | undefined): StorageOverview {
  const copy = { ...overview };
  if (takenAt === undefined) {
    delete copy.snapshot_taken_at;
  } else {
    copy.snapshot_taken_at = takenAt;
  }
  return copy;
}

const settings: Settings = {
  default_proxy: null,
  cache_ttl_days: 0,
  db_path: null,
  pause_timeout_hours: 0,
  git_path: null,
  theme: null,
  llm_api_key: null,
  llm_model: null,
  llm_endpoint: null,
  llm_api_format: null,
  language: null,
  font_size: null,
  log_retention_days: 0,
  log_retention_count: 0,
  log_auto_cleanup_interval: 0,
  wizard_completed: null,
  scheduled_checksum_action: null,
  listen_port: null,
  auto_start: false,
  api_quota_threshold: 0,
  disk_space_threshold_gb: 10,
};

function trendPoint(date: string, size: number): StorageTrendPoint {
  return {
    date,
    total_dock_path_size: size,
    total_sync_items_size: 0,
    total_source_size: 0,
    total_release_size: 0,
    total_files_count: 0,
    total_sync_items_count: 0,
    growth_rate: null,
    anomaly: false,
    anomaly_type: null,
  };
}

const baselineTrend: StorageTrendPoint[] = [
  trendPoint('2026-11-14', 9_000_000_000),
  trendPoint('2026-11-24', 9_890_000_000),
  trendPoint('2026-12-04', 10_780_000_000),
  trendPoint('2026-12-13', 11_670_000_000),
];

function renderDiskRows(overrides: Partial<StorageDiskRowsProps> = {}) {
  const props: StorageDiskRowsProps = {
    t,
    diskUsage,
    stats,
    overview,
    settings,
    trendByDock: { 'dock-1': baselineTrend },
    status: 'ready',
    ...overrides,
  };
  return renderWithTheme(<StorageDiskRows {...props} />);
}

describe('StorageDiskRows', () => {
  it('renders used total free and RepoHarbor usage for the dock disk', () => {
    renderDiskRows();
    const dock = diskUsage.docks[0];
    expect(
      screen.getByText(`${formatSize(dock.used_bytes)} / ${formatSize(dock.total_bytes)}`),
    ).toBeTruthy();
    expect(screen.getByText(pct1(dock.used_bytes / dock.total_bytes) ?? '')).toBeTruthy();
    expect(screen.getAllByTestId(/^segment-/)).toHaveLength(3);
    const dockPathSize = stats.docks[0].dock_path_size.total_size;
    const repoHarborOfDisk = translations.en.storageDiskRepoHarborOfDisk
      .replace('{size}', formatSize(dockPathSize))
      .replace('{pct}', pct1(dockPathSize / dock.total_bytes) ?? '');
    expect(
      screen.getByText(`${translations.en.storageDiskRepoHarborUsage} ${repoHarborOfDisk}`),
    ).toBeTruthy();
    const free = translations.en.storageDiskFreeOfDisk
      .replace('{size}', formatSize(dock.available_bytes))
      .replace('{pct}', pct1(dock.available_bytes / dock.total_bytes) ?? '');
    expect(screen.getByText(free)).toBeTruthy();
  });

  it('shows days until full and last 7 days growth from per dock trend', () => {
    renderDiskRows();
    expect(
      screen.getByText(translations.en.storageDaysUntilFull.replace('{days}', '2194')),
    ).toBeTruthy();
    expect(
      screen.getByText(
        translations.en.storageGrowthLastDays
          .replace('{days}', '7')
          .replace('{delta}', signedSize(890_000_000)),
      ),
    ).toBeTruthy();
  });

  it('invokes onOpenTrend from the trend link', () => {
    const onOpenTrend = vi.fn();
    const view = renderDiskRows({ onOpenTrend });
    fireEvent.click(screen.getByText(translations.en.storageTabTrend));
    expect(onOpenTrend).toHaveBeenCalledTimes(1);
    view.unmount();
    renderDiskRows();
    expect(screen.queryByText(translations.en.storageTabTrend)).toBeNull();
  });

  it('invokes onViewDockRepos with the dock id', () => {
    const onViewDockRepos = vi.fn();
    const view = renderDiskRows({ onViewDockRepos });
    fireEvent.click(screen.getByText(translations.en.storageDockViewRepos));
    expect(onViewDockRepos).toHaveBeenCalledTimes(1);
    expect(onViewDockRepos).toHaveBeenCalledWith('dock-1');
    view.unmount();
    renderDiskRows();
    expect(screen.queryByText(translations.en.storageDockViewRepos)).toBeNull();
  });

  it('shows not enough data when trend data is insufficient', () => {
    const sparseTrend = [trendPoint('2026-12-04', 10_780_000_000), trendPoint('2026-12-13', 11_670_000_000)];
    renderDiskRows({ trendByDock: { 'dock-1': sparseTrend } });
    // Two distinct dates still yield a 7-day window delta, so only the forecast
    // slot reads insufficient; the dock sub-rows keep their measured values.
    expect(screen.getAllByText(translations.en.storageDataInsufficient)).toHaveLength(1);
    const dock = diskUsage.docks[0];
    expect(
      screen.getByText(`${formatSize(dock.used_bytes)} / ${formatSize(dock.total_bytes)}`),
    ).toBeTruthy();
    expect(
      screen.getByText(
        translations.en.storageDiskFreeOfDisk
          .replace('{size}', formatSize(dock.available_bytes))
          .replace('{pct}', pct1(dock.available_bytes / dock.total_bytes) ?? ''),
      ),
    ).toBeTruthy();
  });

  it('shows no growth when the daily growth rate is not positive', () => {
    // Three effective points with the last not greater than the first yield a
    // zero daily rate, so the forecast slot reads "no growth" instead of a
    // day count or "not enough data"; the growth slot keeps its 7-day delta.
    const noGrowthTrend = [
      trendPoint('2026-11-24', 9_890_000_000),
      trendPoint('2026-12-04', 9_890_000_000),
      trendPoint('2026-12-13', 9_890_000_000),
    ];
    renderDiskRows({ trendByDock: { 'dock-1': noGrowthTrend } });
    expect(screen.getByText(translations.en.storageDiskNoGrowth)).toBeTruthy();
    expect(screen.queryByText(translations.en.storageDataInsufficient)).toBeNull();
    expect(
      screen.queryByText((content: string) =>
        content.includes(translations.en.storageDaysUntilFull.split('{days}')[0]),
      ),
    ).toBeNull();
  });

  it('shows the empty state when there are no docks', () => {
    renderDiskRows({ diskUsage: { ...diskUsage, docks: [] } });
    expect(screen.getByText(translations.en.storageNoDocks)).toBeTruthy();
    expect(screen.getByText(translations.en.storageNoDocksHint)).toBeTruthy();
    expect(screen.queryAllByTestId(/^segment-/)).toHaveLength(0);
  });

  it('shows the error state and retries', () => {
    const onRetry = vi.fn();
    const view = renderDiskRows({ status: 'error', onRetry });
    expect(screen.getByText(translations.en.storageOverviewLoadError)).toBeTruthy();
    fireEvent.click(screen.getByText(translations.en.storageRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);
    view.unmount();
    renderDiskRows();
    const dock = diskUsage.docks[0];
    expect(
      screen.getByText(`${formatSize(dock.used_bytes)} / ${formatSize(dock.total_bytes)}`),
    ).toBeTruthy();
  });

  it('hides freshness and never shows last snapshot when the field is missing', () => {
    renderDiskRows({ overview: overviewWithSnapshot(undefined) });
    expect(
      screen.queryByText(
        translations.en.storageFreshnessScan.replace('{time}', '2026-12-13 14:17:18'),
      ),
    ).toBeNull();
    expect(screen.queryByText('2026-12-14 12:00:00')).toBeNull();
    const dock = diskUsage.docks[0];
    expect(
      screen.getByText(`${formatSize(dock.used_bytes)} / ${formatSize(dock.total_bytes)}`),
    ).toBeTruthy();
  });

  it('shows the disk scan time from snapshot taken at', () => {
    renderDiskRows();
    expect(
      screen.getByText(
        translations.en.storageFreshnessScan.replace('{time}', '2026-12-13 14:17:18'),
      ),
    ).toBeTruthy();
  });

  it('marks the free segment when free space is below the threshold', () => {
    const view = renderDiskRows();
    expect(document.querySelector('[data-below-threshold="true"]')).toBeNull();
    view.unmount();
    renderDiskRows({ settings: { ...settings, disk_space_threshold_gb: 200 } });
    expect(document.querySelector('[data-below-threshold="true"]')).not.toBeNull();
  });

  it('notes cache and program data when they share the dock disk', () => {
    const sharedOverview: StorageOverview = {
      ...overview,
      cache_dir_path: 'D:\\Test\\RepoHarbor\\cache',
      data_dir_path: 'D:\\Test\\RepoHarbor\\data',
    };
    renderDiskRows({ overview: sharedOverview });
    const sharedBytes =
      stats.docks[0].dock_path_size.total_size + overview.cache_size + overview.program_data_size;
    const repoHarborOfDisk = translations.en.storageDiskRepoHarborOfDisk
      .replace('{size}', formatSize(sharedBytes))
      .replace('{pct}', pct1(sharedBytes / diskUsage.docks[0].total_bytes) ?? '');
    expect(
      screen.getByText(
        `${translations.en.storageDiskRepoHarborUsage} ${repoHarborOfDisk}${translations.en.storageDiskIncludesCacheAndData}`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText((content: string) =>
        content.includes(translations.en.storageDiskIncludesCacheAndData),
      ),
    ).toBeTruthy();
  });

  it('renders from props without calling the api', () => {
    const onRetry = vi.fn();
    const onOpenTrend = vi.fn();
    const onViewDockRepos = vi.fn();
    const errorView = renderDiskRows({ status: 'error', onRetry });
    fireEvent.click(screen.getByText(translations.en.storageRetry));
    expect(onRetry).toHaveBeenCalledTimes(1);
    errorView.unmount();
    renderDiskRows({ onOpenTrend, onViewDockRepos });
    fireEvent.click(screen.getByText(translations.en.storageTabTrend));
    fireEvent.click(screen.getByText(translations.en.storageDockViewRepos));
    expect(mockApi.getDiskUsage).not.toHaveBeenCalled();
    expect(mockApi.getStorageStats).not.toHaveBeenCalled();
    expect(mockApi.getStorageOverview).not.toHaveBeenCalled();
    expect(mockApi.getSettings).not.toHaveBeenCalled();
    expect(mockApi.getStorageTrend).not.toHaveBeenCalled();
  });

  it('shows real time statistics as the source when no scan exists', () => {
    const view = renderDiskRows({ overview: overviewWithSnapshot(null) });
    expect(screen.getByText(translations.en.storageFreshnessRealtime)).toBeTruthy();
    expect(
      screen.queryByText(
        translations.en.storageFreshnessScan.replace('{time}', '2026-12-13 14:17:18'),
      ),
    ).toBeNull();
    expect(screen.queryByText('2026-12-14 12:00:00')).toBeNull();
    view.unmount();
    renderDiskRows({ overview: overviewWithSnapshot(undefined) });
    expect(screen.queryByText(translations.en.storageFreshnessRealtime)).toBeNull();
    expect(
      screen.queryByText(
        translations.en.storageFreshnessScan.replace('{time}', '2026-12-13 14:17:18'),
      ),
    ).toBeNull();
  });

  it('notes when disk capacity is unavailable', () => {
    const unavailableDock: DockDiskUsage = {
      ...diskUsage.docks[0],
      total_bytes: 0,
      used_bytes: 0,
      available_bytes: 0,
    };
    renderDiskRows({ diskUsage: { ...diskUsage, docks: [unavailableDock] } });
    expect(screen.getByText(translations.en.storageDiskUsageUnavailable)).toBeTruthy();
    expect(screen.queryAllByTestId(/^segment-/)).toHaveLength(0);
    expect(document.body.textContent ?? '').not.toContain('NaN');
    expect(
      screen.getByText(translations.en.storageDockRow.replace('{name}', 'RepoHarbor')),
    ).toBeTruthy();
  });
});
