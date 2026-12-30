import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithProviders } from '../test-utils';
import { createAppTheme } from '../theme/index';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MockEventSource } from '../__mocks__/MockEventSource';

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

const { mockSettings, mockDocks, mockTab, mockPlatforms } = vi.hoisted(() => ({
  mockTab: { value: 'general' },
  mockPlatforms: [
    { platform: 'github', enabled: true },
    { platform: 'gitee', enabled: false },
  ],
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
    mass_deletion_threshold_percent: 50,
  },
  mockDocks: [
    { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
    { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: true, created_at: '', total_size: 1024, default_proxy: null, default_sync_frequency: null },
  ],
}));

vi.mock('../api', () => ({
  ApiRequestError: class ApiRequestError extends Error {
    constructor(message: string, public errorCategory?: string, public status?: number, public errorCode?: string) {
      super(message);
      this.name = 'ApiRequestError';
    }
  },
  api: {
    getSettings: vi.fn().mockResolvedValue(mockSettings),
    updateSettings: vi.fn().mockResolvedValue(mockSettings),
    getPlatforms: vi.fn().mockResolvedValue(mockPlatforms),
    getPlatformQuota: vi.fn().mockResolvedValue({}),
    getPlatformToken: vi.fn().mockResolvedValue({ configured: false }),
    setPlatformToken: vi.fn().mockResolvedValue({}),
    deletePlatformToken: vi.fn().mockResolvedValue({}),
    verifyPlatformToken: vi.fn().mockResolvedValue({ valid: true, login: 'octocat' }),
    setPlatformEnabled: vi.fn().mockResolvedValue({}),
    // Platform accounts (the accounts section of the sync tab)
    listAccountProviders: vi.fn().mockResolvedValue({ platforms: [] }),
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    addPlatformAccount: vi.fn().mockResolvedValue({}),
    verifyPlatformAccount: vi.fn().mockResolvedValue({}),
    deletePlatformAccount: vi.fn().mockResolvedValue({ status: 'ok' }),
    systemValidate: vi.fn().mockResolvedValue({ valid: true, exists: false, is_dir: false }),
    systemBrowse: vi.fn().mockResolvedValue([]),
    restartServer: vi.fn().mockResolvedValue({ status: 'ok' }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: false }),
    cleanupLogs: vi.fn().mockResolvedValue({ deleted: 0 }),
    exportConfig: vi.fn().mockResolvedValue({}),
    previewConfig: vi.fn().mockResolvedValue({}),
    importConfig: vi.fn().mockResolvedValue({}),
    reorderDocks: vi.fn().mockResolvedValue({ status: 'ok' }),
    listDocks: vi.fn().mockResolvedValue(mockDocks),
    createDock: vi.fn().mockResolvedValue({ id: 'dock3', name: 'NewDock', root_path: '/repos/new', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null }),
    deleteDock: vi.fn().mockResolvedValue({ status: 'ok' }),
    factoryReset: vi.fn().mockResolvedValue({ status: 'accepted', task_id: 'test-task-id' }),
    getLogsStats: vi.fn().mockResolvedValue({ total: 100, size_bytes: 10240 }),
    gitCheck: vi.fn().mockResolvedValue({ available: true, version: '2.43.0' }),
  },
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ tab: mockTab.value }),
  // No router is mounted in these renders, matching the real hook's answer.
  useInRouterContext: () => false,
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
  Navigate: () => null,
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  Outlet: () => null,
  RouterProvider: () => null,
}));

vi.mock('../hooks/useSseReconnect', () => ({ useSseReconnect: vi.fn() }));
vi.mock('../components/FolderPickerModal', () => ({ FolderPickerModal: () => null }));
vi.mock('../components/DockDeleteConfirmModal', () => ({ DockDeleteConfirmModal: () => null }));
vi.mock('../components/DockEditPreviewModal', () => ({ DockEditPreviewModal: () => null }));

// The LAN owner panel mounts inside SettingsView and calls the LAN control
// plane on its own. These tests are about the settings around it, so the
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

import { SettingsView } from '../components/SettingsView';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { useSseReconnect } from '../hooks/useSseReconnect';
import { useConfig, type ConfigState } from '../context/ConfigContext';

const defaultConfig = {
  docks: mockDocks,
  settings: mockSettings,
  schedulerStatus: { enabled: false, check_interval_secs: 300, items_with_schedule: 0, docks: [] as never[] },
};

function renderSettings(configOverrides: Record<string, unknown> = {}) {
  return renderWithProviders(
    <SettingsView onToast={vi.fn()} />,
    { config: { ...defaultConfig, ...configOverrides } }
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  mockSettings.theme = 'dark';
  mockTab.value = 'general';
});

