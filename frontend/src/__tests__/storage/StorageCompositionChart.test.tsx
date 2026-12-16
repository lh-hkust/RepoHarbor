import type { ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { renderWithTheme, testTheme } from '../../test-utils';
import { computedColorOf } from '../../test-style';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StorageCompositionChart, buildCompositionParts } from '../../components/storage/StorageCompositionChart';
import { useChartTheme } from '../../hooks/useChartTheme';
import type { ChartCategoryKey, ChartTheme } from '../../hooks/useChartTheme';
import { rechartsSpy } from './rechartsMock';
import type { StorageOverview, StorageStats } from '../../domain';

vi.mock('recharts', async () => (await import('./rechartsMock')).createRechartsMock());

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

const stats: StorageStats = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  dock_path_size: { total_size: 1000 * MB, files_count: 10 },
  sync_items_size: { source_size: 600 * MB, release_size: 200 * MB, source_count: 2, release_count: 1, total: 800 * MB },
  cache_size: 100 * MB,
  docks: [
    {
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      sync_items_count: 2,
      dock_path_size: { files_count: 10, total_size: 1000 * MB },
      sync_items_size: { source_size: 600 * MB, release_size: 200 * MB, source_count: 2, release_count: 1, total: 800 * MB },
      last_synced_at: null,
    },
  ],
  scanned_at: '2026-12-10T00:00:00Z',
};
const overview: StorageOverview = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  program_data_size: 50 * MB,
  cache_size: 100 * MB,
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

function renderChart(props: Partial<Parameters<typeof StorageCompositionChart>[0]> = {}) {
  return renderWithTheme(
    <StorageCompositionChart t={t} stats={stats} overview={overview} status="ready" {...props} />,
  );
}

function pieData() {
  const calls = rechartsSpy.pieProps.mock.calls;
  return (calls[calls.length - 1][0] as { data: CompositionDatum[] }).data;
}

interface CompositionDatum {
  key: ChartCategoryKey;
  label: string;
  bytes: number;
  fill: string;
}

/** The chart theme of the test theme, read through the hook the component uses. */
function testChartTheme(): ChartTheme {
  const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider theme={testTheme}>{children}</ThemeProvider>;
  return renderHook(() => useChartTheme(), { wrapper }).result.current;
}

/** The rows of the size / share legend beside the donut, in legend order. */
function legendRows(): HTMLElement[] {
  return Array.from(screen.getByTestId('storage-composition-legend').children) as HTMLElement[];
}

/** Computed background colour of the legend dot that opens a legend row. */
function dotColorOf(row: HTMLElement): string {
  const dot = row.querySelector('span');
  expect(dot).not.toBeNull();
  return window.getComputedStyle(dot as HTMLElement).backgroundColor;
}

/**
 * The payload with the cache size left out. The API types declare it as a
 * number, but the chart guards against an unknown value at runtime
 * (`overview?.cache_size ?? stats?.cache_size ?? null`); this builds that
 * payload.
 */
function withoutCacheSize<T extends { cache_size: number }>(payload: T): T {
  return { ...payload, cache_size: null } as unknown as T;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildCompositionParts', () => {
  it('splits the RepoHarbor footprint into source, release, cache, program data and other files', () => {
    const parts = buildCompositionParts(t, stats, overview);
    expect(parts.map((part) => part.key)).toEqual(['source', 'release', 'cache', 'programData', 'otherFiles']);
    // Other files = scanned dock usage (1000 MB) minus sync-item usage (800 MB).
    expect(parts.map((part) => part.bytes)).toEqual([600 * MB, 200 * MB, 100 * MB, 50 * MB, 200 * MB]);
    expect(parts.map((part) => part.label)).toEqual([
      translations.en.storagePlatformSourceSize,
      translations.en.storagePlatformReleaseSize,
      translations.en.storageCacheShort,
      translations.en.storageProgramData,
      translations.en.storageOtherFilesShort,
    ]);
  });

  it('drops the parts whose payload is unknown and never goes below zero for other files', () => {
    expect(buildCompositionParts(t, null, overview).map((part) => part.key)).toEqual(['cache', 'programData']);
    expect(buildCompositionParts(t, stats, null).map((part) => part.key)).toEqual(['source', 'release', 'cache', 'otherFiles']);
    // The cache card falls back to the stats payload without the overview.
    expect(buildCompositionParts(t, stats, null).find((part) => part.key === 'cache')?.bytes).toBe(100 * MB);
    // Sync items larger than the scanned folder (hard links, sparse files) leave no negative part.
    const inflated: StorageStats = { ...stats, sync_items_size: { ...stats.sync_items_size, total: 1200 * MB } };
    expect(buildCompositionParts(t, inflated, overview).find((part) => part.key === 'otherFiles')?.bytes).toBe(0);
  });
});

