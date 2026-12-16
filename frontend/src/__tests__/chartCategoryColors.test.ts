// Category colours of the storage charts (design 06c, scheme two). The
// colours are keyed by category and role instead of by position in a chart:
// a category keeps its colour when another part is missing (CC-V1), a
// category has the same colour in every chart (CC-V2), the mapping is
// complete and keeps the category colours apart from the semantic colours
// (CC-V3), and every category colour reaches the graphic contrast minimum on
// the card background of its theme (CC-V4). Every check runs in both themes.
import { createElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, renderHook } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme';
import type { ColorMode } from '../theme';
import { useChartTheme } from '../hooks/useChartTheme';
import type { ChartCategoryKey, ChartSeriesKey, ChartTheme } from '../hooks/useChartTheme';
import { computedColorOf } from '../test-style';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { StorageCompositionChart } from '../components/storage/StorageCompositionChart';
import { StorageTrendPanel } from '../components/storage/StorageTrendPanel';
import { StorageTrendSparkline } from '../components/storage/StorageTrendSparkline';
import { rechartsSpy } from './storage/rechartsMock';
import type { StorageOverview, StorageStats, StorageTrendPoint } from '../domain';

vi.mock('recharts', async () => (await import('./storage/rechartsMock')).createRechartsMock());

const mockApi = vi.hoisted(() => ({ getStorageTrend: vi.fn() }));
// The trend panel is rendered with prefetched data and must not call the API.
vi.mock('../api', () => ({ api: mockApi }));

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

const CATEGORY_KEYS: ChartCategoryKey[] = ['source', 'release', 'cache', 'programData', 'otherFiles'];
const ROLE_KEYS: ChartSeriesKey[] = [...CATEGORY_KEYS, 'total', 'files', 'syncItems', 'anomaly'];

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

const trend: StorageTrendPoint[] = ['2026-12-11', '2026-12-12', '2026-12-13'].map((date, index) => ({
  date,
  total_dock_path_size: (900 + index) * MB,
  total_sync_items_size: (600 + index) * MB,
  total_source_size: (450 + index) * MB,
  total_release_size: (150 + index) * MB,
  total_files_count: 10 + index,
  total_sync_items_count: 2,
  growth_rate: null,
  anomaly: false,
  anomaly_type: null,
}));

/**
 * The payload with the cache size left out. The API types declare it as a
 * number, but the donut guards against an unknown value at runtime
 * (`overview?.cache_size ?? stats?.cache_size ?? null`); this builds that
 * payload.
 */
function withoutCacheSize<T extends { cache_size: number }>(payload: T): T {
  return { ...payload, cache_size: null } as unknown as T;
}

type DonutPayloads = Pick<Parameters<typeof StorageCompositionChart>[0], 'stats' | 'overview'>;

interface DonutDataset {
  name: string;
  payloads: DonutPayloads;
  /** Categories drawn as a sector. */
  sectors: ChartCategoryKey[];
  /** Categories listed in the legend (a zero part keeps its row). */
  legend: ChartCategoryKey[];
}

const DONUT_DATASETS: DonutDataset[] = [
  {
    name: 'every part',
    payloads: { stats, overview },
    sectors: CATEGORY_KEYS,
    legend: CATEGORY_KEYS,
  },
  {
    name: 'the cache size is unknown',
    payloads: { stats: withoutCacheSize(stats), overview: withoutCacheSize(overview) },
    sectors: ['source', 'release', 'programData', 'otherFiles'],
    legend: ['source', 'release', 'programData', 'otherFiles'],
  },
  {
    name: 'no overview payload, so the program data is unknown',
    payloads: { stats, overview: null },
    sectors: ['source', 'release', 'cache', 'otherFiles'],
    legend: ['source', 'release', 'cache', 'otherFiles'],
  },
  {
    name: 'the release part is zero',
    payloads: { stats: { ...stats, sync_items_size: { ...stats.sync_items_size, release_size: 0 } }, overview },
    sectors: ['source', 'cache', 'programData', 'otherFiles'],
    legend: CATEGORY_KEYS,
  },
];

const MODES: ColorMode[] = ['light', 'dark'];