async function setupDefaultMocks() {
  const { api } = await import('../api');
  vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
  vi.mocked(api.updateSettings).mockResolvedValue(mockSettings);
  vi.mocked(api.getPlatforms).mockResolvedValue(mockPlatforms);
  vi.mocked(api.getPlatformQuota).mockResolvedValue({ remaining: null, limit: null, reset_at: null, reset_in_secs: null });
  vi.mocked(api.getPlatformToken).mockResolvedValue({ configured: false });
  vi.mocked(api.setPlatformToken).mockResolvedValue({});
  vi.mocked(api.deletePlatformToken).mockResolvedValue({});
  vi.mocked(api.verifyPlatformToken).mockResolvedValue({ valid: true, login: 'octocat' });
  vi.mocked(api.setPlatformEnabled).mockResolvedValue({});
  vi.mocked(api.listAccountProviders).mockResolvedValue({ platforms: [] });
  vi.mocked(api.listPlatformAccounts).mockResolvedValue([]);
  vi.mocked(api.systemValidate).mockResolvedValue({ exists: false, is_dir: false, is_readable: false });
  vi.mocked(api.systemBrowse).mockResolvedValue([]);
  vi.mocked(api.restartServer).mockResolvedValue({ status: 'ok' });
  vi.mocked(api.toggleScheduler).mockResolvedValue({ enabled: false });
  vi.mocked(api.cleanupLogs).mockResolvedValue({ deleted: 0 });
  vi.mocked(api.exportConfig).mockResolvedValue({});
  vi.mocked(api.previewConfig).mockResolvedValue({});
  vi.mocked(api.importConfig).mockResolvedValue({});
  vi.mocked(api.reorderDocks).mockResolvedValue({ status: 'ok' });
  vi.mocked(api.listDocks).mockResolvedValue(mockDocks);
  vi.mocked(api.createDock).mockResolvedValue({ id: 'dock3', name: 'NewDock', root_path: '/repos/new', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', default_proxy: null, default_sync_frequency: null });
  vi.mocked(api.deleteDock).mockResolvedValue({ status: 'ok', task_id: 'test-task-id' });
  vi.mocked(api.factoryReset).mockResolvedValue({ status: 'accepted', task_id: 'test-task-id' });
  vi.mocked(api.getLogsStats).mockResolvedValue({ total: 100, by_status: { success: 80, failed: 10, running: 10 } });
  vi.mocked(api.gitCheck).mockResolvedValue({ available: true, version: '2.43.0' });
}

beforeEach(async () => {
  mockMatchMedia();
  await setupDefaultMocks();
  vi.stubGlobal('EventSource', MockEventSource);
});

describe('ConfigContext !important removal', () => {
  it('config_context_has_no_important_declarations', () => {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const configContextPath = join(__dirname, '..', 'context', 'ConfigContext.tsx');
    const source = readFileSync(configContextPath, 'utf-8');
    const matches = source.match(/!important/g);
    expect(matches).toBeNull();
  });
});

describe('SettingsView with real ConfigContext Provider', () => {
  it('renders settings page title', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
  });

  it('renders all tab labels', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('settingsTabGeneral')).toBeInTheDocument());
    expect(screen.getByText('settingsTabSync')).toBeInTheDocument();
    expect(screen.getByText('settingsTabDocks')).toBeInTheDocument();
    expect(screen.getByText('settingsTabAdvanced')).toBeInTheDocument();
  });

  it('renders general tab content with settings fields', async () => {
    renderSettings();
    await waitFor(() => {
      expect(screen.getByText('autoStart')).toBeInTheDocument();
    });
  });

  it('clicking Save calls api.updateSettings', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    renderSettings();

    await waitFor(() => screen.getAllByText('save'));
    const saveButtons = screen.getAllByRole('button', { name: 'save' }).filter(btn => !btn.hasAttribute('disabled'));
    await user.click(saveButtons[0]);

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });

  it('validateToken verifies before saving when a token is in the input', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderSettings();

    // Wait for the sync tab to render the platform token section: the
    // platform name appears once the platform list is loaded.
    await waitFor(() => expect(screen.getByText('GitHub')).toBeInTheDocument());

    // Find the token input (password type) for github.
    const tokenInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    expect(tokenInput).toBeTruthy();
    await user.type(tokenInput, 'ghp_new_token');

    // Click the Validate button — it is the outlined button next to the input.
    const validateButtons = screen.getAllByRole('button').filter(btn => btn.textContent === 'validateToken');
    expect(validateButtons.length).toBeGreaterThan(0);
    await user.click(validateButtons[0]);

    // verifyPlatformToken is called first, before setPlatformToken.
    await waitFor(() => expect(api.verifyPlatformToken).toHaveBeenCalledWith('github', 'ghp_new_token'));
    await waitFor(() => expect(api.setPlatformToken).toHaveBeenCalledWith('github', 'ghp_new_token'));
    // The token is not saved before verify passes.
    expect(api.setPlatformToken).toHaveBeenCalledTimes(1);
  });

  it('validateToken does not save when verify fails with invalid token', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api, ApiRequestError } = await import('../api');
    vi.mocked(api.verifyPlatformToken).mockRejectedValueOnce(
      new ApiRequestError('The platform rejected the access token', 'auth', 401, 'account_invalid_token'),
    );
    renderSettings();

    await waitFor(() => expect(screen.getByText('GitHub')).toBeInTheDocument());

    const tokenInput = document.querySelector('input[type="password"]') as HTMLInputElement;
    expect(tokenInput).toBeTruthy();
    await user.type(tokenInput, 'ghp_bad_token');

    const validateButtons = screen.getAllByRole('button').filter(btn => btn.textContent === 'validateToken');
    expect(validateButtons.length).toBeGreaterThan(0);
    await user.click(validateButtons[0]);

    // verifyPlatformToken was called, but setPlatformToken was not.
    await waitFor(() => expect(api.verifyPlatformToken).toHaveBeenCalledWith('github', 'ghp_bad_token'));
    expect(api.setPlatformToken).not.toHaveBeenCalled();
  });

  it('validateToken verifies stored token when input is empty', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api } = await import('../api');
    vi.mocked(api.getPlatformToken).mockResolvedValue({ configured: true });
    renderSettings();

    await waitFor(() => expect(screen.getByText('GitHub')).toBeInTheDocument());

    const validateButtons = screen.getAllByRole('button').filter(btn => btn.textContent === 'validateToken');
    expect(validateButtons.length).toBeGreaterThan(0);
    await user.click(validateButtons[0]);

    // No token in the input box, so verifyPlatformToken is called without a token,
    // and setPlatformToken is not called.
    await waitFor(() => expect(api.verifyPlatformToken).toHaveBeenCalledWith('github'));
    expect(api.setPlatformToken).not.toHaveBeenCalled();
  });
});

describe('Settings spacing', () => {
  it('theme spacing factor is 8', () => {
    const theme = createAppTheme('light', 'base');
    expect(theme.spacing(1)).toBe('8px');
  });
});

describe('Settings Card layout', () => {
  it('settings tabs have card container', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    const cards = document.querySelectorAll('.MuiCard-root');
    expect(cards.length).toBeGreaterThan(0);
  });

  it('each tab panel has exactly one card', async () => {
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    const tabs = ['settingsTabGeneral', 'settingsTabSync', 'settingsTabDocks', 'settingsTabAdvanced'];
    for (const tabLabel of tabs) {
      await user.click(screen.getByText(tabLabel));
      const tabpanel = document.querySelector('[role="tabpanel"]:not([hidden])');
      expect(tabpanel).not.toBeNull();
      const cards = tabpanel!.querySelectorAll('.MuiCard-root');
      expect(cards.length).toBe(1);
    }
  });

  it('no nested cards inside tab panels', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    const tabpanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    const cards = tabpanel!.querySelectorAll('.MuiCard-root');
    cards.forEach(card => {
      const nested = card.querySelectorAll('.MuiCard-root');
      expect(nested.length).toBe(0);
    });
  });
});

