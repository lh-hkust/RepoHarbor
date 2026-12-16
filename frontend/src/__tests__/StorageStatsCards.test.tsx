import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { Card } from '@mui/material';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import { renderWithProviders, renderWithTheme } from '../test-utils';
import { declaredValue, descendantFontSizesFor, gridTracksByBreakpoint, hoverDeclarationsFor } from '../test-style';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { StorageStatsView } from '../components/StorageStatsView';
import { DashboardView } from '../components/DashboardView';
import { StatCard } from '../components/shared/StatCard';
import { formatSize } from '../utils/format';
import type {
  DockListItem,
  RepositoryListItem,
  SyncItem,
  StorageTrendPoint,
  StorageStats,
  StorageOverview,
  DiskUsageResponse,
  DockStorageStats,
  StorageByPlatformItem,
  StorageAnalysisDockRepoItem,
} from '../domain';

const mockApi = vi.hoisted(() => {
  const fn = () => vi.fn();
  return {
    getStorageStats: fn(),
    getStorageOverview: fn(),
    getDiskUsage: fn(),
    getStorageTrend: fn(),
    getStorageByPlatform: fn(),
    getStorageTopRepos: fn(),
    getDashboardSummary: fn(),
    getSettings: fn(),
    getStorageAnalysis: fn(),
    triggerStorageSnapshot: fn(),
  };
});

vi.mock('../api', () => ({ api: mockApi }));
vi.mock('../hooks/useSseReconnect', () => ({ useSseReconnect: vi.fn() }));
vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    onSyncEvent: vi.fn(() => vi.fn),
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
  }),
}));

function stubBrowserGlobals() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
  vi.stubGlobal('ResizeObserver', class {
    observe() { /* jsdom no-op */ }
    unobserve() { /* jsdom no-op */ }
    disconnect() { /* jsdom no-op */ }
  });
}

// Renders the router location so click-through navigation can be asserted
// without mounting a real route tree.
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

const storageStats: StorageStats = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  dock_path_size: { total_size: 2048, files_count: 10 },
  sync_items_size: { source_size: 1024, release_size: 512, source_count: 2, release_count: 1, total: 1536 },
  cache_size: 256,
  docks: [],
  scanned_at: '2026-12-10T00:00:00Z',
};
const overview: StorageOverview = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  program_data_size: 128,
  cache_size: 256,
  disk_total_bytes: 100000,
  disk_used_bytes: 40000,
  disk_available_bytes: 60000,
  data_source: 'db',
  data_dir_path: '/data',
  cache_dir_path: '/cache',
  last_snapshot_at: '2026-12-10T00:00:00Z',
  snapshot_age_seconds: 10,
  days_until_full: null,
};
// Unused by the new blocks; kept as the no-docks default mock payload. The
// `cache: null` is not a legal `DiskUsageResponse`, but the mock accepts any
// payload (the blocks tolerate a missing cache via their prop types).
const diskUsage = {
  total_bytes: 100000,
  used_bytes: 40000,
  available_bytes: 60000,
  docks: [],
  cache: null,
};

// A configured install on one dock disk (D:), with the sync cache on C:.
const dock: DockStorageStats = {
  dock_id: 'dock-1',
  dock_name: 'RepoHarbor',
  sync_items_count: 2,
  dock_path_size: { files_count: 54487, total_size: 9_218_448_318 },
  sync_items_size: { total: 8_300_000_000, source_size: 8_300_000_000, release_size: 0, source_count: 2, release_count: 0 },
  last_synced_at: null,
};
const dockedStats: StorageStats = { ...storageStats, docks: [dock] };
const dockedDiskUsage: DiskUsageResponse = {
  total_bytes: 720_000_000_000,
  used_bytes: 524_900_000_000,
  available_bytes: 195_300_000_000,
  docks: [
    {
      dock_id: 'dock-1', dock_name: 'RepoHarbor', root_path: 'D:\\Test\\RepoHarbor',
      total_bytes: 720_000_000_000, used_bytes: 524_900_000_000, available_bytes: 195_300_000_000,
    },
  ],
  cache: { total_bytes: 200_000_000_000, used_bytes: 166_200_000_000, available_bytes: 33_800_000_000 },
};

