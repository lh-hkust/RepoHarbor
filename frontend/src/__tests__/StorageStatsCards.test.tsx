import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useContext, useMemo } from 'react';
import type { ReactNode } from 'react';
import { screen, waitFor, fireEvent, within, act, renderHook } from '@testing-library/react';
import { Card } from '@mui/material';
import { ThemeProvider } from '@mui/material/styles';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import { renderWithProviders, renderWithTheme } from '../test-utils';
import { computedColorOf, descendantFontSizesFor, gridTracksByBreakpoint, hoverDeclarationsFor } from '../test-style';
import { createAppTheme } from '../theme/index';
import { useChartTheme } from '../hooks/useChartTheme';
import type { ChartSeriesKey } from '../hooks/useChartTheme';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { StorageStatsView } from '../components/StorageStatsView';
import { DashboardView } from '../components/DashboardView';
import { StatCard } from '../components/shared/StatCard';
import { useSseReconnect } from '../hooks/useSseReconnect';
import { formatSize } from '../utils/format';
import { translations } from '../i18n';
import { ConfigContext, type ConfigState } from '../context/ConfigContext';
import type { TranslationKey } from '../i18n';
import { splitSizeText } from '../components/storage/StorageKpiStrip';
import { truncateDiskScanPath } from '../utils/diskScanProgress';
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
  StorageTopRepoItem,
  RepoGrowthWindow,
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
    getStorageSnapshotStatus: fn(),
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

// One ranking row as the endpoint returns it (r1 on the docked fixture).
const rankedRepo: StorageTopRepoItem = {
  repo_id: 'r1', repo_name: 'hello-world', repo_owner: 'octocat', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github',
  storage_size: 1024, sync_items_count: 2, source_count: 1, release_count: 1,
};

// A growth window of a ranking row (with_growth=true): seven calendar days
// ending on 2026-12-13, the delta in bytes.
function growthWindow(delta: number, ratePct: number | null): RepoGrowthWindow {
  return { delta, rate_pct: ratePct, from_date: '2026-12-07', to_date: '2026-12-13', calendar_days: 7 };
}