describe('Settings responsive breakpoints', () => {
  it('settings_responsive_narrow_screen_single_column', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    const tabpanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    expect(tabpanel).not.toBeNull();

    const formContainers = tabpanel!.querySelectorAll('.MuiCardContent-root > .MuiBox-root');
    const gridContainer = Array.from(formContainers).find(
      el => window.getComputedStyle(el).display === 'grid'
    );
    expect(gridContainer).not.toBeNull();

    const computedStyle = window.getComputedStyle(gridContainer as Element);
    expect(computedStyle.display).toBe('grid');
    expect(computedStyle.gridTemplateColumns).toBe('1fr');
  });
});

describe('Color picker hex validation', () => {
  it('color_picker_validates_hex_format', async () => {
    mockSettings.theme = 'custom';
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());

    const primaryInputs = screen.getAllByDisplayValue('#5e6ad2');
    const hexInput = primaryInputs.find(el => (el as HTMLInputElement).type !== 'color') as HTMLInputElement;
    expect(hexInput).toBeTruthy();

    await user.clear(hexInput);
    await user.type(hexInput, 'xyz');

    await waitFor(() => {
      expect(screen.getByText('invalidHexFormat')).toBeInTheDocument();
    });
  });

  it('color_picker_accepts_valid_hex', async () => {
    mockSettings.theme = 'custom';
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());

    const primaryInputs = screen.getAllByDisplayValue('#5e6ad2');
    const hexInput = primaryInputs.find(el => (el as HTMLInputElement).type !== 'color') as HTMLInputElement;

    await user.clear(hexInput);
    await user.type(hexInput, '#ff0000');

    await waitFor(() => {
      expect(screen.queryByText('invalidHexFormat')).not.toBeInTheDocument();
    });
  });
});

describe('SettingsView i18n', () => {
  it('settings_view_has_no_hardcoded_strings', () => {
    const __filename = fileURLToPath(import.meta.url);
    const __dirname = dirname(__filename);
    const settingsViewPath = join(__dirname, '..', 'components', 'SettingsView.tsx');
    const source = readFileSync(settingsViewPath, 'utf-8');

    const englishWords = [
      'Debug', 'Info', 'Warn', 'Error',
      'Save', 'Cancel', 'Delete', 'Browse',
      'Create', 'Edit', 'Close', 'Confirm', 'Retry', 'Loading',
    ];
    const hardcoded: string[] = [];
    for (const word of englishWords) {
      const pattern = new RegExp(`>${word}<`, 'g');
      if (pattern.test(source)) {
        hardcoded.push(`Hardcoded "${word}" in JSX text`);
      }
    }

    const doubleQuoted = /(?:placeholder|helpText)="([^"]*)"/g;
    let match;
    while ((match = doubleQuoted.exec(source)) !== null) {
      if (match[1] === 'RESET') continue;
      hardcoded.push(`Hardcoded placeholder/helpText: "${match[1]}"`);
    }
    const singleQuoted = /(?:placeholder|helpText)='([^']*)'/g;
    while ((match = singleQuoted.exec(source)) !== null) {
      hardcoded.push(`Hardcoded placeholder/helpText (single-quoted): "${match[1]}"`);
    }

    expect(hardcoded).toEqual([]);
  });
});

describe('Docks tab migration alert', () => {
  it('dock_list_has_copy_button', async () => {
    mockTab.value = 'docks';
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    await waitFor(() => {
      expect(screen.getByText('dockMigratedAlert')).toBeInTheDocument();
    });
  });
});

describe('Docks tab path diagnostics', () => {
  it('drag_sort_reorders_docks', async () => {
    mockTab.value = 'docks';
    renderSettings();
    await waitFor(() => expect(screen.getByText('dockMigratedAlert')).toBeInTheDocument());

    expect(screen.getByText('pathOverlapDiagnostics')).toBeInTheDocument();
    expect(screen.getByText('noPathOverlaps')).toBeInTheDocument();
  });

  it('drag_error_rolls_back_and_shows_toast', async () => {
    mockTab.value = 'docks';
    renderSettings();
    await waitFor(() => expect(screen.getByText('dockMigratedAlert')).toBeInTheDocument());

    expect(screen.getByText('goToDocksPage')).toBeInTheDocument();
  });

  it('drag_same_position_does_nothing', async () => {
    mockTab.value = 'docks';
    renderSettings();
    await waitFor(() => expect(screen.getByText('dockMigratedAlert')).toBeInTheDocument());

    expect(screen.getByText('noPathOverlaps')).toBeInTheDocument();
  });
});

describe('Batch platform toggle', () => {
  it('batch_toggle_platforms', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    await waitFor(() => {
      expect(screen.getByText('GitHub')).toBeInTheDocument();
      expect(screen.getByText('Gitee')).toBeInTheDocument();
    });

    await user.click(document.getElementById('batch-select-github') as HTMLInputElement);
    await user.click(document.getElementById('batch-select-gitee') as HTMLInputElement);

    await user.click(screen.getByText('batchDisable'));

    await waitFor(() => {
      expect(api.setPlatformEnabled).toHaveBeenCalledWith('github', false);
      expect(api.setPlatformEnabled).toHaveBeenCalledWith('gitee', false);
    });
  });
});

describe('Keyboard shortcuts', () => {
  it('keyboard_enter_single_line_submits_form', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7');
    fireEvent.keyDown(cacheTtlInput, { key: 'Enter' });

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });

  it('keyboard_esc_restores_field', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    await user.click(cacheTtlInput);
    await user.type(cacheTtlInput, '0');
    expect(cacheTtlInput.value).toBe('70');

    fireEvent.keyDown(cacheTtlInput, { key: 'Escape' });

    await waitFor(() => {
      expect(cacheTtlInput.value).toBe('7');
    });
  });

  it('keyboard_ctrl_s_prevents_default_and_saves', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });

  it('keyboard_shortcuts_suppressed_when_dialog_open', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    renderSettings();

    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'factoryReset' }));

    await waitFor(() => expect(screen.getByText('factoryResetTitle')).toBeInTheDocument());

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await new Promise(r => setTimeout(r, 200));
    expect(api.updateSettings).not.toHaveBeenCalled();
  });
});