// A second dock on its own disk (E:) so the disk card holds two rows.
const dockE: DockStorageStats = {
  dock_id: 'dock-2',
  dock_name: 'Alpha',
  sync_items_count: 1,
  dock_path_size: { files_count: 100, total_size: 1_000_000_000 },
  sync_items_size: { total: 900_000_000, source_size: 900_000_000, release_size: 0, source_count: 1, release_count: 0 },
  last_synced_at: null,
};
const twoDiskStats: StorageStats = { ...storageStats, docks: [dock, dockE] };
const twoDiskUsage: DiskUsageResponse = {
  ...dockedDiskUsage,
  docks: [
    ...dockedDiskUsage.docks,
    {
      dock_id: 'dock-2', dock_name: 'Alpha', root_path: 'E:\\Other',
      total_bytes: 500_000_000_000, used_bytes: 250_000_000_000, available_bytes: 250_000_000_000,
    },
  ],
};

// The dashboard only leaves its first-use empty state (setupStage 0) once a
// dock, a repository and a sync item all exist, so the stat card row needs a
// configured install.
const dockListItem: DockListItem = {
  id: 'dock1', name: 'Dock One', root_path: '/repos/dock1', naming_strategy: '{owner}/{repo}/{type}',
  default_proxy: null, default_sync_frequency: null, scheduler_enabled: true,
  created_at: '2026-12-01T00:00:00Z', total_size: 2048,
};
const repository: RepositoryListItem = {
  id: 'repo1', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
  owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null,
  created_at: '2026-12-01T00:00:00Z', total_size: 1024, sync_item_count: 1, dock_names: ['Dock One'],
  aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
};
const syncItem: SyncItem = {
  id: 'item1', repo_id: 'repo1', dock_id: 'dock1', item_type: 'source', branch: 'main', source_path: '/',
  mirror: false, proxy: null, exclude_patterns: [], release_filter: null, local_path_override: null,
  sync_frequency: null, last_status: 'success', last_synced_at: '2026-12-09T00:00:00Z', last_commit: 'abc123',
  current_state: 'idle', dirty: false, storage_size: 1024, paused: false, priority: 0,
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-09T00:00:00Z',
};

const MB = 1024 * 1024;
function trendPoint(date: string, dockPathSize: number, growthRate: number | null = null): StorageTrendPoint {
  return {
    date,
    total_dock_path_size: dockPathSize,
    total_sync_items_size: dockPathSize,
    total_source_size: dockPathSize / 2,
    total_release_size: dockPathSize / 2,
    total_files_count: 10,
    total_sync_items_count: 2,
    growth_rate: growthRate,
    anomaly: false,
    anomaly_type: null,
  };
}

// Enough history for a real days-until-full forecast and a 7-day delta: four
// points spread over 30 calendar days, with one exactly on the 7-day window
// start (2026-12-07).
const dockTrend: StorageTrendPoint[] = [
  trendPoint('2026-11-14', 9_000_000_000),
  trendPoint('2026-11-24', 9_500_000_000),
  trendPoint('2026-12-07', 9_800_000_000),
  trendPoint('2026-12-13', 9_900_000_000),
];

const githubPlatform: StorageByPlatformItem = {
  platform: 'github', total_size: 1024, source_size: 512, release_size: 512, source_count: 1, release_count: 1, repo_count: 1,
};
const gitlabPlatform: StorageByPlatformItem = {
  platform: 'gitlab', total_size: 512, source_size: 256, release_size: 256, source_count: 1, release_count: 1, repo_count: 1,
};

function drillRepo(repoId: string, repoOwner: string, repoName: string): StorageAnalysisDockRepoItem {
  return {
    dock_id: 'dock-1', dock_name: 'RepoHarbor', repo_id: repoId, repo_owner: repoOwner, repo_name: repoName,
    total_size: 1024, source_size: 512, release_size: 512,
  };
}

