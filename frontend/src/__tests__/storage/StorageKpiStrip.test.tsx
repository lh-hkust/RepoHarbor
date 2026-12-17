import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import { renderWithTheme, testTheme } from '../../test-utils';
import { computedColorOf } from '../../test-style';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { buildStorageKpis, splitSizeText, StorageKpiStrip } from '../../components/storage/StorageKpiStrip';
import type { StorageKpiInput } from '../../components/storage/StorageKpiStrip';
import type { DiskUsageResponse, DockStorageStats, Settings, StorageStats, StorageTrendPoint } from '../../domain';

const t = (key: TranslationKey): string => translations.en[key];
const KPI_KEYS = ['diskFree', 'repoHarbor', 'growth7d', 'daysUntilFull', 'cache', 'syncItems', 'programData', 'counts'];

const GB = 1024 ** 3;

const dock: DockStorageStats = {
  dock_id: 'dock-1',
  dock_name: 'RepoHarbor',
  sync_items_count: 2,
  dock_path_size: { files_count: 54_487, total_size: 9_218_448_318 },
  sync_items_size: { total: 8_300_000_000, source_size: 6_000_000_000, release_size: 2_300_000_000, source_count: 2, release_count: 1 },
  last_synced_at: null,
};
const dockE: DockStorageStats = { ...dock, dock_id: 'dock-2', dock_name: 'Alpha', dock_path_size: { files_count: 1, total_size: 1_000_000_000 } };
const stats: StorageStats = {
  total_docks: 2,
  total_repos: 3,
  total_sync_items: 5,
  dock_path_size: { total_size: 10_218_448_318, files_count: 54_488 },
  sync_items_size: { source_size: 6_000_000_000, release_size: 2_300_000_000, source_count: 2, release_count: 1, total: 8_300_000_000 },
  cache_size: 256 * 1024 ** 2,
  docks: [dock, dockE],
  scanned_at: '2026-12-10T00:00:00Z',
};
const diskUsage: DiskUsageResponse = {
  total_bytes: 720 * GB,
  used_bytes: 524.9 * GB,
  available_bytes: 195.1 * GB,
  docks: [
    { dock_id: 'dock-1', dock_name: 'RepoHarbor', root_path: 'D:\\Test\\RepoHarbor', total_bytes: 720 * GB, used_bytes: 524.9 * GB, available_bytes: 195.1 * GB },
    { dock_id: 'dock-2', dock_name: 'Alpha', root_path: 'E:\\Other', total_bytes: 500 * GB, used_bytes: 250 * GB, available_bytes: 250 * GB },
  ],
  cache: { total_bytes: 200 * GB, used_bytes: 166.2 * GB, available_bytes: 33.8 * GB },
};
const overview = {
  total_docks: 2,
  total_repos: 3,
  total_sync_items: 5,
  program_data_size: 128 * 1024 ** 2,
  cache_size: 256 * 1024 ** 2,
  disk_total_bytes: 0,
  disk_used_bytes: 0,
  disk_available_bytes: 0,
  data_source: 'snapshot',
  data_dir_path: 'D:\\Test\\data',
  cache_dir_path: 'C:\\cache',
  last_snapshot_at: '2026-12-13 14:17:18',
  snapshot_taken_at: '2026-12-13 14:17:18',
  snapshot_age_seconds: 10,
  days_until_full: null,
};
// Only the threshold is read; the rest of the settings payload is irrelevant here.
const settings = { disk_space_threshold_gb: 10 } as unknown as Settings;

function trendPoint(date: string, size: number): StorageTrendPoint {
  return {
    date,
    total_dock_path_size: size,
    total_sync_items_size: size,
    total_source_size: size / 2,
    total_release_size: size / 2,
    total_files_count: 10,
    total_sync_items_count: 2,
    growth_rate: null,
    anomaly: false,
    anomaly_type: null,
  };
}
// 30 days of growth: +200 MB per calendar day, with a gap that has no snapshot.
const growingTrend: StorageTrendPoint[] = [
  trendPoint('2026-11-14', 9_000 * 1024 ** 2),
  trendPoint('2026-11-20', 10_200 * 1024 ** 2),
  trendPoint('2026-12-07', 13_400 * 1024 ** 2),
  trendPoint('2026-12-13', 14_600 * 1024 ** 2),
];
const flatTrend: StorageTrendPoint[] = [
  trendPoint('2026-11-14', 9_000 * 1024 ** 2),
  trendPoint('2026-12-01', 9_000 * 1024 ** 2),
  trendPoint('2026-12-13', 9_000 * 1024 ** 2),
];

function input(overrides: Partial<StorageKpiInput> = {}): StorageKpiInput {
  return { t, stats, overview, diskUsage, settings, trend: growingTrend, ...overrides };
}