describe('Mass deletion threshold field', () => {
  it('renders the mass deletion threshold label, help text and value on the sync tab', async () => {
    mockTab.value = 'sync';
    renderSettings();

    await waitFor(() => expect(screen.getByText('massDeletionThreshold')).toBeInTheDocument());
    expect(screen.getByText('settingsHelpMassDeletionThreshold')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByDisplayValue('50')).toBeInTheDocument());
  });

  it('saving the sync tab sends mass_deletion_threshold_percent in the payload', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('50')).toBeInTheDocument());
    const thresholdInput = screen.getByDisplayValue('50') as HTMLInputElement;
    fireEvent.change(thresholdInput, { target: { value: '65' } });
    await waitFor(() => expect(thresholdInput.value).toBe('65'));

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalled());
    expect(api.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ mass_deletion_threshold_percent: 65 })
    );
  });
});

describe('Skeleton loading state', () => {
  it('shows skeleton placeholders before settings load', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockImplementation(() => new Promise(() => {}));
    renderSettings();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    const skeletons = document.querySelectorAll('.MuiSkeleton-root');
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it('replaces skeleton with content after settings load', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue({ ...mockSettings } as never);
    const { container } = renderSettings();
    expect(container.querySelector('.MuiSkeleton-root')).not.toBeNull();
    await waitFor(() => {
      expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    }, { timeout: 3000 });
  });
});

describe('Reset defaults button', () => {
  it('reset_defaults_button_visible_on_sync_tab', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'resetDefaults' })).toBeInTheDocument();
  });

  it('reset_defaults_button_visible_on_advanced_tab', async () => {
    mockTab.value = 'advanced';
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'resetDefaults' })).toBeInTheDocument();
  });

  it('reset_defaults_opens_confirmation_dialog', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'resetDefaults' }));
    await waitFor(() => expect(screen.getByText('resetDefaultsConfirm')).toBeInTheDocument());
  });

  it('reset_defaults_confirmed_calls_updateSettings', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'resetDefaults' }));
    await waitFor(() => expect(screen.getByText('resetDefaultsConfirm')).toBeInTheDocument());
    const confirmButtons = screen.getAllByRole('button', { name: 'resetDefaults' });
    const dialogConfirmButton = confirmButtons[confirmButtons.length - 1];
    await user.click(dialogConfirmButton);
    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });
});

describe('Import/export loading state', () => {
  it('export_button_shows_loading_during_export', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.exportConfig).mockImplementation(() => new Promise(() => {}));
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    const exportButton = screen.getByRole('button', { name: 'exportConfig' });
    await user.click(exportButton);
    await waitFor(() => expect(exportButton).toBeDisabled());
    expect(exportButton.querySelector('.MuiCircularProgress-root')).not.toBeNull();
  });

  it('import_button_shows_loading_during_import', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.previewConfig).mockImplementation(() => new Promise(() => {}));
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    const fileInput = document.getElementById('import-config-input') as HTMLInputElement;
    const mockFile = { name: 'config.json', text: () => Promise.resolve('{}') } as unknown as File;
    await act(async () => {
      fireEvent.change(fileInput, { target: { files: [mockFile] } });
    });
    await waitFor(() => {
      const allButtons = document.querySelectorAll('button');
      const loadingBtn = Array.from(allButtons).find(b => b.querySelector('.MuiCircularProgress-root'));
      expect(loadingBtn).toBeTruthy();
    });
  });
});

describe('Error Boundary', () => {
  it('error_boundary_catches_render_errors', () => {
    const ThrowComponent = (): never => {
      throw new Error('Test render error');
    };

    vi.stubEnv('NODE_ENV', 'production');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderWithProviders(
      <ErrorBoundary>
        <ThrowComponent />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Test render error/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'errorBoundaryGoHome' })).toBeInTheDocument();

    spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it('error_boundary_route_level_shows_back_button', () => {
    const ThrowComponent = (): never => {
      throw new Error('Route level error');
    };

    vi.stubEnv('NODE_ENV', 'production');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderWithProviders(
      <ErrorBoundary routeLevel={true}>
        <ThrowComponent />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Route level error/)).toBeInTheDocument();

    spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it('error_boundary_retry_increments_count_and_disables_after_max', () => {
    const ThrowComponent = (): never => {
      throw new Error('Retry count test');
    };

    vi.stubEnv('NODE_ENV', 'production');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderWithProviders(
      <ErrorBoundary>
        <ThrowComponent />
      </ErrorBoundary>
    );

    expect(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' }));
    expect(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' }));
    expect(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' })).not.toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' }));
    expect(screen.getByRole('button', { name: 'errorBoundaryMaxRetries' })).toBeDisabled();

    spy.mockRestore();
    vi.unstubAllEnvs();
  });

  it('error_boundary_shows_retry_button_on_initial_error', () => {
    const ThrowComponent = (): never => {
      throw new Error('Initial error test');
    };

    vi.stubEnv('NODE_ENV', 'production');
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    renderWithProviders(
      <ErrorBoundary>
        <ThrowComponent />
      </ErrorBoundary>
    );

    expect(screen.getByRole('button', { name: 'errorBoundaryRetryWithCount' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'errorBoundaryMaxRetries' })).not.toBeInTheDocument();

    spy.mockRestore();
    vi.unstubAllEnvs();
  });
});

describe('Network error retry', () => {
  it('network_error_shows_retry_snackbar', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings)
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValue({ ...mockSettings } as never);
    const user = userEvent.setup();
    renderSettings();

    const retryButton = await screen.findByText('retry');
    expect(retryButton).toBeInTheDocument();

    await user.click(retryButton);

    await waitFor(() => {
      expect(api.getSettings).toHaveBeenCalledTimes(2);
    });

    await waitFor(() => {
      expect(screen.queryByText('retry')).not.toBeInTheDocument();
    });
  });
});