describe('StorageCompositionChart', () => {
  it('renders the loading and error states with their retry entry', async () => {
    const loading = renderChart({ status: 'loading' });
    expect(loading.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    loading.unmount();

    const onRetry = vi.fn();
    const user = userEvent.setup();
    const failed = renderChart({ status: 'error', onRetry });
    expect(failed.getByText(translations.en.storageOverviewLoadError)).toBeTruthy();
    await user.click(failed.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();
    expect(renderChart({ status: 'error' }).queryByRole('button')).toBeNull();
  });

  it('shows the not-enough-data text when nothing is measured yet', () => {
    renderChart({ stats: null, overview: { ...overview, cache_size: 0, program_data_size: 0 } });
    expect(screen.getByText(translations.en.storageDataInsufficient)).toBeTruthy();
    expect(rechartsSpy.pieProps).not.toHaveBeenCalled();
  });

  it('draws one sector per non-zero part in the colour of its category and the total in the centre', () => {
    renderChart();
    const data = pieData();
    expect(data.map((part) => part.key)).toEqual(['source', 'release', 'cache', 'programData', 'otherFiles']);
    expect(data.map((part) => part.bytes)).toEqual([600 * MB, 200 * MB, 100 * MB, 50 * MB, 200 * MB]);
    const { series } = testChartTheme();
    expect(data.map((part) => part.fill)).toEqual([
      series.source,
      series.release,
      series.cache,
      series.programData,
      series.otherFiles,
    ]);
    // The legend dot of every part carries the colour of the same category.
    const rows = legendRows();
    expect(rows.map((row) => dotColorOf(row))).toEqual([
      computedColorOf(series.source),
      computedColorOf(series.release),
      computedColorOf(series.cache),
      computedColorOf(series.programData),
      computedColorOf(series.otherFiles),
    ]);
    expect(screen.getByText(formatSize(1150 * MB))).toBeTruthy();
    expect(screen.getByTestId('storage-composition-card')).toBeTruthy();
    expect(screen.getByText(translations.en.storageCompositionTitle)).toBeTruthy();
    // Zero parts stay out of the donut but keep their legend row.
    expect(pieData()).toHaveLength(5);
  });

  it('lists every part with its size and share of the total', () => {
    renderChart();
    const rows = legendRows();
    expect(rows.map((row) => row.getAttribute('data-part'))).toEqual(['source', 'release', 'cache', 'programData', 'otherFiles']);
    expect(within(rows[0]).getByText('600.0 MB')).toBeTruthy();
    expect(within(rows[0]).getByText('52%')).toBeTruthy();
    expect(within(rows[1]).getByText('17%')).toBeTruthy();
    expect(within(rows[4]).getByText('200.0 MB')).toBeTruthy();
    expect(within(rows[4]).getByText('17%')).toBeTruthy();
    // Hover: the sector size is formatted.
    const calls = rechartsSpy.tooltipProps.mock.calls;
    const tooltip = calls[calls.length - 1][0] as { formatter: (value: number, name: string) => [string, string] };
    expect(tooltip.formatter(600 * MB, translations.en.storagePlatformSourceSize)).toEqual(['600.0 MB', translations.en.storagePlatformSourceSize]);
  });

  it('leaves out a zero-sized part without moving the colours of the parts after it', () => {
    renderChart({ stats: { ...stats, sync_items_size: { ...stats.sync_items_size, release_size: 0 } } });
    const data = pieData();
    expect(data.map((part) => part.key)).toEqual(['source', 'cache', 'programData', 'otherFiles']);
    const { series } = testChartTheme();
    // The cache keeps its own colour even though it moved up a sector.
    expect(data[1].fill).toBe(series.cache);
    for (const part of data) {
      expect(part.fill).toBe(series[part.key]);
    }
    const rows = legendRows();
    expect(rows).toHaveLength(5);
    expect(within(rows[1]).getByText('0 B')).toBeTruthy();
    // The zero-sized release keeps its legend row and its own dot colour.
    expect(dotColorOf(rows[1])).toBe(computedColorOf(series.release));
  });

  it('keeps the colour of every remaining part when the cache size is unknown', () => {
    renderChart({ stats: withoutCacheSize(stats), overview: withoutCacheSize(overview) });
    const data = pieData();
    expect(data.map((part) => part.key)).toEqual(['source', 'release', 'programData', 'otherFiles']);
    const { series } = testChartTheme();
    // No colour moves to the part that took the cache's place.
    for (const part of data) {
      expect(part.fill).toBe(series[part.key]);
    }
    expect(data[2].fill).toBe(series.programData);
    const rows = legendRows();
    expect(rows.map((row) => row.getAttribute('data-part'))).toEqual(['source', 'release', 'programData', 'otherFiles']);
    expect(rows.map((row) => dotColorOf(row))).toEqual([
      computedColorOf(series.source),
      computedColorOf(series.release),
      computedColorOf(series.programData),
      computedColorOf(series.otherFiles),
    ]);
  });
});