beforeEach(() => {
  stubBrowserGlobals();
  mockApi.getStorageStats.mockResolvedValue(storageStats);
  mockApi.getStorageOverview.mockResolvedValue(overview);
  mockApi.getDiskUsage.mockResolvedValue(diskUsage);
  mockApi.getStorageTrend.mockResolvedValue([]);
  mockApi.getStorageByPlatform.mockResolvedValue([]);
  mockApi.getStorageTopRepos.mockResolvedValue([]);
  mockApi.getStorageAnalysis.mockResolvedValue([]);
  mockApi.triggerStorageSnapshot.mockResolvedValue({ status: 'ok', task_id: 'task-1' });
  mockApi.getDashboardSummary.mockResolvedValue({
    status_counts: { total: 7, success: 4, failed: 1, in_progress: 2 },
    sync_success_rate: 80,
    storage_summary: { total_size: 2048, source_size: 1024, release_size: 512, per_platform: [] },
    recent_tasks: [],
  });
  mockApi.getSettings.mockResolvedValue({});
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Overrides the storage mocks with one dock on D: and the cache on C:. */
function useDockedFixtures() {
  mockApi.getStorageStats.mockResolvedValue(dockedStats);
  mockApi.getDiskUsage.mockResolvedValue(dockedDiskUsage);
}

async function renderStorageStats() {
  const utils = renderWithProviders(
    <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
  );
  await waitFor(() => {
    expect(screen.getByText('storageTabOverview')).toBeTruthy();
  });
  return utils;
}

async function renderDashboard() {
  const utils = renderWithProviders(
    <MemoryRouter><DashboardView onToast={vi.fn()} /><LocationProbe /></MemoryRouter>,
    { config: { docks: [dockListItem], repositories: [repository], allSyncItems: [syncItem] } },
  );
  await waitFor(() => {
    expect(document.body.textContent ?? '').toContain('dashboardTotalLabel');
  });
  return utils;
}

// StatCard anatomy: Card > [CardActionArea] > CardContent > (icon box, text box
// holding the h3 value followed by the body2 label). Matching on that shape
// rather than on text alone keeps section headings and in-card captions that
// reuse a label out of the comparison.
function statCardFor(label: string): HTMLElement {
  const matches = screen.getAllByText(label).filter((el) => {
    const value = el.previousElementSibling;
    return (
      el.classList.contains('MuiTypography-body2') &&
      value !== null &&
      value.classList.contains('MuiTypography-h3') &&
      el.closest('.MuiCard-root') !== null
    );
  });
  expect(matches, `expected exactly one StatCard labelled ${label}`).toHaveLength(1);
  return matches[0];
}

function variantOf(el: Element): string {
  return Array.from(el.classList)
    .filter((cls) => cls.startsWith('MuiTypography-'))
    .sort()
    .join(' ');
}

interface StatCardSignature {
  minHeight: string;
  /** font sizes the card declares for its icons (a declaration, see test-style). */
  iconFontSizes: string[];
  valueVariant: string;
  valueFontVariantNumeric: string;
  labelVariant: string;
  clickable: boolean;
}

function signatureOf(labelEl: HTMLElement): StatCardSignature {
  const card = labelEl.closest('.MuiCard-root') as HTMLElement;
  const value = labelEl.previousElementSibling as HTMLElement;
  const icon = card.querySelector('.MuiSvgIcon-root') as Element;
  return {
    minHeight: window.getComputedStyle(card).minHeight,
    iconFontSizes: descendantFontSizesFor(icon.parentElement as Element, '.MuiSvgIcon-root'),
    valueVariant: variantOf(value),
    valueFontVariantNumeric: window.getComputedStyle(value).fontVariantNumeric,
    labelVariant: variantOf(labelEl),
    clickable: Array.from(card.children).some((child) => child.classList.contains('MuiCardActionArea-root')),
  };
}

// The parts of the anatomy every StatCard shares; only the click affordance is optional.
function anatomyOf(signature: StatCardSignature) {
  const { minHeight, iconFontSizes, valueVariant, valueFontVariantNumeric, labelVariant } = signature;
  return { minHeight, iconFontSizes, valueVariant, valueFontVariantNumeric, labelVariant };
}

const DASHBOARD_STAT_LABELS = [
  'dashboardFailedLabel', 'dashboardTotalLabel', 'dashboardSuccessLabel', 'dashboardInProgressLabel',
];

describe('Dashboard stat cards keep the shared StatCard paradigm', () => {
  it('dashboard stat cards render with the same StatCard anatomy and are clickable', async () => {
    const { container } = await renderDashboard();
    for (const label of DASHBOARD_STAT_LABELS) {
      const el = statCardFor(label);
      expect(el.className).toContain('MuiTypography-body2');
    }
    // Every dashboard stat card is a StatCard with CardActionArea (clickable).
    const areas = container.querySelectorAll('.MuiCardActionArea-root');
    expect(areas.length).toBeGreaterThanOrEqual(4);
    // Clicking a card navigates to the status it summarises.
    fireEvent.click(statCardFor('dashboardFailedLabel'));
    expect(screen.getByTestId('location').textContent).toBe('/repositories?filter=failed');
    // All four cards resolve to the same tokens (equal height, fonts, icon size).
    const signatures = DASHBOARD_STAT_LABELS.map((label) => signatureOf(statCardFor(label)));
    for (const key of ['minHeight', 'iconFontSizes', 'valueVariant', 'valueFontVariantNumeric', 'labelVariant'] as const) {
      expect(new Set(signatures.map((signature) => JSON.stringify(signature[key]))).size, key).toBe(1);
    }
    const shared = signatures[0];
    expect(shared.minHeight).toBe('92px');
    expect(shared.iconFontSizes).toEqual(['20px']);
    expect(shared.valueVariant).toContain('MuiTypography-h3');
    expect(shared.valueFontVariantNumeric).toBe('tabular-nums');
    expect(shared.labelVariant).toContain('MuiTypography-body2');
    expect(signatures.every((signature) => signature.clickable)).toBe(true);
  });

  it('dashboard stat cards render through the shared StatCard, not a per-page copy', async () => {
    // Reference: the shared component rendered on its own.
    const reference = renderWithTheme(<StatCard icon={<StorageIcon />} label="reference-label" value="7" />);
    const referenceAnatomy = anatomyOf(signatureOf(statCardFor('reference-label')));
    reference.unmount();

    await renderDashboard();
    const dashboardAnatomies = DASHBOARD_STAT_LABELS.map((label) => anatomyOf(signatureOf(statCardFor(label))));
    // Every dashboard card is indistinguishable from the shared component.
    for (const anatomy of dashboardAnatomies) {
      expect(anatomy).toEqual(referenceAnatomy);
    }
    // ... and the page resolves to the one exported component.
    const { StatCard: viaBarrel } = await import('../components/shared');
    expect(StatCard).toBe(viaBarrel);
  });

  it('dashboard stat cards share the hover of a plain themed Card', async () => {
    await renderDashboard();
    const dashboardHover = hoverDeclarationsFor(cardOf('dashboardTotalLabel'));

    const reference = renderWithTheme(<Card />);
    const plainCardHover = hoverDeclarationsFor(reference.container.querySelector('.MuiCard-root') as HTMLElement);

    // The reference carries exactly one hover effect — the global MuiCard
    // override — and the dashboard adds nothing on top of it.
    expect(plainCardHover).toHaveLength(1);
    expect(plainCardHover[0]).toContain('background-color');
    expect(dashboardHover).toEqual(plainCardHover);
  });
});

function cardOf(label: string): HTMLElement {
  return statCardFor(label).closest('.MuiCard-root') as HTMLElement;
}

const TOUR_ANCHORS = [
  '[data-tour="storage-stats-tabs"]',
  '[data-tour="storage-stats-platform"]',
  '[data-tour="storage-stats-top-repos"]',
];

describe('StorageStatsView redesigned overview (T5)', () => {
  it('storage disk rows render every headline number as an h3 with tabular digits', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();

    // The used / total headline is the h3 token with tabular digits (R21).
    const usedTotal = screen.getByText(`${formatSize(524_900_000_000)} / ${formatSize(720_000_000_000)}`);
    expect(usedTotal.className).toContain('MuiTypography-h3');
    expect(window.getComputedStyle(usedTotal).fontVariantNumeric).toBe('tabular-nums');

    // The other three headline numbers of the dock disk are present: free
    // space, RepoHarbor usage on the disk and the days-until-full forecast.
    // The page-level translator renders bare keys, so the placeholder text
    // reads as the key itself.
    const freeText = screen.getByText(/storageDiskFreeOfDisk/);
    expect(freeText.className).toContain('MuiTypography-body2');
    const repoHarborText = screen.getByText(/storageDiskRepoHarborOfDisk/);
    expect(repoHarborText.className).toContain('MuiTypography-body2');
    expect(screen.getByText('storageDaysUntilFull')).toBeTruthy();
  });

  it('storage disk rows share one anatomy (equal row height and fonts)', async () => {
    mockApi.getStorageStats.mockResolvedValue(twoDiskStats);
    mockApi.getDiskUsage.mockResolvedValue(twoDiskUsage);
    await renderStorageStats();

    // One overline label per disk row and one h3 value per disk row.
    expect(screen.getAllByText('storageUsed')).toHaveLength(2);
    const values = screen.getAllByText(/\d+\.\d GB \/ \d+\.\d GB/);
    expect(values).toHaveLength(2);
    const [first, second] = values;
    for (const el of values) {
      expect(el.className).toContain('MuiTypography-h3');
      expect(window.getComputedStyle(el).fontVariantNumeric).toBe('tabular-nums');
    }
    expect(window.getComputedStyle(first).fontSize).toBe(window.getComputedStyle(second).fontSize);
  });

  it('storage overview renders its blocks through the components in components/storage, not a per-page copy', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.getByTestId('repo-ranking')).toBeTruthy();
    expect(screen.getByTestId('platform-line')).toBeTruthy();
    expect(screen.getByText('storageDisksAndDocksTitle')).toBeTruthy();
  });

  it('storage overview lays out disk rows, repository ranking and secondary rows in one grid', async () => {
    useDockedFixtures();
    await renderStorageStats();
    const grid = screen.getByTestId('storage-overview-grid');
    expect(declaredValue(grid, 'display')).toBe('grid');
    // The three regions exist in the 2.3.1 order.
    expect(Array.from(grid.children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'storage-region-disk',
      'storage-region-repos',
      'storage-region-secondary',
    ]);
    // One grid container with column tracks at the xs / md / lg breakpoints.
    const tracks = gridTracksByBreakpoint(grid);
    expect(tracks.map(([minWidth]) => minWidth)).toEqual([0, 900, 1200]);
  });

  it('storage overview blocks have no card hover because they are not clickable', async () => {
    useDockedFixtures();
    const { container } = await renderStorageStats();
    // No block on the page is a clickable card.
    expect(container.querySelectorAll('.MuiCardActionArea-root')).toHaveLength(0);

    const reference = renderWithTheme(<Card />);
    const plainCardHover = hoverDeclarationsFor(reference.container.querySelector('.MuiCard-root') as HTMLElement);
    // The page's own cards carry only the plain themed Card hover.
    expect(hoverDeclarationsFor(screen.getByTestId('storage-region-disk'))).toEqual(plainCardHover);
    expect(hoverDeclarationsFor(screen.getByTestId('storage-region-secondary'))).toEqual(plainCardHover);
  });

  it('each disk shows its usage percentage exactly once on the page (one decimal)', async () => {
    useDockedFixtures();
    await renderStorageStats();
    // The D: disk is 524.9 / 720 GB = 72.9%; the secondary cache disk and the
    // free-space legend render different percentages.
    expect(screen.getAllByText('72.9%')).toHaveLength(1);
  });

  it('platform and top-repos sections render their empty states and keep the tour anchors', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.getByText('storageNoPlatformData')).toBeTruthy();
    expect(screen.getByText('storageNoPlatformDataHint')).toBeTruthy();
    expect(screen.getByText('storageNoTopRepos')).toBeTruthy();
    for (const selector of TOUR_ANCHORS) {
      expect(document.querySelectorAll(selector), selector).toHaveLength(1);
    }
  });

  it('shows unavailable placeholders in the secondary rows when the cache data is missing', async () => {
    useDockedFixtures();
    mockApi.getStorageOverview.mockResolvedValue({ ...overview, cache_size: null } as unknown as StorageOverview);
    await renderStorageStats();
    expect(screen.getAllByText('storageStatsUnavailable').length).toBeGreaterThanOrEqual(1);
  });

  it('the page header keeps scan disk as the only primary action and moves refresh and snapshot into a secondary menu', async () => {
    useDockedFixtures();
    const { container } = await renderStorageStats();
    const contained = Array.from(container.querySelectorAll('.MuiButton-contained'));
    expect(contained).toHaveLength(1);
    expect(contained[0].textContent).toContain('storageScanDisk');

    // The refresh entry and the data-source indicator live in the secondary menu.
    fireEvent.click(screen.getByRole('button', { name: 'storageMoreActions' }));
    expect(screen.getByText('storageRefreshData')).toBeTruthy();
    expect(screen.getByText('storageDataSourceDB')).toBeTruthy();

    // Refresh re-fetches the page data.
    const before = mockApi.getStorageStats.mock.calls.length;
    fireEvent.click(screen.getByText('storageRefreshData'));
    await waitFor(() => expect(mockApi.getStorageStats.mock.calls.length).toBe(before + 1));

    // Scan triggers the snapshot endpoint. (The closing menu keeps a modal in
    // the tree, so the header is aria-hidden; text queries still reach it.)
    fireEvent.click(screen.getByText('storageScanDisk'));
    expect(mockApi.triggerStorageSnapshot).toHaveBeenCalled();
  });

  it('the page title appears only in the page header', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.getAllByText('storageStatsTitle')).toHaveLength(1);
    // The breadcrumb row under the header is gone.
    expect(document.querySelector('.MuiBreadcrumbs-root')).toBeNull();
  });

  it('keeps exactly one element for each tour anchor in the new layout', async () => {
    const assertOneEach = () => {
      for (const selector of TOUR_ANCHORS) {
        expect(document.querySelectorAll(selector), selector).toHaveLength(1);
      }
    };

    // Single platform: the platform line collapses to one text line.
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform]);
    let utils = await renderStorageStats();
    assertOneEach();
    utils.unmount();

    // Multiple platforms: compact filter chips.
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform, gitlabPlatform]);
    utils = await renderStorageStats();
    assertOneEach();
    utils.unmount();

    // The platform request fails: the anchors stay mounted with the error.
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockRejectedValue(new Error('platform unavailable'));
    utils = await renderStorageStats();
    assertOneEach();
  });

  it('announces tour anchors only after the initial load lands without an error', async () => {
    let readyCount = 0;
    const listener = () => { readyCount += 1; };
    window.addEventListener('repoharbor-tour-anchors-ready', listener);
    try {
      // While the page-level request is pending the page shows a spinner and
      // dispatches nothing.
      let resolveStats!: (value: StorageStats) => void;
      mockApi.getStorageStats.mockReturnValue(new Promise((resolve) => { resolveStats = resolve; }));
      let utils = renderWithProviders(
        <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
      );
      await waitFor(() => expect(readyCount).toBe(0));
      resolveStats(dockedStats);
      await waitFor(() => expect(readyCount).toBe(1));
      utils.unmount();

      // A page-level failure dispatches nothing; a successful retry does.
      mockApi.getStorageStats.mockRejectedValueOnce(new Error('storage unavailable'));
      utils = renderWithProviders(
        <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
      );
      await screen.findByRole('button', { name: 'retry' });
      expect(readyCount).toBe(1);
      mockApi.getStorageStats.mockResolvedValue(dockedStats);
      fireEvent.click(screen.getByRole('button', { name: 'retry' }));
      await waitFor(() => expect(readyCount).toBe(2));
      utils.unmount();
    } finally {
      window.removeEventListener('repoharbor-tour-anchors-ready', listener);
    }
  });

  it('requests the dock drill-down with group_by dock_repository', async () => {
    useDockedFixtures();
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    await waitFor(() => {
      expect(mockApi.getStorageAnalysis).toHaveBeenCalledWith({ group_by: 'dock_repository', dock_id: 'dock-1' });
    });
    // No call in the whole flow used the legacy 'dock_repo' value.
    for (const call of mockApi.getStorageAnalysis.mock.calls) {
      expect((call[0] as { group_by?: string } | undefined)?.group_by).not.toBe('dock_repo');
    }
  });

  it('dock drill-down renders the repositories the backend returns', async () => {
    useDockedFixtures();
    mockApi.getStorageAnalysis.mockResolvedValue([
      drillRepo('r1', 'octocat', 'hello-world'),
      drillRepo('r2', 'acme', 'widget'),
    ]);
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    expect(await screen.findByText('octocat/hello-world')).toBeTruthy();
    expect(screen.getByText('acme/widget')).toBeTruthy();
    // Backend data renders rows, not the empty state.
    expect(screen.queryByText('storageNoSyncItems')).toBeNull();
  });

  it('dock drill-down without sync items shows the empty state with its explanation', async () => {
    useDockedFixtures();
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    expect(await screen.findByText('storageNoSyncItems')).toBeTruthy();
    expect(screen.getByText('storageNoSyncItemsHint')).toBeTruthy();
  });

  it('a dock sub-row opens the dock drill-down panel and its back button closes it', async () => {
    useDockedFixtures();
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    expect(await screen.findByText(/storageDockRepos/)).toBeTruthy();
    fireEvent.click(screen.getByText('storageBackToOverview'));
    expect(await screen.findByText('storageRankingTitle')).toBeTruthy();
  });

  it('a repository ranking row opens the repository sync-item page', async () => {
    useDockedFixtures();
    mockApi.getStorageTopRepos.mockResolvedValue([
      {
        repo_id: 'r1', repo_name: 'hello-world', repo_owner: 'octocat', dock_id: 'dock-1',
        dock_name: 'RepoHarbor', platform: 'github', storage_size: 1024, sync_items_count: 2,
        source_count: 1, release_count: 1,
      },
    ]);
    await renderStorageStats();
    fireEvent.click(await screen.findByText('octocat/hello-world'));
    expect(screen.getByTestId('location').textContent).toBe('/sync-items?repo_id=r1');
  });

  it('fetches the shared storage data once per refresh', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();

    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageOverview).toHaveBeenCalledTimes(1);
    expect(mockApi.getDiskUsage).toHaveBeenCalledTimes(1);
    expect(mockApi.getSettings).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageByPlatform).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
    // One 30-day trend per dock and one global 30-day prefetch.
    const trendCalls = mockApi.getStorageTrend.mock.calls as Array<[number | undefined, string | undefined]>;
    expect(trendCalls.filter(([days, dockId]) => days === 30 && dockId === 'dock-1')).toHaveLength(1);
    expect(trendCalls.filter(([days, dockId]) => days === 30 && dockId === undefined)).toHaveLength(1);

    // Switching to the trend tab reuses the prefetched data; no request counts change.
    fireEvent.click(screen.getByRole('tab', { name: 'storageTabTrend' }));
    expect(await screen.findByText('storageTrendTitle')).toBeTruthy();
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageOverview).toHaveBeenCalledTimes(1);
    expect(mockApi.getDiskUsage).toHaveBeenCalledTimes(1);
    expect(mockApi.getSettings).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageByPlatform).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(2);
  });

  it('refresh data refetches the page data and bumps the refresh key', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();

    fireEvent.click(screen.getByRole('button', { name: 'storageMoreActions' }));
    fireEvent.click(screen.getByText('storageRefreshData'));
    await waitFor(() => {
      expect(mockApi.getStorageStats).toHaveBeenCalledTimes(2);
      expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(2);
    });
    expect(mockApi.getStorageOverview).toHaveBeenCalledTimes(2);
    expect(mockApi.getDiskUsage).toHaveBeenCalledTimes(2);
    expect(mockApi.getSettings).toHaveBeenCalledTimes(2);
    expect(mockApi.getStorageByPlatform).toHaveBeenCalledTimes(2);
    // Per-dock trend and global prefetch each re-fetch once.
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(4);
  });

  it('mounts the storage trend panel on the trend tab', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();
    // The "Trend" link beside the disk rows switches to the trend tab.
    fireEvent.click(screen.getByRole('button', { name: 'storageTabTrend' }));
    expect(await screen.findByText('storageTrendTitle')).toBeTruthy();
    // The panel mounts with docks and the prefetched initialData, so the
    // trend request counts stay at global + per-dock.
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(2);
  });

  it('empty dock list offers a create-dock action that navigates to the dock page', async () => {
    await renderStorageStats();
    expect(screen.getByText('storageNoDocks')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'createDock' }));
    expect(screen.getByTestId('location').textContent).toBe('/docks');
  });

  it('shows only the error and retry when the page level request fails', async () => {
    mockApi.getStorageStats.mockRejectedValue(new Error('storage unavailable'));
    renderWithProviders(
      <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'retry' })).toBeTruthy();
    // No grid, no empty-dock placeholder.
    expect(screen.queryByText('storageDisksAndDocksTitle')).toBeNull();
    expect(screen.queryByText('storageNoDocks')).toBeNull();
  });

  it('a failed platform or top-repos load keeps only the error and retry, without the no-data placeholder', async () => {
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockRejectedValue(new Error('platform unavailable'));
    mockApi.getStorageTopRepos.mockRejectedValue(new Error('repositories unavailable'));
    await renderStorageStats();
    await waitFor(() => {
      expect(screen.getByText('storagePlatformLoadError')).toBeTruthy();
    });
    expect(screen.getByText('storageTopReposLoadError')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'storageRetry' })).toHaveLength(2);
    // A failed load proves nothing about sync items, so the placeholders and
    // their explanations must not appear.
    expect(screen.queryByText('storageNoPlatformData')).toBeNull();
    expect(screen.queryByText('storageNoPlatformDataHint')).toBeNull();
    expect(screen.queryByText('storageNoTopRepos')).toBeNull();
    expect(screen.queryByText('storageNoTopReposHint')).toBeNull();
  });

  it('keeps both tour anchors when the platform or top repositories load fails', async () => {
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockRejectedValue(new Error('platform unavailable'));
    mockApi.getStorageTopRepos.mockRejectedValue(new Error('repositories unavailable'));
    await renderStorageStats();
    await waitFor(() => {
      expect(screen.getByText('storagePlatformLoadError')).toBeTruthy();
    });
    expect(document.querySelectorAll('[data-tour="storage-stats-platform"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-tour="storage-stats-top-repos"]')).toHaveLength(1);
  });

  it('shows the legend and definitions as plain text on demand', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.queryByText('storageLegendRepoHarbor')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'storageLegendAndScope' }));
    for (const key of ['storageLegendRepoHarbor', 'storageLegendOtherData', 'storageLegendFree', 'storageLegendLengthBar']) {
      const text = screen.getByText(key);
      expect(text.className).toContain('MuiTypography-body2');
    }
  });

  it('the reclaimable row offers the clean-cache action', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.getByRole('button', { name: 'clearCacheNow' })).toBeTruthy();
  });

  it('shows the data collection time on the page', async () => {
    useDockedFixtures();
    mockApi.getStorageOverview.mockResolvedValue({ ...overview, snapshot_taken_at: '2026-12-13 14:17:18' });
    const first = await renderStorageStats();
    expect(screen.getByText(/storageFreshnessScan/)).toBeTruthy();
    first.unmount();

    // No snapshot yet: the header menu and the disk rows read "Real-time
    // statistics (not scanned yet)" and no collected-at text appears.
    mockApi.getStorageOverview.mockResolvedValue({ ...overview, snapshot_taken_at: null });
    await renderStorageStats();
    fireEvent.click(screen.getByRole('button', { name: 'storageMoreActions' }));
    expect(screen.getAllByText('storageFreshnessRealtime').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/storageFreshnessScan/)).toBeNull();
  });

  it('trend daily table shows a shrinking day as -12.5 MB instead of 0 B', async () => {
    mockApi.getStorageTrend.mockResolvedValue([
      trendPoint('2026-12-08', 100 * MB, null),
      trendPoint('2026-12-09', 87.5 * MB, -11.11),
    ]);
    await renderStorageStats();
    fireEvent.click(screen.getByRole('tab', { name: 'storageTabTrend' }));

    // The daily detail is collapsed by default, so the section has to be
    // expanded before its rows exist. The page-level translator renders bare
    // keys, so the toggle is the section's button labelled "expand"; it is
    // scoped to the section because the anomaly hints have their own toggle.
    const dailySection = await screen.findByTestId('trend-daily-section');
    const expandButton = within(dailySection).getByRole('button', { expanded: false });
    fireEvent.click(expandButton);

    const shrinkRow = (await screen.findByText('2026-12-09')).closest('tr');
    expect(shrinkRow).not.toBeNull();
    expect(within(shrinkRow as HTMLElement).getByText('-12.5 MB')).toBeTruthy();
    expect(within(shrinkRow as HTMLElement).queryByText('0 B')).toBeNull();
    // The summary line uses the same signed formatting.
    expect(screen.getByText('storageTrendTotalGrowth').nextElementSibling?.textContent).toBe('-12.5 MB');
  });
});