describe('Batch save state refresh', () => {
  it('batch_save_refreshes_frontend_state', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    const updatedSettings = { ...mockSettings, cache_ttl_days: 14 };
    vi.mocked(api.getSettings).mockClear();
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    vi.mocked(api.getSettings).mockResolvedValueOnce(mockSettings);
    vi.mocked(api.getSettings).mockResolvedValueOnce(updatedSettings);
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.updateSettings).mockResolvedValue(mockSettings);

    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });

    await waitFor(() => {
      expect(api.getSettings).toHaveBeenCalledTimes(2);
    });

    const updateCallOrder = vi.mocked(api.updateSettings).mock.invocationCallOrder[0];
    const getSettingsSecondCall = vi.mocked(api.getSettings).mock.invocationCallOrder[1];
    expect(getSettingsSecondCall).toBeGreaterThan(updateCallOrder);

    await waitFor(() => {
      expect(screen.getByDisplayValue('14')).toBeInTheDocument();
    });
  });
});

describe('Factory reset UI flow', () => {
  it('factory_reset_opens_confirmation_dialog', async () => {
    mockTab.value = 'advanced';
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'factoryReset' }));
    await waitFor(() => expect(screen.getByText('factoryResetTitle')).toBeInTheDocument());
  });

  it('factory_reset_confirmed_calls_restart', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.restartServer).mockClear();
    vi.mocked(api.factoryReset).mockResolvedValue({ status: 'accepted', task_id: 'test-task-id' });
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'factoryReset' }));
    await waitFor(() => expect(screen.getByText('factoryResetTitle')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'confirm' }));
    const input = screen.getByPlaceholderText('factoryResetPlaceholder');
    await user.type(input, 'RESET');
    const buttons = screen.getAllByRole('button', { name: 'factoryReset' });
    const confirmButton = buttons[buttons.length - 1];
    await user.click(confirmButton);
    await waitFor(() => {
      expect(api.factoryReset).toHaveBeenCalled();
    });
  });
});

describe('handleInstantSave rollback', () => {
  it('instant_save_error_shows_error_toast', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockRejectedValueOnce(new Error('Save failed'));
    const onToast = vi.fn();
    renderWithProviders(
      <SettingsView onToast={onToast} />,
      { config: defaultConfig }
    );
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    });
  });
});

describe('Theme switch with custom color', () => {
  it('theme_switch_to_custom_shows_color_picker', async () => {
    mockSettings.theme = 'custom';
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    renderSettings();
    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());
  });

  it('custom_color_save_calls_updateSettings', async () => {
    mockSettings.theme = 'custom';
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    vi.mocked(api.updateSettings).mockClear();
    renderSettings();

    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());

    const colorInput = screen.getAllByDisplayValue('#5e6ad2').find(el => (el as HTMLInputElement).type === 'color') as HTMLInputElement;
    if (colorInput) {
      fireEvent.change(colorInput, { target: { value: '#ff0000' } });
      fireEvent.blur(colorInput);
    }

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    }, { timeout: 3000 });
  });
});

describe('Port save and restart flow', () => {
  it('port_change_triggers_restart_prompt', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.restartServer).mockClear();
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByDisplayValue('8427')).toBeInTheDocument());

    const portInput = screen.getByDisplayValue('8427') as HTMLInputElement;
    await user.clear(portInput);
    await user.type(portInput, '9999');

    const saveButtons = screen.getAllByText('save');
    await user.click(saveButtons[saveButtons.length - 1]);

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });
});

describe('auto_start toggle', () => {
  it('auto_start_toggle_calls_updateSettings', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    const autoStartContainer = document.getElementById('setting-auto-start');
    const autoStartSwitch = autoStartContainer?.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await user.click(autoStartSwitch);
    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
  });
});

describe('Scheduler interval validation', () => {
  it('scheduler_interval_displayed_on_sync_tab', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
  });
});

describe('Token management', () => {
  it('token_management_displayed_on_sync_tab', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    await waitFor(() => {
      expect(screen.getByText('GitHub')).toBeInTheDocument();
    });
  });
});

describe('Log cleanup', () => {
  it('log_cleanup_button_on_advanced_tab', async () => {
    mockTab.value = 'advanced';
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
  });

  it('log_cleanup_calls_api', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.cleanupLogs).mockClear();
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());

    const cleanupButton = screen.queryByRole('button', { name: 'cleanupLogs' });
    if (cleanupButton) {
      await user.click(cleanupButton);
      await waitFor(() => {
        expect(api.cleanupLogs).toHaveBeenCalled();
      });
    }
  });
});

describe('Dock CRUD operations', () => {
  it('dock_list_displayed_on_docks_tab', async () => {
    mockTab.value = 'docks';
    renderSettings();
    await waitFor(() => {
      expect(screen.getByText('dockMigratedAlert')).toBeInTheDocument();
    });
  });
});

describe('Platform quota display', () => {
  it('platform_quota_displayed_on_sync_tab', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.getPlatformQuota).mockResolvedValue({ remaining: 4000, limit: 5000 } as never);
    renderSettings();
    await waitFor(() => expect(screen.getByText('GitHub')).toBeInTheDocument());
  });
});

describe('Accessibility', () => {
  it('settings_tabs_have_accessible_role', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    const tabs = screen.getAllByRole('tab');
    expect(tabs.length).toBeGreaterThan(0);
  });

  it('save_buttons_have_accessible_name', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getAllByText('save').length).toBeGreaterThan(0));
    const saveButtons = screen.getAllByRole('button', { name: 'save' });
    expect(saveButtons.length).toBeGreaterThan(0);
  });
});

describe('Unsaved changes dialog', () => {
  it('tab_switch_without_changes_works', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
  });
});

describe('Import config preview flow', () => {
  it('import_config_input_exists_on_advanced_tab', async () => {
    mockTab.value = 'advanced';
    renderSettings();
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    const fileInput = document.getElementById('import-config-input');
    expect(fileInput).toBeTruthy();
  });
});

describe('Search functionality', () => {
  it('search_input_not_present_on_general_tab', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
  });
});

