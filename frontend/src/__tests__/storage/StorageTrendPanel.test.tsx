import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, screen, waitFor, fireEvent, within, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement, ReactNode } from 'react';
import { ThemeProvider } from '@mui/material/styles';
import { StorageTrendPanel, toTrendChartRows } from '../../components/storage/StorageTrendPanel';
import type { StorageTrendPanelProps, TrendChartRow } from '../../components/storage/StorageTrendPanel';
import { renderWithTheme, testTheme } from '../../test-utils';
import { computedColorOf } from '../../test-style';
import { useChartTheme } from '../../hooks/useChartTheme';
import type { ChartTheme } from '../../hooks/useChartTheme';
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

// Four growth anomalies: more than the hint limit, so the toggle appears.
const fourAnomalyDates = ['2026-12-02', '2026-12-05', '2026-12-08', '2026-12-09'];
const fourAnomalyData = baselineTrend().map((point) => (
  fourAnomalyDates.includes(point.date) ? { ...point, anomaly: true, anomaly_type: 'growth' } : point
));
const firstGapDate = fillDateGaps(baselineTrend()).find((row) => row.point === null)!.date;

type AxisTick = (props: { x: number; y: number; payload: { value: unknown } }) => ReactElement;

// The recorded XAxis `tick` renderer is driven by hand: recharts hands it one
// date at a time, so a gap date and a snapshot date are rendered separately.
function renderAxisTick(tick: AxisTick, date: string): string {
  return renderToStaticMarkup(tick({ x: 10, y: 100, payload: { value: date } }));
}

function renderPanel(props?: Omit<StorageTrendPanelProps, 't' | 'docks'>) {
  return renderWithTheme(<StorageTrendPanel t={t} docks={[]} {...props} />);
}

/** The chart theme of the test theme, read through the hook the panel uses. */
function testChartTheme(): ChartTheme {
  const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider theme={testTheme}>{children}</ThemeProvider>;
  return renderHook(() => useChartTheme(), { wrapper }).result.current;
}

/** Stroke colour of every Area the panel has drawn so far, by data key. */
function strokeByDataKey(): Map<string, string> {
  return new Map(recharts.areaProps.mock.calls.map((call) => {
    const props = call[0] as { dataKey: string; stroke: string };
    return [props.dataKey, props.stroke];
  }));
}

interface AreaPropsLike {
  dataKey: string;
  dot?: (props: unknown) => ReactElement | null;
}

/** Props of the Area drawn last for a data key: the panel renders more than once. */
function lastAreaProps(dataKey: string): AreaPropsLike {
  const drawn = recharts.areaProps.mock.calls
    .map((call) => call[0] as AreaPropsLike)
    .filter((props) => props.dataKey === dataKey);
  return drawn[drawn.length - 1];
}

/** The chart row the dot renderers are driven with. */
function chartRow(date: string, anomaly: boolean): TrendChartRow {
  return {
    date,
    anomaly,
    total_dock_path_size: 17_240_000_000,
    total_sync_items_size: 8_620_000_000,
    total_source_size: 8_620_000_000,
    total_release_size: 0,
    total_files_count: 54_487,
    total_sync_items_count: 2,
  };
}

/** Markup a line's dot renderer produces for one chart row; '' when the line has none. */
function renderDot(dataKey: string, row: TrendChartRow): string {
  const { dot } = lastAreaProps(dataKey);
  return dot ? renderToStaticMarkup(dot({ cx: 10, cy: 20, payload: row })) : '';
}

/** Markup of the total line's dot renderer for one chart row. */
function renderSizeDot(date: string, anomaly: boolean): string {
  return renderDot('total_dock_path_size', chartRow(date, anomaly));
}