// The page refreshes on a visibilitychange event only while the document is
// visible; jsdom may report otherwise, so the getter is pinned for the call.
function asVisibleDocument(run: () => void) {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  try {
    run();
  } finally {
    Reflect.deleteProperty(document, 'visibilityState');
  }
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
  mockApi.getStorageSnapshotStatus.mockResolvedValue({ state: 'idle' });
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

type ScanToast = { message: string; type: 'success' | 'info' | 'warning' | 'error' };

async function renderStorageStats(onToast?: (toast: ScanToast) => void) {
  const utils = renderWithProviders(
    <MemoryRouter><StorageStatsView onToast={onToast} /><LocationProbe /></MemoryRouter>,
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
    // LP-2: the success card links to filter=synced (the repository page
    // recognises synced/failed, not success).
    fireEvent.click(statCardFor('dashboardSuccessLabel'));
    expect(screen.getByTestId('location').textContent).toBe('/repositories?filter=synced');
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

describe('StorageStatsView overview (v2: KPI cards + charts)', () => {
  it('renders eight KPI cards with the headline numbers of the shared payloads', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    const { container } = await renderStorageStats();

    const strip = screen.getByTestId('storage-kpi-strip');
    expect(within(strip).getAllByTestId(/^storage-kpi-(diskFree|repoHarbor|growth7d|daysUntilFull|cache|syncItems|programData|counts)$/)).toHaveLength(8);
    // 1. Data disk free: the available bytes of the dock disk (195.3e9 bytes), with used / total underneath.
    expect(within(strip).getByTestId('storage-kpi-diskFree-value').textContent).toBe(
      `${splitSizeText(formatSize(195_300_000_000)).value}${splitSizeText(formatSize(195_300_000_000)).unit}`,
    );
    expect(within(strip).getByText('storageKpiDiskFree')).toBeTruthy();
    expect(within(strip).getByText('storageKpiUsedOfTotal')).toBeTruthy();
    // 2. RepoHarbor usage: the scanned dock folder size.
    expect(within(strip).getByTestId('storage-kpi-repoHarbor-value').textContent).toBe(`${splitSizeText(formatSize(9_218_448_318)).value}${splitSizeText(formatSize(9_218_448_318)).unit}`);
    // 3. Seven-day growth carries its sign; 4. the forecast is a number of days.
    expect(within(strip).getByTestId('storage-kpi-growth7d-value').textContent).toBe('+95.4MB');
    expect(within(strip).getByTestId('storage-kpi-daysUntilFull-value').textContent).toBe(`${Math.round((195_300_000_000) / ((900_000_000) / 30))}storageKpiDaysUnit`);
    // 5. Cache, 6. sync items, 7. program data, 8. repositories · sync items.
    // The fixture sizes are bytes: 256 B cache, 1536 B of sync items (1024 + 512), 128 B of program data.
    const sizeText = (bytes: number) => `${splitSizeText(formatSize(bytes)).value}${splitSizeText(formatSize(bytes)).unit}`;
    expect(within(strip).getByTestId('storage-kpi-cache-value').textContent).toBe(sizeText(256));
    expect(within(strip).getByTestId('storage-kpi-syncItems-value').textContent).toBe(sizeText(1536));
    expect(within(strip).getByTestId('storage-kpi-programData-value').textContent).toBe(sizeText(128));
    expect(within(strip).getByTestId('storage-kpi-counts-value').textContent).toBe('3 · 5');
    expect(within(strip).getByText('storageKpiSourceRelease')).toBeTruthy();
    expect(within(strip).getByText('storageKpiDockCount')).toBeTruthy();
    // Big numbers use tabular digits; the page-level translator renders the bare keys.
    expect(window.getComputedStyle(strip.querySelector('[data-testid="storage-kpi-diskFree-value"]') as Element).fontVariantNumeric).toBe('tabular-nums');
    expect(within(strip).getByText('storageDiskRepoHarborUsage')).toBeTruthy();
    expect(within(strip).getByText('storageKpiGrowth7d')).toBeTruthy();
    expect(within(strip).getByText('storageKpiDaysUntilFull')).toBeTruthy();
    expect(within(strip).getByText('storageKpiCache')).toBeTruthy();
    expect(within(strip).getByText('storageKpiSyncItemsUsage')).toBeTruthy();
    expect(within(strip).getByText('storageProgramData')).toBeTruthy();
    expect(within(strip).getByText('storageKpiReposSyncItems')).toBeTruthy();
    // The KPI cards are plain cards (no click affordance).
    expect(strip.querySelectorAll('.MuiCardActionArea-root')).toHaveLength(0);
    expect(container.querySelectorAll('.MuiCardActionArea-root')).toHaveLength(0);
  });

  it('keeps every KPI card in place with a placeholder when a payload is missing', async () => {
    useDockedFixtures();
    mockApi.getDiskUsage.mockRejectedValue(new Error('disk usage unavailable'));
    mockApi.getStorageOverview.mockRejectedValue(new Error('overview unavailable'));
    await renderStorageStats();
    const strip = screen.getByTestId('storage-kpi-strip');
    expect(strip.children).toHaveLength(8);
    expect(within(strip).getByTestId('storage-kpi-diskFree-value').textContent).toBe('storageStatsUnavailable');
    expect(within(strip).getByTestId('storage-kpi-programData-value').textContent).toBe('storageStatsUnavailable');
    // The trend has no snapshots: growth falls back to the placeholder, the forecast to its short text.
    expect(within(strip).getByTestId('storage-kpi-growth7d-value').textContent).toBe('storageStatsUnavailable');
    expect(within(strip).getByTestId('storage-kpi-daysUntilFull-value').textContent).toBe('storageDataInsufficient');
    // The failed requests surface in their blocks with a retry entry each.
    expect(screen.getAllByText('storageOverviewLoadError')).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'storageRetry' })).toHaveLength(2);
  });

  it('renders the disk, composition and trend charts and the ranking, platform and dock blocks', async () => {
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform, gitlabPlatform]);
    mockApi.getStorageTopRepos.mockResolvedValue([
      { repo_id: 'r1', repo_name: 'hello-world', repo_owner: 'octocat', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github', storage_size: 1024, sync_items_count: 2, source_count: 1, release_count: 1 },
    ]);
    await renderStorageStats();

    // Row 2: three chart blocks.
    const charts = screen.getByTestId('storage-region-charts');
    expect(Array.from(charts.children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'storage-disk-donut-card',
      'storage-composition-card',
      'storage-trend-sparkline-card',
    ]);
    expect(screen.getAllByTestId('storage-disk-donut')).toHaveLength(2);
    expect(screen.getByText('storageDiskUsageTitle')).toBeTruthy();
    expect(screen.getByText('storageCompositionTitle')).toBeTruthy();
    expect(screen.getByText('storageTrend30dTitle')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'storageViewTrend' })).toBeTruthy();

    // Row 3: ranking, platform distribution and dock list in the documented order.
    const detail = screen.getByTestId('storage-region-detail');
    const [ranking, side] = Array.from(detail.children) as HTMLElement[];
    expect(ranking.getAttribute('data-testid')).toBe('repo-ranking');
    expect(Array.from(side.children).map((child) => child.getAttribute('data-testid'))).toEqual(['storage-platform-card', 'storage-dock-list']);
    expect(await screen.findByText('octocat/hello-world')).toBeTruthy();
    expect(screen.getByText('storageRankingTitle')).toBeTruthy();
    expect(screen.getByText('storagePlatformTitle')).toBeTruthy();
    expect(screen.getByText('docks')).toBeTruthy();
    const dockList = screen.getByTestId('storage-dock-list');
    expect(within(dockList).getByText('RepoHarbor')).toBeTruthy();
    expect(within(dockList).getByText('storageDockViewRepos')).toBeTruthy();
    expect(within(dockList).getByText(formatSize(9_218_448_318))).toBeTruthy();

    // The regions stack in order: KPI strip, charts, detail row.
    const overview = screen.getByTestId('storage-overview');
    expect(Array.from(overview.children).map((child) => child.getAttribute('data-testid'))).toEqual([
      'storage-region-kpis',
      'storage-region-charts',
      'storage-region-detail',
    ]);
    expect(window.getComputedStyle(overview).flexDirection).toBe('column');
    // Three equal chart tracks at lg, one below; 2fr / 1fr for the detail row at lg.
    // jsdom 31's rewritten CSS engine serializes zero-length min tracks as `0px`,
    // so the CSSOM values read back from the stylesheet rules carry the unit
    // while the components still declare `minmax(0, ...)`.
    expect(gridTracksByBreakpoint(charts).map(([minWidth, tracks]) => [minWidth, tracks])).toEqual([
      [0, 'minmax(0px, 1fr)'],
      [1200, 'repeat(3, minmax(0px, 1fr))'],
    ]);
    expect(gridTracksByBreakpoint(detail).map(([minWidth, tracks]) => [minWidth, tracks])).toEqual([
      [0, 'minmax(0px, 1fr)'],
      [1200, 'minmax(0px, 2fr) minmax(0px, 1fr)'],
    ]);
    // Eight equal KPI tracks at lg, 4 × 2 at md and 2 × 4 below.
    expect(gridTracksByBreakpoint(screen.getByTestId('storage-kpi-strip')).map(([minWidth, tracks]) => [minWidth, tracks])).toEqual([
      [0, 'repeat(2, minmax(0px, 1fr))'],
      [900, 'repeat(4, minmax(0px, 1fr))'],
      [1200, 'repeat(8, minmax(0px, 1fr))'],
    ]);
  });

  it('the chart and ranking blocks have no card hover beyond the themed Card because they are not clickable', async () => {
    useDockedFixtures();
    await renderStorageStats();
    const reference = renderWithTheme(<Card />);
    const plainCardHover = hoverDeclarationsFor(reference.container.querySelector('.MuiCard-root') as HTMLElement);
    for (const testId of ['storage-disk-donut-card', 'storage-composition-card', 'storage-trend-sparkline-card', 'repo-ranking', 'storage-platform-card', 'storage-dock-list', 'storage-kpi-diskFree']) {
      expect(hoverDeclarationsFor(screen.getByTestId(testId)), testId).toEqual(plainCardHover);
    }
  });

  it('keeps exactly one element for each tour anchor in every block state', async () => {
    const assertOneEach = () => {
      for (const selector of TOUR_ANCHORS) {
        expect(document.querySelectorAll(selector), selector).toHaveLength(1);
      }
    };

    // Single platform and multiple platforms.
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform]);
    let utils = await renderStorageStats();
    assertOneEach();
    utils.unmount();
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform, gitlabPlatform]);
    utils = await renderStorageStats();
    assertOneEach();
    utils.unmount();

    // Failed platform and ranking requests.
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockRejectedValue(new Error('platform unavailable'));
    mockApi.getStorageTopRepos.mockRejectedValue(new Error('repositories unavailable'));
    utils = await renderStorageStats();
    await waitFor(() => expect(screen.getByText('storagePlatformLoadError')).toBeTruthy());
    assertOneEach();
    utils.unmount();

    // While a dock drill-down replaces the ranking.
    useDockedFixtures();
    utils = await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    await waitFor(() => expect(screen.getByText(/storageDockRepos/)).toBeTruthy());
    assertOneEach();
  });

  it('GR-33: the top-repos tour anchor appears exactly once under every ranking metric and in the loading, failed and drill-down states', async () => {
    const anchor = '[data-tour="storage-stats-top-repos"]';
    const assertOneAnchor = () => expect(document.querySelectorAll(anchor), 'top-repos tour anchor').toHaveLength(1);
    const metricButtons = ['storageRankingMetricTotal', 'storageRankingMetric7d', 'storageRankingMetric30d'];
    const clickEveryMetric = () => {
      for (const name of metricButtons) {
        fireEvent.click(screen.getByRole('button', { name }));
        assertOneAnchor();
      }
    };
    const ranking = () => screen.getByTestId('repo-ranking');

    // Ready rows with growth, under each of the three metrics.
    useDockedFixtures();
    mockApi.getStorageTopRepos.mockResolvedValue([{ ...rankedRepo, growth: { '7d': growthWindow(70 * MB, 16.3), '30d': null } }]);
    let utils = await renderStorageStats();
    expect(await screen.findByText('octocat/hello-world')).toBeTruthy();
    clickEveryMetric();

    // The drill-down panel replaces the ranking; the metric switch stays in the header.
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    await screen.findByText(/storageDockRepos/);
    clickEveryMetric();
    utils.unmount();

    // A failed ranking request, under each metric, then its retry held in the loading state.
    useDockedFixtures();
    mockApi.getStorageTopRepos.mockRejectedValueOnce(new Error('repositories unavailable'));
    utils = await renderStorageStats();
    expect(await within(ranking()).findByText('storageTopReposLoadError')).toBeTruthy();
    clickEveryMetric();
    mockApi.getStorageTopRepos.mockReturnValueOnce(new Promise(() => { /* stays pending */ }));
    fireEvent.click(within(ranking()).getByRole('button', { name: 'storageRetry' }));
    await waitFor(() => expect(ranking().querySelector('[role="status"][aria-busy="true"]')).not.toBeNull());
    clickEveryMetric();
  });

  it('a repository ranking row opens the repository sync-item page', async () => {
    useDockedFixtures();
    mockApi.getStorageTopRepos.mockResolvedValue([
      { repo_id: 'r1', repo_name: 'hello-world', repo_owner: 'octocat', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github', storage_size: 1024, sync_items_count: 2, source_count: 1, release_count: 1 },
      { repo_id: 'r2', repo_name: 'widget', repo_owner: 'acme', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'gitlab', storage_size: 512, sync_items_count: 1, source_count: 1, release_count: 0 },
    ]);
    await renderStorageStats();
    fireEvent.click(await screen.findByRole('button', { name: /octocat\/hello-world/ }));
    expect(screen.getByTestId('location').textContent).toBe('/sync-items?repo_id=r1');
  });

  it('the platform legend filters the ranking and the clear entry restores it', async () => {
    useDockedFixtures();
    mockApi.getStorageByPlatform.mockResolvedValue([githubPlatform, gitlabPlatform]);
    mockApi.getStorageTopRepos.mockResolvedValue([
      { repo_id: 'r1', repo_name: 'hello-world', repo_owner: 'octocat', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'github', storage_size: 1024, sync_items_count: 2, source_count: 1, release_count: 1 },
      { repo_id: 'r2', repo_name: 'widget', repo_owner: 'acme', dock_id: 'dock-1', dock_name: 'RepoHarbor', platform: 'gitlab', storage_size: 512, sync_items_count: 1, source_count: 1, release_count: 0 },
    ]);
    await renderStorageStats();
    await screen.findByText('octocat/hello-world');
    expect(screen.getByText('storagePlatformFilterHint')).toBeTruthy();
    // Picking GitHub keeps the GitHub repository and hides the GitLab one.
    fireEvent.click(screen.getByRole('button', { name: /GitHub/ }));
    expect(screen.getByText('octocat/hello-world')).toBeTruthy();
    expect(screen.queryByText('acme/widget')).toBeNull();
    expect(screen.getByText('storageRankingFilteredByPlatform')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /GitLab/ }));
    expect(screen.queryByText('octocat/hello-world')).toBeNull();
    expect(screen.getByText('acme/widget')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'storageClearFilter' }));
    expect(screen.getByText('octocat/hello-world')).toBeTruthy();
    expect(screen.getByText('acme/widget')).toBeTruthy();
  });

  it('the dock list opens the dock drill-down, which requests group_by dock_repository', async () => {
    useDockedFixtures();
    mockApi.getStorageAnalysis.mockResolvedValue([
      drillRepo('r1', 'octocat', 'hello-world'),
      drillRepo('r2', 'acme', 'widget'),
    ]);
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    await waitFor(() => {
      expect(mockApi.getStorageAnalysis).toHaveBeenCalledWith({ group_by: 'dock_repository', dock_id: 'dock-1' });
    });
    // No call in the whole flow used the legacy 'dock_repo' value.
    for (const call of mockApi.getStorageAnalysis.mock.calls) {
      expect((call[0] as { group_by?: string } | undefined)?.group_by).not.toBe('dock_repo');
    }
    expect(await screen.findByText('octocat/hello-world')).toBeTruthy();
    expect(screen.getByText('acme/widget')).toBeTruthy();
    // Backend data renders rows, not the empty state.
    expect(screen.queryByText('storageNoSyncItems')).toBeNull();
    // The ranking rows are replaced by the drill-down table.
    expect(screen.queryByTestId('repo-bar-list')).toBeNull();
    expect(screen.getByTestId('dock-repo-table')).toBeTruthy();
    // Clicking a drilled repository still opens its sync-item page.
    fireEvent.click(screen.getByText('acme/widget'));
    expect(screen.getByTestId('location').textContent).toBe('/sync-items?repo_id=r2');
    // The back button returns to the ranking (empty in this fixture) and leaves the drill-down.
    fireEvent.click(screen.getByRole('button', { name: 'storageBackToOverview' }));
    expect(await screen.findByText('storageNoTopRepos')).toBeTruthy();
    expect(screen.queryByTestId('dock-repo-table')).toBeNull();
    expect(screen.getByText('storageRankingTitle')).toBeTruthy();
  });

  it('dock drill-down without sync items shows the empty state with its explanation', async () => {
    useDockedFixtures();
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    expect(await screen.findByText('storageNoSyncItems')).toBeTruthy();
    expect(screen.getByText('storageNoSyncItemsHint')).toBeTruthy();
  });

  it('a failed dock drill-down shows the failure with a retry that refetches', async () => {
    useDockedFixtures();
    mockApi.getStorageAnalysis.mockRejectedValueOnce(new Error('drill failed'));
    await renderStorageStats();
    fireEvent.click(screen.getByText('storageDockViewRepos'));
    expect(await screen.findByText('storageOperationFailed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'storageRetry' }));
    await waitFor(() => expect(screen.queryByText('storageOperationFailed')).toBeNull());
    expect(mockApi.getStorageAnalysis).toHaveBeenCalledTimes(2);
  });

  it('shows the legend and definitions as plain text on demand', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.queryByText('storageLegendRepoHarbor')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'storageLegendAndScope' }));
    for (const key of ['storageLegendRepoHarbor', 'storageLegendOtherData', 'storageLegendFree', 'storageLegendComposition', 'storageLegendLengthBar', 'storageLegendGrowthBar']) {
      const text = screen.getByText(key);
      expect(text.className).toContain('MuiTypography-body2');
    }
  });

  // The colour key at the top of the legend popover (CC-V8): one dot per chart
  // role in legend order, coloured like the role and followed by its label.
  const COLOR_KEY: ReadonlyArray<{ key: ChartSeriesKey; label: string }> = [
    { key: 'source', label: 'storagePlatformSourceSize' },
    { key: 'release', label: 'storagePlatformReleaseSize' },
    { key: 'cache', label: 'storageCacheShort' },
    { key: 'programData', label: 'storageProgramData' },
    { key: 'otherFiles', label: 'storageOtherFilesShort' },
    { key: 'total', label: 'storageDiskRepoHarborUsage' },
    { key: 'anomaly', label: 'storageTrendAnomalyPoint' },
  ];

  /** The chart colours a component sees under the app theme of the given colour mode. */
  function chartSeriesIn(mode: 'light' | 'dark') {
    const theme = createAppTheme(mode, 'base');
    const wrapper = ({ children }: { children: ReactNode }) => <ThemeProvider theme={theme}>{children}</ThemeProvider>;
    return renderHook(() => useChartTheme(), { wrapper }).result.current.series;
  }

  /** Renders the page in the given colour mode, opens the legend popover and returns its colour key. */
  async function openColorKeyIn(mode: 'light' | 'dark') {
    const theme = createAppTheme(mode, 'base');
    renderWithProviders(
      <MemoryRouter>
        <ThemeProvider theme={theme}><StorageStatsView /></ThemeProvider>
        <LocationProbe />
      </MemoryRouter>,
    );
    await waitFor(() => {
      expect(screen.getByText('storageTabOverview')).toBeTruthy();
    });
    expect(screen.queryByTestId('legend-color-key')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'storageLegendAndScope' }));
    return within(screen.getByTestId('legend-color-key'));
  }

  it.each(['light', 'dark'] as const)('the legend popover opens with a colour key of one dot per chart role, %s theme (CC-V8)', async (mode) => {
    useDockedFixtures();
    const series = chartSeriesIn(mode);
    const colorKey = await openColorKeyIn(mode);
    expect(colorKey.getAllByTestId(/^legend-dot-/)).toHaveLength(7);
    for (const { key, label } of COLOR_KEY) {
      const dot = colorKey.getByTestId(`legend-dot-${key}`);
      // The dot is decorative and takes the colour of its role in this theme.
      expect(dot).toHaveAttribute('aria-hidden', 'true');
      expect(window.getComputedStyle(dot).backgroundColor).toBe(computedColorOf(series[key]));
      // Its text follows it, so the meaning never rests on the colour alone.
      const item = dot.parentElement as HTMLElement;
      expect(item.querySelector('.MuiTypography-body2')?.textContent).toBe(label);
    }
  });

  it('the cache card offers the clean-cache action and confirms before clearing', async () => {
    useDockedFixtures();
    await renderStorageStats();
    const entry = within(screen.getByTestId('storage-kpi-cache')).getByRole('button', { name: 'storageKpiClearCache' });
    fireEvent.click(entry);
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByText('clearCacheNow')).toBeTruthy();
    expect(screen.getByText('storageClearCacheConfirmMsg')).toBeTruthy();
  });

  it('shows the data collection time beside the tabs', async () => {
    useDockedFixtures();
    mockApi.getStorageOverview.mockResolvedValue({ ...overview, snapshot_taken_at: '2026-12-13 14:17:18' });
    const first = await renderStorageStats();
    expect(screen.getAllByText(/storageFreshnessScan/)).toHaveLength(1);
    expect(screen.getByTestId('storage-freshness-line').textContent).toBe('storageFreshnessScan');
    first.unmount();

    // No snapshot yet: the tab row and the header menu read "Real-time
    // statistics (not scanned yet)" and no collected-at text appears.
    mockApi.getStorageOverview.mockResolvedValue({ ...overview, snapshot_taken_at: null });
    await renderStorageStats();
    expect(screen.getByTestId('storage-freshness-line').textContent).toBe('storageFreshnessRealtime');
    fireEvent.click(screen.getByRole('button', { name: 'storageMoreActions' }));
    expect(screen.getAllByText('storageFreshnessRealtime').length).toBeGreaterThanOrEqual(2);
    expect(screen.queryByText(/storageFreshnessScan/)).toBeNull();
  });

  it('the view-trend entry switches to the trend tab', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();
    fireEvent.click(screen.getByRole('button', { name: 'storageViewTrend' }));
    expect(await screen.findByText('storageTrendTitle')).toBeTruthy();
    // The panel mounts with the prefetched data; no extra trend request.
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1);
  });

  it('the sparkline shows the load error after a failed trend request and the no-data text for an empty range', async () => {
    useDockedFixtures();
    // A failed request must surface as the error text, never as the no-data
    // placeholder: the page hands the failure down as the error status.
    mockApi.getStorageTrend.mockRejectedValue(new Error('trend unavailable'));
    let utils = await renderStorageStats();
    let sparkline = within(screen.getByTestId('storage-trend-sparkline-card'));
    expect(await sparkline.findByText('storageTrendLoadError')).toBeTruthy();
    expect(sparkline.queryByText('storageNoTrendData')).toBeNull();
    utils.unmount();

    // A request that succeeds without a single snapshot is the no-data state.
    mockApi.getStorageTrend.mockResolvedValue([]);
    await renderStorageStats();
    sparkline = within(screen.getByTestId('storage-trend-sparkline-card'));
    expect(sparkline.getByText('storageNoTrendData')).toBeTruthy();
    expect(sparkline.queryByText('storageTrendLoadError')).toBeNull();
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
    // The ranking is requested with its growth (third argument), for every refresh of the page.
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledWith(1000, undefined, true);
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
    // One global 30-day trend: the KPI cards, the sparkline and the trend tab share it.
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTrend).toHaveBeenCalledWith(30);

    // Switching to the trend tab reuses the prefetched data; no request counts change.
    fireEvent.click(screen.getByRole('tab', { name: 'storageTabTrend' }));
    expect(await screen.findByText('storageTrendTitle')).toBeTruthy();
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1);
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
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(2);
  });

  it('GR-31: the refresh cycle behind a scan completion re-requests the ranking with growth and hands the refreshed increments to the ranking', async () => {
    useDockedFixtures();
    // The first response predates the growth feature (no growth field); the
    // response after the scan carries the increments.
    const scannedRepo: StorageTopRepoItem = {
      ...rankedRepo,
      growth: { '7d': growthWindow(70 * MB, 16.3), '30d': null },
    };
    mockApi.getStorageTopRepos.mockResolvedValueOnce([rankedRepo]).mockResolvedValue([scannedRepo]);
    await renderStorageStats();
    expect(await screen.findByText('octocat/hello-world')).toBeTruthy();
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
    expect(mockApi.getStorageTopRepos).toHaveBeenLastCalledWith(1000, undefined, true);

    // The scan completion handler refreshes through the page's silent cycle
    // (refresh key bump + shared data refetch). On this baseline the SSE
    // completion envelope is not parsed yet (the L2 fix is pending), so the
    // same cycle is driven through the visibility handler, which runs those
    // same two steps. fireEvent dispatches inside act(), so the synchronous
    // state update of the handler does not leak out of the test's act scope.
    asVisibleDocument(() => fireEvent(document, new Event('visibilitychange')));
    await waitFor(() => expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(2));
    expect(mockApi.getStorageTopRepos).toHaveBeenLastCalledWith(1000, undefined, true);
    // The refreshed growth reaches the ranking as returned: the 7-day metric
    // shows the increment and the rate of the scanned response.
    fireEvent.click(screen.getByRole('button', { name: 'storageRankingMetric7d' }));
    expect(await screen.findByText('+70.0 MB')).toBeTruthy();
    expect(screen.getByText('+16.3%')).toBeTruthy();
  });

  it('mounts the storage trend panel on the trend tab', async () => {
    useDockedFixtures();
    mockApi.getStorageTrend.mockResolvedValue(dockTrend);
    await renderStorageStats();
    fireEvent.click(screen.getByRole('tab', { name: 'storageTabTrend' }));
    expect(await screen.findByText('storageTrendTitle')).toBeTruthy();
    expect(mockApi.getStorageTrend).toHaveBeenCalledTimes(1);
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

  it('empty dock list offers a create-dock action that navigates to the dock page instead of the blocks', async () => {
    await renderStorageStats();
    expect(screen.getByText('storageNoDocks')).toBeTruthy();
    expect(screen.queryByTestId('storage-kpi-strip')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'createDock' }));
    expect(screen.getByTestId('location').textContent).toBe('/docks');
  });

  it('shows only the error and retry when the page level request fails', async () => {
    mockApi.getStorageStats.mockRejectedValue(new Error('storage unavailable'));
    renderWithProviders(
      <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
    );
    expect(await screen.findByRole('button', { name: 'retry' })).toBeTruthy();
    // No KPI strip, no chart, no empty-dock placeholder.
    expect(screen.queryByTestId('storage-kpi-strip')).toBeNull();
    expect(screen.queryByTestId('storage-disk-donut-card')).toBeNull();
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
    // The retry entries refetch only their own request.
    fireEvent.click(within(screen.getByTestId('storage-platform-card')).getByRole('button', { name: 'storageRetry' }));
    await waitFor(() => expect(mockApi.getStorageByPlatform).toHaveBeenCalledTimes(2));
    expect(mockApi.getStorageTopRepos).toHaveBeenCalledTimes(1);
  });

  it('platform and ranking empty states keep their explanations', async () => {
    useDockedFixtures();
    await renderStorageStats();
    expect(screen.getByText('storageNoPlatformData')).toBeTruthy();
    expect(screen.getByText('storageNoPlatformDataHint')).toBeTruthy();
    expect(screen.getByText('storageNoTopRepos')).toBeTruthy();
    expect(screen.getByText('storageNoTopReposHint')).toBeTruthy();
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

/**
 * The SSE subscription `useDiskScan` handed to `useSseReconnect` last. The
 * hook is mocked module-wide (see the vi.mock above), so the scan's message
 * handler is captured from the mock's calls instead of from a real
 * EventSource.
 */
function storageSseSubscription() {
  const calls = vi.mocked(useSseReconnect).mock.calls;
  const [url, onMessage, eventTypes] = calls[calls.length - 1];
  return { url, onMessage: onMessage as (data: unknown) => void, eventTypes };
}

/** The scan button: the page's only contained button, whatever its label. */
function scanButton(): HTMLButtonElement {
  return document.querySelector('.MuiButton-contained') as HTMLButtonElement;
}

/**
 * Re-provides the mock's config with a translator that returns the English
 * templates instead of the bare keys, so the numbers the page fills into the
 * scan copy can be read off the screen.
 */
function WithTemplates({ children }: { children: ReactNode }) {
  // The mock config provider of renderWithProviders sits above this component.
  const value = useContext(ConfigContext) as ConfigState;
  const templated = useMemo<ConfigState>(
    () => ({ ...value, t: (key: TranslationKey) => translations.en[key] }),
    [value],
  );
  return <ConfigContext.Provider value={templated}>{children}</ConfigContext.Provider>;
}

/** The page on the docked fixtures, rendered with the English templates. */
async function renderScanPage(onToast?: (toast: ScanToast) => void) {
  const utils = renderWithProviders(
    <MemoryRouter><WithTemplates><StorageStatsView onToast={onToast} /></WithTemplates><LocationProbe /></MemoryRouter>,
  );
  await waitFor(() => {
    expect(screen.getByTestId('storage-kpi-strip')).toBeTruthy();
  });
  return utils;
}

let scanEventSeq = 0;

/** One event of the global stream in the service's envelope: `{ id, type, data, timestamp }`. */
function scanEnvelope(type: string, data: Record<string, unknown>) {
  scanEventSeq += 1;
  return { id: `evt-${scanEventSeq}`, type, data, timestamp: '2026-12-16T06:00:00Z' };
}

const SCAN_PATH = 'github.com/octocat/hello-world/.git/objects';

/** An `operation_progress` event of the scan `task-1`: half of a 9.86 GB dock, 40 seconds into the walk. */
function scanProgressEvent(scan: Record<string, unknown> = {}, outer: Record<string, unknown> = {}) {
  return scanEnvelope('operation_progress', {
    task_id: 'task-1',
    dock_id: 'dock-1',
    phase: 'scanning',
    current: 0,
    total: 1,
    message: null,
    ...outer,
    scan: {
      dock_name: 'RepoHarbor',
      dock_index: 1,
      files_scanned: 20480,
      bytes_scanned: 4_928_650_072,
      total_bytes_expected: 9_857_300_143,
      current_path: SCAN_PATH,
      errors: 0,
      last_error: null,
      elapsed_secs: 40,
      ...scan,
    },
  });
}

/** An `operation_completed` event of the scan `task-1` with the given outcome summary. */
function scanOutcomeEvent(success: boolean, summary: Record<string, unknown>) {
  return scanEnvelope('operation_completed', { task_id: 'task-1', dock_id: '', success, summary });
}

/** The abort of a scan round, as a service that emits no outcome event announces it. */
function scanAbortedEvent(error = 'storage snapshot aborted: dock size unknown') {
  return scanEnvelope('sync_failed', { dock_id: '', item_id: 'snapshot', item_name: 'snapshot', error });
}

/** A record of the status endpoint (design 3.8) for a scan that walks its only dock. */
function scanStatusRecord(state: 'scanning' | 'completed' | 'failed' = 'scanning') {
  return {
    state,
    task_id: 'task-1',
    started_at: '2026-12-16T06:00:00.123456+00:00',
    docks_total: 1,
    docks_done: 0,
    current_dock_id: 'dock-1',
    current_dock_name: 'RepoHarbor',
    files_scanned: 20480,
    bytes_scanned: 3_145_728_000,
    total_bytes_expected: 9_857_300_143,
    current_path: 'github.com/octocat/hello-world',
    errors: 0,
    last_error: null,
    elapsed_secs: 12.5,
    outcome: null,
  };
}

const SCAN_COPY = translations.en;

/** Clicks the scan button and waits for the service to have accepted the request. */
async function startScanFromThePage() {
  fireEvent.click(scanButton());
  expect(await screen.findByText(SCAN_COPY.storageScanWaiting)).toBeTruthy();
}

describe('StorageStatsView scan feedback (disk scan hook over the event stream)', () => {
  beforeEach(() => {
    useDockedFixtures();
    mockApi.triggerStorageSnapshot.mockReset();
    mockApi.triggerStorageSnapshot.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    vi.mocked(useSseReconnect).mockClear();
  });

  it('F-T3: scan disk shows the running scan with files, bytes and the current path', async () => {
    // Clicked, the request still in flight: the button is disabled, says so
    // and is marked busy; the block shows the generic hint over a bar that
    // cannot measure anything yet.
    mockApi.triggerStorageSnapshot.mockReturnValue(new Promise(() => { /* stays pending */ }));
    let utils = await renderScanPage();
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    fireEvent.click(scanButton());
    expect(scanButton().disabled).toBe(true);
    expect(scanButton().textContent).toContain(SCAN_COPY.storageScanInProgress);
    expect(scanButton().getAttribute('aria-busy')).toBe('true');
    const requested = screen.getByTestId('storage-scan-progress');
    expect(within(requested).getByText(SCAN_COPY.storageScanInProgressHint)).toBeTruthy();
    expect(requested.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')).toBeNull();
    utils.unmount();

    // Accepted, then walking: the block names the dock, the files, the bytes
    // and the current path, next to the percent of the previous snapshot's
    // size and the estimate.
    const onToast = vi.fn();
    mockApi.triggerStorageSnapshot.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    utils = await renderScanPage(onToast);
    const { onMessage } = storageSseSubscription();
    const requestsBefore = mockApi.getStorageStats.mock.calls.length;
    await startScanFromThePage();
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith({ message: SCAN_COPY.storageSnapshotTriggered, type: 'success' });

    act(() => {
      onMessage(scanProgressEvent());
    });
    const block = screen.getByTestId('storage-scan-progress');
    expect(within(block).getByText('Scanning: RepoHarbor (1 of 1)')).toBeTruthy();
    expect(within(block).getByText(`20,480 files scanned · ${formatSize(4_928_650_072)}`)).toBeTruthy();
    expect(within(block).getByText(SCAN_PATH)).toBeTruthy();
    expect(within(block).getByText('50%')).toBeTruthy();
    expect(within(block).getByText('About 0:40 remaining')).toBeTruthy();
    // The determinate bar reports the percent it shows, on the 0-100 scale.
    const bar = within(block).getByRole('progressbar', { name: SCAN_COPY.storageScanInProgress });
    expect(bar.getAttribute('aria-valuenow')).toBe('50');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-valuetext')).toBe('50%');
    // The scan still runs: the button stays disabled and nothing is re-fetched.
    expect(scanButton().disabled).toBe(true);
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore);

    // A long current path is shortened from the front, so its end stays visible.
    const longPath = `github.com/octocat/hello-world/${'nested/'.repeat(20)}objects/pack`;
    act(() => {
      onMessage(scanProgressEvent({ current_path: longPath }));
    });
    expect(within(screen.getByTestId('storage-scan-progress')).getByText(truncateDiskScanPath(longPath) ?? '')).toBeTruthy();
    expect(screen.queryByText(longPath)).toBeNull();

    // A first scan has no previous size to measure against: no percent and no
    // estimate, while the files, the bytes and the path still show.
    act(() => {
      onMessage(scanProgressEvent({ total_bytes_expected: null }));
    });
    const unmeasured = screen.getByTestId('storage-scan-progress');
    expect(within(unmeasured).queryByText('50%')).toBeNull();
    expect(within(unmeasured).queryByText('About 0:40 remaining')).toBeNull();
    expect(within(unmeasured).getByText(`20,480 files scanned · ${formatSize(4_928_650_072)}`)).toBeTruthy();
    const unmeasuredBar = within(unmeasured).getByRole('progressbar', { name: SCAN_COPY.storageScanInProgress });
    expect(unmeasuredBar.getAttribute('aria-valuenow')).toBeNull();
  });

  it('F-T4: a finished scan refreshes the page data and clears the progress block', async () => {
    await renderScanPage();
    const { onMessage } = storageSseSubscription();
    await startScanFromThePage();
    let requestsBefore = mockApi.getStorageStats.mock.calls.length;
    act(() => {
      onMessage(scanProgressEvent());
    });
    expect(screen.getByTestId('storage-scan-progress')).toBeTruthy();

    // The outcome event ends the scan: the page data is requested once more,
    // the block disappears and the button works again.
    act(() => {
      onMessage(scanOutcomeEvent(true, {}));
    });
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    // A clean success adds no notice: the collection time of the refreshed data says it.
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();
    expect(scanButton().disabled).toBe(false);
    expect(scanButton().textContent).toContain(SCAN_COPY.storageScanDisk);
    expect(scanButton().getAttribute('aria-busy')).toBe('false');

    // The legacy completion of the snapshot item ends a scan the same way.
    await startScanFromThePage();
    requestsBefore = mockApi.getStorageStats.mock.calls.length;
    act(() => {
      onMessage(scanEnvelope('sync_completed', { dock_id: '', item_id: 'snapshot', item_name: 'snapshot', duration_secs: 41.0 }));
    });
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    expect(scanButton().disabled).toBe(false);
  });

  it('F-T5: a failed scan shows the error notice with a retry action', async () => {
    await renderScanPage();
    const { onMessage } = storageSseSubscription();
    await startScanFromThePage();

    // Failure source 1: the outcome event of a scan that failed.
    let requestsBefore = mockApi.getStorageStats.mock.calls.length;
    act(() => {
      onMessage(scanOutcomeEvent(false, { error_code: 'walk_failed', error: 'dock folder could not be scanned' }));
    });
    let notice = screen.getByTestId('storage-scan-notice');
    expect(notice.classList.contains('MuiAlert-standardError')).toBe(true);
    expect(within(notice).getByText(`Disk scan failed: ${SCAN_COPY.storageScanErrorCodeWalk}`)).toBeTruthy();
    expect(within(notice).getByText('dock folder could not be scanned')).toBeTruthy();
    // The page is released, and refreshed too: some docks may have been written before the failure.
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    expect(scanButton().disabled).toBe(false);
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));

    // Retry asks for a new scan, and the notice of the failed one goes with it.
    fireEvent.click(within(notice).getByRole('button', { name: SCAN_COPY.retry }));
    expect(mockApi.triggerStorageSnapshot).toHaveBeenCalledTimes(2);
    await startScanFromThePage();
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();

    // Failure source 2: the legacy abort event, the only one a service emits
    // before it reports outcomes.
    requestsBefore = mockApi.getStorageStats.mock.calls.length;
    act(() => {
      onMessage(scanAbortedEvent());
    });
    notice = screen.getByTestId('storage-scan-notice');
    expect(notice.classList.contains('MuiAlert-standardError')).toBe(true);
    expect(within(notice).getByText(SCAN_COPY.storageScanAborted)).toBeTruthy();
    expect(within(notice).getByText('storage snapshot aborted: dock size unknown')).toBeTruthy();
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    expect(scanButton().disabled).toBe(false);
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));

    // A completion with unreadable locations is a warning that names their
    // count and carries the service's own line; it offers no retry.
    requestsBefore = mockApi.getStorageStats.mock.calls.length;
    fireEvent.click(within(notice).getByRole('button', { name: SCAN_COPY.retry }));
    await startScanFromThePage();
    expect(mockApi.triggerStorageSnapshot).toHaveBeenCalledTimes(3);
    act(() => {
      onMessage(scanOutcomeEvent(true, { errors: 2, last_error: 'github.com/octocat/hello-world/.git/objects/ab: permission denied' }));
    });
    notice = screen.getByTestId('storage-scan-notice');
    expect(notice.classList.contains('MuiAlert-standardWarning')).toBe(true);
    expect(within(notice).getByText('The scan finished, but 2 locations could not be read. Sizes may be understated.')).toBeTruthy();
    expect(within(notice).getByText('github.com/octocat/hello-world/.git/objects/ab: permission denied')).toBeTruthy();
    expect(within(notice).queryByRole('button', { name: SCAN_COPY.retry })).toBeNull();
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));

    // The warning closes.
    fireEvent.click(within(notice).getByRole('button', { name: SCAN_COPY.close }));
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();
  });

  it('F-T6: a running scan reported by the status endpoint shows the progress block without a click', async () => {
    // Entering the page while a scan runs (a schedule or another page started
    // it): the block is there with the scan's numbers, and nothing is triggered.
    mockApi.getStorageSnapshotStatus.mockResolvedValue(scanStatusRecord());
    const utils = await renderScanPage();
    const block = await screen.findByTestId('storage-scan-progress');
    expect(within(block).getByText('Scanning: RepoHarbor (1 of 1)')).toBeTruthy();
    expect(within(block).getByText(`20,480 files scanned · ${formatSize(3_145_728_000)}`)).toBeTruthy();
    expect(scanButton().disabled).toBe(true);
    expect(mockApi.triggerStorageSnapshot).not.toHaveBeenCalled();

    // A trigger refused while a scan holds the slot: the page stays on the
    // scan, says why, and asked the status endpoint once after the refusal.
    utils.unmount();
    mockApi.getStorageSnapshotStatus.mockReset();
    mockApi.getStorageSnapshotStatus.mockResolvedValueOnce({ state: 'idle' }).mockResolvedValue(scanStatusRecord());
    mockApi.triggerStorageSnapshot.mockRejectedValueOnce(Object.assign(new Error('scan already in progress'), { status: 409 }));
    await renderScanPage();
    expect(mockApi.getStorageSnapshotStatus).toHaveBeenCalledTimes(1);
    fireEvent.click(scanButton());
    expect(await screen.findByText(SCAN_COPY.storageScanAlreadyInProgress)).toBeTruthy();
    expect(screen.getByTestId('storage-scan-progress')).toBeTruthy();
    expect(scanButton().disabled).toBe(true);
    expect(scanButton().textContent).toContain(SCAN_COPY.storageScanInProgress);
    await waitFor(() => expect(mockApi.getStorageSnapshotStatus).toHaveBeenCalledTimes(2));
  });

  it('F-T7: reads scan events from the sse envelope', async () => {
    await renderScanPage();
    const { onMessage } = storageSseSubscription();
    await startScanFromThePage();
    const requestsBefore = mockApi.getStorageStats.mock.calls.length;

    // Flat payloads, the shape of the per-task stream, carry no envelope.
    act(() => {
      onMessage({ type: 'operation_progress', task_id: 'task-1', phase: 'scanning', current: 0, total: 1, scan: { files_scanned: 1 } });
      onMessage({ type: 'operation_completed', task_id: 'task-1', dock_id: '', success: false, summary: {} });
      onMessage({ type: 'sync_failed', item_id: 'snapshot', error: 'aborted' });
      onMessage({ type: 'sync_completed', item_id: 'snapshot', duration_secs: 1 });
    });
    expect(screen.getByText(SCAN_COPY.storageScanWaiting)).toBeTruthy();
    expect(scanButton().disabled).toBe(true);
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore);

    // The same events in the envelope take effect.
    act(() => {
      onMessage(scanProgressEvent());
    });
    expect(within(screen.getByTestId('storage-scan-progress')).getByText('Scanning: RepoHarbor (1 of 1)')).toBeTruthy();
    act(() => {
      onMessage(scanOutcomeEvent(true, {}));
    });
    await waitFor(() => expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore + 1));
    expect(screen.queryByTestId('storage-scan-progress')).toBeNull();
    expect(scanButton().disabled).toBe(false);
  });

  it('L2-03: ignores messages that carry no data envelope, without changing state', async () => {
    await renderScanPage();
    const { onMessage } = storageSseSubscription();
    await startScanFromThePage();
    const requestsBefore = mockApi.getStorageStats.mock.calls.length;

    act(() => {
      // The legacy top-level shape: the fields sit next to `type`, not in `data`.
      onMessage({ type: 'operation_progress', task_id: 'task-1', phase: 'scanning', current: 1, total: 2, scan: {} });
      onMessage({ type: 'sync_failed', item_id: 'snapshot', error: 'aborted' });
      // An envelope whose data is missing or is not an object.
      onMessage({ type: 'operation_progress' });
      onMessage({ type: 'operation_completed', data: 'snapshot' });
      onMessage({ type: 'sync_failed', data: null });
      // Not an object at all.
      onMessage(null);
      onMessage(undefined);
      onMessage('operation_progress');
      onMessage(42);
    });

    expect(scanButton().disabled).toBe(true);
    expect(screen.getByText(SCAN_COPY.storageScanWaiting)).toBeTruthy();
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore);
  });

  it('ignores well-formed scan events that belong to another item or task', async () => {
    await renderScanPage();
    const { onMessage } = storageSseSubscription();
    await startScanFromThePage();
    const requestsBefore = mockApi.getStorageStats.mock.calls.length;

    act(() => {
      // The progress and outcome of another operation, which reports through the same event types.
      onMessage(scanEnvelope('operation_progress', { task_id: 'task-2', dock_id: 'dock-9', phase: 'clone', current: 1, total: 2, message: null }));
      onMessage(scanProgressEvent({}, { task_id: 'task-2' }));
      onMessage(scanEnvelope('operation_completed', { task_id: 'task-2', dock_id: 'dock-9', success: false, summary: { error: 'clone failed' } }));
      // The legacy failure and completion of another sync item.
      onMessage(scanEnvelope('sync_failed', { dock_id: 'dock-9', item_id: 'item-9', item_name: 'repo', error: 'network unreachable' }));
      onMessage(scanEnvelope('sync_completed', { dock_id: 'dock-9', item_id: 'item-9', item_name: 'repo', duration_secs: 1 }));
    });

    expect(scanButton().disabled).toBe(true);
    expect(screen.getByText(SCAN_COPY.storageScanWaiting)).toBeTruthy();
    expect(screen.queryByTestId('storage-scan-notice')).toBeNull();
    expect(mockApi.getStorageStats).toHaveBeenCalledTimes(requestsBefore);
  });

  it('F-T8: passes one event type list to the sse subscription on every render', async () => {
    await renderScanPage();
    const { url, eventTypes } = storageSseSubscription();
    expect(url).toBe('/api/events/stream');
    // The scan's events: its progress and outcome, and the legacy completion and abort of the snapshot item.
    expect(eventTypes).toEqual(['operation_progress', 'operation_completed', 'sync_completed', 'sync_failed']);

    // Tab switches, the legend popover and a scan each re-render the page.
    fireEvent.click(screen.getByRole('tab', { name: SCAN_COPY.storageTabTrend }));
    fireEvent.click(screen.getByRole('tab', { name: SCAN_COPY.storageTabOverview }));
    fireEvent.click(screen.getByRole('button', { name: SCAN_COPY.storageLegendAndScope }));
    await startScanFromThePage();

    // useSseReconnect rebuilds its EventSource whenever the event-type array
    // changes identity, so every render must pass the very same array.
    const calls = vi.mocked(useSseReconnect).mock.calls;
    expect(calls.length).toBeGreaterThan(1);
    for (const [callUrl, , callTypes] of calls) {
      expect(callUrl).toBe('/api/events/stream');
      expect(callTypes).toBe(eventTypes);
    }
  });

  it('shows the snapshot triggered notice once the request is accepted, whatever order the events arrive in', async () => {
    // The service starts the scan before it answers the request, so the scan's
    // first event can reach the page while the request is still in flight.
    let answer!: (value: { status: string; task_id: string }) => void;
    mockApi.triggerStorageSnapshot.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const onToast = vi.fn();
    const utils = await renderScanPage(onToast);
    const { onMessage } = storageSseSubscription();
    fireEvent.click(scanButton());
    await waitFor(() => expect(mockApi.triggerStorageSnapshot).toHaveBeenCalledTimes(1));
    expect(onToast).not.toHaveBeenCalled();
    act(() => {
      onMessage(scanEnvelope('operation_progress', {
        task_id: 'task-1', dock_id: '', phase: 'waiting', current: 0, total: 0, message: null,
        scan: {
          dock_name: null, dock_index: null, files_scanned: 0, bytes_scanned: 0, total_bytes_expected: null,
          current_path: null, errors: 0, last_error: null, elapsed_secs: 0,
        },
      }));
    });
    expect(screen.getByText(SCAN_COPY.storageScanWaiting)).toBeTruthy();
    expect(onToast).not.toHaveBeenCalled();

    // The answer raises the notice, not a change of the scan block, and the
    // scan it started raises nothing more.
    await act(async () => {
      answer({ status: 'accepted', task_id: 'task-1' });
    });
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith({ message: SCAN_COPY.storageSnapshotTriggered, type: 'success' });
    act(() => {
      onMessage(scanProgressEvent());
    });
    act(() => {
      onMessage(scanOutcomeEvent(true, {}));
    });
    await waitFor(() => expect(screen.queryByTestId('storage-scan-progress')).toBeNull());
    expect(onToast).toHaveBeenCalledTimes(1);
    utils.unmount();

    // A refused request raises no such notice: the notice of the block says why instead.
    mockApi.triggerStorageSnapshot.mockReset();
    mockApi.triggerStorageSnapshot.mockRejectedValueOnce(Object.assign(new Error('scan already in progress'), { status: 409 }));
    const refusedToasts = vi.fn();
    await renderScanPage(refusedToasts);
    fireEvent.click(scanButton());
    expect(await screen.findByText(SCAN_COPY.storageScanAlreadyInProgress)).toBeTruthy();
    expect(refusedToasts).not.toHaveBeenCalled();
  });
});
