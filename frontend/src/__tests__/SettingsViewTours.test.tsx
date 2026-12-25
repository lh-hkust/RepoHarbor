import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { driver } from 'driver.js';
import { createAppTheme } from '../theme/index';
import { GuidedTourProvider } from '../tours/GuidedTourProvider';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { TOURS_ENABLED_KEY, tourSeenVersionKey } from '../tours/tourStorage';
import { SettingsView } from '../components/SettingsView';
import { MockEventSource } from '../__mocks__/MockEventSource';

const theme = createAppTheme('dark', 'base');

// No popover is ever shown: the tests inspect what the provider hands over.
vi.mock('driver.js', () => ({ driver: vi.fn() }));

/** Every instance the mocked driver.js was asked for, in order. */
interface DriverSpy {
  config: Record<string, unknown> | undefined;
  drive: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}
const drivers: DriverSpy[] = [];

/** A Storage backed by a Map, so the suite owns every key. */
function installStorage() {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, String(value));
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
    get length() {
      return entries.size;
    },
    key: (index: number) => Array.from(entries.keys())[index] ?? null,
  });
}

function mockMatchMedia() {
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
}

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn(),
    updateSettings: vi.fn(),
    getPlatforms: vi.fn(),
    getPlatformQuota: vi.fn(),
    getPlatformToken: vi.fn(),
    restartServer: vi.fn(),
    toggleScheduler: vi.fn(),
    cleanupLogs: vi.fn(),
    exportConfig: vi.fn(),
    previewConfig: vi.fn(),
    importConfig: vi.fn(),
    reorderDocks: vi.fn(),
    listDocks: vi.fn(),
    gitCheck: vi.fn(),
    getLogsStats: vi.fn(),
  },
}));

vi.mock('../hooks/useSseReconnect', () => ({ useSseReconnect: vi.fn() }));
vi.mock('../components/FolderPickerModal', () => ({ FolderPickerModal: () => null }));
vi.mock('../components/DockDeleteConfirmModal', () => ({ DockDeleteConfirmModal: () => null }));
vi.mock('../components/DockEditPreviewModal', () => ({ DockEditPreviewModal: () => null }));

// The LAN owner panel mounts inside SettingsView and calls the LAN control
// plane on its own. These tests are about the tour steps around it, so the
// panel's endpoints answer safe defaults instead of a real fetch, which
// jsdom cannot resolve for a relative URL anyway.
vi.mock('../lan/lanApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lan/lanApi')>();
  return {
    ...actual,
    lanApi: {
      ...actual.lanApi,
      // Plain functions, not vi.fn with mockResolvedValue: the tests of
      // these files reset all mocks between cases, which would strip a
      // mock implementation and turn the answer into undefined.
      getStatus: async () => ({
        enabled: false,
        listening: false,
        bind_address: null,
        bind_all_interfaces: false,
        port: 8428,
        stopped_by: null,
        last_error: null,
        last_error_at: null,
        san: [],
        cert_fingerprint_sha256: null,
        sessions_count: 0,
        pending_count: 0,
      }),
      getInterfaces: async () => ({ interfaces: [] }),
      listPending: async () => ({ pending: [] }),
      listSessions: async () => ({ sessions: [] }),
    },
  };
});

const mockSettings = {
  default_proxy: null,
  cache_ttl_days: 7,
  db_path: null,
  pause_timeout_hours: 24,
  git_path: null,
  theme: 'dark',
  llm_api_key: '',
  llm_model: null,
  llm_endpoint: null,
  llm_api_format: null,
  language: 'en',
  font_size: 'base',
  log_retention_days: 30,
  log_retention_count: 1000,
  log_auto_cleanup_interval: 300,
  wizard_completed: 'true',
  scheduled_checksum_action: 'skip_mismatched',
  listen_port: 8427,
  auto_start: false,
  api_quota_threshold: 80,
  disk_space_threshold_gb: 1,
  default_landing_page: 'dashboard',
};

const configState = {
  docks: [],
  repositories: [],
  settings: null,
  schedulerStatus: { enabled: false, check_interval_secs: 300, items_with_schedule: 0, docks: [] as never[] },
  t: (key: string) => key,
  lang: 'en',
  refresh: vi.fn().mockResolvedValue(undefined),
  setLang: vi.fn(),
  refreshScheduler: vi.fn(),
} as unknown as ConfigState;