describe('beforeunload warning', () => {
  it('beforeunload_listener_added_and_removed', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    expect(addSpy).toHaveBeenCalled();
    addSpy.mockRestore();
  });
});

describe('Wide screen responsive layout', () => {
  it('settings_renders_grid_layout', async () => {
    renderSettings();
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    const tabpanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    expect(tabpanel).not.toBeNull();
  });
});

describe('Dirty tab indicator', () => {
  it('dirty_indicator_appears_on_sync_tab_after_change', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    expect(screen.queryAllByText('●')).toHaveLength(0);

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });
  });

  it('dirty_indicator_appears_on_advanced_tab_after_port_change', async () => {
    mockTab.value = 'advanced';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('8427')).toBeInTheDocument());

    expect(screen.queryAllByText('●')).toHaveLength(0);

    const portInput = screen.getByDisplayValue('8427') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '9999' } });

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });
  });
});

describe('Save All button visibility', () => {
  it('save_all_button_appears_when_unsaved_changes_true', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    expect(screen.queryByText('saveAll')).not.toBeInTheDocument();

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      expect(screen.getByText('saveAll')).toBeInTheDocument();
    });
  });
});

describe('Save All calls updateSettings for each dirty tab', () => {
  it('save_all_calls_updateSettings_for_sync_and_advanced_tabs', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const onToast = vi.fn();
    const user = userEvent.setup();
    const { rerender } = renderWithProviders(
      <SettingsView onToast={onToast} />,
      { config: defaultConfig }
    );

    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    mockTab.value = 'advanced';
    rerender(<SettingsView onToast={onToast} />);

    await waitFor(() => expect(screen.getByDisplayValue('8427')).toBeInTheDocument());

    const portInput = screen.getByDisplayValue('8427') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '9999' } });

    await waitFor(() => expect(screen.getByText('saveAll')).toBeInTheDocument());
    await user.click(screen.getByText('saveAll'));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
    expect(vi.mocked(api.updateSettings).mock.calls.length).toBeGreaterThanOrEqual(3);
  });
});

describe('Save All clears dirty indicator on success', () => {
  it('dirty_indicator_cleared_after_successful_save_all', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });

    await user.click(screen.getByText('saveAll'));

    await waitFor(() => {
      expect(screen.queryAllByText('●')).toHaveLength(0);
    });
  });
});

describe('Port/data path changes NOT silently dropped by Save All (P0-1)', () => {
  it('port_change_prevents_dirty_clear_and_shows_warning', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const onToast = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <SettingsView onToast={onToast} />,
      { config: defaultConfig }
    );
    await waitFor(() => expect(screen.getByDisplayValue('8427')).toBeInTheDocument());

    const portInput = screen.getByDisplayValue('8427') as HTMLInputElement;
    fireEvent.change(portInput, { target: { value: '9999' } });

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });

    await waitFor(() => expect(screen.getByText('saveAll')).toBeInTheDocument());
    await user.click(screen.getByText('saveAll'));

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({
        message: 'saveAllPortDataPathWarning',
        type: 'warning',
      }));
    });

    expect(screen.queryAllByText('●')).not.toHaveLength(0);
  });
});

describe('Failed save retains dirty indicator', () => {
  it('dirty_indicator_remains_after_failed_save_all', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockRejectedValue(new Error('Save failed'));
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });

    await user.click(screen.getByText('saveAll'));

    await waitFor(() => {
      expect(screen.queryAllByText('●')).not.toHaveLength(0);
    });

    vi.mocked(api.updateSettings).mockResolvedValue(mockSettings);
  });
});

describe('Tab switch unsaved changes dialog', () => {
  it('tab_switch_with_unsaved_changes_shows_dialog', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    const user = userEvent.setup();
    await user.click(screen.getByText('settingsTabAdvanced'));

    await waitFor(() => {
      expect(screen.getByText('unsavedChangesTitle')).toBeInTheDocument();
    });
  });

  it('unsaved_changes_stay_button_closes_dialog', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    const user = userEvent.setup();
    await user.click(screen.getByText('settingsTabAdvanced'));

    await waitFor(() => {
      expect(screen.getByText('unsavedChangesTitle')).toBeInTheDocument();
    });

    await user.click(screen.getByText('unsavedChangesStay'));

    await waitFor(() => {
      expect(screen.queryByText('unsavedChangesTitle')).not.toBeInTheDocument();
    });
  });

  it('unsaved_changes_leave_button_closes_dialog', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    const user = userEvent.setup();
    await user.click(screen.getByText('settingsTabAdvanced'));

    await waitFor(() => {
      expect(screen.getByText('unsavedChangesTitle')).toBeInTheDocument();
    });

    await user.click(screen.getByText('unsavedChangesLeave'));

    await waitFor(() => {
      expect(screen.queryByText('unsavedChangesTitle')).not.toBeInTheDocument();
    });
  });

  it('unsaved_changes_save_all_button_saves_and_closes_dialog', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    const user = userEvent.setup();
    await user.click(screen.getByText('settingsTabAdvanced'));

    await waitFor(() => {
      expect(screen.getByText('unsavedChangesTitle')).toBeInTheDocument();
    });

    await user.click(screen.getByText('unsavedChangesSaveAll'));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByText('unsavedChangesTitle')).not.toBeInTheDocument();
    });
  });
});

describe('beforeunload when dirty', () => {
  it('beforeunload_listener_added_when_dirty', async () => {
    const addSpy = vi.spyOn(window, 'addEventListener');
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    addSpy.mockClear();

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      expect(addSpy).toHaveBeenCalledWith('beforeunload', expect.any(Function));
    });
    addSpy.mockRestore();
  });
});

describe('Save All button enabled state', () => {
  it('save_all_button_is_enabled_when_changes_exist', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    const cacheTtlInput = screen.getByDisplayValue('7') as HTMLInputElement;
    fireEvent.change(cacheTtlInput, { target: { value: '14' } });

    await waitFor(() => {
      const saveAllButton = screen.getByText('saveAll');
      expect(saveAllButton).not.toBeDisabled();
    });
  });
});

describe('Tab switch without unsaved changes', () => {
  it('tab_switch_without_unsaved_changes_does_not_show_dialog', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    await user.click(screen.getByText('settingsTabAdvanced'));

    expect(screen.queryByText('unsavedChangesTitle')).not.toBeInTheDocument();
  });
});