function themedWrapper(mode: ColorMode) {
  const theme = createAppTheme(mode, 'base');
  const wrapper = ({ children }: { children: ReactNode }) => createElement(ThemeProvider, { theme }, children);
  return { theme, wrapper };
}

/** Renders a component under the app theme of the given colour mode. */
function renderIn(mode: ColorMode, ui: ReactElement) {
  const { wrapper } = themedWrapper(mode);
  return render(ui, { wrapper });
}

/** The app theme and the chart theme a component sees under the given colour mode. */
function themesIn(mode: ColorMode) {
  const { theme, wrapper } = themedWrapper(mode);
  const { result } = renderHook(() => useChartTheme(), { wrapper });
  return { theme, chartTheme: result.current as ChartTheme };
}

/** Sector colours of the donut drawn last, by category key. */
function donutFills(): Partial<Record<ChartCategoryKey, string>> {
  const calls = rechartsSpy.pieProps.mock.calls;
  const data = (calls[calls.length - 1][0] as { data: Array<{ key: ChartCategoryKey; fill: string }> }).data;
  return Object.fromEntries(data.map((part) => [part.key, part.fill]));
}

/** Computed colours of the donut legend dots, by category key. */
function donutLegendDotColours(): Record<string, string> {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-testid="storage-composition-legend"] > [data-part]'));
  return Object.fromEntries(rows.map((row) => {
    const dot = row.querySelector('span');
    expect(dot, `legend dot of ${row.dataset.part}`).not.toBeNull();
    return [row.dataset.part as string, window.getComputedStyle(dot as HTMLElement).backgroundColor];
  }));
}

/** Stroke colours of every area drawn so far, by data key (the latest draw wins). */
function areaStrokes(): Map<string, string> {
  return new Map(rechartsSpy.areaProps.mock.calls.map((call) => {
    const props = call[0] as { dataKey: string; stroke: string };
    return [props.dataKey, props.stroke];
  }));
}

