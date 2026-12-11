import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, within } from '@testing-library/react';
import { Card } from '@mui/material';
import StorageIcon from '@mui/icons-material/StorageOutlined';
import { renderWithProviders, renderWithTheme } from '../test-utils';
import { computedColorOf, declaredValue, descendantFontSizesFor, gridTracksByBreakpoint, hoverDeclarationsFor, theme } from '../test-style';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { StorageStatsView } from '../components/StorageStatsView';
import { DashboardView } from '../components/DashboardView';
import { StatCard } from '../components/shared/StatCard';
import type { DockListItem, RepositoryListItem, SyncItem, StorageTrendPoint } from '../domain';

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
    listSyncItems: fn(),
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

const storageStats = {
  total_docks: 1,
  total_repos: 3,
  total_sync_items: 5,
  dock_path_size: { total_size: 2048, files_count: 10 },
  sync_items_size: { source_size: 1024, release_size: 512, source_count: 2, release_count: 1, total: 1536 },
  cache_size: 256,
  docks: [],
  scanned_at: '2026-12-10T00:00:00Z',
};
const overview = {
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
const diskUsage = {
  total_bytes: 100000,
  used_bytes: 40000,
  available_bytes: 60000,
  docks: [],
  cache: null,
};

// The dashboard only leaves its first-use empty state (setupStage 0) once a
// dock, a repository and a sync item all exist, so the stat card row needs a
// configured install.
const dock: DockListItem = {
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
function trendPoint(date: string, dockPathSize: number, growthRate: number | null): StorageTrendPoint {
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

beforeEach(() => {
  stubBrowserGlobals();
  mockApi.getStorageStats.mockResolvedValue(storageStats);
  mockApi.getStorageOverview.mockResolvedValue(overview);
  mockApi.getDiskUsage.mockResolvedValue(diskUsage);
  mockApi.getStorageTrend.mockResolvedValue([]);
  mockApi.getStorageByPlatform.mockResolvedValue([]);
  mockApi.getStorageTopRepos.mockResolvedValue([]);
  mockApi.getStorageAnalysis.mockResolvedValue([]);
  mockApi.listSyncItems.mockResolvedValue([]);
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

async function renderStorageStats() {
  const utils = renderWithProviders(
    <MemoryRouter><StorageStatsView /><LocationProbe /></MemoryRouter>,
  );
  await waitFor(() => {
    expect(document.body.textContent ?? '').toContain('storageTotalDocks');
  });
  return utils;
}

async function renderDashboard() {
  const utils = renderWithProviders(
    <MemoryRouter><DashboardView onToast={vi.fn()} /><LocationProbe /></MemoryRouter>,
    { config: { docks: [dock], repositories: [repository], allSyncItems: [syncItem] } },
  );
  await waitFor(() => {
    expect(document.body.textContent ?? '').toContain('dashboardTotalLabel');
  });
  return utils;
}

// StatCard anatomy: Card > [CardActionArea] > CardContent > (icon box, text box
// holding the h3 value followed by the body2 label). Matching on that shape
// rather than on text alone keeps section headings and in-card captions that
// reuse a label (storageTotalSize, storageProgramData) out of the comparison.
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

function cardOf(label: string): HTMLElement {
  return statCardFor(label).closest('.MuiCard-root') as HTMLElement;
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

const EQUAL_TRACK = 'minmax(0, 1fr)';

const STORAGE_STAT_LABELS = [
  'storageTotalDocks', 'storageTotalRepos', 'storageTotalSyncItems',
  'storageTotalSize', 'storageCacheSize', 'storageProgramData',
];
const DASHBOARD_STAT_LABELS = [
  'dashboardFailedLabel', 'dashboardTotalLabel', 'dashboardSuccessLabel', 'dashboardInProgressLabel',
];

// T20 V1: both pages render their top stat cards through the same shared
// StatCard component on the same StatCardGrid, so equal height, width, font
// size, icon size and hover behavior come from one source. jsdom evaluates
// neither media queries nor :hover, so the grid and hover assertions read the
// stylesheet rules emotion attached to the rendered elements.
describe('StorageStatsView and DashboardView share the StatCard paradigm (V1)', () => {
  it('storage stats key cards render with the StatCard anatomy (h3 value, body2 label)', async () => {
    const { container } = await renderStorageStats();
    for (const label of STORAGE_STAT_LABELS) {
      const el = statCardFor(label);
      expect(el.className).toContain('MuiTypography-body2');
    }
    // StatCard value uses h3 with tabular-nums (2 KB = 2048 bytes).
    const value = screen.getByText('2.0 KB');
    expect(value.className).toContain('MuiTypography-h3');
    expect(container.querySelectorAll('.MuiCard-root').length).toBeGreaterThanOrEqual(8);
  });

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
  });

  it('storage and dashboard stat cards expose one identical anatomy (equal height, fonts, icon size)', async () => {
    const storage = await renderStorageStats();
    const storageSignatures = STORAGE_STAT_LABELS.map((label) => signatureOf(statCardFor(label)));
    storage.unmount();

    await renderDashboard();
    const dashboardSignatures = DASHBOARD_STAT_LABELS.map((label) => signatureOf(statCardFor(label)));

    const all = [...storageSignatures, ...dashboardSignatures];
    expect(all).toHaveLength(STORAGE_STAT_LABELS.length + DASHBOARD_STAT_LABELS.length);
    // Every stat card on both pages resolves to the same tokens (compared as
    // serialized values because some of them are lists).
    for (const key of ['minHeight', 'iconFontSizes', 'valueVariant', 'valueFontVariantNumeric', 'labelVariant'] as const) {
      expect(new Set(all.map((signature) => JSON.stringify(signature[key]))).size, key).toBe(1);
    }
    const shared = all[0];
    // Pinned to the spec value, not read back from the component constant,
    // so a drift of the token itself is caught here as well.
    expect(shared.minHeight).toBe('92px');
    expect(shared.iconFontSizes).toEqual(['20px']);
    expect(shared.valueVariant).toContain('MuiTypography-h3');
    expect(shared.valueFontVariantNumeric).toBe('tabular-nums');
    expect(shared.labelVariant).toContain('MuiTypography-body2');
    // Only the click affordance differs, by design: dashboard cards navigate.
    expect(storageSignatures.every((signature) => !signature.clickable)).toBe(true);
    expect(dashboardSignatures.every((signature) => signature.clickable)).toBe(true);
  });

  it('both views render their stat cards through the shared StatCard, not a per-page copy', async () => {
    // Reference: the shared component rendered on its own.
    const reference = renderWithTheme(<StatCard icon={<StorageIcon />} label="reference-label" value="7" />);
    const referenceAnatomy = anatomyOf(signatureOf(statCardFor('reference-label')));
    reference.unmount();

    const storage = await renderStorageStats();
    const storageAnatomies = STORAGE_STAT_LABELS.map((label) => anatomyOf(signatureOf(statCardFor(label))));
    storage.unmount();
    await renderDashboard();
    const dashboardAnatomies = DASHBOARD_STAT_LABELS.map((label) => anatomyOf(signatureOf(statCardFor(label))));

    // Every card on both pages is indistinguishable from the shared component.
    for (const anatomy of [...storageAnatomies, ...dashboardAnatomies]) {
      expect(anatomy).toEqual(referenceAnatomy);
    }
    // ... and both pages resolve to the one exported component.
    const { StatCard: viaBarrel } = await import('../components/shared');
    expect(StatCard).toBe(viaBarrel);
  });

  it('key stats sit on a fixed-column grid, so cards are equal width within and across rows (VI-19)', async () => {
    const storage = await renderStorageStats();
    const storageGrid = cardOf('storageTotalDocks').parentElement as HTMLElement;
    // [min-width px, grid-template-columns]; 600 / 900 / 1536 are the theme's
    // sm / md / xl breakpoints.
    expect(gridTracksByBreakpoint(storageGrid)).toEqual([
      [0, `repeat(1, ${EQUAL_TRACK})`],
      [600, `repeat(2, ${EQUAL_TRACK})`],
      [900, `repeat(3, ${EQUAL_TRACK})`],
      [1536, `repeat(6, ${EQUAL_TRACK})`],
    ]);
    // 1 / 2 / 3 / 6 all divide the six cards: no breakpoint ends with a short
    // trailing row of wider cards.
    expect(Array.from(storageGrid.children).filter((child) => child.classList.contains('MuiCard-root'))).toHaveLength(6);
    // One track height for every row keeps cards in different rows equal height.
    expect(declaredValue(storageGrid, 'grid-auto-rows')).toBe('1fr');
    storage.unmount();

    await renderDashboard();
    const dashboardGrid = cardOf('dashboardTotalLabel').parentElement as HTMLElement;
    // The dashboard has four cards, so its counts divide four: two columns up
    // to md (they share the row with the inline health card), four from lg.
    expect(gridTracksByBreakpoint(dashboardGrid)).toEqual([
      [0, `repeat(1, ${EQUAL_TRACK})`],
      [600, `repeat(2, ${EQUAL_TRACK})`],
      [900, `repeat(2, ${EQUAL_TRACK})`],
      [1200, `repeat(4, ${EQUAL_TRACK})`],
    ]);
    expect(declaredValue(dashboardGrid, 'grid-auto-rows')).toBe('1fr');
  });

  it('stat cards on both pages share the hover of a plain themed Card', async () => {
    const storage = await renderStorageStats();
    const storageHover = hoverDeclarationsFor(cardOf('storageTotalDocks'));
    storage.unmount();

    const dashboard = await renderDashboard();
    const dashboardHover = hoverDeclarationsFor(cardOf('dashboardTotalLabel'));
    dashboard.unmount();

    const reference = renderWithTheme(<Card />);
    const plainCardHover = hoverDeclarationsFor(reference.container.querySelector('.MuiCard-root') as HTMLElement);

    // The reference carries exactly one hover effect — the global MuiCard
    // override — and neither page adds or removes anything on top of it.
    expect(plainCardHover).toHaveLength(1);
    expect(plainCardHover[0]).toContain('background-color');
    expect(storageHover).toEqual(plainCardHover);
    expect(dashboardHover).toEqual(plainCardHover);
  });
});

// T20 V2: a shrinking storage range keeps its sign and magnitude in the trend
// summary and the daily table instead of collapsing to '0 B'.
describe('StorageStatsView trend growth formatting (V2)', () => {
  it('trend daily table shows a shrinking day as -12.5 MB instead of 0 B', async () => {
    mockApi.getStorageTrend.mockResolvedValue([
      trendPoint('2026-12-08', 100 * MB, null),
      trendPoint('2026-12-09', 87.5 * MB, -11.11),
    ]);
    await renderStorageStats();
    fireEvent.click(screen.getByRole('tab', { name: 'storageTabTrend' }));

    const shrinkRow = (await screen.findByText('2026-12-09')).closest('tr');
    expect(shrinkRow).not.toBeNull();
    expect(within(shrinkRow as HTMLElement).getByText('-12.5 MB')).toBeTruthy();
    expect(within(shrinkRow as HTMLElement).queryByText('0 B')).toBeNull();
    // The summary line uses the same signed formatting.
    expect(screen.getByText('storageTrendTotalGrowth').nextElementSibling?.textContent).toBe('-12.5 MB');
  });
});

// T20 V3: each cache / program-data card shows a single occupancy percentage,
// always at one decimal.
describe('StorageStatsView occupancy percentages (V3)', () => {
  it('cache and program-data cards each show exactly one one-decimal percentage', async () => {
    mockApi.getDiskUsage.mockResolvedValue({
      ...diskUsage,
      cache: { total_bytes: 1000, used_bytes: 400, available_bytes: 600 },
    });
    await renderStorageStats();

    const cacheCard = screen.getByRole('heading', { level: 2, name: 'storageCacheDir' }).closest('.MuiCard-root') as HTMLElement;
    expect(cacheCard.textContent?.match(/\d+(?:\.\d+)?%/g)).toEqual(['40.0%']);
    expect(screen.getByText('storageCachePartitionUsage')).toBeTruthy();

    const programCard = screen.getByRole('heading', { level: 2, name: 'storageProgramData' }).closest('.MuiCard-root') as HTMLElement;
    // 128 program bytes of a 100000-byte disk = 0.128%.
    expect(programCard.textContent?.match(/\d+(?:\.\d+)?%/g)).toEqual(['0.1%']);
    expect(screen.getByText('storageProgramDiskShare')).toBeTruthy();
  });
});

// T20 V4: empty data renders placeholder cards instead of the whole
// section silently disappearing; missing cache data keeps the two-column
// symmetry through an equal-width placeholder card.
describe('StorageStatsView empty-data placeholders (V4)', () => {
  it('platform and top-repos sections render placeholder cards when empty', async () => {
    await renderStorageStats();
    const platformTitle = screen.getByText('storageNoPlatformData');
    expect(platformTitle.closest('.MuiCard-root')).not.toBeNull();
    expect(screen.getByText('storageNoPlatformDataHint')).toBeTruthy();
    expect(screen.getAllByText('storageNoTopRepos').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('storageNoTopRepos').closest('.MuiCard-root')).not.toBeNull();
    expect(screen.getByText('storageNoTopReposHint')).toBeTruthy();
  });

  it('renders the cache placeholder card when cache disk data is missing', async () => {
    await renderStorageStats();
    // VI-25: cache stats missing -> equal-width placeholder card, not a
    // half-width orphan. The body carries the unavailable note.
    const placeholder = screen.getByText('storageCacheUnavailable').closest('.MuiCard-root') as HTMLElement;
    expect(placeholder).not.toBeNull();
    // The placeholder is a real Card occupying the same grid column as the
    // cache card, next to the program-data card, so both columns stay equal.
    const columns = Array.from(placeholder.parentElement?.children ?? []);
    expect(columns).toHaveLength(2);
    expect(columns.every((column) => column.classList.contains('MuiCard-root'))).toBe(true);
  });

  it('dock drill-down without sync items shows the empty state with its explanation', async () => {
    mockApi.getStorageStats.mockResolvedValue({
      ...storageStats,
      docks: [{
        dock_id: 'dock1', dock_name: 'Alpha', sync_items_count: 0,
        dock_path_size: { files_count: 0, total_size: 0 },
        sync_items_size: { total: 0, source_size: 0, release_size: 0, source_count: 0, release_count: 0 },
        last_synced_at: null,
      }],
    });
    await renderStorageStats();
    fireEvent.click(screen.getByText('Alpha'));
    expect(await screen.findByText('storageNoSyncItems')).toBeTruthy();
    expect(screen.getByText('storageNoSyncItemsHint')).toBeTruthy();
  });

  it('empty dock list offers a create-dock action that navigates to the dock page', async () => {
    await renderStorageStats();
    expect(screen.getByText('storageNoDocks')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'createDock' }));
    expect(screen.getByTestId('location').textContent).toBe('/docks');
  });

  it('a failed platform or top-repos load keeps only the error and retry, without the no-data placeholder', async () => {
    mockApi.getStorageByPlatform.mockRejectedValue(new Error('platform unavailable'));
    mockApi.getStorageTopRepos.mockRejectedValue(new Error('repositories unavailable'));
    await renderStorageStats();
    await waitFor(() => {
      expect(screen.getByText('storagePlatformLoadError')).toBeTruthy();
    });
    expect(screen.getByText('storageTopReposLoadError')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'retry' })).toHaveLength(2);
    // A failed load proves nothing about sync items, so the placeholder card
    // and its "add sync items" explanation must not appear.
    expect(screen.queryByText('storageNoPlatformData')).toBeNull();
    expect(screen.queryByText('storageNoPlatformDataHint')).toBeNull();
    expect(screen.queryByText('storageNoTopRepos')).toBeNull();
    expect(screen.queryByText('storageNoTopReposHint')).toBeNull();
  });
});

// T20 V5: the cache / program-data concept explanations are always visible
// (plain body2 text, not hover-only tooltips, not text.disabled).
describe('StorageStatsView concept explanations are always visible (V5)', () => {
  it('shows cache and program data hints as plain text', async () => {
    await renderStorageStats();
    for (const key of ['storageCacheHint', 'storageProgramDataHint']) {
      const hint = screen.getByText(key);
      expect(hint.className).toContain('MuiTypography-body2');
      // UF-29: readable without hovering, in the theme's secondary text colour.
      expect(window.getComputedStyle(hint).color).toBe(computedColorOf(theme.palette.text.secondary));
    }
  });
});