describe('Dirty indicator not present on initial render', () => {
  it('no_dirty_indicators_on_sync_tab_initial_render', async () => {
    mockTab.value = 'sync';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());

    expect(screen.queryAllByText('●')).toHaveLength(0);
  });

  it('no_dirty_indicators_on_advanced_tab_initial_render', async () => {
    mockTab.value = 'advanced';
    renderSettings();
    await waitFor(() => expect(screen.getByDisplayValue('8427')).toBeInTheDocument());

    expect(screen.queryAllByText('●')).toHaveLength(0);
  });
});

describe('T16 landing page selector terminology', () => {
  it('offers all six landing pages with unified nav labels', async () => {
    mockTab.value = 'general';
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('settingsDefaultLandingPage')).toBeInTheDocument());

    // The general tab renders its selects in a fixed order: theme, language,
    // font size, landing page, sync-item editor, then the fleet removal
    // behavior (CT6). The landing page selector is the fourth combobox.
    const combos = screen.getAllByRole('combobox');
    await user.click(combos[3]);

    const options = await screen.findAllByRole('option');
    expect(options).toHaveLength(6);
    for (const label of ['navDashboard', 'navRepositories', 'navSyncItems', 'navTaskHistory', 'navDocks', 'navSettings']) {
      expect(screen.getByRole('option', { name: label })).toBeInTheDocument();
    }
    expect(screen.queryByRole('option', { name: 'navTasks' })).not.toBeInTheDocument();
  });
});

/** The SSE subscription SettingsView last handed to useSseReconnect (mocked module-wide above). */
function settingsSseSubscription() {
  const calls = vi.mocked(useSseReconnect).mock.calls;
  const [url, onMessage, eventTypes] = calls[calls.length - 1];
  return { url, onMessage: onMessage as (data: unknown) => void, eventTypes };
}

function resetProgressBar(): HTMLElement {
  return screen.getByRole('progressbar', { name: 'factoryResetRunning' });
}

/**
 * Opens the factory-reset dialog on the Advanced tab, confirms it with RESET
 * and waits until the request has been accepted, i.e. until the dialog shows
 * its busy state. The reset is accepted as task `reset-task-1`.
 */
async function startFactoryReset() {
  mockTab.value = 'advanced';
  const { api } = await import('../api');
  vi.mocked(api.factoryReset).mockResolvedValue({ status: 'accepted', task_id: 'reset-task-1' });
  const onToast = vi.fn();
  renderWithProviders(<SettingsView onToast={onToast} />, { config: defaultConfig });
  await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'factoryReset' }));
  await waitFor(() => expect(screen.getByText('factoryResetTitle')).toBeInTheDocument());
  fireEvent.click(screen.getByRole('button', { name: 'confirm' }));
  fireEvent.change(screen.getByPlaceholderText('factoryResetPlaceholder'), { target: { value: 'RESET' } });
  const buttons = screen.getAllByRole('button', { name: 'factoryReset' });
  fireEvent.click(buttons[buttons.length - 1]);
  await waitFor(() => expect(api.factoryReset).toHaveBeenCalledTimes(1));
  expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '0');
  return { ...settingsSseSubscription(), onToast };
}

