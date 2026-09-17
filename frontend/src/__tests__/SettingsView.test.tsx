import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';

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

const { mockSettings, mockDocks } = vi.hoisted(() => ({
  mockSettings: {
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
  },
  mockDocks: [
    { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
    { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: true, created_at: '', total_size: 1024, default_proxy: null, default_sync_frequency: null },
  ],
}));

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue(mockSettings),
    updateSettings: vi.fn().mockResolvedValue({}),
    getPlatforms: vi.fn().mockResolvedValue([]),
    getPlatformQuota: vi.fn().mockResolvedValue({}),
    getPlatformToken: vi.fn().mockResolvedValue({ configured: false }),
    systemValidate: vi.fn().mockResolvedValue({ valid: true, exists: false, is_dir: false }),
    systemBrowse: vi.fn().mockResolvedValue([]),
    restartServer: vi.fn().mockResolvedValue({ status: 'ok' }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: false }),
    cleanupLogs: vi.fn().mockResolvedValue({ deleted: 0 }),
    exportConfig: vi.fn().mockResolvedValue({}),
    importConfig: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    refresh: vi.fn().mockResolvedValue(undefined),
    docks: mockDocks,
    setLang: vi.fn(),
    schedulerStatus: { enabled: false, check_interval_secs: 300, items_with_schedule: 0, docks: [] },
    refreshScheduler: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ tab: 'program' }),
  useNavigate: () => vi.fn(),
  Navigate: () => null,
}));

vi.mock('../components/FolderPickerModal', () => ({ FolderPickerModal: () => null }));
vi.mock('../components/ConfirmDeleteModal', () => ({ ConfirmDeleteModal: () => null }));
vi.mock('../components/DockEditPreviewModal', () => ({ DockEditPreviewModal: () => null }));

import { SettingsView } from '../components/SettingsView';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('SettingsView', () => {
  it('renders settings page title', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
  });

  it('renders all tab labels', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('settingsProgram')).toBeInTheDocument());
    expect(screen.getByText('settingsDocks')).toBeInTheDocument();
    expect(screen.getByText('settingsAppearance')).toBeInTheDocument();
    expect(screen.getByText('settingsAdvanced')).toBeInTheDocument();
    expect(screen.getByText('settingsLogs')).toBeInTheDocument();
  });

  it('renders program tab content with settings fields', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('autoStart')).toBeInTheDocument();
      expect(screen.getByText('defaultProxy')).toBeInTheDocument();
      expect(screen.getByText('cacheTtl')).toBeInTheDocument();
    });
  });

  it('clicking Save calls api.updateSettings', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

    await waitFor(() => screen.getByText('save'));
    const saveButtons = screen.getAllByText('save');
    await user.click(saveButtons[0]);

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });
});
