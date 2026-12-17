import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme, testTheme } from '../../test-utils';
import { computedColorOf } from '../../test-style';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { buildDiskLayout } from '../../utils/storageMetrics';
import { StorageDiskDonut, buildDiskDonutSpecs } from '../../components/storage/StorageDiskDonut';
import { rechartsSpy } from './rechartsMock';
import type { DiskUsageResponse, DockStorageStats, Settings, StorageStats } from '../../domain';

vi.mock('recharts', async () => (await import('./rechartsMock')).createRechartsMock());

const t = (key: TranslationKey): string => translations.en[key];
const GB = 1024 ** 3;

const dock: DockStorageStats = {
  dock_id: 'dock-1',
  dock_name: 'RepoHarbor',
  sync_items_count: 2,
  dock_path_size: { files_count: 54_487, total_size: 9_218_448_318 },
  sync_items_size: { total: 8_300_000_000, source_size: 8_300_000_000, release_size: 0, source_count: 2, release_count: 0 },
  last_synced_at: null,
};
const stats: StorageStats = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  dock_path_size: { total_size: 9_218_448_318, files_count: 54_487 },
  sync_items_size: { source_size: 8_300_000_000, release_size: 0, source_count: 2, release_count: 0, total: 8_300_000_000 },
  cache_size: 256 * 1024 ** 2,
  docks: [dock],
  scanned_at: '2026-12-10T00:00:00Z',
};
// One dock on D: and the sync cache (plus program data) on C:.
const diskUsage: DiskUsageResponse = {
  total_bytes: 720 * GB,
  used_bytes: 524.9 * GB,
  available_bytes: 195.1 * GB,
  docks: [
    { dock_id: 'dock-1', dock_name: 'RepoHarbor', root_path: 'D:\\Test\\RepoHarbor', total_bytes: 720 * GB, used_bytes: 524.9 * GB, available_bytes: 195.1 * GB },
  ],
  cache: { total_bytes: 200 * GB, used_bytes: 166.2 * GB, available_bytes: 33.8 * GB },
};
const overview = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  program_data_size: 128 * 1024 ** 2,
  cache_size: 256 * 1024 ** 2,
  disk_total_bytes: 0,
  disk_used_bytes: 0,
  disk_available_bytes: 0,
  data_source: 'snapshot',
  data_dir_path: 'C:\\ProgramData\\RepoHarbor',
  cache_dir_path: 'C:\\cache',
  last_snapshot_at: '2026-12-13 14:17:18',
  snapshot_taken_at: '2026-12-13 14:17:18',
  snapshot_age_seconds: 10,
  days_until_full: null,
};
const settings = { disk_space_threshold_gb: 10 } as unknown as Settings;
const palette = { warning: testTheme.palette.warning.main, divider: testTheme.palette.divider };

function renderDonut(props: Partial<Parameters<typeof StorageDiskDonut>[0]> = {}) {
  return renderWithTheme(
    <StorageDiskDonut t={t} diskUsage={diskUsage} stats={stats} overview={overview} settings={settings} status="ready" {...props} />,
  );
}

