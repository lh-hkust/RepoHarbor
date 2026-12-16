import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme, testTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StorageTrendSparkline, toSparklineRows } from '../../components/storage/StorageTrendSparkline';
import { rechartsSpy } from './rechartsMock';
import type { StorageTrendPoint } from '../../domain';

vi.mock('recharts', async () => (await import('./rechartsMock')).createRechartsMock());

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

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

// 2026-11-14 .. 2026-12-13 with a five-day gap (no snapshot 12-04 .. 12-08).
const trend: StorageTrendPoint[] = [
  trendPoint('2026-11-14', 9_000 * MB),
  trendPoint('2026-11-24', 9_500 * MB),
  trendPoint('2026-12-03', 9_800 * MB),
  trendPoint('2026-12-09', 9_900 * MB),
  trendPoint('2026-12-13', 9_950 * MB),
];

function renderSparkline(props: Partial<Parameters<typeof StorageTrendSparkline>[0]> = {}) {
  return renderWithTheme(<StorageTrendSparkline t={t} trend={trend} {...props} />);
}

function lastProps(spy: { mock: { calls: unknown[][] } }): Record<string, unknown> {
  const calls = spy.mock.calls;
  return calls[calls.length - 1][0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('toSparklineRows', () => {
  it('fills every calendar day and leaves the days without a snapshot null', () => {
    const rows = toSparklineRows(trend);
    expect(rows).toHaveLength(30);
    expect(rows[0]).toEqual({ date: '2026-11-14', size: 9_000 * MB });
    expect(rows[29]).toEqual({ date: '2026-12-13', size: 9_950 * MB });
    // The 25 days without a snapshot stay null, including 2026-12-04 .. 2026-12-08.
    const missing = rows.filter((row) => row.size === null).map((row) => row.date);
    expect(missing).toHaveLength(25);
    expect(missing).toEqual(expect.arrayContaining(['2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08']));
    expect(toSparklineRows([])).toEqual([]);
  });
});

describe('StorageTrendSparkline', () => {
  it('draws one area over the gap-filled rows without breaking the line or marking missing days', () => {
    renderSparkline();
    const props = lastProps(rechartsSpy.areaProps);
    expect(props.dataKey).toBe('size');
    expect(props.connectNulls).toBe(true);
    expect(props.dot).toBe(false);
    expect(props.isAnimationActive).toBe(false);
    const data = lastProps(rechartsSpy.areaChartProps).data as Array<{ date: string; size: number | null }>;
    expect(data).toHaveLength(30);
    expect(data.filter((row) => row.size === null)).toHaveLength(25);
    // The chart mounts inside the responsive container.
    expect(screen.getByTestId('recharts-container')).toBeTruthy();
    expect(screen.getByTestId('recharts-area-chart')).toBeTruthy();
    expect(screen.getByTestId('storage-trend-sparkline-card')).toBeTruthy();
    expect(screen.getByText(translations.en.storageTrend30dTitle)).toBeTruthy();
    // One caption line: the latest value and the date it was collected through.
    expect(screen.getByText(formatSize(9_950 * MB))).toBeTruthy();
    expect(screen.getByText(new RegExp(translations.en.storageTrendCollectedThrough.replace('{date}', '2026-12-13')))).toBeTruthy();
  });

  it('formats the tooltip values and leaves missing days as the placeholder', () => {
    renderSparkline();
    const calls = rechartsSpy.tooltipProps.mock.calls;
    const tooltip = calls[calls.length - 1][0] as { formatter: (value: number | null) => [string, string] };
    expect(tooltip.formatter(9_900 * MB)).toEqual([formatSize(9_900 * MB), translations.en.storageDockPathSize]);
    expect(tooltip.formatter(null)[0]).toBe(translations.en.storageStatsUnavailable);
  });

  it('draws the line and its gradient in the primary colour of the whole', () => {
    renderSparkline();
    // The scanned dock usage is RepoHarbor's data as a whole, so it takes the
    // primary colour like the "RepoHarbor usage" sector of the disk donut,
    // not a category colour.
    const primary = testTheme.palette.primary.main;
    expect(lastProps(rechartsSpy.areaProps).stroke).toBe(primary);
    const stops = screen.getByTestId('recharts-area-chart').querySelectorAll('stop');
    expect(Array.from(stops).map((stop) => stop.getAttribute('stop-color'))).toEqual([primary, primary]);
  });

  it('offers the view-trend entry only when a handler is given and calls it on click', async () => {
    const onOpenTrend = vi.fn();
    const user = userEvent.setup();
    const withButton = renderSparkline({ onOpenTrend });
    await user.click(withButton.getByRole('button', { name: translations.en.storageViewTrend }));
    expect(onOpenTrend).toHaveBeenCalledTimes(1);
    withButton.unmount();

    const without = renderSparkline();
    expect(without.queryByRole('button', { name: translations.en.storageViewTrend })).toBeNull();
  });

  it('shows the loading skeleton, the no-data and the error texts', () => {
    const loading = renderSparkline({ trend: null, status: 'loading' });
    expect(loading.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    expect(rechartsSpy.areaProps).not.toHaveBeenCalled();
    loading.unmount();

    const empty = renderSparkline({ trend: [] });
    expect(empty.getByText(translations.en.storageNoTrendData)).toBeTruthy();
    empty.unmount();

    const failed = renderSparkline({ trend: [], status: 'error' });
    expect(failed.getByText(translations.en.storageTrendLoadError)).toBeTruthy();
  });
});
