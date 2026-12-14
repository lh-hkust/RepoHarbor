import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme, testTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import type { DiskUsageResponse, Settings, StorageByPlatformItem, StorageOverview } from '../../domain';
import { formatSize } from '../../utils/format';
import { pct1, pctInt } from '../../utils/storageMetrics';
import { StorageSecondaryRows } from '../../components/storage/StorageSecondaryRows';
import type { StorageSecondaryRowsProps } from '../../components/storage/StorageSecondaryRows';

const t = (key: TranslationKey) => translations.en[key];

/** A hex color of the theme as jsdom reports it through getComputedStyle. */
function rgb(hex: string): string {
  const value = Number.parseInt(hex.slice(1), 16);
  return `rgb(${(value >> 16) & 255}, ${(value >> 8) & 255}, ${value & 255})`;
}

/** Label color and background of an element, to tell a readable chip from an invisible one. */
function colors(element: HTMLElement) {
  const style = getComputedStyle(element);
  return { color: style.color, background: style.backgroundColor };
}

// Baseline data from the task book: dock on D:, sync cache and program data
// on C:, so the cache disk differs from the dock disk.
const diskUsage: DiskUsageResponse = {
  total_bytes: 0,
  used_bytes: 0,
  available_bytes: 0,
  docks: [
    {
      dock_id: 'dock-1',
      dock_name: 'RepoHarbor',
      root_path: 'D:\\Test\\RepoHarbor',
      total_bytes: 720_000_000_000,
      used_bytes: 524_900_000_000,
      available_bytes: 195_300_000_000,
    },
  ],
  cache: { total_bytes: 200_000_000_000, used_bytes: 166_200_000_000, available_bytes: 33_800_000_000 },
};

const overview: StorageOverview = {
  total_docks: 1,
  total_repos: 1,
  total_sync_items: 1,
  program_data_size: 0,
  cache_size: 972_900_000,
  disk_total_bytes: 0,
  disk_used_bytes: 0,
  disk_available_bytes: 0,
  data_source: 'db',
  data_dir_path: 'C:\\Users\\me\\AppData\\Local\\RepoHarbor\\data',
  cache_dir_path: 'C:\\Users\\me\\AppData\\Local\\RepoHarbor\\cache',
  last_snapshot_at: null,
  snapshot_age_seconds: null,
  days_until_full: null,
};

const settings: Settings = {
  default_proxy: null,
  cache_ttl_days: 7,
  db_path: null,
  pause_timeout_hours: 24,
  git_path: null,
  theme: 'dark',
  llm_api_key: null,
  llm_model: null,
  llm_endpoint: null,
  llm_api_format: null,
  language: 'en',
  font_size: null,
  log_retention_days: 7,
  log_retention_count: 10,
  log_auto_cleanup_interval: 24,
  wizard_completed: 'yes',
  scheduled_checksum_action: null,
  listen_port: null,
  auto_start: false,
  api_quota_threshold: 80,
  disk_space_threshold_gb: 5,
  last_cache_cleanup: '2026-12-01T08:00:00Z',
};

function platformItem(platform: string, total_size: number): StorageByPlatformItem {
  return { platform, total_size, source_size: 0, release_size: 0, source_count: 0, release_count: 0, repo_count: 1 };
}

// Platform identifiers arrive from the API in the raw lowercase form; the
// component displays them via platformDisplayName.
const githubPlatform = platformItem('github', 7_262_500_000);
const gitlabPlatform = platformItem('gitlab', 311_500_000);
const totalPlatformBytes = 7_262_500_000 + 311_500_000;

function rowsElement(props: Partial<StorageSecondaryRowsProps> = {}) {
  return (
    <StorageSecondaryRows
      t={t}
      overview={overview}
      diskUsage={diskUsage}
      settings={settings}
      status="ready"
      platforms={[githubPlatform, gitlabPlatform]}
      platformsStatus="ready"
      {...props}
    />
  );
}

function renderRows(props: Partial<StorageSecondaryRowsProps> = {}) {
  return renderWithTheme(rowsElement(props));
}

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

beforeEach(() => {
  stubBrowserGlobals();
});

