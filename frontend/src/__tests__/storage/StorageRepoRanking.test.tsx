// Unit tests for StorageRepoRanking (storage dashboard "Top Repositories"
// block, task T4b).
//
// The component owns its ranking list and per-dock drill-down requests. All
// api calls are mocked; share/total expectations are computed with the real
// utils (formatSize / pctInt / repoShare) instead of hand-copied strings.
// matchMedia is stubbed to `matches: false` so the small-screen layout renders
// (rank / repository / size / share columns plus a per-row expand button).
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StorageRepoRanking } from '../../components/storage/StorageRepoRanking';
import type { StorageRepoRankingProps } from '../../components/storage/StorageRepoRanking';
import type {
  DockStorageStats,
  StorageAnalysisDockRepoItem,
  StorageTopRepoItem,
} from '../../domain';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { renderWithTheme } from '../../test-utils';
import { formatSize } from '../../utils/format';
import { pctInt, repoShare } from '../../utils/storageMetrics';

const mockApi = vi.hoisted(() => ({
  getStorageTopRepos: vi.fn(),
  getStorageAnalysis: vi.fn(),
  getStorageStats: vi.fn(),
}));

vi.mock('../../api', () => ({ api: mockApi }));

const t = (key: TranslationKey) => translations.en[key];

const ZERO_PATH_SIZE = { files_count: 0, total_size: 0 };
const ZERO_SYNC_SIZE = { total: 0, source_size: 0, release_size: 0, source_count: 0, release_count: 0 };

const docks: DockStorageStats[] = [
  {
    dock_id: 'dock-1',
    dock_name: 'RepoHarbor',
    sync_items_count: 3,
    dock_path_size: ZERO_PATH_SIZE,
    sync_items_size: ZERO_SYNC_SIZE,
    last_synced_at: null,
  },
  {
    dock_id: 'dock-2',
    dock_name: 'Archive',
    sync_items_count: 3,
    dock_path_size: ZERO_PATH_SIZE,
    sync_items_size: ZERO_SYNC_SIZE,
    last_synced_at: null,
  },
];

