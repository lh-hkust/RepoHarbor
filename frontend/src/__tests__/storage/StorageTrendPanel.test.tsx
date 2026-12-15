import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { StorageTrendPanel, toTrendChartRows } from '../../components/storage/StorageTrendPanel';
import type { StorageTrendPanelProps, TrendChartRow } from '../../components/storage/StorageTrendPanel';
import { renderWithTheme, testTheme } from '../../test-utils';
import { computedColorOf } from '../../test-style';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { fillDateGaps, pctInt, rangeGrowth, signedInt, signedSize } from '../../utils/storageMetrics';
import type { DockStorageStats, StorageTrendPoint } from '../../domain';

const mockApi = vi.hoisted(() => ({
  getStorageTrend: vi.fn(),
}));

vi.mock('../../api', () => ({ api: mockApi }));

const recharts = vi.hoisted(() => ({
  areaChartProps: vi.fn(),
  areaProps: vi.fn(),
  xAxisProps: vi.fn(),
  yAxisProps: vi.fn(),
  gridProps: vi.fn(),
  tooltipProps: vi.fn(),
  containerProps: vi.fn(),
}));

// The chart tree must actually mount (ResponsiveContainer / AreaChart render
// their children) so that the Area / XAxis / ... placeholders record their
// props. The AreaChart placeholder wraps its children in an <svg> so the
// production component's defs / linearGradient / stop elements keep their SVG
// context. Placeholders never spread the received props onto the DOM and the
// leaf nodes render no children, which keeps jsdom free of unknown-prop
// warnings. The size chart carries 3 Areas and the count chart 2 Areas.
vi.mock('recharts', () => {
  const AreaChart = (props: Record<string, unknown>) => {
    recharts.areaChartProps(props);
    return <svg data-testid="recharts-area-chart">{props.children as ReactNode}</svg>;
  };
  const Area = (props: Record<string, unknown>) => {
    recharts.areaProps(props);
    return <g data-testid="recharts-area" />;
  };
  const XAxis = (props: Record<string, unknown>) => {
    recharts.xAxisProps(props);
    return <g data-testid="recharts-xaxis" />;
  };
  const YAxis = (props: Record<string, unknown>) => {
    recharts.yAxisProps(props);
    return <g data-testid="recharts-yaxis" />;
  };
  const CartesianGrid = (props: Record<string, unknown>) => {
    recharts.gridProps(props);
    return <g data-testid="recharts-grid" />;
  };
  const Tooltip = (props: Record<string, unknown>) => {
    recharts.tooltipProps(props);
    return <g data-testid="recharts-tooltip" />;
  };
  const ResponsiveContainer = (props: Record<string, unknown>) => {
    recharts.containerProps(props);
    return <div data-testid="recharts-container">{props.children as ReactNode}</div>;
  };
  return { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer };
});

const t = (key: TranslationKey): string => translations.en[key];

interface TrendPointOptions {
  growthRate?: number | null;
  anomaly?: boolean;
  anomalyType?: string | null;
}

function trendPoint(date: string, size: number, files: number, options?: TrendPointOptions): StorageTrendPoint {
  return {
    date,
    total_dock_path_size: size,
    total_sync_items_size: size / 2,
    total_source_size: size / 2,
    total_release_size: 0,
    total_files_count: files,
    total_sync_items_count: 2,
    growth_rate: options?.growthRate ?? null,
    anomaly: options?.anomaly ?? false,
    anomaly_type: options?.anomalyType ?? null,
  };
}

