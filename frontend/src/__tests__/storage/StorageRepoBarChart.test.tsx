import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import {
  StorageRepoBarChart,
  rankRepos,
  toRepoBarRows,
  TOP_REPO_BARS,
} from '../../components/storage/StorageRepoBarChart';
import type { StorageTopRepoItem } from '../../domain';

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

// Twelve repositories in no particular order; sizes are multiples of 50 MB.
function repo(index: number, sizeMb: number, platform = 'github', dockId = 'dock-1'): StorageTopRepoItem {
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

function renderChart(props: Partial<Parameters<typeof StorageRepoBarChart>[0]> = {}) {
  return renderWithTheme(<StorageRepoBarChart t={t} repos={repos} status="ready" {...props} />);
}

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
});

describe('StorageRepoBarChart', () => {
  it('renders the tour anchor exactly once in every state', () => {
    const states: Array<Partial<Parameters<typeof StorageRepoBarChart>[0]>> = [
      { status: 'loading' },
      { status: 'error' },
      { repos: [] },
      {},
      { drill: { dockName: 'RepoHarbor', repos: [], status: 'ready', onBack: vi.fn() } },
    ];
    for (const state of states) {
      const utils = renderChart(state);
      expect(document.querySelectorAll('[data-tour="storage-stats-top-repos"]'), JSON.stringify(state)).toHaveLength(1);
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