describe('StorageSecondaryRows', () => {
  it('shows the cache disk as a secondary row when it differs from the dock disk', () => {
    renderRows();
    expect(screen.getByText(translations.en.storageSecondaryDiskCache)).toBeTruthy();
    expect(screen.getByText('C:')).toBeTruthy();
    expect(
      screen.getByText(
        translations.en.storageSecondaryDiskUsage
          .replace('{pct}', pct1(166_200_000_000 / 200_000_000_000) ?? '')
          .replace('{size}', formatSize(33_800_000_000)),
      ),
    ).toBeTruthy();
  });

  it('omits the secondary disk row when the cache shares the dock disk', () => {
    renderRows({
      overview: {
        ...overview,
        cache_dir_path: 'D:\\Test\\RepoHarbor\\cache',
        data_dir_path: 'D:\\Test\\RepoHarbor\\data',
      },
    });
    expect(screen.queryByText(translations.en.storageSecondaryDiskCache)).toBeNull();
    expect(screen.queryByText(translations.en.storageSecondaryDiskCacheOnly)).toBeNull();
    // The reclaimable and platform rows stay.
    expect(screen.getByText(translations.en.storageCacheSize)).toBeTruthy();
    expect(screen.getByText(translations.en.storagePlatformLineLabel)).toBeTruthy();
  });

  it('shows cache size and the last cleanup time', () => {
    const view = renderRows();
    expect(screen.getByText(translations.en.storageCacheSize)).toBeTruthy();
    expect(screen.getByText(formatSize(972_900_000))).toBeTruthy();
    expect(screen.getByText(translations.en.lastCacheCleanup)).toBeTruthy();
    expect(screen.getByText(new Date('2026-12-01T08:00:00Z').toLocaleString())).toBeTruthy();
    // A null or missing last cleanup renders "never".
    view.rerender(rowsElement({ settings: { ...settings, last_cache_cleanup: null } }));
    expect(screen.getByText(translations.en.neverCleaned)).toBeTruthy();
  });

  it('collapses a single platform into one line of text', () => {
    renderRows({ platforms: [githubPlatform] });
    expect(
      screen.getByText(translations.en.storagePlatformSingle.replace('{platform}', 'GitHub')),
    ).toBeTruthy();
    expect(document.querySelector('[aria-pressed]')).toBeNull();
  });

  it('shows compact platform chips that act as a filter', async () => {
    const user = userEvent.setup();
    const onPlatformChange = vi.fn();
    renderRows({ onPlatformChange });
    const githubLabel = translations.en.storagePlatformChip
      .replace('{platform}', 'GitHub')
      .replace('{size}', formatSize(7_262_500_000))
      .replace('{pct}', pctInt(7_262_500_000 / totalPlatformBytes) ?? '');
    const gitlabLabel = translations.en.storagePlatformChip
      .replace('{platform}', 'GitLab')
      .replace('{size}', formatSize(311_500_000))
      .replace('{pct}', pctInt(311_500_000 / totalPlatformBytes) ?? '');
    const githubChip = screen.getByRole('button', { name: githubLabel });
    const gitlabChip = screen.getByRole('button', { name: gitlabLabel });
    expect(githubChip.getAttribute('aria-pressed')).toBe('false');
    expect(gitlabChip.getAttribute('aria-pressed')).toBe('false');
    // pctInt() supplies the only percent sign of a chip label.
    expect(githubLabel).toBe(`GitHub ${formatSize(7_262_500_000)} · 96%`);
    expect(githubLabel.match(/%/g)).toHaveLength(1);
    await user.click(githubChip);
    expect(onPlatformChange).toHaveBeenCalledWith('github');
    expect(screen.getByRole('button', { name: githubLabel }).getAttribute('aria-pressed')).toBe('true');
    // Clicking the selected platform again deselects it.
    await user.click(screen.getByRole('button', { name: githubLabel }));
    expect(onPlatformChange).toHaveBeenCalledWith(null);
  });

  it('keeps the platform chip label readable in both selection states', async () => {
    const user = userEvent.setup();
    renderRows({ onPlatformChange: vi.fn() });
    const chipName = /^GitHub /;

    // Unselected: not color="primary" (its theme override paints outlined
    // chips in the accent color), a transparent background and the theme's
    // accent text color for the label.
    const unselected = screen.getByRole('button', { name: chipName });
    expect(unselected.classList.contains('MuiChip-colorPrimary')).toBe(false);
    expect(colors(unselected).color).toBe(rgb(testTheme.palette.custom.accentText));
    expect(colors(unselected).background).not.toBe(colors(unselected).color);
    expect(colors(unselected).background).not.toBe(rgb(testTheme.palette.primary.main));

    // Selected: the primary color as the background with the contrast color
    // the theme pairs with it, so the label stays readable.
    await user.click(unselected);
    const selected = screen.getByRole('button', { name: chipName });
    expect(selected.getAttribute('aria-pressed')).toBe('true');
    expect(colors(selected)).toEqual({
      color: rgb(testTheme.palette.primary.contrastText),
      background: rgb(testTheme.palette.primary.main),
    });
  });

  it('shows the platform empty state', () => {
    renderRows({ platforms: [], platformsStatus: 'ready' });
    expect(screen.getByText(translations.en.storageNoPlatformData)).toBeTruthy();
    expect(screen.getByText(translations.en.storageNoPlatformDataHint)).toBeTruthy();
  });

  it('shows the platform error and retries', async () => {
    const user = userEvent.setup();
    const onPlatformsRetry = vi.fn();
    const view = renderRows({ platforms: null, platformsStatus: 'error', onPlatformsRetry });
    expect(screen.getByText(translations.en.storagePlatformLoadError)).toBeTruthy();
    // The reclaimable row still shows the cache occupancy.
    expect(screen.getByText(formatSize(972_900_000))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: translations.en.storageRetry }));
    expect(onPlatformsRetry).toHaveBeenCalledTimes(1);
    view.rerender(
      rowsElement({ platforms: [githubPlatform, gitlabPlatform], platformsStatus: 'ready', onPlatformsRetry }),
    );
    const githubLabel = translations.en.storagePlatformChip
      .replace('{platform}', 'GitHub')
      .replace('{size}', formatSize(7_262_500_000))
      .replace('{pct}', pctInt(7_262_500_000 / totalPlatformBytes) ?? '');
    expect(screen.getByRole('button', { name: githubLabel })).toBeTruthy();
  });

  it('shows the error state for the secondary and reclaimable rows', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    renderRows({ status: 'error', onRetry });
    expect(screen.getByText(translations.en.storageOverviewLoadError)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    // The platform line is unaffected.
    const githubLabel = translations.en.storagePlatformChip
      .replace('{platform}', 'GitHub')
      .replace('{size}', formatSize(7_262_500_000))
      .replace('{pct}', pctInt(7_262_500_000 / totalPlatformBytes) ?? '');
    expect(screen.getByRole('button', { name: githubLabel })).toBeTruthy();
  });

  it('keeps the platform tour anchor in every state', () => {
    const states: Array<Partial<StorageSecondaryRowsProps>> = [
      { status: 'loading', platforms: null, platformsStatus: 'loading' },
      { status: 'ready', platforms: null, platformsStatus: 'error' },
      { status: 'ready', platforms: [], platformsStatus: 'ready' },
      { status: 'ready', platforms: [githubPlatform], platformsStatus: 'ready' },
      { status: 'ready', platforms: [githubPlatform, gitlabPlatform], platformsStatus: 'ready' },
    ];
    for (const state of states) {
      const view = renderRows(state);
      expect(document.querySelector('[data-tour="storage-stats-platform"]')).not.toBeNull();
      view.unmount();
    }
  });

  it('notes when program data is on another disk', () => {
    renderRows({ overview: { ...overview, data_dir_path: 'E:\\RepoHarbor\\data' } });
    expect(
      screen.getByText(translations.en.storageProgramDataElsewhere.replace('{path}', 'E:\\RepoHarbor\\data')),
    ).toBeTruthy();
  });

  it('shows the cache retention days hint next to last cleanup', async () => {
    const user = userEvent.setup();
    renderRows();
    const lastCleanupLabel = screen.getByText(translations.en.lastCacheCleanup);
    const hintIcon = lastCleanupLabel.querySelector('svg')!;
    await user.hover(hintIcon);
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip).toHaveTextContent(translations.en.settingsHelpCacheTtlDays);
  });
});