// Ranking rows returned for the "all docks" scope (six repositories, in the
// backend's default order). Platform identifiers arrive from the API in the
// raw lowercase form; the component displays them via platformDisplayName.
const allRepos: StorageTopRepoItem[] = [
  { repo_id: 'repo-morluto-rea', repo_owner: 'morluto', repo_name: 'rea', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github', storage_size: 6_300_000_000, sync_items_count: 2, source_count: 0, release_count: 0 },
  { repo_id: 'repo-rpamis-comet', repo_owner: 'rpamis', repo_name: 'comet', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github', storage_size: 772_300_000, sync_items_count: 1, source_count: 0, release_count: 0 },
  { repo_id: 'repo-acme-widgets', repo_owner: 'acme', repo_name: 'widgets', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'gitlab', storage_size: 213_400_000, sync_items_count: 1, source_count: 0, release_count: 0 },
  { repo_id: 'repo-acme-gadgets', repo_owner: 'acme', repo_name: 'gadgets', dock_id: 'dock-2', dock_name: 'Archive', platform: 'github', storage_size: 150_200_000, sync_items_count: 1, source_count: 0, release_count: 0 },
  { repo_id: 'repo-acme-tools', repo_owner: 'acme', repo_name: 'tools', dock_id: 'dock-2', dock_name: 'Archive', platform: 'gitlab', storage_size: 98_100_000, sync_items_count: 1, source_count: 0, release_count: 0 },
  { repo_id: 'repo-acme-utils', repo_owner: 'acme', repo_name: 'utils', dock_id: 'dock-2', dock_name: 'Archive', platform: 'github', storage_size: 40_000_000, sync_items_count: 1, source_count: 0, release_count: 0 },
];

const dock2Repos = allRepos.filter((repo) => repo.dock_id === 'dock-2');
const allSizes = allRepos.map((repo) => repo.storage_size);
const datasetTotal = allRepos.reduce((sum, repo) => sum + repo.storage_size, 0);
const dock2Total = dock2Repos.reduce((sum, repo) => sum + repo.storage_size, 0);

// Drill-down rows returned for getStorageAnalysis({ group_by: 'dock_repository', dock_id: 'dock-1' }).
const drillRepos: StorageAnalysisDockRepoItem[] = [
  { repo_id: '', dock_id: 'dock-1', dock_name: 'RepoHarbor', repo_owner: 'morluto', repo_name: 'rea', total_size: 6_300_000_000, source_size: 6_300_000_000, release_size: 0 },
  { repo_id: '', dock_id: 'dock-1', dock_name: 'RepoHarbor', repo_owner: 'rpamis', repo_name: 'comet', total_size: 772_300_000, source_size: 772_300_000, release_size: 0 },
];

function renderRanking(props: Partial<StorageRepoRankingProps> = {}) {
  return renderWithTheme(<StorageRepoRanking t={t} docks={docks} {...props} />);
}

beforeEach(() => {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
  mockApi.getStorageTopRepos.mockResolvedValue(allRepos);
  mockApi.getStorageAnalysis.mockResolvedValue(drillRepos);
});

describe('StorageRepoRanking', () => {
  it('renders the top five repos with size and share', async () => {
    renderRanking();

    // The ranking is requested with the explicit backend limit and no dock.
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledWith(1000, undefined);

    const rows = await screen.findAllByRole('row');
    // One header row plus five data rows (the sixth repo stays hidden).
    expect(rows).toHaveLength(6);

    const firstRow = rows[1];
    expect(firstRow.textContent).toContain('morluto/rea');
    expect(firstRow.textContent).toContain(formatSize(6_300_000_000));
    expect(firstRow.textContent).toContain(pctInt(repoShare(6_300_000_000, allSizes))!);

    // The sixth repo (acme/utils) is below the five-row cut.
    expect(screen.queryByText('acme/utils')).toBeNull();

    const summary = t('storageRankingTotalSummary')
      .replace('{size}', formatSize(datasetTotal))
      .replace('{count}', String(allRepos.length));
    expect(screen.getByText(summary)).toBeTruthy();

    // Ranking rows carry no source/release breakdown.
    expect(screen.queryByText(/Source \/ Release/)).toBeNull();
  });

  it('expands and collapses all rows in place', async () => {
    renderRanking();
    const viewAll = await screen.findByRole('button', { name: t('storageViewAll') });
    expect(screen.queryByText('acme/utils')).toBeNull();

    const user = userEvent.setup();
    await user.click(viewAll);
    expect(screen.getByText('acme/utils')).toBeTruthy();
    expect(screen.getByRole('button', { name: t('storageCollapseAll') })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: t('storageCollapseAll') }));
    expect(screen.queryByText('acme/utils')).toBeNull();
  });

  it('filters by dock and requests that dock only', async () => {
    mockApi.getStorageTopRepos.mockImplementation((_limit?: number, dockId?: string) =>
      Promise.resolve(dockId === 'dock-2' ? dock2Repos : allRepos),
    );
    const onDockFilterChange = vi.fn();
    renderRanking({ onDockFilterChange });
    await screen.findByText('morluto/rea');

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: t('storageTopRepoDock') }));
    await user.click(await screen.findByRole('option', { name: 'Archive' }));

    await screen.findByText('acme/utils');
    expect(mockApi.getStorageTopRepos).toHaveBeenLastCalledWith(1000, 'dock-2');
    expect(onDockFilterChange).toHaveBeenCalledWith('dock-2');

    expect(screen.queryByText('morluto/rea')).toBeNull();
    expect(screen.queryByText('rpamis/comet')).toBeNull();
    expect(screen.getByText('acme/gadgets')).toBeTruthy();
    expect(screen.getByText('acme/tools')).toBeTruthy();

    const summary = t('storageRankingTotalSummary')
      .replace('{size}', formatSize(dock2Total))
      .replace('{count}', String(dock2Repos.length));
    expect(screen.getByText(summary)).toBeTruthy();
  });

  it('hides the dock filter with a single dock', async () => {
    renderRanking({ docks: [docks[0]] });
    expect(screen.queryByText(t('storageTopRepoDock'))).toBeNull();
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledWith(1000, undefined);
    await screen.findByText('morluto/rea');
  });

  it('narrows rows by platform without changing shares', async () => {
    const onPlatformChange = vi.fn();
    renderRanking({ platform: 'gitlab', onPlatformChange });

    await screen.findByText('acme/widgets');
    expect(screen.getByText('acme/tools')).toBeTruthy();
    expect(screen.queryByText('morluto/rea')).toBeNull();
    expect(screen.queryByText('acme/gadgets')).toBeNull();

    // The raw 'gitlab' identifier is displayed as the canonical 'GitLab' name.
    expect(
      screen.getByText(t('storageRankingFilteredByPlatform').replace('{platform}', 'GitLab')),
    ).toBeTruthy();

    // The share denominator stays the whole dataset, so the filtered row keeps
    // its unfiltered percentage.
    const widgetsRow = screen.getByText('acme/widgets').closest('[role="row"]') as HTMLElement;
    expect(widgetsRow.textContent).toContain(pctInt(repoShare(213_400_000, allSizes))!);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('storageClearFilter') }));
    expect(onPlatformChange).toHaveBeenCalledWith(null);
  });

  it('keeps the platform hint and clear button when the platform filter hides all rows', async () => {
    const onPlatformChange = vi.fn();
    const { rerender } = renderRanking({ platform: 'bitbucket', onPlatformChange });

    // No repository belongs to Bitbucket, so the dataset is non-empty but every
    // row is hidden: the platform-filtered hint and the clear entry appear
    // instead of the generic empty state.
    expect(await screen.findByText(t('storageNoTopRepos'))).toBeTruthy();
    expect(
      screen.getByText(t('storageRankingFilteredByPlatform').replace('{platform}', 'Bitbucket')),
    ).toBeTruthy();
    expect(screen.queryByText(t('storageNoTopReposHint'))).toBeNull();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('storageClearFilter') }));
    expect(onPlatformChange).toHaveBeenCalledWith(null);

    // Clearing the filter restores every row (the page re-renders with the
    // platform prop reset to null).
    rerender(
      <StorageRepoRanking t={t} docks={docks} platform={null} onPlatformChange={onPlatformChange} />,
    );
    expect(await screen.findByText('morluto/rea')).toBeTruthy();
    expect(screen.queryByText(t('storageNoTopRepos'))).toBeNull();
  });

  it('shows the empty state when there are no repos', async () => {
    mockApi.getStorageTopRepos.mockResolvedValue([]);
    renderRanking();
    expect(await screen.findByText(t('storageNoTopRepos'))).toBeTruthy();
    expect(screen.getByText(t('storageNoTopReposHint'))).toBeTruthy();
  });

  it('shows the dock hint when the selected dock has no repos', async () => {
    mockApi.getStorageTopRepos.mockResolvedValue([]);
    renderRanking();
    await screen.findByText(t('storageNoTopRepos'));

    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: t('storageTopRepoDock') }));
    await user.click(await screen.findByRole('option', { name: 'Archive' }));

    expect(await screen.findByText(t('storageNoSyncItemsHint'))).toBeTruthy();
    expect(screen.getByText(t('storageNoTopRepos'))).toBeTruthy();
  });

  it('shows the error state and retries', async () => {
    mockApi.getStorageTopRepos.mockRejectedValueOnce(new Error('fetch failed'));
    renderRanking();

    expect(await screen.findByText(t('storageTopReposLoadError'))).toBeTruthy();
    // A ranking failure never triggers the unrelated storage stats request.
    expect(mockApi.getStorageStats).not.toHaveBeenCalled();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('storageRetry') }));
    expect(await screen.findByText('morluto/rea')).toBeTruthy();
  });

  it('keeps the top repos tour anchor in every state', async () => {
    const neverResolve = new Promise<StorageTopRepoItem[]>(() => {});
    const scenarios: Array<{
      name: string;
      props?: Partial<StorageRepoRankingProps>;
      setup?: () => void;
      settle?: () => Promise<unknown>;
    }> = [
      {
        name: 'loading',
        setup: () => mockApi.getStorageTopRepos.mockImplementation(() => neverResolve),
      },
      {
        name: 'error',
        setup: () => mockApi.getStorageTopRepos.mockRejectedValue(new Error('boom')),
        settle: () => screen.findByText(t('storageTopReposLoadError')),
      },
      {
        name: 'empty',
        setup: () => mockApi.getStorageTopRepos.mockResolvedValue([]),
        settle: () => screen.findByText(t('storageNoTopRepos')),
      },
      {
        name: 'normal',
        setup: () => mockApi.getStorageTopRepos.mockResolvedValue(allRepos),
        settle: () => screen.findByText('morluto/rea'),
      },
      {
        name: 'drill',
        props: { drillDockId: 'dock-1' },
        settle: () => screen.findByText('rpamis/comet'),
      },
    ];

    for (const scenario of scenarios) {
      scenario.setup?.();
      const { container, unmount } = renderRanking(scenario.props);
      expect(
        container.querySelector('[data-tour="storage-stats-top-repos"]'),
        `tour anchor missing in the ${scenario.name} state`,
      ).not.toBeNull();
      await scenario.settle?.();
      unmount();
    }
  });

  it('opens the dock drill down with the dock_repository group', async () => {
    const onDrillDockChange = vi.fn();
    renderRanking({ drillDockId: 'dock-1', onDrillDockChange });

    expect(mockApi.getStorageAnalysis).toHaveBeenCalledWith({
      group_by: 'dock_repository',
      dock_id: 'dock-1',
    });
    // The group key must be the exact dock_repository value, not a misspelled
    // variant such as dock_repo.
    for (const call of mockApi.getStorageAnalysis.mock.calls) {
      expect((call[0] as { group_by?: string }).group_by).not.toBe('dock_repo');
    }

    expect(
      await screen.findByText(t('storageDockRepos').replace('{name}', 'RepoHarbor')),
    ).toBeTruthy();

    const cometRow = screen.getByText('rpamis/comet').closest('[role="row"]') as HTMLElement;
    expect(within(cometRow).getAllByText(formatSize(772_300_000)).length).toBeGreaterThanOrEqual(1);

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('storageBackToOverview') }));
    expect(onDrillDockChange).toHaveBeenCalledWith(null);
  });

  it('handles empty and failed dock drill down', async () => {
    // Failed drill: error state, then retry reloads the drill rows.
    mockApi.getStorageAnalysis.mockRejectedValueOnce(new Error('drill failed'));
    const first = renderRanking({ drillDockId: 'dock-1' });
    expect(await screen.findByText(t('storageOperationFailed'))).toBeTruthy();

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: t('storageRetry') }));
    expect(await screen.findByText('rpamis/comet')).toBeTruthy();
    first.unmount();

    // Empty drill: the no-sync-items placeholder.
    mockApi.getStorageAnalysis.mockResolvedValue([]);
    renderRanking({ drillDockId: 'dock-1' });
    expect(await screen.findByText(t('storageNoSyncItems'))).toBeTruthy();
  });

  it('does not request or render source and release sizes for ranking rows', async () => {
    renderRanking();
    await screen.findByText('morluto/rea');

    expect(mockApi.getStorageAnalysis).not.toHaveBeenCalled();
    expect(screen.queryByText(/Source \/ Release/)).toBeNull();

    // Size and share columns still render for the ranking rows.
    expect(screen.getByText(formatSize(150_200_000))).toBeTruthy();
    expect(screen.getByText(pctInt(repoShare(150_200_000, allSizes))!)).toBeTruthy();
  });

  it('expands a row to show its details', async () => {
    renderRanking();
    const expand = await screen.findByRole('button', {
      name: t('storageRankingRowDetails').replace('{name}', 'morluto/rea'),
    });
    expect(expand).toHaveAttribute('aria-expanded', 'false');

    const user = userEvent.setup();
    await user.click(expand);
    expect(expand).toHaveAttribute('aria-expanded', 'true');

    const row = expand.closest('[role="row"]');
    expect(row).not.toBeNull();
    const detail = row!.querySelector('[data-open="true"]');
    expect(detail).not.toBeNull();

    const meta = t('storageRepoMeta')
      .replace('{platform}', 'GitHub')
      .replace('{dock}', 'RepoHarbor')
      .replace('{count}', '2');
    expect(detail!.textContent).toContain(meta);
  });

  it('shows a dash when the share cannot be computed', async () => {
    mockApi.getStorageTopRepos.mockResolvedValue(
      allRepos.map((repo) => ({ ...repo, storage_size: 0 })),
    );
    renderRanking();

    const rows = await screen.findAllByRole('row');
    expect(rows).toHaveLength(6);

    // Every visible row shows the unavailable dash and no percentage.
    const dashes = screen.getAllByText(t('storageStatsUnavailable'));
    expect(dashes).toHaveLength(5);
    for (const row of rows.slice(1)) {
      expect(row.textContent).not.toContain('%');
      expect(row.textContent).toContain(t('storageStatsUnavailable'));
    }
  });

  it('calls onRepoClick with the repo id when a row is clicked', async () => {
    const onRepoClick = vi.fn();
    renderRanking({ onRepoClick });

    const name = await screen.findByText('morluto/rea');
    expect(name).toHaveAttribute('role', 'button');

    const user = userEvent.setup();
    await user.click(name);
    expect(onRepoClick).toHaveBeenCalledTimes(1);
    expect(onRepoClick).toHaveBeenCalledWith('repo-morluto-rea');
  });
});