function kpi(items: ReturnType<typeof buildStorageKpis>, key: string) {
  const item = items.find((entry) => entry.key === key);
  expect(item, `expected a KPI item ${key}`).toBeDefined();
  return item!;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('splitSizeText', () => {
  it('splits a formatted size into number and unit and keeps the sign', () => {
    expect(splitSizeText(formatSize(195.3 * GB))).toEqual({ value: '195.3', unit: 'GB' });
    expect(splitSizeText('+100.0 MB')).toEqual({ value: '+100.0', unit: 'MB' });
    expect(splitSizeText('-12.5 MB')).toEqual({ value: '-12.5', unit: 'MB' });
    expect(splitSizeText('0 B')).toEqual({ value: '0', unit: 'B' });
    expect(splitSizeText('n/a')).toEqual({ value: 'n/a', unit: '' });
  });
});

describe('buildStorageKpis', () => {
  it('always yields the eight KPI cards in the documented order', () => {
    const items = buildStorageKpis(input());
    expect(items.map((item) => item.key)).toEqual(KPI_KEYS);
    // Missing payloads never drop a card: every number yields null instead
    // (the forecast card falls back to its short "not enough data" text).
    const empty = buildStorageKpis({ t, stats: null, overview: null, diskUsage: null, settings: null, trend: null });
    expect(empty.map((item) => item.key)).toEqual(KPI_KEYS);
    expect(empty.filter((item) => item.key !== 'daysUntilFull').every((item) => item.value === null)).toBe(true);
    expect(kpi(empty, 'daysUntilFull').value).toBe(translations.en.storageDataInsufficient);
  });

  it('sums the data disks for the free-space card and warns once one of them runs low', () => {
    const diskFree = kpi(buildStorageKpis(input()), 'diskFree');
    // 195.1 GB + 250 GB free; 774.9 GB used of 1220 GB.
    expect(diskFree.value).toBe('445.1');
    expect(diskFree.unit).toBe('GB');
    expect(diskFree.secondary).toBe(
      translations.en.storageKpiUsedOfTotal.replace('{used}', formatSize(774.9 * GB)).replace('{total}', formatSize(1220 * GB)),
    );
    // Both disks keep more than the 10 GB threshold.
    expect(diskFree.warning).toBe(false);

    // A 1200 GB threshold leaves neither disk above it.
    expect(kpi(buildStorageKpis(input({ settings: { disk_space_threshold_gb: 1200 } as unknown as Settings })), 'diskFree').warning).toBe(true);
  });

  it('warns for the data disk free card as soon as one dock disk is low, like its donut', () => {
    // D: has 5 GB left of 720 GB; E: is nearly empty.
    const oneNearlyFull: DiskUsageResponse = {
      ...diskUsage,
      docks: [
        { ...diskUsage.docks[0], used_bytes: 715 * GB, available_bytes: 5 * GB },
        { ...diskUsage.docks[1], used_bytes: 1 * GB, available_bytes: 499 * GB },
      ],
    };
    const nearlyFull = input({ diskUsage: oneNearlyFull });
    expect(kpi(buildStorageKpis(nearlyFull), 'diskFree').value).toBe('504.0');
    // 716 GB used of 1220 GB is 58.7%: summed, the disks are far from any
    // limit, yet D: is below the 10 GB threshold, so its free sector would be
    // warning-coloured on the donut.
    expect(kpi(buildStorageKpis(nearlyFull), 'diskFree').warning).toBe(true);
    // Without a threshold (or with one of 0, which is none) the 90% used share of D: decides.
    expect(kpi(buildStorageKpis({ ...nearlyFull, settings: null }), 'diskFree').warning).toBe(true);
    expect(kpi(buildStorageKpis({ ...nearlyFull, settings: { disk_space_threshold_gb: 0 } as unknown as Settings }), 'diskFree').warning).toBe(true);

    // Every disk with room keeps the number plain, threshold or not.
    const roomy: DiskUsageResponse = {
      ...diskUsage,
      docks: [{ ...diskUsage.docks[0], used_bytes: 600 * GB, available_bytes: 120 * GB }, diskUsage.docks[1]],
    };
    expect(kpi(buildStorageKpis(input({ diskUsage: roomy })), 'diskFree').warning).toBe(false);
    expect(kpi(buildStorageKpis(input({ diskUsage: roomy, settings: null })), 'diskFree').warning).toBe(false);

    // Without a dock disk the overview's disk figures take the same test.
    const overviewOnly = { ...overview, disk_total_bytes: 100 * GB, disk_used_bytes: 40 * GB, disk_available_bytes: 60 * GB };
    const noDockDisks = input({ diskUsage: { ...diskUsage, docks: [] }, overview: overviewOnly });
    expect(kpi(buildStorageKpis(noDockDisks), 'diskFree').warning).toBe(false);
    expect(kpi(buildStorageKpis({ ...noDockDisks, settings: { disk_space_threshold_gb: 70 } as unknown as Settings }), 'diskFree').warning).toBe(true);
    expect(kpi(buildStorageKpis({
      ...noDockDisks,
      settings: null,
      overview: { ...overviewOnly, disk_used_bytes: 95 * GB, disk_available_bytes: 5 * GB },
    }), 'diskFree').warning).toBe(true);
  });

  it('falls back to a 90% used-share limit when no threshold is configured', () => {
    const nearlyFull: DiskUsageResponse = {
      ...diskUsage,
      docks: [{ ...diskUsage.docks[0], used_bytes: 680 * GB, available_bytes: 40 * GB }],
    };
    const base: StorageKpiInput = { t, stats, overview, diskUsage: nearlyFull, settings: null, trend: null };
    // 680 / 720 = 94.4% used: past the default limit.
    expect(kpi(buildStorageKpis(base), 'diskFree').warning).toBe(true);
    // 640 / 720 = 88.9% used: below it.
    const roomy: DiskUsageResponse = {
      ...nearlyFull,
      docks: [{ ...nearlyFull.docks[0], used_bytes: 640 * GB, available_bytes: 80 * GB }],
    };
    expect(kpi(buildStorageKpis({ ...base, diskUsage: roomy }), 'diskFree').warning).toBe(false);
  });

  it('uses the overview disk figures when no dock disk is known', () => {
    const items = buildStorageKpis(input({
      diskUsage: { ...diskUsage, docks: [] },
      overview: { ...overview, disk_total_bytes: 100 * GB, disk_used_bytes: 40 * GB, disk_available_bytes: 60 * GB },
    }));
    expect(kpi(items, 'diskFree').value).toBe('60.0');
    expect(kpi(items, 'diskFree').secondary).toBe(
      translations.en.storageKpiUsedOfTotal.replace('{used}', formatSize(40 * GB)).replace('{total}', formatSize(100 * GB)),
    );
  });

  it('reports the scanned dock usage and its share of the data disks', () => {
    const repoHarbor = kpi(buildStorageKpis(input()), 'repoHarbor');
    const scanned = 9_218_448_318 + 1_000_000_000;
    expect(repoHarbor.value).toBe(splitSizeText(formatSize(scanned)).value);
    expect(repoHarbor.unit).toBe(splitSizeText(formatSize(scanned)).unit);
    expect(repoHarbor.secondary).toBe(
      translations.en.storageKpiShareOfDataDisk.replace('{pct}', `${((scanned / (1220 * GB)) * 100).toFixed(1)}%`),
    );
    expect(repoHarbor.label).toBe(translations.en.storageDiskRepoHarborUsage);
  });

  it('shows the 7-day growth with its sign and the daily average', () => {
    const growth = kpi(buildStorageKpis(input()), 'growth7d');
    // Latest point 2026-12-13, window start 2026-12-07: +1200 MiB over 7 calendar days.
    expect(`${growth.value} ${growth.unit}`).toBe('+1.2 GB');
    expect(growth.secondary).toBe(
      translations.en.storageKpiPerDay.replace('{size}', `+${formatSize((1200 * 1024 ** 2) / 7)}`),
    );
    // A shrinking usage keeps the minus sign.
    const shrinkingTrend = growingTrend.map((point) => ({ ...point, total_dock_path_size: 23_600 * 1024 ** 2 - point.total_dock_path_size }));
    const shrinking = kpi(buildStorageKpis(input({ trend: shrinkingTrend })), 'growth7d');
    expect(`${shrinking.value} ${shrinking.unit}`).toBe('-1.2 GB');
    expect(shrinking.secondary).toBe(
      translations.en.storageKpiPerDay.replace('{size}', formatSize((-1200 * 1024 ** 2) / 7)),
    );
  });

  it('estimates the days until full from the free space and the 30-day growth rate', () => {
    const days = kpi(buildStorageKpis(input()), 'daysUntilFull');
    // 5600 MiB over the 30-day window against 445.1 GB free.
    const dailyRate = (5600 * 1024 ** 2) / 30;
    expect(Number(days.value)).toBe(Math.round((445.1 * GB) / dailyRate));
    expect(days.unit).toBe(translations.en.storageKpiDaysUnit);
    expect(days.muted).toBeUndefined();

    // Flat usage and too few snapshots produce the short texts instead.
    expect(kpi(buildStorageKpis(input({ trend: flatTrend })), 'daysUntilFull').value).toBe(translations.en.storageDiskNoGrowth);
    expect(kpi(buildStorageKpis(input({ trend: flatTrend })), 'daysUntilFull').muted).toBe(true);
    expect(kpi(buildStorageKpis(input({ trend: flatTrend.slice(0, 2) })), 'daysUntilFull').value).toBe(
      translations.en.storageDataInsufficient,
    );
    expect(kpi(buildStorageKpis(input({ trend: null })), 'daysUntilFull').value).toBe(
      translations.en.storageDataInsufficient,
    );
  });

  it('reads the cache, sync-item, program-data and count figures from their payloads', () => {
    const items = buildStorageKpis(input());
    expect(`${kpi(items, 'cache').value} ${kpi(items, 'cache').unit}`).toBe('256.0 MB');
    // The stats payload backs the cache card up when the overview is missing.
    expect(kpi(buildStorageKpis(input({ overview: null })), 'cache').value).toBe('256.0');
    expect(kpi(buildStorageKpis(input({ overview: null, stats: null })), 'cache').value).toBeNull();

    expect(`${kpi(items, 'syncItems').value} ${kpi(items, 'syncItems').unit}`).toBe(
      formatSize(6_000_000_000 + 2_300_000_000),
    );
    expect(kpi(items, 'syncItems').secondary).toBe(
      translations.en.storageKpiSourceRelease
        .replace('{source}', formatSize(6_000_000_000))
        .replace('{release}', formatSize(2_300_000_000)),
    );
    expect(`${kpi(items, 'programData').value} ${kpi(items, 'programData').unit}`).toBe('128.0 MB');
    expect(kpi(items, 'programData').label).toBe(translations.en.storageProgramData);
    expect(kpi(items, 'counts').value).toBe('3 · 5');
    expect(kpi(items, 'counts').secondary).toBe(translations.en.storageKpiDockCount.replace('{count}', '2'));
  });
});

describe('StorageKpiStrip', () => {
  it('renders one card per item with label, number, unit and secondary line', () => {
    const items = buildStorageKpis(input());
    renderWithTheme(<StorageKpiStrip items={items} />);
    expect(screen.getByTestId('storage-kpi-strip').children).toHaveLength(8);
    for (const key of KPI_KEYS) {
      expect(screen.getByTestId(`storage-kpi-${key}`)).toBeTruthy();
    }
    const diskFree = screen.getByTestId('storage-kpi-diskFree');
    expect(within(diskFree).getByText(translations.en.storageKpiDiskFree)).toBeTruthy();
    const value = within(diskFree).getByTestId('storage-kpi-diskFree-value');
    expect(value.textContent).toBe('445.1GB');
    expect(window.getComputedStyle(value).color).not.toBe(computedColorOf(testTheme.palette.warning.main));
    expect(diskFree.getAttribute('data-warning')).toBeNull();
    expect(within(diskFree).getByText(/Used .* \/ .*/)).toBeTruthy();
    // Numbers use tabular digits.
    expect(window.getComputedStyle(value).fontVariantNumeric).toBe('tabular-nums');
  });

  it('paints the free-space number in the warning colour past the threshold', () => {
    const items = buildStorageKpis(input({ settings: { disk_space_threshold_gb: 1200 } as unknown as Settings }));
    renderWithTheme(<StorageKpiStrip items={items} />);
    const card = screen.getByTestId('storage-kpi-diskFree');
    expect(card.getAttribute('data-warning')).toBe('true');
    const value = within(card).getByTestId('storage-kpi-diskFree-value');
    expect(window.getComputedStyle(value).color).toBe(computedColorOf(testTheme.palette.warning.main));
  });

  it('shows the placeholder instead of leaving a card empty', () => {
    const items = buildStorageKpis({ t, stats: null, overview: null, diskUsage: null, settings: null, trend: null });
    renderWithTheme(<StorageKpiStrip items={items} placeholder={translations.en.storageStatsUnavailable} />);
    const values = screen.getAllByTestId(/^storage-kpi-.*-value$/);
    expect(values).toHaveLength(8);
    const texts = values.map((value) => value.textContent);
    // Seven cards fall back to the placeholder; the forecast card shows its short text.
    expect(texts.filter((text) => text === '—')).toHaveLength(7);
    expect(texts).toContain(translations.en.storageDataInsufficient);
  });

  it('renders the action node inside the matching card only', () => {
    const items = buildStorageKpis(input());
    const onCleared = vi.fn();
    renderWithTheme(
      <StorageKpiStrip
        items={items}
        actions={{ cache: <button type="button" onClick={onCleared}>clear-cache-entry</button> }}
      />,
    );
    const entry = screen.getByRole('button', { name: 'clear-cache-entry' });
    expect(within(screen.getByTestId('storage-kpi-cache')).getByRole('button', { name: 'clear-cache-entry' })).toBe(entry);
    expect(screen.getAllByRole('button')).toHaveLength(1);
  });
});
