import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, act, fireEvent } from '@testing-library/react';
import { renderWithTheme } from '../test-utils';
import { ConfigProvider, useConfig } from '../context/ConfigContext';
import { StartupErrorBanner } from '../components/StartupErrorBanner';
import { api } from '../api';
import type { DockListItem, Settings } from '../domain';

vi.mock('../api', () => ({
  api: {
    listDocks: vi.fn(),
    getSettings: vi.fn(),
    listRepositories: vi.fn().mockResolvedValue([]),
    getSchedulerStatus: vi.fn().mockResolvedValue(null),
  },
}));

vi.mock('../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

/** A minimal but fully typed settings payload for successful loads. */
const emptySettings: Settings = {
  default_proxy: null, cache_ttl_days: 0,
  db_path: null, pause_timeout_hours: 0,
  git_path: null, theme: null,
  llm_api_key: null, llm_model: null,
  llm_endpoint: null, llm_api_format: null,
  language: null, font_size: null,
  log_retention_days: 0, log_retention_count: 0,
  log_auto_cleanup_interval: 0,
  wizard_completed: null,
  scheduled_checksum_action: null,
  listen_port: null,
  auto_start: false,
  api_quota_threshold: 0,
  disk_space_threshold_gb: 0,
};

/**
 * T12 (ER-12): a failed startup refresh must stay visible as a persistent
 * banner with a retry, instead of the transient toast it used to fire.
 */

const captured: { retryStartup?: () => Promise<void> } = {};

function ConfigProbe() {
  captured.retryStartup = useConfig().retryStartup;
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

function renderSubject() {
  return renderWithTheme(
    <ConfigProvider>
      <StartupErrorBanner />
      <ConfigProbe />
    </ConfigProvider>,
  );
}

function mockStartupFailure(message: string) {
  vi.mocked(api.listDocks).mockRejectedValueOnce(new Error(message));
  vi.mocked(api.getSettings).mockRejectedValueOnce(new Error(message));
}

beforeEach(() => {
  // No localStorage seed: jsdom defaults to navigator.language 'en-US', so
  // the provider resolves English translations deterministically.
  captured.retryStartup = undefined;
  vi.mocked(api.listDocks).mockReset();
  vi.mocked(api.getSettings).mockReset();
});

describe('StartupErrorBanner', () => {
  it('renders a persistent error banner with the failure summary when the startup load fails', async () => {
    mockStartupFailure('backend unreachable');
    renderSubject();
    await flush();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('Startup data load failed')).toBeInTheDocument();
    expect(screen.getByText('backend unreachable')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Retry Now' })).toBeInTheDocument();
  });

  it('renders no banner when the startup load succeeds', async () => {
    vi.mocked(api.listDocks).mockResolvedValueOnce([]);
    vi.mocked(api.getSettings).mockResolvedValueOnce(emptySettings);
    renderSubject();
    await flush();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('clears the banner after a successful retry', async () => {
    mockStartupFailure('backend unreachable');
    vi.mocked(api.listDocks).mockResolvedValueOnce([]);
    vi.mocked(api.getSettings).mockResolvedValueOnce(emptySettings);
    renderSubject();
    await flush();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Retry Now' }));
    await flush();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('keeps the retry button busy while the retry runs', async () => {
    mockStartupFailure('backend unreachable');
    let releaseDocks: () => void = () => {};
    vi.mocked(api.listDocks).mockImplementationOnce(() => new Promise<DockListItem[]>(resolve => { releaseDocks = () => resolve([]); }));
    vi.mocked(api.getSettings).mockResolvedValueOnce(emptySettings);
    renderSubject();
    await flush();
    fireEvent.click(screen.getByRole('button', { name: 'Retry Now' }));
    await flush();
    expect(screen.getByRole('button', { name: 'Retry Now' })).toBeDisabled();
    await act(async () => { releaseDocks(); });
    await flush();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('hides the banner on dismiss and re-opens it on the next failure', async () => {
    mockStartupFailure('first failure');
    renderSubject();
    await flush();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The same failure stays dismissed.
    await flush();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // A fresh failure re-opens the banner even after the dismissal.
    mockStartupFailure('second failure');
    await act(async () => { await captured.retryStartup?.(); });
    await flush();
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('second failure')).toBeInTheDocument();
  });
});