/** The settings page inside the real tours provider, as the application mounts it. */
function renderSettingsView(withProvider = true): ReturnType<typeof render> {
  const page: ReactNode = <SettingsView onToast={vi.fn()} />;
  return render(
    withProvider ? (
      <MemoryRouter initialEntries={['/settings/general']}>
        <ConfigContext.Provider value={configState}>
          <ThemeProvider theme={theme}>
            <GuidedTourProvider>{page}</GuidedTourProvider>
          </ThemeProvider>
        </ConfigContext.Provider>
      </MemoryRouter>
    ) : (
      <MemoryRouter initialEntries={['/settings/general']}>
        <ConfigContext.Provider value={configState}>
          <ThemeProvider theme={theme}>{page}</ThemeProvider>
        </ConfigContext.Provider>
      </MemoryRouter>
    ),
  );
}

beforeEach(async () => {
  mockMatchMedia();
  installStorage();
  vi.stubGlobal('EventSource', MockEventSource);
  drivers.length = 0;
  vi.mocked(driver).mockReset();
  vi.mocked(driver).mockImplementation(((config: Record<string, unknown>) => {
    const instance: DriverSpy = { config, drive: vi.fn(), destroy: vi.fn() };
    drivers.push(instance);
    return instance as never;
  }) as typeof driver);
  const { api } = await import('../api');
  vi.mocked(api.getSettings).mockResolvedValue(mockSettings as never);
  vi.mocked(api.updateSettings).mockResolvedValue(mockSettings as never);
  vi.mocked(api.getPlatforms).mockResolvedValue([] as never);
  vi.mocked(api.getPlatformQuota).mockResolvedValue({} as never);
  vi.mocked(api.getPlatformToken).mockResolvedValue({ configured: false } as never);
  vi.mocked(api.listDocks).mockResolvedValue([] as never);
  vi.mocked(api.gitCheck).mockResolvedValue({ available: true, version: '2.43.0' } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe('SettingsView help & guidance section (Wave C onboarding)', () => {
  it('shows the section inside the general tab', async () => {
    renderSettingsView();
    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    expect(screen.getByText('settingsToursSectionTitle')).toBeInTheDocument();
    expect(screen.getByText('settingsToursAutoShowLabel')).toBeInTheDocument();
    expect(screen.getByText('settingsToursAutoShowHint')).toBeInTheDocument();
    expect(screen.getByText('settingsToursReplayLabel')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'settingsToursReplayButton' })).toBeInTheDocument();
  });

  it('omits the section when the tours provider is not mounted', async () => {
    renderSettingsView(false);
    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    expect(screen.queryByText('settingsToursSectionTitle')).not.toBeInTheDocument();
  });

  it('persists the automatic-tours switch through tourStorage', async () => {
    const user = userEvent.setup();
    renderSettingsView();
    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    const section = document.querySelector('#setting-tours') as HTMLElement;
    const switchInput = within(section).getByRole('checkbox');
    await user.click(switchInput);

    await waitFor(() => expect(localStorage.getItem(TOURS_ENABLED_KEY)).toBe('false'));
  });

  it('replays the baseline tour from the section button', async () => {
    // Automatic tours off: only resetTours turns them back on, so the flip
    // proves the button ran it before starting the tour.
    localStorage.setItem(tourSeenVersionKey('tour-baseline'), '1');
    localStorage.setItem(TOURS_ENABLED_KEY, 'false');

    const user = userEvent.setup();
    renderSettingsView();
    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'settingsToursReplayButton' }));

    // resetTours ran (automatic tours are back on) and the tour started.
    expect(localStorage.getItem(TOURS_ENABLED_KEY)).toBe('true');
    expect(drivers).toHaveLength(1);
    const steps = (drivers[0].config as { steps?: { popover: { title: string } }[] }).steps ?? [];
    expect(steps.map((step) => step.popover.title)).toEqual([
      'tourBaselineStep1Title',
      'tourBaselineStep6Title',
    ]);
    // The replayed tour is recorded as seen again, after the reset cleared it.
    expect(localStorage.getItem(tourSeenVersionKey('tour-baseline'))).toBe('1');
  });
});
