import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Button } from '@mui/material';
import { renderWithTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { partitionByMetric } from '../../utils/storageMetrics';
import {
  StorageRepoBarChart,
  rankRepos,
  toRepoBarRows,
  TOP_REPO_BARS,
} from '../../components/storage/StorageRepoBarChart';
import type { RepoGrowth, RepoGrowthWindow, StorageAnalysisDockRepoItem, StorageTopRepoItem } from '../../domain';

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

// Twelve repositories in no particular order; sizes are multiples of 50 MB.
// `growth` is left out unless given, like the rows of a backend without the
// growth feature.
function repo(
  index: number,
  sizeMb: number,
  platform = 'github',
  dockId = 'dock-1',
  growth?: RepoGrowth,
): StorageTopRepoItem {
  return {
    repo_id: `r${index}`,
    repo_name: `widget-${index}`,
    repo_owner: `owner-${index}`,
    dock_id: dockId,
    dock_name: dockId === 'dock-1' ? 'RepoHarbor' : 'Alpha',
    platform,
    storage_size: sizeMb * MB,
    sync_items_count: 1,
    source_count: 1,
    release_count: 0,
    ...(growth === undefined ? {} : { growth }),
  };
}
const repos: StorageTopRepoItem[] = [
  repo(3, 150),
  repo(1, 500),
  repo(5, 50, 'gitlab'),
  repo(2, 400, 'gitlab'),
  repo(4, 100),
  repo(6, 450),
  repo(7, 200, 'gitlab'),
  repo(8, 300),
  repo(9, 250, 'gitea', 'dock-2'),
  repo(10, 350),
  repo(11, 75),
  repo(12, 25, 'gitlab'),
];
const totalMb = 2850;

const DATA_DATE = '2026-12-16';
const NO_DATA: RepoGrowth = { '7d': null, '30d': null };

// A growth window ending on DATA_DATE; 7 calendar days unless stated.
function win(deltaMb: number, ratePct: number | null, calendarDays = 7): RepoGrowthWindow {
  return {
    delta: deltaMb * MB,
    rate_pct: ratePct,
    from_date: '2026-12-10',
    to_date: DATA_DATE,
    calendar_days: calendarDays,
  };
}

// Growth of the dataset above (r12 keeps no growth field at all):
// 7-day ranking  r8 +300 (3-day window, no baseline), r1 +70, r6 +70 (8 days,
//                over a weekend), r4 0, r2 -10; every other row has no data.
// 30-day ranking r8 +300 (still a 3-day window), r2 +50, r1 -20; every other
//                row has no data.
const GROWTH: Record<string, RepoGrowth> = {
  r8: { '7d': win(300, null, 3), '30d': win(300, null, 3) },
  r1: { '7d': win(70, 16.28), '30d': win(-20, -4.2, 30) },
  r6: { '7d': win(70, 18.42, 8), '30d': null },
  r4: { '7d': win(0, 0), '30d': null },
  r2: { '7d': win(-10, -9.09), '30d': win(50, 12.5, 30) },
};
const growthRepos: StorageTopRepoItem[] = repos.map((item) =>
  item.repo_id === 'r12' ? item : { ...item, growth: GROWTH[item.repo_id] ?? NO_DATA },
);
// Every row answers "no data" for both windows (one snapshot day so far).
const noDataRepos: StorageTopRepoItem[] = repos.map((item) => ({ ...item, growth: NO_DATA }));

const WEEK_RANKED = ['owner-8/widget-8', 'owner-1/widget-1', 'owner-6/widget-6', 'owner-4/widget-4', 'owner-2/widget-2'];
// Rows without data follow in total-size order.
const WEEK_INSUFFICIENT = [
  'owner-10/widget-10',
  'owner-9/widget-9',
  'owner-7/widget-7',
  'owner-3/widget-3',
  'owner-11/widget-11',
  'owner-5/widget-5',
  'owner-12/widget-12',
];
const MONTH_RANKED = ['owner-8/widget-8', 'owner-2/widget-2', 'owner-1/widget-1'];

function renderChart(props: Partial<Parameters<typeof StorageRepoBarChart>[0]> = {}) {
  return renderWithTheme(<StorageRepoBarChart t={t} repos={repos} status="ready" {...props} />);
}

const barRows = (): HTMLElement[] => within(screen.getByTestId('repo-bar-list')).getAllByTestId('repo-bar-row');
const rowNames = (rows: HTMLElement[]): string[] => rows.map((row) => within(row).getByText(/^owner-\d+\/widget-\d+/).textContent);
const metricButton = (name: string): HTMLElement => screen.getByRole('button', { name });
const growthSummary = (size: string, count: string, date: string): string =>
  translations.en.storageRankingGrowthSummary
    .replace('{size}', size)
    .replace('{count}', count)
    .replace('{date}', date);
const widthOf = (row: HTMLElement): string => window.getComputedStyle(within(row).getByTestId('repo-bar')).width;
// Bar width in percent (jsdom rounds the computed width to four decimals).
const pctOf = (row: HTMLElement): number => parseFloat(widthOf(row));
const cellTexts = (row: HTMLElement): string[] => within(row).getAllByRole('cell').map((cell) => cell.textContent);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('rankRepos / toRepoBarRows', () => {
  it('ranks by size, largest first, and measures the bar against the largest repository', () => {
    const ranked = rankRepos(repos);
    expect(ranked.slice(0, 3).map((item) => item.repo_id)).toEqual(['r1', 'r6', 'r2']);
    const rows = toRepoBarRows(ranked, repos);
    expect(rows[0]).toMatchObject({ rank: 1, name: 'owner-1/widget-1', size: '500.0 MB', share: '18%', barPct: 100 });
    expect(rows[1].barPct).toBe(90);
    expect(rows[rows.length - 1]).toMatchObject({ rank: 12, size: '25.0 MB', share: '1%' });
    // A filtered subset keeps the global ranks and shares.
    const gitlabOnly = toRepoBarRows(ranked.filter((item) => item.platform === 'gitlab'), repos);
    expect(gitlabOnly.map((row) => row.rank)).toEqual([3, 7, 11, 12]);
  });

  it('derives growth rows: ranks, bars, signed numbers and the window note', () => {
    const ordered = [...WEEK_RANKED, ...WEEK_INSUFFICIENT].map(
      (name) => growthRepos.find((item) => `${item.repo_owner}/${item.repo_name}` === name)!,
    );
    const rows = toRepoBarRows(ordered, growthRepos, '7d');
    expect(rows[0]).toMatchObject({ rank: 1, size: '300.0 MB', delta: '+300.0 MB', rate: null, partialDays: 3, direction: 'grow', barPct: 100 });
    // Equal increments keep the total-size order (r1 before r6) and share the same bar length.
    expect(rows[1]).toMatchObject({ rank: 2, delta: '+70.0 MB', rate: '+16.3%', partialDays: null, direction: 'grow', barPct: (70 / 300) * 100 });
    expect(rows[2]).toMatchObject({ rank: 3, rate: '+18.4%', partialDays: null });
    expect(rows[3]).toMatchObject({ rank: 4, delta: '+0 B', rate: '+0.0%', direction: null, barPct: 0 });
    expect(rows[4]).toMatchObject({ rank: 5, delta: '-10.0 MB', rate: '-9.1%', direction: 'shrink', barPct: (10 / 300) * 100 });
    // Rows without data have no rank, no bar and no numbers.
    expect(rows[5]).toMatchObject({ rank: null, delta: null, rate: null, partialDays: null, direction: null, barPct: 0 });
    const month = partitionByMetric(growthRepos, '30d');
    expect(toRepoBarRows([...month.ranked, ...month.insufficient], growthRepos, '30d').slice(0, 3).map((row) => row.delta)).toEqual(['+300.0 MB', '+50.0 MB', '-20.0 MB']);
    // A filtered subset keeps the global growth ranks and bar lengths.
    const gitlabOnly = toRepoBarRows(ordered.filter((item) => item.platform === 'gitlab'), growthRepos, '7d');
    expect(gitlabOnly.map((row) => row.rank)).toEqual([5, null, null, null]);
  });
});

describe('StorageRepoBarChart', () => {
  it('renders the tour anchor exactly once in every state and under every metric', async () => {
    const user = userEvent.setup();
    const states: Array<Partial<Parameters<typeof StorageRepoBarChart>[0]>> = [
      { status: 'loading' },
      { status: 'error' },
      { repos: [] },
      {},
      { repos: growthRepos },
      { repos: growthRepos, platform: 'gitea' },
      { repos: growthRepos, drill: { dockName: 'RepoHarbor', repos: [], status: 'loading', onBack: vi.fn() } },
      { repos: growthRepos, drill: { dockName: 'RepoHarbor', repos: [], status: 'error', onBack: vi.fn() } },
      { repos: growthRepos, drill: { dockName: 'RepoHarbor', repos: [], status: 'ready', onBack: vi.fn() } },
    ];
    const anchors = () => document.querySelectorAll('[data-tour="storage-stats-top-repos"]');
    for (const state of states) {
      const utils = renderChart(state);
      expect(anchors(), JSON.stringify(state)).toHaveLength(1);
      // The metric toggle stays available in every state, and switching never
      // duplicates or drops the anchor (GR-33).
      for (const label of [translations.en.storageRankingMetric7d, translations.en.storageRankingMetric30d, translations.en.storageRankingMetricTotal]) {
        await user.click(screen.getByRole('button', { name: label }));
        expect(anchors(), `${JSON.stringify(state)} / ${label}`).toHaveLength(1);
      }
      utils.unmount();
    }
  });

  it('shows the ten largest repositories as bars with name, size and share', () => {
    renderChart({ onRepoClick: vi.fn() });
    const list = screen.getByTestId('repo-bar-list');
    expect(within(list).getAllByTestId('repo-bar-row')).toHaveLength(TOP_REPO_BARS);
    const first = within(list).getAllByTestId('repo-bar-row')[0];
    expect(first).toHaveAccessibleName('owner-1/widget-1 500.0 MB');
    expect(within(first).getByText('1')).toBeTruthy();
    expect(within(first).getByText('500.0 MB')).toBeTruthy();
    expect(within(first).getByText('18%')).toBeTruthy();
    const bars = within(list).getAllByTestId('repo-bar');
    expect(window.getComputedStyle(bars[0]).width).toBe('100%');
    expect(window.getComputedStyle(bars[1]).width).toBe('90%');
    // The eleventh repository (50 MB) only appears through "View All".
    expect(screen.queryByText('owner-5/widget-5')).toBeNull();
    expect(screen.getByText('owner-11/widget-11')).toBeTruthy();
    expect(screen.getByText(translations.en.storageRankingTotalSummary.replace('{size}', formatSize(totalMb * MB)).replace('{count}', '12'))).toBeTruthy();
  });

  it('calls onRepoClick with the repository id when a bar row is clicked', async () => {
    const onRepoClick = vi.fn();
    const user = userEvent.setup();
    const first = renderChart({ onRepoClick });
    await user.click(screen.getByRole('button', { name: /owner-6\/widget-6/ }));
    expect(onRepoClick).toHaveBeenCalledWith('r6');
    first.unmount();
    // Rows are plain (not clickable) without the handler.
    const clickable = renderChart({ onRepoClick: vi.fn() });
    expect(clickable.getAllByRole('button', { name: /widget/ }).length).toBeGreaterThan(0);
    clickable.unmount();
    const plain = renderChart();
    expect(plain.queryByRole('button', { name: /widget/ })).toBeNull();
  });

  it('switches to the compact table of the whole ranking through View All and back', async () => {
    const onRepoClick = vi.fn();
    const user = userEvent.setup();
    renderChart({ onRepoClick });
    const toggle = screen.getByRole('button', { name: translations.en.storageViewAll });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await user.click(toggle);
    const table = screen.getByTestId('repo-table');
    expect(within(table).getAllByRole('row')).toHaveLength(13);
    expect(within(table).getByText('owner-12/widget-12')).toBeTruthy();
    expect(within(table).getByText(translations.en.storageRepoName)).toBeTruthy();
    expect(within(table).getByText(translations.en.storageTotalSize)).toBeTruthy();
    expect(within(table).getByText(translations.en.storageRepoShare)).toBeTruthy();
    expect(screen.queryByTestId('repo-bar-list')).toBeNull();
    fireEvent.click(within(table).getByText('owner-12/widget-12'));
    expect(onRepoClick).toHaveBeenCalledWith('r12');
    const collapse = screen.getByRole('button', { name: translations.en.storageCollapseAll });
    expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapse);
    expect(screen.getByTestId('repo-bar-list')).toBeTruthy();
  });

  it('hides the View All switch when the ranking fits on one screen', () => {
    renderChart({ repos: repos.slice(0, 3) });
    expect(screen.queryByRole('button', { name: translations.en.storageViewAll })).toBeNull();
    expect(within(screen.getByTestId('repo-bar-list')).getAllByTestId('repo-bar-row')).toHaveLength(3);
  });

  it('keeps the global ranks and shares under a platform filter and offers a clear entry', () => {
    const onPlatformChange = vi.fn();
    renderChart({ platform: 'gitlab', onPlatformChange });
    const rows = within(screen.getByTestId('repo-bar-list')).getAllByTestId('repo-bar-row');
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText('3')).toBeTruthy();
    expect(screen.getByText(translations.en.storageRankingFilteredByPlatform.replace('{platform}', 'GitLab'))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: translations.en.storageClearFilter }));
    expect(onPlatformChange).toHaveBeenCalledWith(null);
    // The summary still counts every repository of the dataset.
    expect(screen.getByText(translations.en.storageRankingTotalSummary.replace('{size}', formatSize(totalMb * MB)).replace('{count}', '12'))).toBeTruthy();
  });

  it('renders the loading, error and empty states without the no-data hint on a failed load', () => {
    const loading = renderChart({ status: 'loading' });
    expect(loading.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    loading.unmount();

    const onRetry = vi.fn();
    const failed = renderChart({ status: 'error', onRetry });
    expect(failed.getByText(translations.en.storageTopReposLoadError)).toBeTruthy();
    fireEvent.click(failed.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(failed.queryByText(translations.en.storageNoTopRepos)).toBeNull();
    failed.unmount();

    const empty = renderChart({ repos: [] });
    expect(empty.getByText(translations.en.storageNoTopRepos)).toBeTruthy();
    expect(empty.getByText(translations.en.storageNoTopReposHint)).toBeTruthy();
    empty.unmount();

    // A platform filter that hides every row keeps the hint and the clear entry, not the explanation.
    const hidden = renderChart({ platform: 'bitbucket', onPlatformChange: vi.fn() });
    expect(hidden.getByText(translations.en.storageNoTopRepos)).toBeTruthy();
    expect(hidden.queryByText(translations.en.storageNoTopReposHint)).toBeNull();
  });

  it('hosts the dock drill-down panel in place of the ranking', async () => {
    const onBack = vi.fn();
    const onRetry = vi.fn();
    const onRepoClick = vi.fn();
    const user = userEvent.setup();
    const utils = renderChart({ onRepoClick, drill: { dockName: 'RepoHarbor', repos: [], status: 'loading', onBack } });
    expect(utils.getByText(translations.en.storageLoadingDockRepos)).toBeTruthy();
    utils.unmount();

    const failed = renderChart({ drill: { dockName: 'RepoHarbor', repos: [], status: 'error', onBack, onRetry } });
    expect(failed.getByText(translations.en.storageOperationFailed)).toBeTruthy();
    fireEvent.click(failed.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();

    const empty = renderChart({ drill: { dockName: 'RepoHarbor', repos: [], status: 'ready', onBack } });
    expect(empty.getByText(translations.en.storageNoSyncItems)).toBeTruthy();
    expect(empty.getByText(translations.en.storageNoSyncItemsHint)).toBeTruthy();
    expect(empty.queryByTestId('repo-bar-list')).toBeNull();
    empty.unmount();

    const filled = renderChart({
      onRepoClick,
      drill: {
        dockName: 'RepoHarbor',
        status: 'ready',
        onBack,
        repos: [
          { dock_id: 'dock-1', dock_name: 'RepoHarbor', repo_id: 'r1', repo_owner: 'octocat', repo_name: 'hello-world', total_size: 1024, source_size: 512, release_size: 512 },
          { dock_id: 'dock-1', dock_name: 'RepoHarbor', repo_id: 'r2', repo_owner: 'acme', repo_name: 'big', total_size: 4096, source_size: 2048, release_size: 2048 },
        ],
      },
    });
    const table = filled.getByTestId('dock-repo-table');
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]).getByText('acme/big')).toBeTruthy();
    expect(within(rows[1]).getByText(formatSize(4096))).toBeTruthy();
    await user.click(within(table).getByText('octocat/hello-world'));
    expect(onRepoClick).toHaveBeenCalledWith('r1');
    await user.click(filled.getByRole('button', { name: translations.en.storageBackToOverview }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});

describe('StorageRepoBarChart ranking metrics', () => {
  it('GR-22 defaults to the total size metric and shows the size ranking unchanged', () => {
    renderChart({ repos: growthRepos });
    const group = screen.getByRole('group', { name: translations.en.storageRankingMetricLabel });
    expect(within(group).getByRole('button', { name: 'Total size' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(group).getByRole('button', { name: '7-day growth' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(group).getByRole('button', { name: '30-day growth' })).toHaveAttribute('aria-pressed', 'false');
    const rows = barRows();
    expect(rowNames(rows).slice(0, 3)).toEqual(['owner-1/widget-1', 'owner-6/widget-6', 'owner-2/widget-2']);
    expect(within(rows[0]).getByText('500.0 MB')).toBeTruthy();
    expect(within(rows[0]).getByText('18%')).toBeTruthy();
    expect(within(rows[0]).queryByText('Not enough data')).toBeNull();
    expect(widthOf(rows[1])).toBe('90%');
    expect(screen.getByText(translations.en.storageRankingTotalSummary.replace('{size}', formatSize(totalMb * MB)).replace('{count}', '12'))).toBeTruthy();
    expect(screen.queryByText(translations.en.storageRankingGrowthInsufficientHint)).toBeNull();
  });

  it('places the metric toggle before View All and the page action in the header', () => {
    renderChart({ titleAction: <Button size="small">Legend</Button> });
    const actions = screen.getByRole('group', { name: translations.en.storageRankingMetricLabel }).parentElement!;
    expect(within(actions).getAllByRole('button').map((button) => button.textContent)).toEqual([
      'Total size',
      '7-day growth',
      '30-day growth',
      translations.en.storageViewAll,
      'Legend',
    ]);
  });

  it('GR-23 switches to the 7-day and 30-day growth rankings with signed numbers and the growth summary', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos });
    await user.click(metricButton('7-day growth'));
    expect(metricButton('7-day growth')).toHaveAttribute('aria-pressed', 'true');
    expect(metricButton('Total size')).toHaveAttribute('aria-pressed', 'false');
    const rows = barRows();
    // Rows with data come first, ordered by increment; equal increments keep the
    // total-size order; rows without data follow in total-size order.
    expect(rowNames(rows)).toEqual([...WEEK_RANKED, ...WEEK_INSUFFICIENT].slice(0, TOP_REPO_BARS));
    expect(within(rows[0]).getByText('+300.0 MB')).toBeTruthy();
    expect(within(rows[1]).getByText('+70.0 MB')).toBeTruthy();
    expect(within(rows[1]).getByText('+16.3%')).toBeTruthy();
    expect(within(rows[2]).getByText('+18.4%')).toBeTruthy();
    expect(within(rows[4]).getByText('-10.0 MB')).toBeTruthy();
    // A row that appeared inside the window has no baseline, so its rate is a dash.
    expect(within(rows[0]).getByText('—')).toBeTruthy();
    // Ranks follow the increment order.
    expect(within(rows[0]).getByText('1')).toBeTruthy();
    expect(within(rows[4]).getByText('5')).toBeTruthy();
    // Bars are measured against the largest absolute increment (300 MB).
    expect(pctOf(rows[0])).toBe(100);
    expect(pctOf(rows[1])).toBeCloseTo((70 / 300) * 100, 3);
    expect(pctOf(rows[4])).toBeCloseTo((10 / 300) * 100, 3);
    expect(screen.getByText(growthSummary('+430.0 MB', '5', DATA_DATE))).toBeTruthy();
    expect(screen.queryByText(translations.en.storageRankingGrowthInsufficientHint)).toBeNull();

    // The 30-day window ranks by its own increments.
    await user.click(metricButton('30-day growth'));
    expect(metricButton('30-day growth')).toHaveAttribute('aria-pressed', 'true');
    expect(metricButton('7-day growth')).toHaveAttribute('aria-pressed', 'false');
    const month = barRows();
    expect(rowNames(month).slice(0, MONTH_RANKED.length)).toEqual(MONTH_RANKED);
    expect(within(month[2]).getByText('-20.0 MB')).toBeTruthy();
    expect(within(month[1]).getByText('+50.0 MB')).toBeTruthy();
    expect(screen.getByText(growthSummary('+330.0 MB', '3', DATA_DATE))).toBeTruthy();
  });

  it('GR-24 marks a shrunken row with a negative increment and a hatched bar of the same colour', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos });
    await user.click(metricButton('7-day growth'));
    const rows = barRows();
    const grow = rows[0];
    const shrink = rows[4];
    expect(shrink).toHaveAttribute('data-direction', 'shrink');
    expect(within(shrink).getByText('-10.0 MB')).toBeTruthy();
    expect(within(shrink).getByText('-9.1%')).toBeTruthy();
    expect(grow).toHaveAttribute('data-direction', 'grow');
    const hatched = window.getComputedStyle(within(shrink).getByTestId('repo-bar'));
    const solid = window.getComputedStyle(within(grow).getByTestId('repo-bar'));
    expect(hatched.backgroundImage).toContain('repeating-linear-gradient');
    expect(solid.backgroundImage).toBe('none');
    // No red or green for the direction: the hatching is drawn in the very
    // colour the solid bar is painted with.
    expect(hatched.color).toBe(solid.backgroundColor);
    // A zero increment has no direction and no bar.
    const flat = rows[3];
    expect(flat).not.toHaveAttribute('data-direction');
    expect(within(flat).queryByTestId('repo-bar')).toBeNull();
    expect(within(flat).getByText('+0 B')).toBeTruthy();
    expect(within(flat).getByText('+0.0%')).toBeTruthy();
  });

  it('GR-25 explains the missing snapshots and lists every row as not enough data when nothing has data', async () => {
    const onRepoClick = vi.fn();
    const user = userEvent.setup();
    renderChart({ repos: noDataRepos, onRepoClick });
    expect(screen.queryByText(translations.en.storageRankingGrowthInsufficientHint)).toBeNull();
    await user.click(metricButton('7-day growth'));
    expect(screen.getByText(translations.en.storageRankingGrowthInsufficientHint)).toBeTruthy();
    const rows = barRows();
    // Every row is still listed, in total-size order, without a rank or a bar.
    expect(rowNames(rows)).toEqual(['owner-1/widget-1', 'owner-6/widget-6', 'owner-2/widget-2', 'owner-10/widget-10', 'owner-8/widget-8', 'owner-9/widget-9', 'owner-7/widget-7', 'owner-3/widget-3', 'owner-4/widget-4', 'owner-11/widget-11']);
    for (const row of rows) {
      expect(within(row).getByText('Not enough data')).toBeTruthy();
      expect(within(row).getAllByText('—')).toHaveLength(2);
      expect(within(row).queryByTestId('repo-bar')).toBeNull();
      expect(row).not.toHaveAttribute('data-direction');
    }
    // The rows still open their sync-item page.
    await user.click(rows[0]);
    expect(onRepoClick).toHaveBeenCalledWith('r1');
    expect(screen.getByText(growthSummary('+0 B', '0', '—'))).toBeTruthy();
  });

  it('GR-26 keeps rows without data after the ranked rows and shows them in lighter text', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos });
    await user.click(metricButton('7-day growth'));
    expect(screen.queryByText(translations.en.storageRankingGrowthInsufficientHint)).toBeNull();
    const rows = barRows();
    expect(rowNames(rows)).toEqual([...WEEK_RANKED, ...WEEK_INSUFFICIENT].slice(0, TOP_REPO_BARS));
    for (const row of rows.slice(WEEK_RANKED.length)) {
      expect(within(row).getByText('Not enough data')).toBeTruthy();
      expect(within(row).getAllByText('—')).toHaveLength(2);
      expect(within(row).queryByTestId('repo-bar')).toBeNull();
    }
    // "Not enough data" is lighter than the increment of a ranked row.
    const rankedColor = window.getComputedStyle(within(rows[0]).getByText('+300.0 MB')).color;
    const insufficientColor = window.getComputedStyle(within(rows[5]).getByText('Not enough data')).color;
    expect(insufficientColor).not.toBe(rankedColor);
    // The summary only counts the rows with data.
    expect(screen.getByText(growthSummary('+430.0 MB', '5', DATA_DATE))).toBeTruthy();

    // The View All table follows the same order and marks the same rows.
    await user.click(screen.getByRole('button', { name: translations.en.storageViewAll }));
    const table = screen.getByTestId('repo-table');
    expect(within(table).getAllByRole('row').slice(1).map((row) => cellTexts(row)[0])).toEqual([...WEEK_RANKED, ...WEEK_INSUFFICIENT]);
    expect(within(table).getAllByText('Not enough data')).toHaveLength(WEEK_INSUFFICIENT.length);
  });

  it('GR-26 shows the visible rows as not enough data, without the explanation, when a platform filter hides every ranked row', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos, platform: 'gitea' });
    await user.click(metricButton('7-day growth'));
    const rows = barRows();
    expect(rowNames(rows)).toEqual(['owner-9/widget-9']);
    expect(within(rows[0]).getByText('Not enough data')).toBeTruthy();
    expect(screen.queryByText(translations.en.storageRankingGrowthInsufficientHint)).toBeNull();
  });

  it('GR-27 notes the day count behind the increment when the window is shorter than the metric', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos });
    await user.click(metricButton('7-day growth'));
    const rows = barRows();
    // Three days of snapshots: the increment carries the note.
    expect(within(rows[0]).getByText('(3 day(s))')).toBeTruthy();
    // A complete window (7 days) and one stretched over a weekend (8 days) carry none.
    expect(within(rows[1]).queryByText(/day\(s\)/)).toBeNull();
    expect(within(rows[2]).queryByText(/day\(s\)/)).toBeNull();
    // The table cell behind the increment carries the note as well.
    await user.click(screen.getByRole('button', { name: translations.en.storageViewAll }));
    expect(within(screen.getByTestId('repo-table')).getByText('(3 day(s))')).toBeTruthy();
  });

  it('GR-28 keeps the global ranks, bar lengths and summary under a platform filter in growth mode', async () => {
    const onPlatformChange = vi.fn();
    const user = userEvent.setup();
    const utils = renderChart({ repos: growthRepos, platform: 'gitlab', onPlatformChange });
    await user.click(metricButton('7-day growth'));
    const rows = barRows();
    expect(rowNames(rows)).toEqual(['owner-2/widget-2', 'owner-7/widget-7', 'owner-5/widget-5', 'owner-12/widget-12']);
    // The visible row keeps the rank and bar length it has in the unfiltered ranking.
    expect(within(rows[0]).getByText('5')).toBeTruthy();
    expect(pctOf(rows[0])).toBeCloseTo((10 / 300) * 100, 3);
    expect(screen.getByText(translations.en.storageRankingFilteredByPlatform.replace('{platform}', 'GitLab'))).toBeTruthy();
    // The summary is computed over the whole dataset, not the visible rows.
    expect(screen.getByText(growthSummary('+430.0 MB', '5', DATA_DATE))).toBeTruthy();
    // Clearing the filter is delegated to the page; the full ranking returns.
    await user.click(screen.getByRole('button', { name: translations.en.storageClearFilter }));
    expect(onPlatformChange).toHaveBeenCalledWith(null);
    utils.rerender(<StorageRepoBarChart t={t} repos={growthRepos} status="ready" platform={null} />);
    expect(rowNames(barRows())).toEqual([...WEEK_RANKED, ...WEEK_INSUFFICIENT].slice(0, TOP_REPO_BARS));
    expect(pctOf(barRows()[4])).toBeCloseTo((10 / 300) * 100, 3);
  });

  it('GR-29 lists repository, increment, growth rate and total size in the View All table of a growth metric', async () => {
    const user = userEvent.setup();
    renderChart({ repos: growthRepos });
    await user.click(metricButton('7-day growth'));
    await user.click(screen.getByRole('button', { name: translations.en.storageViewAll }));
    const table = screen.getByTestId('repo-table');
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      translations.en.storageRepoName,
      translations.en.storageRankingDelta,
      translations.en.storageRankingGrowthRate,
      translations.en.storageTotalSize,
    ]);
    const body = within(table).getAllByRole('row').slice(1);
    expect(body).toHaveLength(12);
    expect(cellTexts(body[0])).toEqual(['owner-8/widget-8', '+300.0 MB (3 day(s))', '—', '300.0 MB']);
    expect(cellTexts(body[4])).toEqual(['owner-2/widget-2', '-10.0 MB', '-9.1%', '400.0 MB']);
    expect(cellTexts(body[5])).toEqual(['owner-10/widget-10', 'Not enough data', '—', '350.0 MB']);
    // Back to the total size metric the columns are the original ones.
    await user.click(metricButton('Total size'));
    expect(within(screen.getByTestId('repo-table')).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      translations.en.storageRepoName,
      translations.en.storageTotalSize,
      translations.en.storageRepoShare,
    ]);
    expect(within(screen.getByTestId('repo-table')).queryByText('Not enough data')).toBeNull();
  });

  it('GR-30 adds the increment column to the drill-down table and keeps the metric after Back', async () => {
    const onBack = vi.fn();
    const onRepoClick = vi.fn();
    const user = userEvent.setup();
    const dockRepo = (repoId: string, owner: string, name: string, sizeMb: number): StorageAnalysisDockRepoItem => ({
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      repo_id: repoId,
      repo_owner: owner,
      repo_name: name,
      total_size: sizeMb * MB,
      source_size: sizeMb * MB,
      release_size: 0,
    });
    // "ghost" belongs to the dock but is absent from the ranking response.
    const drillRepos = [
      dockRepo('r1', 'owner-1', 'widget-1', 500),
      dockRepo('ghost', 'ghost', 'ghost', 999),
      dockRepo('r4', 'owner-4', 'widget-4', 100),
      dockRepo('r8', 'owner-8', 'widget-8', 300),
      dockRepo('r2', 'owner-2', 'widget-2', 400),
    ];
    const drill = { dockName: 'RepoHarbor', repos: drillRepos, status: 'ready' as const, onBack };
    const utils = renderChart({ repos: growthRepos, onRepoClick, drill });
    // The toggle stays in the header of the drill-down panel.
    expect(screen.getByRole('group', { name: translations.en.storageRankingMetricLabel })).toBeTruthy();
    await user.click(metricButton('30-day growth'));
    const table = screen.getByTestId('dock-repo-table');
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      translations.en.storageRepoName,
      translations.en.storageRankingDelta,
      translations.en.storageTotalSize,
    ]);
    // Rows with an increment come first (largest first); rows without data
    // follow in total-size order and show "not enough data".
    const body = within(table).getAllByRole('row').slice(1);
    expect(body.map((row) => cellTexts(row)[0])).toEqual([
      'owner-8/widget-8',
      'owner-2/widget-2',
      'owner-1/widget-1',
      'ghost/ghost',
      'owner-4/widget-4',
    ]);
    // The increments come from the ranking response of the same repository x dock pair.
    expect(body.map((row) => cellTexts(row)[1])).toEqual([
      '+300.0 MB (3 day(s))',
      '+50.0 MB',
      '-20.0 MB',
      'Not enough data',
      'Not enough data',
    ]);
    expect(body.map((row) => cellTexts(row)[2])).toEqual(['300.0 MB', '400.0 MB', '500.0 MB', '999.0 MB', '100.0 MB']);
    await user.click(within(table).getByText('owner-2/widget-2'));
    expect(onRepoClick).toHaveBeenCalledWith('r2');

    // Back: the page swaps the drill-down for the ranking; the metric survives.
    await user.click(screen.getByRole('button', { name: translations.en.storageBackToOverview }));
    expect(onBack).toHaveBeenCalledTimes(1);
    utils.rerender(<StorageRepoBarChart t={t} repos={growthRepos} status="ready" />);
    expect(metricButton('30-day growth')).toHaveAttribute('aria-pressed', 'true');
    expect(rowNames(barRows()).slice(0, MONTH_RANKED.length)).toEqual(MONTH_RANKED);

    // Under the total size metric the drill-down table keeps its two columns.
    await user.click(metricButton('Total size'));
    utils.rerender(<StorageRepoBarChart t={t} repos={growthRepos} status="ready" drill={drill} />);
    const totalTable = screen.getByTestId('dock-repo-table');
    expect(within(totalTable).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      translations.en.storageRepoName,
      translations.en.storageTotalSize,
    ]);
    expect(within(totalTable).getAllByRole('row').slice(1).map((row) => cellTexts(row)[0])).toEqual([
      'ghost/ghost',
      'owner-1/widget-1',
      'owner-2/widget-2',
      'owner-8/widget-8',
      'owner-4/widget-4',
    ]);
  });

  it('GR-32 treats rows without a growth field as not enough data and keeps the total ranking intact', async () => {
    const user = userEvent.setup();
    renderChart({ repos });
    expect(within(screen.getByTestId('repo-bar-list')).getAllByTestId('repo-bar')).toHaveLength(TOP_REPO_BARS);
    await user.click(metricButton('7-day growth'));
    expect(screen.getByText(translations.en.storageRankingGrowthInsufficientHint)).toBeTruthy();
    expect(within(screen.getByTestId('repo-bar-list')).getAllByText('Not enough data')).toHaveLength(TOP_REPO_BARS);
    expect(screen.queryByTestId('repo-bar')).toBeNull();
    await user.click(metricButton('Total size'));
    expect(screen.queryByText('Not enough data')).toBeNull();
    expect(within(screen.getByTestId('repo-bar-list')).getAllByTestId('repo-bar')).toHaveLength(TOP_REPO_BARS);
  });

  it('GR-34 defines the ten ranking copy keys in english and chinese', () => {
    const expected: Array<[keyof typeof translations.en, string, string]> = [
      ['storageRankingMetricLabel', 'Ranking metric', '排行口径'],
      ['storageRankingMetricTotal', 'Total size', '总量'],
      ['storageRankingMetric7d', '7-day growth', '近 7 天增量'],
      ['storageRankingMetric30d', '30-day growth', '近 30 天增量'],
      ['storageRankingDelta', 'Increment', '增量'],
      ['storageRankingGrowthRate', 'Growth rate', '增长率'],
      ['storageRankingPartialWindow', '{days} day(s)', '{days} 天'],
      ['storageRankingGrowthSummary', 'Net {size} · {count} repos with data · through {date}', '合计 {size} · {count} 个仓库有数据 · 数据截至 {date}'],
      [
        'storageRankingGrowthInsufficientHint',
        'Per-repository snapshots are recorded while RepoHarbor is running. Increments appear once two days of snapshots exist.',
        '按仓库的每日快照在 RepoHarbor 运行期间记录，累计 2 天后可显示增量。',
      ],
      [
        'storageLegendGrowthBar',
        "Growth ranking: change of a repository's sync item usage against the snapshot N days ago; hatched bars shrank",
        '增量排行：仓库的同步项占用相对 N 天前快照的变化；斜纹条表示缩小',
      ],
    ];
    for (const [key, english, chinese] of expected) {
      expect(translations.en[key], key).toBe(english);
      expect(translations.zh[key], key).toBe(chinese);
    }
  });
});