/** The props recorded for the n-th <Pie> of the latest render. */
function pieData(index: number) {
  const calls = rechartsSpy.pieProps.mock.calls;
  const props = calls[calls.length - 1 - index]?.[0] as { data: Array<{ key: string; bytes: number; fill: string }> };
  return props.data;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildDiskDonutSpecs', () => {
  it('yields one spec per dock disk and a smaller one for a separate cache disk', () => {
    const layout = buildDiskLayout({ diskUsage, stats, overview });
    const specs = buildDiskDonutSpecs(layout, t, overview, settings, palette)!;
    expect(specs.map((spec) => spec.label)).toEqual(['D:', 'C:']);
    expect(specs.map((spec) => spec.size)).toEqual([112, 80]);
    // D: carries the scanned dock folder; C: carries the cache and program data.
    expect(specs[0].repoHarborBytes).toBe(9_218_448_318);
    expect(specs[1].repoHarborBytes).toBe(256 * 1024 ** 2 + 128 * 1024 ** 2);
    expect(specs[0].otherBytes).toBe(720 * GB - 9_218_448_318 - 195.1 * GB);
    expect(specs[1].caption).toBe(translations.en.storageSecondaryDiskCache);
    expect(specs[0].usedPct).toBeCloseTo(524.9 / 720, 6);
    // No separate cache disk: the cache lies on the dock disk and only one donut remains.
    const sameDisk = buildDiskLayout({
      diskUsage,
      stats,
      overview: { ...overview, cache_dir_path: 'D:\\Test\\RepoHarbor\\cache', data_dir_path: 'D:\\Test\\data' },
    });
    expect(buildDiskDonutSpecs(sameDisk, t, overview, settings, palette)!.map((spec) => spec.label)).toEqual(['D:']);
    expect(buildDiskDonutSpecs(sameDisk, t, overview, settings, palette)![0].repoHarborBytes).toBe(
      9_218_448_318 + 256 * 1024 ** 2 + 128 * 1024 ** 2,
    );
    expect(buildDiskDonutSpecs(null, t, overview, settings, palette)).toBeNull();
  });

  it('marks a below-threshold free sector with the warning colour', () => {
    const layout = buildDiskLayout({ diskUsage, stats, overview });
    const generous = buildDiskDonutSpecs(layout, t, overview, { disk_space_threshold_gb: 1000 } as unknown as Settings, palette)!;
    expect(generous.every((spec) => spec.freeColor === palette.warning)).toBe(true);
    const unset = buildDiskDonutSpecs(layout, t, overview, null, palette)!;
    expect(unset.every((spec) => spec.freeColor === palette.divider)).toBe(true);
  });
});