// Baseline: 30 calendar days (2026-11-14 .. 2026-12-13), 11 snapshots, one
// growth anomaly on 2026-12-09. Derived numbers are computed through the real
// util functions so no literal English or magic numbers leak into assertions.
function baselineTrend(): StorageTrendPoint[] {
  return [
    trendPoint('2026-11-14', 8_000_000_000, 40_000),
    trendPoint('2026-11-17', 8_840_000_000, 42_000),
    trendPoint('2026-11-20', 9_680_000_000, 44_000),
    trendPoint('2026-11-23', 10_520_000_000, 46_000),
    trendPoint('2026-11-26', 11_360_000_000, 48_000),
    trendPoint('2026-11-29', 12_200_000_000, 50_000),
    trendPoint('2026-12-02', 13_040_000_000, 52_000),
    trendPoint('2026-12-05', 13_880_000_000, 53_000),
    trendPoint('2026-12-08', 14_720_000_000, 54_000),
    trendPoint('2026-12-09', 15_920_000_000, 54_400, { anomaly: true, anomalyType: 'growth' }),
    trendPoint('2026-12-13', 17_240_000_000, 54_487),
  ];
}

const baselineGrowth = rangeGrowth(baselineTrend(), 'total_dock_path_size')!;
const baselineFileGrowth = rangeGrowth(baselineTrend(), 'total_files_count')!;
const anomalyDelta = 15_920_000_000 - 14_720_000_000; // single-day jump on 2026-12-09
const filledCount = fillDateGaps(baselineTrend()).length; // 30 calendar days
const gapCount = filledCount - baselineTrend().length; // 19 days without a snapshot
const latestDate = (() => {
  const dates = baselineTrend().map((point) => point.date).sort();
  return dates[dates.length - 1];
})();
const anomalyTimes = String(Math.max(1, Math.round(anomalyDelta / baselineGrowth.perDay)));
const growthHint = translations.en.storageTrendAnomalyHintSize
  .replace('{date}', '2026-12-09'.slice(5))
  .replace('{delta}', signedSize(anomalyDelta))
  .replace('{extra}', translations.en.storageTrendAnomalyOverAvg.replace('{times}', anomalyTimes));

const twoPointData = [
  trendPoint('2026-12-05', 13_880_000_000, 53_000),
  trendPoint('2026-12-13', 17_240_000_000, 54_487),
];
const twoGrowth = rangeGrowth(twoPointData)!;

function renderPanel(props?: Omit<StorageTrendPanelProps, 't' | 'docks'>) {
  return renderWithTheme(<StorageTrendPanel t={t} docks={[]} {...props} />);
}