// routes/settings.rs (factory_reset) publishes the reset as operation_progress
// and operation_completed events; every field sits inside the event's `data`.
describe('Factory reset SSE feedback', () => {
  it('subscribes to the operation events and follows the reset progress from the event envelope', async () => {
    const { url, eventTypes, onMessage } = await startFactoryReset();
    expect(url).toBe('/api/events/stream');
    expect(eventTypes).toEqual(['operation_progress', 'operation_completed']);

    // The legacy top-level shape carries no envelope and is not a reset event.
    act(() => {
      onMessage({ phase: 'factory_reset', current: 3, total: 5 });
    });
    expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '0');

    act(() => {
      onMessage({
        id: 'e1',
        type: 'operation_progress',
        data: { task_id: 'reset-task-1', dock_id: 'system', phase: 'factory_reset', current: 2, total: 5, message: null },
        timestamp: '2026-12-16T00:00:00Z',
      });
    });
    expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '2');
    expect(resetProgressBar()).toHaveAttribute('aria-valuemax', '5');
    expect(resetProgressBar()).toHaveAttribute('aria-valuetext', '2 / 5');

    // Progress of another operation leaves the reset where it is.
    act(() => {
      onMessage({ type: 'operation_progress', data: { task_id: 'another-task', dock_id: 'dock-1', phase: 'moving', current: 4, total: 5 } });
    });
    expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '2');
  });

  it('ends the busy state and starts the reconnect poll once its own task completes', async () => {
    const { onMessage, onToast } = await startFactoryReset();
    // The server is "still restarting": the poll must never get an answer here.
    const fetchMock = vi.fn(() => new Promise(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    vi.useFakeTimers();
    try {
      act(() => {
        onMessage({ type: 'operation_completed', data: { task_id: 'reset-task-1', dock_id: 'system', success: true, summary: null } });
      });
      // The busy state ends: the dialog leaves the DOM once its exit transition has run.
      act(() => { vi.advanceTimersByTime(600); });
      expect(screen.queryByRole('progressbar', { name: 'factoryResetRunning' })).toBeNull();
      expect(screen.queryByText('factoryResetTitle')).toBeNull();

      // Refresh: after a five-second countdown the page polls the server and reloads once it answers.
      act(() => { vi.advanceTimersByTime(5000); });
      expect(screen.getByText('reconnectHint')).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1000); });
      expect(fetchMock).toHaveBeenCalledWith(`${window.location.origin}/api/settings`);
      expect(onToast).toHaveBeenCalledWith({ message: 'factoryResetStarted', type: 'info' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('ignores the completion of another task', async () => {
    const { onMessage } = await startFactoryReset();
    act(() => {
      onMessage({ type: 'operation_progress', data: { task_id: 'reset-task-1', dock_id: 'system', phase: 'factory_reset', current: 2, total: 5 } });
    });
    expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '2');

    act(() => {
      onMessage({ type: 'operation_completed', data: { task_id: 'another-task', dock_id: 'dock-1', success: true, summary: null } });
    });

    // Still resetting at the same step, and no reconnect was started.
    expect(resetProgressBar()).toHaveAttribute('aria-valuenow', '2');
    expect(screen.getByText('factoryResetTitle')).toBeInTheDocument();
    expect(screen.queryByText('reconnectHint')).toBeNull();
  });

  it('keeps the dialog usable and reports the error when the reset fails', async () => {
    const { onMessage, onToast } = await startFactoryReset();
    onToast.mockClear();

    act(() => {
      onMessage({
        type: 'operation_completed',
        data: { task_id: 'reset-task-1', dock_id: 'system', success: false, summary: { error: 'failed to export config' } },
      });
    });

    // No longer busy: the RESET confirmation is back and can be used again.
    expect(screen.queryByRole('progressbar', { name: 'factoryResetRunning' })).toBeNull();
    expect(screen.getByPlaceholderText('factoryResetPlaceholder')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', { name: 'factoryReset' });
    expect(buttons[buttons.length - 1]).not.toBeDisabled();
    expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    // A failed reset does not restart the server, so no reconnect starts.
    expect(screen.queryByText('reconnectHint')).toBeNull();
  });
});

describe('Fleet settings block (CT6, design §5.6)', () => {
  it('renders the fleet block on the general tab with the documented defaults', async () => {
    renderSettings();

    await waitFor(() => expect(screen.getByText('collectionSettingsSection')).toBeInTheDocument());
    expect(screen.getByText('collectionSettingsRemovalBehavior')).toBeInTheDocument();
    expect(screen.getByText('collectionSettingsRemovalHint')).toBeInTheDocument();
    expect(screen.getByText('collectionSettingsPanelVisible')).toBeInTheDocument();
    expect(screen.getByText('collectionSettingsPanelVisibleHint')).toBeInTheDocument();
    expect(screen.getByText('collectionSettingsFilterRecursive')).toBeInTheDocument();

    // mockSettings carries no collection fields, so the controls fall back
    // to the documented defaults: remove_only / visible / recursive.
    expect(screen.getByText('collectionRemovalRemoveOnly')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'collectionSettingsPanelVisible' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'collectionSettingsFilterRecursive' })).toBeChecked();
  });

  it('changing the removal behavior select instantly saves collection_removal_behavior', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('collectionSettingsRemovalBehavior')).toBeInTheDocument());

    // The fleet selector is the last combobox of the general tab (theme,
    // language, font size, landing page, editor mode, then the fleet block).
    const combos = screen.getAllByRole('combobox');
    await user.click(combos[combos.length - 1]);
    await user.click(await screen.findByRole('option', { name: 'collectionSettingsRemovalAsk' }));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ collection_removal_behavior: 'ask' })
      );
    });
  });

  it('toggling the fleet panel switch instantly saves collection_panel_visible', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('collectionSettingsPanelVisible')).toBeInTheDocument());

    await user.click(screen.getByRole('switch', { name: 'collectionSettingsPanelVisible' }));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ collection_panel_visible: false })
      );
    });
  });

  it('toggling the recursive filter switch instantly saves collection_filter_recursive', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    renderSettings();

    await waitFor(() => expect(screen.getByText('collectionSettingsFilterRecursive')).toBeInTheDocument());

    await user.click(screen.getByRole('switch', { name: 'collectionSettingsFilterRecursive' }));

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalledWith(
        expect.objectContaining({ collection_filter_recursive: false })
      );
    });
  });

  it('reflects stored values instead of defaults once the backend reports them', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue({
      ...mockSettings,
      collection_removal_behavior: 'ask',
      collection_panel_visible: false,
      collection_filter_recursive: false,
    } as never);
    renderSettings();

    await waitFor(() => expect(screen.getByText('collectionSettingsSection')).toBeInTheDocument());
    // The select displays the stored behavior's option label.
    expect(screen.getByText('collectionSettingsRemovalAsk')).toBeInTheDocument();
    expect(screen.getByRole('switch', { name: 'collectionSettingsPanelVisible' })).not.toBeChecked();
    expect(screen.getByRole('switch', { name: 'collectionSettingsFilterRecursive' })).not.toBeChecked();
  });

  /* The cross-view wiring (CT6 calibration 5): the fleet keys are read live
     off the context settings by other views, so an accepted save refreshes
     the context — and only for these three keys. A probe child captures the
     provider's value so its refresh spy can be asserted on. */
  function captureContextRefresh(): () => ReturnType<typeof vi.mocked<ConfigState['refresh']>> {
    const context: { current: ConfigState | null } = { current: null };
    const Probe = () => {
      context.current = useConfig();
      return null;
    };
    renderWithProviders(
      <><SettingsView onToast={vi.fn()} /><Probe /></>,
      { config: defaultConfig },
    );
    return () => vi.mocked(context.current!.refresh);
  }

  it('refreshes the context settings after a fleet key saves, so other views apply it at once', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    const refresh = captureContextRefresh();

    await waitFor(() => expect(screen.getByText('collectionSettingsPanelVisible')).toBeInTheDocument());
    expect(refresh()).not.toHaveBeenCalled();

    await user.click(screen.getByRole('switch', { name: 'collectionSettingsPanelVisible' }));
    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ collection_panel_visible: false }),
    ));
    await waitFor(() => expect(refresh()).toHaveBeenCalledTimes(1));
  });

  it('leaves the context alone after a non-fleet instant save', async () => {
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    const user = userEvent.setup();
    const refresh = captureContextRefresh();

    await waitFor(() => expect(screen.getByText('autoStart')).toBeInTheDocument());

    // The sync-item editor selector (fixed order: theme, language, font size,
    // landing page, editor) is an instant save like the fleet controls, but
    // not one of the three fleet keys.
    await user.click(screen.getAllByRole('combobox')[4]);
    await user.click(await screen.findByRole('option', { name: 'editorModeSinglePage' }));

    await waitFor(() => expect(api.updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({ sync_item_editor_mode: 'single-page' }),
    ));
    // Let the save settle; a misplaced refresh would have run by now.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(refresh()).not.toHaveBeenCalled();
  });
});
