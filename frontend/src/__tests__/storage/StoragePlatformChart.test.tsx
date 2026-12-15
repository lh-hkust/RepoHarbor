import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme, testTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StoragePlatformChart, toPlatformSlices } from '../../components/storage/StoragePlatformChart';
import { rechartsSpy } from './rechartsMock';
import type { StorageByPlatformItem } from '../../domain';

vi.mock('recharts', async () => (await import('./rechartsMock')).createRechartsMock());

const t = (key: TranslationKey): string => translations.en[key];
const MB = 1024 ** 2;

function platformItem(platform: string, sizeMb: number): StorageByPlatformItem {
  return { platform, total_size: sizeMb * MB, source_size: sizeMb * MB, release_size: 0, source_count: 1, release_count: 0, repo_count: 1 };
}
const github = platformItem('github', 600);
const gitlab = platformItem('gitlab', 300);
const gitea = platformItem('gitea', 100);

function renderChart(props: Partial<Parameters<typeof StoragePlatformChart>[0]> = {}) {
  return renderWithTheme(<StoragePlatformChart t={t} platforms={[gitlab, github, gitea]} status="ready" {...props} />);
}

function pieData() {
  const calls = rechartsSpy.pieProps.mock.calls;
  return (calls[calls.length - 1][0] as { data: Array<{ key: string; bytes: number; fill: string }> }).data;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('toPlatformSlices', () => {
  it('orders the platforms by size and computes each share of the total', () => {
    const slices = toPlatformSlices(t, [gitlab, github, gitea]);
    expect(slices.map((slice) => slice.key)).toEqual(['github', 'gitlab', 'gitea']);
    expect(slices.map((slice) => slice.label)).toEqual(['GitHub', 'GitLab', 'Gitea']);
    expect(slices.map((slice) => slice.share)).toEqual(['60%', '30%', '10%']);
    expect(toPlatformSlices(t, [])).toEqual([]);
  });
});

describe('StoragePlatformChart', () => {
  it('keeps the tour anchor exactly once in every state', () => {
    const states: Array<Partial<Parameters<typeof StoragePlatformChart>[0]>> = [
      { status: 'loading', platforms: null },
      { status: 'error', platforms: null },
      { platforms: [] },
      {},
      { platforms: [github] },
    ];
    for (const state of states) {
      const utils = renderChart(state);
      expect(document.querySelectorAll('[data-tour="storage-stats-platform"]'), JSON.stringify(state)).toHaveLength(1);
      utils.unmount();
    }
  });

  it('renders the loading, error and empty states', async () => {
    const loading = renderChart({ status: 'loading', platforms: null });
    expect(loading.getByRole('status')).toHaveAttribute('aria-busy', 'true');
    loading.unmount();

    const onRetry = vi.fn();
    const user = userEvent.setup();
    const failed = renderChart({ status: 'error', platforms: null, onRetry });
    expect(failed.getByText(translations.en.storagePlatformLoadError)).toBeTruthy();
    await user.click(failed.getByRole('button', { name: translations.en.storageRetry }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    failed.unmount();

    const empty = renderChart({ platforms: [] });
    expect(empty.getByText(translations.en.storageNoPlatformData)).toBeTruthy();
    expect(empty.getByText(translations.en.storageNoPlatformDataHint)).toBeTruthy();
    empty.unmount();

    expect(renderChart({ status: 'error', platforms: null }).queryByRole('button')).toBeNull();
  });

  it('draws one sector per platform in size order and lists each platform with size and share', () => {
    renderChart({ onPlatformChange: vi.fn() });
    const data = pieData();
    expect(data.map((slice) => slice.key)).toEqual(['github', 'gitlab', 'gitea']);
    expect(data.map((slice) => slice.bytes)).toEqual([600 * MB, 300 * MB, 100 * MB]);
    const colors = testTheme.palette.mode === 'dark'
      ? ['#0fb89f', '#b88bf0', '#8bb0f0']
      : ['#0d9488', '#9a6ad2', '#5e9ad2'];
    expect(data.map((slice) => slice.fill)).toEqual(colors);
    // Several platforms: the total sits in the centre.
    expect(screen.getByText(formatSize(1000 * MB))).toBeTruthy();
    const legend = screen.getByTestId('storage-platform-legend');
    const rows = Array.from(legend.children) as HTMLElement[];
    expect(rows.map((row) => row.getAttribute('data-platform'))).toEqual(['github', 'gitlab', 'gitea']);
    expect(within(rows[0]).getByText('GitHub')).toBeTruthy();
    expect(within(rows[0]).getByText('600.0 MB')).toBeTruthy();
    expect(within(rows[0]).getByText('60%')).toBeTruthy();
    expect(within(rows[2]).getByText('10%')).toBeTruthy();
    expect(screen.getByText(translations.en.storagePlatformFilterHint)).toBeTruthy();
    expect(screen.getByText(translations.en.storagePlatformTitle)).toBeTruthy();
  });

  it('shows a single platform as a full circle that names itself', () => {
    renderChart({ platforms: [gitlab], onPlatformChange: vi.fn() });
    const data = pieData();
    expect(data).toHaveLength(1);
    expect(data[0].key).toBe('gitlab');
    // The centre label (the no-wrap span inside the donut) and the legend line both carry the name.
    const named = screen.getAllByText('GitLab');
    expect(named).toHaveLength(2);
    expect(named.some((el) => el.className.includes('MuiTypography-noWrap'))).toBe(true);
    expect(screen.getByText(translations.en.storagePlatformSingle.replace('{platform}', 'GitLab'))).toBeTruthy();
    // Nothing to filter: the filter hint is not shown for one platform.
    expect(screen.queryByText(translations.en.storagePlatformFilterHint)).toBeNull();
  });

  it('toggles the platform filter through the legend and marks the selected line', () => {
    const onPlatformChange = vi.fn();
    const utils = renderChart({ onPlatformChange, platform: 'gitlab' });
    const selected = screen.getByRole('button', { name: /GitLab/ });
    expect(selected).toHaveAttribute('aria-pressed', 'true');
    const github = screen.getByRole('button', { name: /GitHub/ });
    expect(github).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(github);
    expect(onPlatformChange).toHaveBeenCalledWith('github');
    fireEvent.click(selected);
    expect(onPlatformChange).toHaveBeenCalledWith(null);
    utils.unmount();

    // Without a handler the legend is plain text, not buttons.
    const plain = renderChart();
    expect(plain.queryByRole('button')).toBeNull();
    expect(plain.queryByText(translations.en.storagePlatformFilterHint)).toBeNull();
  });

  it('formats the hover values as sizes', () => {
    renderChart();
    const calls = rechartsSpy.tooltipProps.mock.calls;
    const tooltip = calls[calls.length - 1][0] as { formatter: (value: number, name: string) => [string, string] };
    expect(tooltip.formatter(300 * MB, 'GitLab')).toEqual(['300.0 MB', 'GitLab']);
  });
});