describe('StorageTrendPanel', () => {
  beforeEach(() => {
    mockApi.getStorageTrend.mockResolvedValue(baselineTrend());
  });

  it('renders three toolbar groups and loads thirty days by default', async () => {
    renderPanel();
    expect(screen.getByText(translations.en.storageTrendGroupRange)).toBeTruthy();
    expect(screen.getByText(translations.en.storageTrendGroupScope)).toBeTruthy();
    expect(screen.getByText(translations.en.storageTrendGroupActions)).toBeTruthy();
    await waitFor(() => {
      expect(mockApi.getStorageTrend).toHaveBeenCalledWith(30, undefined);
    });
    const button = screen.getByRole('button', { name: translations.en.storageTrendRange30d });
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('requests all history with days 3650', async () => {
    renderPanel();
    await waitFor(() => expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageTrendRangeAll }));
    await waitFor(() => {
      expect(mockApi.getStorageTrend).toHaveBeenLastCalledWith(3650, undefined);
    });
  });

  it('requests a single dock when scope is by dock', async () => {
    const docks: DockStorageStats[] = [{
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      sync_items_count: 1,
      dock_path_size: { files_count: 0, total_size: 0 },
      sync_items_size: { total: 0, source_size: 0, release_size: 0, source_count: 0, release_count: 0 },
      last_synced_at: null,
    }];
    renderWithTheme(<StorageTrendPanel t={t} docks={docks} />);
    await waitFor(() => expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageTrendByDock }));
    await waitFor(() => {
      expect(mockApi.getStorageTrend).toHaveBeenLastCalledWith(30, 'dock-1');
    });
    expect(screen.getByText('RepoHarbor')).toBeTruthy();
  });

  it('computes the daily average over calendar days', async () => {
    renderPanel();
    const summary = await screen.findByTestId('summary-growth');
    expect(within(summary).getByText(translations.en.storageTrendTotalGrowth)).toBeTruthy();
    expect(within(summary).getByText(signedSize(baselineGrowth.bytes))).toBeTruthy();

    const dailyAvg = screen.getByTestId('summary-daily-avg');
    expect(within(dailyAvg).getByText(`${signedSize(baselineGrowth.perDay)}${translations.en.storageTrendPerDay}`)).toBeTruthy();
    expect(within(dailyAvg).getByText(
      translations.en.storageTrendCalendarDaysNote.replace('{days}', String(baselineGrowth.calendarDays)),
    )).toBeTruthy();

    const rate = screen.getByTestId('summary-growth-rate');
    expect(within(rate).getByText(`+${pctInt(baselineGrowth.bytes / baselineGrowth.firstValue) ?? ''}`)).toBeTruthy();
    // The range growth rate label must not be shared with the total growth label (rework round 1).
    expect(within(rate).getByText(translations.en.storageTrendRangeGrowthRate)).toBeTruthy();
    expect(within(rate).queryByText(translations.en.storageTrendTotalGrowth)).toBeNull();

    const fileGrowth = screen.getByTestId('summary-file-growth');
    expect(within(fileGrowth).getByText(signedInt(baselineFileGrowth.bytes))).toBeTruthy();
  });

  it('marks the summary as insufficient with a single point', async () => {
    mockApi.getStorageTrend.mockResolvedValue([trendPoint('2026-12-13', 17_240_000_000, 54_487)]);
    renderPanel();
    for (const id of ['summary-growth', 'summary-daily-avg', 'summary-growth-rate', 'summary-file-growth']) {
      const box = await screen.findByTestId(id);
      expect(within(box).getByText(translations.en.storageDataInsufficient)).toBeTruthy();
    }
  });

  it('shows the anomaly hint with date and metric next to the size chart', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    const sizeCard = screen.getByTestId('trend-size-card');
    const hintEl = within(sizeCard).getByText(growthHint);
    expect(hintEl.textContent).toBe(growthHint);
    expect(hintEl).not.toBe(screen.getByText(translations.en.storageTrendJumpToDetail));
    const countCard = screen.getByTestId('trend-count-card');
    expect(within(countCard).queryByText(growthHint)).toBeNull();
  });

  it('shows a shrink hint under the size chart and no anomalies on the count chart', async () => {
    const shrinkData = baselineTrend().map((point) => {
      if (point.date === '2026-12-08') return trendPoint('2026-12-08', 13_880_000_000, 54_000);
      if (point.date === '2026-12-09') {
        return trendPoint('2026-12-09', 12_880_000_000, 54_400, { anomaly: true, anomalyType: 'shrink' });
      }
      return point;
    });
    mockApi.getStorageTrend.mockResolvedValue(shrinkData);
    renderPanel();
    await screen.findByTestId('trend-size-card');

    const shrinkHint = translations.en.storageTrendAnomalyHintShrink
      .replace('{date}', '2026-12-09'.slice(5))
      .replace('{delta}', formatSize(1_000_000_000))
      .replace('{extra}', '');
    const sizeCard = screen.getByTestId('trend-size-card');
    expect(within(sizeCard).getByText(shrinkHint)).toBeTruthy();

    const countCard = screen.getByTestId('trend-count-card');
    expect(within(countCard).queryByText(shrinkHint)).toBeNull();
    expect(within(countCard).queryByText(translations.en.storageTrendAnomalyPoint)).toBeNull();

    // The count chart Areas carry no dot renderer at all (size chart does).
    const countAreaProps = recharts.areaProps.mock.calls
      .map((call) => call[0] as Record<string, unknown>)
      .filter((props) => props.dataKey === 'total_files_count' || props.dataKey === 'total_sync_items_count');
    expect(countAreaProps).toHaveLength(2);
    for (const props of countAreaProps) {
      expect(props.dot).toBeUndefined();
    }
  });

  it('highlights the daily detail row for an anomaly', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    fireEvent.click(screen.getByText(growthHint));
    const row = screen.getByText('2026-12-09').closest('tr');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('data-highlighted')).toBe('true');
    for (const date of ['2026-11-14', '2026-12-13']) {
      const other = screen.getByText(date).closest('tr');
      expect(other?.getAttribute('data-highlighted')).toBeNull();
    }
  });

  it('marks snapshot gaps on the chart and in the daily detail', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');

    const chartData = recharts.areaChartProps.mock.calls.map((call) => call[0] as { data: TrendChartRow[] });
    expect(chartData).toHaveLength(2);
    for (const { data } of chartData) {
      expect(data).toHaveLength(filledCount);
      expect(data.filter((row) => row.total_dock_path_size === null)).toHaveLength(gapCount);
    }

    const gapNote = translations.en.storageTrendGapNote.replace('{count}', String(gapCount));
    // The gap note is rendered exactly once, under the whole chart row: it
    // follows both cards, precedes the daily detail and is a sibling of the
    // chart row (so the line spans the full row width), never inside a card.
    expect(screen.getAllByText(gapNote)).toHaveLength(1);
    const gapNoteEl = screen.getByTestId('trend-gap-note');
    expect(gapNoteEl.textContent).toBe(gapNote);
    const sizeCard = screen.getByTestId('trend-size-card');
    const countCard = screen.getByTestId('trend-count-card');
    expect(within(sizeCard).queryByText(gapNote)).toBeNull();
    expect(within(countCard).queryByText(gapNote)).toBeNull();
    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(sizeCard, gapNoteEl)).toBe(true);
    expect(follows(countCard, gapNoteEl)).toBe(true);
    expect(follows(gapNoteEl, screen.getByTestId('trend-daily-table'))).toBe(true);
    expect(gapNoteEl.parentElement).toBe(sizeCard.parentElement?.parentElement);

    expect(screen.getAllByText(translations.en.storageTrendNoSnapshot)).toHaveLength(gapCount);
  });

  it('uses a single warning label for anomaly rows', async () => {
    renderPanel();
    await screen.findByTestId('trend-daily-table');

    const anomalyRow = screen.getByText('2026-12-09').closest('tr') as HTMLElement;
    const labels = within(anomalyRow).getAllByText(translations.en.storageTrendAnomaly);
    expect(labels).toHaveLength(1);
    expect(labels[0].closest('[data-status="warning"]')).not.toBeNull();

    expect(screen.queryByText(translations.en.storageTrendNormal)).toBeNull();

    const normalRow = screen.getByText('2026-12-08').closest('tr') as HTMLElement;
    const cells = within(normalRow).getAllByRole('cell');
    expect(cells[cells.length - 1].textContent).toBe('');
  });

  it('adds the anomaly point to the legend in warning colour', async () => {
    renderPanel();
    const sizeCard = await screen.findByTestId('trend-size-card');
    expect(within(sizeCard).getByText(translations.en.storageTrendAnomalyPoint)).toBeTruthy();
    const legend = within(sizeCard).getByTestId('trend-anomaly-legend');
    const dot = legend.querySelector('span');
    expect(dot).not.toBeNull();
    expect(window.getComputedStyle(dot as HTMLElement).backgroundColor)
      .toBe(computedColorOf(testTheme.palette.warning.main));
    expect(within(screen.getByTestId('trend-count-card')).queryByTestId('trend-anomaly-legend')).toBeNull();
  });

  it('shows the latest snapshot date in the actions group', async () => {
    renderPanel();
    expect(await screen.findByText(
      translations.en.storageTrendCollectedThrough.replace('{date}', latestDate),
    )).toBeTruthy();
  });

  it('shows the error state and retries', async () => {
    mockApi.getStorageTrend.mockRejectedValueOnce(new Error('trend fetch failed'));
    renderPanel();
    expect(await screen.findByText(translations.en.storageTrendLoadError)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageRetry }));
    await waitFor(() => {
      expect(screen.getByTestId('summary-growth').textContent).toContain(signedSize(baselineGrowth.bytes));
    });
  });

  it('shows the empty state for an empty range', async () => {
    mockApi.getStorageTrend.mockResolvedValue([]);
    renderPanel();
    expect(await screen.findByText(translations.en.storageNoTrendData)).toBeTruthy();
  });

  it('skips the first fetch with initial data and refreshes on demand', async () => {
    renderPanel({ initialData: baselineTrend() });
    expect(mockApi.getStorageTrend).not.toHaveBeenCalled();
    expect(screen.getByTestId('summary-growth').textContent).toContain(signedSize(baselineGrowth.bytes));
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageRefresh }));
    await waitFor(() => expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1));
    expect(mockApi.getStorageTrend).toHaveBeenCalledWith(30, undefined);
  });

  it('recomputes the summary for the selected range', async () => {
    renderPanel();
    await waitFor(() => expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1));
    mockApi.getStorageTrend.mockResolvedValueOnce(twoPointData);
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageTrendRange7d }));
    await waitFor(() => expect(mockApi.getStorageTrend).toHaveBeenLastCalledWith(7, undefined));
    await waitFor(() => {
      expect(screen.getByTestId('summary-growth').textContent).toContain(signedSize(twoGrowth.bytes));
    });
    expect(screen.getByTestId('summary-daily-avg').textContent)
      .toContain(translations.en.storageTrendCalendarDaysNote.replace('{days}', String(twoGrowth.calendarDays)));
  });

  it('places the summary above the charts and limits the daily detail height', async () => {
    renderPanel();
    await screen.findByTestId('summary-growth');
    const rangeLabel = screen.getByText(translations.en.storageTrendGroupRange);
    const summary = screen.getByTestId('summary-growth');
    const sizeCard = screen.getByTestId('trend-size-card');
    const countCard = screen.getByTestId('trend-count-card');
    const dailyTable = screen.getByTestId('trend-daily-table');

    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(rangeLabel, summary)).toBe(true);
    expect(follows(summary, sizeCard)).toBe(true);
    expect(follows(sizeCard, countCard)).toBe(true);
    expect(follows(countCard, dailyTable)).toBe(true);
    expect(sizeCard.parentElement).toBe(countCard.parentElement);
    expect(screen.getAllByTestId('trend-daily-header')).toHaveLength(7);
  });

  describe('toTrendChartRows', () => {
    it('maps gap-filled rows into chart rows with null fields', () => {
      const filled = fillDateGaps(baselineTrend());
      const rows = toTrendChartRows(filled);
      expect(rows).toHaveLength(filled.length);
      expect(rows[0].date).toBe('2026-11-14');
      expect(rows[rows.length - 1].date).toBe('2026-12-13');

      const gapRows = rows.filter((row) => row.total_dock_path_size === null);
      expect(gapRows).toHaveLength(filled.filter((row) => row.point === null).length);
      for (const row of gapRows) {
        expect(row.total_sync_items_size).toBeNull();
        expect(row.total_source_size).toBeNull();
        expect(row.total_release_size).toBeNull();
        expect(row.total_files_count).toBeNull();
        expect(row.total_sync_items_count).toBeNull();
        expect(row.anomaly).toBe(false);
      }

      const snapshotRows = rows.filter((row) => row.total_dock_path_size !== null);
      expect(snapshotRows).toHaveLength(baselineTrend().length);
      const anomalyRow = rows.find((row) => row.date === '2026-12-09');
      expect(anomalyRow?.anomaly).toBe(true);
      expect(anomalyRow?.total_dock_path_size).toBe(15_920_000_000);
      expect(rows.find((row) => row.date === '2026-11-14')?.total_files_count).toBe(40_000);
    });
  });
});