describe.each(MODES)('chart category colours, %s theme', (mode) => {
  it('keys the donut colours by category, so a missing or zero part does not move the others (CC-V1)', () => {
    const { chartTheme } = themesIn(mode);
    const { series } = chartTheme;
    const expected = Object.fromEntries(CATEGORY_KEYS.map((key) => [key, series[key]])) as Record<ChartCategoryKey, string>;

    const complete = renderIn(mode, createElement(StorageCompositionChart, { t, status: 'ready', ...DONUT_DATASETS[0].payloads }));
    expect(donutFills(), DONUT_DATASETS[0].name).toEqual(expected);
    complete.unmount();

    for (const { name, payloads, sectors, legend } of DONUT_DATASETS.slice(1)) {
      const view = renderIn(mode, createElement(StorageCompositionChart, { t, status: 'ready', ...payloads }));
      // Every drawn sector wears the colour of its own category, the very one
      // it has when every part is present.
      const fills = donutFills();
      expect(Object.keys(fills), name).toEqual(sectors);
      for (const key of sectors) {
        expect(fills[key], `${name}: ${key}`).toBe(expected[key]);
      }
      // The legend dots (zero parts included) keep their category colours too.
      const dots = donutLegendDotColours();
      expect(Object.keys(dots), name).toEqual(legend);
      for (const key of legend) {
        expect(dots[key], `${name}: ${key}`).toBe(computedColorOf(expected[key]));
      }
      view.unmount();
    }
  });

  it('gives a category the same colour in every chart and reserves the primary colour for the whole (CC-V2)', () => {
    const { theme } = themesIn(mode);
    const primary = theme.palette.primary.main;

    const donut = renderIn(mode, createElement(StorageCompositionChart, { t, status: 'ready', stats, overview }));
    const fills = donutFills();
    donut.unmount();

    const panel = renderIn(mode, createElement(StorageTrendPanel, { t, docks: [], initialData: trend }));
    expect(mockApi.getStorageTrend).not.toHaveBeenCalled();
    const strokes = areaStrokes();
    panel.unmount();

    // Size trend: the source and release lines wear the colours of the
    // source and release sectors of the donut.
    expect(strokes.get('total_source_size')).toBe(fills.source);
    expect(strokes.get('total_release_size')).toBe(fills.release);
    // The dock usage is RepoHarbor's data as a whole and takes the primary
    // colour, as does the file count, which covers the same data.
    expect(strokes.get('total_dock_path_size')).toBe(primary);
    expect(strokes.get('total_files_count')).toBe(primary);
    // The sync-item count mixes source and release, so it stays neutral.
    expect(strokes.get('total_sync_items_count')).toBe(theme.palette.text.secondary);
    // No category hides behind the colour of the whole.
    for (const key of CATEGORY_KEYS) {
      expect(fills[key], key).not.toBe(primary);
    }

    // The sparkline shows the same total as the size trend's first line.
    const sparkline = renderIn(mode, createElement(StorageTrendSparkline, { t, trend }));
    const sparklineCalls = rechartsSpy.areaProps.mock.calls;
    const sparklineStroke = (sparklineCalls[sparklineCalls.length - 1][0] as { stroke: string }).stroke;
    expect(sparklineStroke).toBe(primary);
    expect(sparklineStroke).toBe(strokes.get('total_dock_path_size'));
    sparkline.unmount();
  });

  it('has every role of the design and keeps the category colours apart from the semantic colours (CC-V3)', () => {
    const { theme, chartTheme } = themesIn(mode);
    const { series } = chartTheme;
    expect(Object.keys(series).sort()).toEqual([...ROLE_KEYS].sort());

    // The five category colours of scheme two, per theme.
    const designed: Record<ChartCategoryKey, string> = mode === 'dark'
      ? { source: '#0fb89f', release: '#b98a63', cache: '#74c6e7', programData: '#f08db3', otherFiles: '#7d8590' }
      : { source: '#0d9488', release: '#8f5c3a', cache: '#1f7da3', programData: '#d2608c', otherFiles: '#2f2b3b' };
    for (const key of CATEGORY_KEYS) {
      expect(series[key], key).toBe(designed[key]);
    }

    // The roles that keep their meaning across the page read the theme tokens.
    expect(series.total).toBe(theme.palette.primary.main);
    expect(series.files).toBe(theme.palette.primary.main);
    expect(series.syncItems).toBe(theme.palette.text.secondary);
    // The anomaly points stay in the warning colour (R19).
    expect(series.anomaly).toBe(theme.palette.warning.main);

    // Five different colours, none of them a semantic colour.
    const categoryColours = CATEGORY_KEYS.map((key) => series[key]);
    expect(new Set(categoryColours).size).toBe(CATEGORY_KEYS.length);
    for (const semantic of [theme.palette.primary.main, theme.palette.warning.main, theme.palette.error.main]) {
      expect(categoryColours).not.toContain(semantic);
    }
  });

  it('reaches the graphic contrast minimum on the card background (CC-V4)', () => {
    const { theme, chartTheme } = themesIn(mode);
    const paper = theme.palette.background.paper;
    expect(paper).toMatch(/^#[0-9a-f]{6}$/);

    // WCAG 2.x relative luminance and contrast ratio (1.4.11 non-text
    // contrast): at least 3:1 in the light theme, 4.5:1 in the dark one.
    const minimum = mode === 'light' ? 3 : 4.5;
    for (const key of CATEGORY_KEYS) {
      expect(contrastRatio(chartTheme.series[key], paper), key).toBeGreaterThanOrEqual(minimum);
    }
    // The lines of the trend charts reach the 3:1 graphics minimum in both themes.
    for (const key of ['total', 'files', 'syncItems'] as const) {
      expect(contrastRatio(chartTheme.series[key], paper), key).toBeGreaterThanOrEqual(3);
    }
  });
});

/** Channel values of a `#rrggbb` colour, 0..1. */
function hexChannels(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => parseInt(hex.slice(offset, offset + 2), 16) / 255) as [number, number, number];
}

/** WCAG 2.x relative luminance of a `#rrggbb` colour. */
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexChannels(hex);
  const linear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/** WCAG 2.x contrast ratio between two `#rrggbb` colours. */
function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