describe('StorageDiskDonut', () => {
  it('renders the loading and error states with their retry entry', async () => {
    const loading = renderWithTheme(
      <StorageDiskDonut t={t} diskUsage={diskUsage} stats={stats} overview={overview} settings={settings} status="loading" />,
    );
    expect(loading.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    loading.unmount();

    const onRetry = vi.fn();
    const user = userEvent.setup();
    const failed = renderDonut({ status: 'error', onRetry });
    expect(failed.getByText(translations.en.storageOverviewLoadError)).toBeTruthy();
    await user.click(failed.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();

    // Without a retry handler the error text stands alone.
    const bare = renderDonut({ status: 'error' });
    expect(bare.queryByRole('button')).toBeNull();
  });

  it('explains the empty state when no dock disk is known', () => {
    renderDonut({ diskUsage: { ...diskUsage, docks: [] } });
    expect(screen.getByText(translations.en.storageNoDocks)).toBeTruthy();
    expect(screen.getByText(translations.en.storageNoDocksHint)).toBeTruthy();
    expect(screen.queryByTestId('storage-disk-donut')).toBeNull();
    // The tour-independent block title and the legend stay mounted.
    expect(screen.getByText(translations.en.storageDiskUsageTitle)).toBeTruthy();
  });

  it('draws one donut per disk with RepoHarbor, other and free sectors and the used share in the centre', () => {
    renderDonut();
    const donuts = screen.getAllByTestId('storage-disk-donut');
    expect(donuts).toHaveLength(2);
    expect(within(screen.getByTestId('storage-disk-donut-card')).getByText(translations.en.storageDiskUsageTitle)).toBeTruthy();

    const [dDisk, cDisk] = [pieData(1), pieData(0)];
    expect(dDisk.map((sector) => sector.key)).toEqual(['repoHarbor', 'other', 'free']);
    expect(dDisk[0].bytes).toBe(9_218_448_318);
    expect(dDisk[1].bytes).toBe(720 * GB - 9_218_448_318 - 195.1 * GB);
    expect(dDisk[2].bytes).toBe(195.1 * GB);
    expect(dDisk[0].fill).toBe(testTheme.palette.primary.main);
    expect(dDisk[2].fill).toBe(testTheme.palette.divider);
    expect(cDisk.map((sector) => sector.key)).toEqual(['repoHarbor', 'other', 'free']);
    expect(cDisk[0].bytes).toBe(256 * 1024 ** 2 + 128 * 1024 ** 2);

    // Centre: 524.9 / 720 = 72.9% used; the disk labels sit under the donuts.
    expect(within(screen.getByText('D:').closest('[data-testid="storage-disk-donut"]') as HTMLElement).getByText('72.9%')).toBeTruthy();
    expect(within(screen.getByText('72.9%').parentElement as HTMLElement).getByText(translations.en.storageUsed)).toBeTruthy();
    expect(screen.getByText('C:')).toBeTruthy();
    expect(screen.getByText(translations.en.storageSecondaryDiskCache)).toBeTruthy();

    // Hover formatting: sector sizes are formatted and named.
    const tooltipCalls = rechartsSpy.tooltipProps.mock.calls;
    const tooltip = tooltipCalls[tooltipCalls.length - 1][0] as { formatter: (value: number, name: string) => [string, string] };
    expect(tooltip.formatter(195.1 * GB, 'free')).toEqual([formatSize(195.1 * GB), translations.en.storageDiskFreeShort]);
  });

  it('shares one legend line between the donuts and colours free space by the threshold', () => {
    renderDonut();
    expect(screen.getAllByText(translations.en.storageDiskRepoHarborUsage)).toHaveLength(1);
    expect(screen.getAllByText(translations.en.storageDiskOtherData)).toHaveLength(1);
    expect(screen.getAllByText(translations.en.storageDiskFreeShort)).toHaveLength(1);
    const freeDot = screen.getByText(translations.en.storageDiskFreeShort).firstElementChild as HTMLElement;
    expect(window.getComputedStyle(freeDot).backgroundColor).toBe(computedColorOf(testTheme.palette.divider));
    expect(pieData(0)[2].fill).toBe(testTheme.palette.divider);
  });

  it('uses the warning colour for free space below the threshold', () => {
    renderDonut({ settings: { disk_space_threshold_gb: 1000 } as unknown as Settings });
    expect(pieData(0)[2].fill).toBe(testTheme.palette.warning.main);
    const freeDot = screen.getByText(translations.en.storageDiskFreeShort).firstElementChild as HTMLElement;
    expect(window.getComputedStyle(freeDot).backgroundColor).toBe(computedColorOf(testTheme.palette.warning.main));
  });

  it('shows a dashed placeholder when the disk capacity is unavailable', () => {
    renderDonut({ diskUsage: { ...diskUsage, docks: [{ ...diskUsage.docks[0], total_bytes: 0, used_bytes: 0, available_bytes: 0 }] } });
    const dDonut = screen.getByText('D:').closest('[data-testid="storage-disk-donut"]') as HTMLElement;
    expect(within(dDonut).getByText('—')).toBeTruthy();
    expect(within(dDonut).queryByText(/%/)).toBeNull();
  });

  it('names the program data when it lies on a disk that holds neither a dock nor the cache', () => {
    // The dock on D:, the cache on C: and the program data on E:.
    const elsewhere = renderDonut({ overview: { ...overview, data_dir_path: 'E:\\ProgramData\\RepoHarbor' } });
    const card = screen.getByTestId('storage-disk-donut-card');
    expect(
      within(card).getByText(translations.en.storageProgramDataElsewhere.replace('{size}', formatSize(128 * 1024 ** 2))),
    ).toBeTruthy();
    // The interface has no capacity for that disk: no donut is drawn for it.
    expect(screen.getAllByTestId('storage-disk-donut')).toHaveLength(2);
    expect(screen.queryByText('E:')).toBeNull();
    elsewhere.unmount();

    // On the cache disk the program data is part of the smaller donut: no line names it.
    const onCacheDisk = renderDonut();
    expect(screen.queryByText(/Program data is on another disk/)).toBeNull();
    onCacheDisk.unmount();

    // On a dock disk it is part of that donut, and the secondary donut covers the cache only.
    const onDockDisk = renderDonut({ overview: { ...overview, data_dir_path: 'D:\\Test\\data' } });
    expect(screen.queryByText(/Program data is on another disk/)).toBeNull();
    expect(screen.getByText(translations.en.storageSecondaryDiskCacheOnly)).toBeTruthy();
    onDockDisk.unmount();

    // The line belongs to the ready card: an error or a pending request shows none.
    const elsewhereData = { ...overview, data_dir_path: 'E:\\ProgramData\\RepoHarbor' };
    const failed = renderDonut({ status: 'error', overview: elsewhereData });
    expect(screen.queryByTestId('storage-program-data-elsewhere')).toBeNull();
    failed.unmount();
    renderDonut({ status: 'loading', overview: elsewhereData });
    expect(screen.queryByTestId('storage-program-data-elsewhere')).toBeNull();
  });
});