/** The anomaly hint row of one date, inside the size chart card. */
function hintRowOf(date: string): HTMLElement {
  const row = screen.getByTestId('trend-size-card').querySelector<HTMLElement>(`[data-date="${date}"]`);
  if (row === null) throw new Error(`no anomaly hint row for ${date}`);
  return row;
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
    // A single hint fits the limit, so no toggle is offered.
    expect(within(sizeCard).queryByRole('button', { name: translations.en.storageViewAll })).toBeNull();
    const countCard = screen.getByTestId('trend-count-card');
    expect(within(countCard).queryByText(growthHint)).toBeNull();
  });

  it('shows at most three anomaly hints behind a view-all toggle', async () => {
    mockApi.getStorageTrend.mockResolvedValue(fourAnomalyData);
    renderPanel();
    const sizeCard = await screen.findByTestId('trend-size-card');
    const hintRow = (date: string) => sizeCard.querySelector(`[data-date="${date}"]`);

    for (const date of fourAnomalyDates.slice(0, 3)) {
      expect(hintRow(date)).not.toBeNull();
    }
    expect(hintRow(fourAnomalyDates[3])).toBeNull();

    const viewAll = within(sizeCard).getByRole('button', { name: translations.en.storageViewAll });
    expect(viewAll.getAttribute('aria-expanded')).toBe('false');
    // The toggle names the hint region it expands.
    const hintsId = viewAll.getAttribute('aria-controls');
    expect(hintsId).toBeTruthy();
    expect(document.getElementById(hintsId as string)?.contains(hintRow(fourAnomalyDates[0]))).toBe(true);
    fireEvent.click(viewAll);
    for (const date of fourAnomalyDates) {
      expect(hintRow(date)).not.toBeNull();
    }

    const collapse = within(sizeCard).getByRole('button', { name: translations.en.storageCollapseAll });
    expect(collapse.getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(collapse);
    expect(hintRow(fourAnomalyDates[3])).toBeNull();
    expect(within(sizeCard).getByRole('button', { name: translations.en.storageViewAll })).toBeTruthy();

    // The toggle belongs to the size chart only.
    expect(within(screen.getByTestId('trend-count-card')).queryByRole('button')).toBeNull();
  });

  it('connects the trend lines across days without a snapshot', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');

    // The charts still receive every calendar day, with null fields on the
    // gap days that the lines have to bridge.
    const chartData = recharts.areaChartProps.mock.calls.map((call) => call[0] as { data: TrendChartRow[] });
    expect(chartData).toHaveLength(2);
    for (const { data } of chartData) {
      expect(data).toHaveLength(filledCount);
      expect(data.filter((row) => row.total_dock_path_size === null)).toHaveLength(gapCount);
    }

    const areaProps = recharts.areaProps.mock.calls.map((call) => call[0] as Record<string, unknown>);
    const dataKeys = new Set(areaProps.map((props) => props.dataKey));
    // Size chart: three series; count chart: two series.
    expect(dataKeys).toEqual(new Set([
      'total_dock_path_size',
      'total_source_size',
      'total_release_size',
      'total_files_count',
      'total_sync_items_count',
    ]));
    for (const props of areaProps) {
      expect(props.connectNulls).toBe(true);
    }
  });

  it('draws no axis mark for days without a snapshot', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');

    const xAxisProps = recharts.xAxisProps.mock.calls.map((call) => call[0] as { tick: AxisTick });
    expect(xAxisProps).toHaveLength(2);
    for (const { tick } of xAxisProps) {
      const gapMarkup = renderAxisTick(tick, firstGapDate);
      const snapshotMarkup = renderAxisTick(tick, '2026-11-14');
      // Both kinds of day render the same plain date label; the gap is no
      // longer marked by a hollow circle.
      expect(gapMarkup).not.toContain('<circle');
      expect(gapMarkup).toContain(firstGapDate.slice(5));
      expect(snapshotMarkup).not.toContain('<circle');
      expect(snapshotMarkup).toContain('11-14');
    }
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

  it('marks an anomaly day on the total line only', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');

    // What every line draws for an anomaly day; a line without a dot
    // renderer draws nothing.
    const anomalyDay = chartRow('2026-12-09', true);
    const drawn = [
      'total_dock_path_size',
      'total_source_size',
      'total_release_size',
      'total_files_count',
      'total_sync_items_count',
    ]
      .map((dataKey) => ({ dataKey, markup: renderDot(dataKey, anomalyDay) }))
      .filter(({ markup }) => markup !== '');
    // The day is marked once, on the whole: the source and release lines run
    // close to the baseline, where a dot per line piled up several markers.
    expect(drawn.map(({ dataKey }) => dataKey)).toEqual(['total_dock_path_size']);
    expect(drawn[0].markup.match(/<circle/g)).toHaveLength(1);
    expect(drawn[0].markup).toContain(`fill="${testTheme.palette.warning.main}"`);
  });

  it('highlights the daily detail row for an anomaly', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    // jsdom has no scrollIntoView; a stand-in records the deferred scroll.
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      value: scrollIntoView, configurable: true, writable: true,
    });
    try {
      // The daily detail starts collapsed; the hint link opens it.
      expect(screen.queryByTestId('trend-daily-table')).toBeNull();
      fireEvent.click(screen.getByText(growthHint));
      expect(screen.getByTestId('trend-daily-table')).toBeTruthy();
      const row = screen.getByText('2026-12-09').closest('tr');
      expect(row).not.toBeNull();
      expect(row?.getAttribute('data-highlighted')).toBe('true');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.instances[0]).toBe(row);
      for (const date of ['2026-11-14', '2026-12-13']) {
        const other = screen.getByText(date).closest('tr');
        expect(other?.getAttribute('data-highlighted')).toBeNull();
      }
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  // The hint row is a button, so the browser turns Enter and Space into a
  // click; user-event reproduces that default action.
  it.each([
    ['Enter', '{Enter}'],
    ['Space', '{ }'],
  ])('jumps to the daily detail row when the hint is activated with %s', async (_key, press) => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByTestId('trend-size-card');
    // jsdom has no scrollIntoView; a stand-in records the deferred scroll.
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      value: scrollIntoView, configurable: true, writable: true,
    });
    try {
      const hintRow = hintRowOf('2026-12-09');
      // The whole row is the control: it takes focus and holds no link of its own.
      expect(within(hintRow).queryByRole('link')).toBeNull();
      // Focusing a button updates the button's own focus state.
      act(() => { hintRow.focus(); });
      expect(document.activeElement).toBe(hintRow);

      // The daily detail starts collapsed; the key opens it and scrolls to the day.
      expect(screen.queryByTestId('trend-daily-table')).toBeNull();
      await user.keyboard(press);
      expect(screen.getByTestId('trend-daily-table')).toBeTruthy();
      const row = screen.getByText('2026-12-09').closest('tr');
      expect(row).not.toBeNull();
      expect(row?.getAttribute('data-highlighted')).toBe('true');
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView.mock.instances[0]).toBe(row);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('scrolls to the daily detail row again when the same hint is clicked twice', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    // jsdom has no scrollIntoView; a stand-in records the deferred scrolls.
    const scrollIntoView = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      value: scrollIntoView, configurable: true, writable: true,
    });
    try {
      fireEvent.click(screen.getByText(growthHint));
      fireEvent.click(screen.getByText(growthHint));
      // The second click changes neither the highlighted date nor the expanded
      // flag, yet it has to scroll to the same row again.
      const row = screen.getByText('2026-12-09').closest('tr');
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
      expect(scrollIntoView.mock.instances).toEqual([row, row]);

      // No scroll date is left pending by the repeat click: collapsing and
      // expanding the detail again does not scroll on its own.
      const section = screen.getByTestId('trend-daily-section');
      fireEvent.click(within(section).getByRole('button', { name: translations.en.collapse }));
      fireEvent.click(within(section).getByRole('button', { name: translations.en.expand }));
      expect(scrollIntoView).toHaveBeenCalledTimes(2);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('reports snapshot gaps once under the charts', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');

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
    expect(follows(gapNoteEl, screen.getByTestId('trend-daily-section'))).toBe(true);
    expect(gapNoteEl.parentElement).toBe(sizeCard.parentElement?.parentElement);
  });

  it('keeps the daily detail to snapshot days with four columns, collapsed by default', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    const section = screen.getByTestId('trend-daily-section');
    expect(within(section).getByText(translations.en.storageTrendDailyDetail)).toBeTruthy();

    // Collapsed by default: no table until the user expands the section.
    expect(within(section).queryByTestId('trend-daily-table')).toBeNull();
    const expandButton = within(section).getByRole('button', { name: translations.en.expand });
    expect(expandButton.getAttribute('aria-expanded')).toBe('false');
    // While collapsed the table is not mounted; the controlled id belongs to
    // the table that appears once the section is expanded.
    const tableId = expandButton.getAttribute('aria-controls');
    expect(tableId).toBeTruthy();
    fireEvent.click(expandButton);
    expect(within(section).getByTestId('trend-daily-table').id).toBe(tableId);
    expect(within(section).getByTestId('trend-daily-table')).toBeTruthy();
    const collapseButton = within(section).getByRole('button', { name: translations.en.collapse });
    expect(collapseButton.getAttribute('aria-expanded')).toBe('true');

    // Four columns: date, storage size, growth and file count. The growth rate,
    // file growth and status columns are gone.
    const headers = within(section).getAllByTestId('trend-daily-header').map((cell) => cell.textContent);
    expect(headers).toEqual([
      translations.en.storageTrendDate,
      translations.en.storageTrendStorageSize,
      translations.en.storageTrendGrowthAbsolute,
      translations.en.storageTrendFileCount,
    ]);
    expect(within(section).queryByText(translations.en.storageTrendFileGrowth)).toBeNull();

    // Only days with a snapshot are listed: no gap rows, one row per snapshot.
    const data = baselineTrend();
    const snapshotDates = data.map((point) => point.date);
    const rows = within(section).getAllByRole('row').slice(1) as HTMLElement[];
    expect(rows.map((row) => row.getAttribute('data-date'))).toEqual(snapshotDates);
    for (const gapRow of fillDateGaps(data).filter((row) => row.point === null)) {
      expect(within(section).queryByText(gapRow.date)).toBeNull();
    }

    // Every row has four cells: date, storage size, signed growth against the
    // previous snapshot (a dash on the first day) and the file count.
    const cellsOf = (row: HTMLElement) => within(row).getAllByRole('cell').map((cell) => cell.textContent);
    expect(cellsOf(rows[0])).toEqual([
      '2026-11-14',
      formatSize(8_000_000_000),
      '—',
      (40_000).toLocaleString(),
    ]);
    for (let index = 1; index < data.length; index += 1) {
      const current = data[index];
      const previous = data[index - 1];
      expect(cellsOf(rows[index])).toEqual([
        current.date,
        formatSize(current.total_dock_path_size),
        signedSize(current.total_dock_path_size - previous.total_dock_path_size),
        current.total_files_count.toLocaleString(),
      ]);
    }

    fireEvent.click(collapseButton);
    expect(within(section).queryByTestId('trend-daily-table')).toBeNull();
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

  it('colours every line by its role and keeps the highlighted date on the colour of the whole', async () => {
    renderPanel();
    await screen.findByTestId('trend-size-card');
    const { series } = testChartTheme();

    const strokes = strokeByDataKey();
    // Size chart: the whole, then the two categories with the colours they
    // also have in the usage breakdown donut.
    expect(strokes.get('total_dock_path_size')).toBe(series.total);
    expect(strokes.get('total_source_size')).toBe(series.source);
    expect(strokes.get('total_release_size')).toBe(series.release);
    // Count chart: the file count shares the role of the whole, the sync-item
    // count is neutral.
    expect(strokes.get('total_files_count')).toBe(series.files);
    expect(strokes.get('total_sync_items_count')).toBe(series.syncItems);

    // The legend dots in front of the labels follow their lines.
    const dotBefore = (label: string) => screen.getByText(label).previousElementSibling;
    expect(window.getComputedStyle(dotBefore(translations.en.storageDockPathSize) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.total));
    expect(window.getComputedStyle(dotBefore(translations.en.sourceSize) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.source));
    expect(window.getComputedStyle(dotBefore(translations.en.releaseSize) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.release));
    expect(window.getComputedStyle(dotBefore(translations.en.storageTrendAnomalyPoint) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.anomaly));
    expect(window.getComputedStyle(dotBefore(translations.en.storageFiles) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.files));
    expect(window.getComputedStyle(dotBefore(translations.en.storageSyncItemsCount) as HTMLElement).backgroundColor)
      .toBe(computedColorOf(series.syncItems));

    // An anomaly keeps the warning colour (R19); without a highlighted date it gets no ring.
    const anomalyDot = renderSizeDot('2026-12-09', true);
    expect(anomalyDot).toContain(`fill="${testTheme.palette.warning.main}"`);
    expect(anomalyDot).not.toContain('r="8"');
    expect(renderSizeDot('2026-12-13', false)).toBe('');

    // The hint highlights the anomaly day: its dot gains the translucent ring.
    fireEvent.click(screen.getByText(growthHint));
    expect(renderSizeDot('2026-12-09', true)).toContain('r="8"');
    // A highlighted day that is no anomaly is drawn in the colour of the whole, ringed in the warning colour.
    const highlighted = renderSizeDot('2026-12-09', false);
    expect(highlighted).toContain(`fill="${series.total}"`);
    expect(highlighted).toContain(`stroke="${testTheme.palette.warning.main}"`);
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
    const dailySection = screen.getByTestId('trend-daily-section');

    const follows = (a: Element, b: Element) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(follows(rangeLabel, summary)).toBe(true);
    expect(follows(summary, sizeCard)).toBe(true);
    expect(follows(sizeCard, countCard)).toBe(true);
    expect(follows(countCard, dailySection)).toBe(true);
    expect(sizeCard.parentElement).toBe(countCard.parentElement);

    // Expanded, the table keeps its height cap and the sticky header.
    fireEvent.click(within(dailySection).getByRole('button', { name: translations.en.expand }));
    const dailyTable = within(dailySection).getByTestId('trend-daily-table');
    const tableStyles = window.getComputedStyle(dailyTable);
    expect(tableStyles.maxHeight).toBe('320px');
    expect(tableStyles.overflowY).toBe('auto');
    const headerCells = within(dailyTable).getAllByTestId('trend-daily-header');
    expect(headerCells).toHaveLength(4);
    for (const cell of headerCells) {
      expect(window.getComputedStyle(cell).position).toBe('sticky');
    }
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
