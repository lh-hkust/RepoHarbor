import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import { createAppTheme } from '../theme/index';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  },
  mockDocks: [
    { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
    { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: true, created_at: '', total_size: 1024, default_proxy: null, default_sync_frequency: null },
  ],
}));

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue(mockSettings),
    updateSettings: vi.fn().mockResolvedValue(mockSettings),
    getPlatforms: vi.fn().mockResolvedValue(mockPlatforms),
    getPlatformQuota: vi.fn().mockResolvedValue({}),
    getPlatformToken: vi.fn().mockResolvedValue({ configured: false }),
    setPlatformEnabled: vi.fn().mockResolvedValue({}),
    systemValidate: vi.fn().mockResolvedValue({ valid: true, exists: false, is_dir: false }),
    systemBrowse: vi.fn().mockResolvedValue([]),
    restartServer: vi.fn().mockResolvedValue({ status: 'ok' }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: false }),
    cleanupLogs: vi.fn().mockResolvedValue({ deleted: 0 }),
    exportConfig: vi.fn().mockResolvedValue({}),
    previewConfig: vi.fn().mockResolvedValue({}),
    importConfig: vi.fn().mockResolvedValue({}),
    reorderDocks: vi.fn().mockResolvedValue({ status: 'ok' }),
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
    useDockBar: false,
    setUseDockBar: vi.fn(),
  }),
}));

vi.mock('react-router-dom', () => ({
  useParams: () => ({ tab: mockTab.value }),
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
  Navigate: () => null,
}));

vi.mock('../components/FolderPickerModal', () => ({ FolderPickerModal: () => null }));
vi.mock('../components/DockDeleteConfirmModal', () => ({ DockDeleteConfirmModal: () => null }));
vi.mock('../components/DockEditPreviewModal', () => ({ DockEditPreviewModal: () => null }));
vi.mock('../components/SortableDockList', () => ({
  SortableDockList: (props: any) => {
    const React = require('react');
    const handleDragEnd = async (event: any) => {
      const { active, over } = event;
      if (!over || active.id === over.id) return;
      const oldIndex = props.docks.findIndex((d: any) => d.id === active.id);
      const newIndex = props.docks.findIndex((d: any) => d.id === over.id);
      if (oldIndex === -1 || newIndex === -1) return;
      const reordered = [...props.docks];
      const [moved] = reordered.splice(oldIndex, 1);
      reordered.splice(newIndex, 0, moved);
      try {
        const { api } = await import('../api');
        await api.reorderDocks(reordered.map((d: any) => d.id));
        await props.refresh();
      } catch (e) {
        props.onToast({ message: String(e), type: 'error' });
      }
    };
    (globalThis as any).__onDragEnd = handleDragEnd;
    return React.createElement('div', null,
      props.docks.map((dock: any) =>
        React.createElement('div', {
          key: dock.id,
          'data-testid': `dock-${dock.id}`,
        },
          React.createElement('span', null, dock.name),
          React.createElement('button', { onClick: () => props.onCopy?.(dock) }, 'copy')
        )
      )
    );
  },
}));

import { SettingsView } from '../components/SettingsView';
import { ErrorBoundary } from '../components/ErrorBoundary';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mockSettings.theme = 'dark';
  mockTab.value = 'general';
});

beforeEach(() => {
  mockMatchMedia();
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

describe('SettingsView', () => {
  it('renders settings page title', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
  });

  it('renders all tab labels', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('settingsTabGeneral')).toBeInTheDocument());
    expect(screen.getByText('settingsTabSync')).toBeInTheDocument();
    expect(screen.getByText('settingsTabDocks')).toBeInTheDocument();
    expect(screen.getByText('settingsTabAdvanced')).toBeInTheDocument();
  });

  it('renders general tab content with settings fields', async () => {
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText('autoStart')).toBeInTheDocument();
    });
  });

  it('clicking Save calls api.updateSettings', async () => {
    mockSettings.theme = 'custom';
    const user = userEvent.setup();
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

    await waitFor(() => screen.getByText('save'));
    const saveButtons = screen.getAllByText('save');
    await user.click(saveButtons[0]);

    await waitFor(() => {
      expect(api.updateSettings).toHaveBeenCalled();
    });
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());
    const cards = document.querySelectorAll('.MuiCard-root');
    expect(cards.length).toBeGreaterThan(0);
  });

  it('each tab panel has exactly one card', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    const tabpanel = document.querySelector('[role="tabpanel"]:not([hidden])');
    expect(tabpanel).not.toBeNull();

    const formContainer = tabpanel!.querySelector('.MuiCardContent-root > .MuiBox-root');
    expect(formContainer).not.toBeNull();

    const computedStyle = window.getComputedStyle(formContainer as Element);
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());

    const primaryInputs = screen.getAllByDisplayValue('#1976d2');
    const hexInput = primaryInputs.find(el => (el as HTMLInputElement).type !== 'color') as HTMLInputElement;
    expect(hexInput).toBeTruthy();

    await user.clear(hexInput);
    await user.type(hexInput, 'xyz');

    await waitFor(() => {
      expect(screen.getByText('invalidHexFormat')).toBeInTheDocument();
    });

    const saveButtons = screen.getAllByText('save');
    expect(saveButtons[0]).toBeDisabled();
  });

  it('color_picker_accepts_valid_hex', async () => {
    mockSettings.theme = 'custom';
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue(mockSettings);
    const user = userEvent.setup();
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('settingsPrimaryColor')).toBeInTheDocument());

    const primaryInputs = screen.getAllByDisplayValue('#1976d2');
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

    // Check for hardcoded English words in JSX text content (>Word<)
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

    // Check for hardcoded string literals in placeholder/helpText attributes
    // (should use t() calls instead)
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

describe('Dock list copy button', () => {
  it('dock_list_has_copy_button', async () => {
    mockTab.value = 'docks';
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('navSettings')).toBeInTheDocument());

    await waitFor(() => {
      expect(screen.getByText('Default')).toBeInTheDocument();
      expect(screen.getByText('Mirror')).toBeInTheDocument();
    });

    const copyButtons = screen.getAllByText('copy');
    expect(copyButtons.length).toBe(2);
  });
});

describe('Drag-and-drop dock reordering', () => {
  it('drag_sort_reorders_docks', async () => {
    mockTab.value = 'docks';
    const { api } = await import('../api');
    vi.mocked(api.reorderDocks).mockClear();
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByText('Default')).toBeInTheDocument());

    const dock1El = screen.getByTestId('dock-dock1');
    const dock2El = screen.getByTestId('dock-dock2');
    expect(dock1El).toBeInTheDocument();
    expect(dock2El).toBeInTheDocument();

    const dragEndHandler = (globalThis as any).__onDragEnd;
    if (dragEndHandler) {
      dragEndHandler({ active: { id: 'dock2' }, over: { id: 'dock1' } });
    }

    await waitFor(() => {
      expect(api.reorderDocks).toHaveBeenCalledWith(['dock2', 'dock1']);
    });
  });
});

describe('Batch platform toggle', () => {
  it('batch_toggle_platforms', async () => {
    mockTab.value = 'sync';
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: 'factoryReset' }));

    await waitFor(() => expect(screen.getByText('factoryResetTitle')).toBeInTheDocument());

    fireEvent.keyDown(document.body, { key: 's', ctrlKey: true });

    await new Promise(r => setTimeout(r, 200));
    expect(api.updateSettings).not.toHaveBeenCalled();
  });
});

describe('Skeleton loading state', () => {
  it('shows skeleton placeholders before settings load', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockImplementation(() => new Promise(() => {}));
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    const skeletons = document.querySelectorAll('.MuiSkeleton-root');
    expect(skeletons.length).toBeGreaterThan(0);
  });

  it('shows skeleton for at least 300ms before content', async () => {
    const { api } = await import('../api');
    vi.mocked(api.getSettings).mockResolvedValue({ ...mockSettings } as never);
    const { container } = renderWithTheme(<SettingsView onToast={vi.fn()} />);
    const hasSkeleton = () => container.querySelector('.MuiSkeleton-root');
    expect(hasSkeleton()).not.toBeNull();
    await new Promise(r => setTimeout(r, 350));
    await waitFor(() => {
      expect(container.querySelector('.MuiSkeleton-root')).toBeNull();
    });
  });
});

describe('Reset defaults button', () => {
  it('reset_defaults_button_visible_on_sync_tab', async () => {
    mockTab.value = 'sync';
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'resetDefaults' })).toBeInTheDocument();
  });

  it('reset_defaults_button_visible_on_advanced_tab', async () => {
    mockTab.value = 'advanced';
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'resetDefaults' })).toBeInTheDocument();
  });

  it('reset_defaults_opens_confirmation_dialog', async () => {
    mockTab.value = 'sync';
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'resetDefaults' }));
    await waitFor(() => expect(screen.getByText('resetDefaultsConfirm')).toBeInTheDocument());
  });

  it('reset_defaults_confirmed_calls_updateSettings', async () => {
    mockTab.value = 'sync';
    const { api } = await import('../api');
    vi.mocked(api.updateSettings).mockClear();
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByDisplayValue('7')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: 'resetDefaults' }));
    await waitFor(() => expect(screen.getByText('resetDefaultsConfirm')).toBeInTheDocument());
    const confirmButtons = screen.getAllByRole('button', { name: 'resetDefaults' });
    const dialogConfirmButton = confirmButtons[confirmButtons.length - 1];
    fireEvent.click(dialogConfirmButton);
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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole('button', { name: 'factoryReset' })).toBeInTheDocument());
    const exportButton = screen.getByRole('button', { name: 'exportConfig' });
    fireEvent.click(exportButton);
    await waitFor(() => expect(exportButton).toBeDisabled());
    expect(exportButton.querySelector('.MuiCircularProgress-root')).not.toBeNull();
  });

  it('import_button_shows_loading_during_import', async () => {
    mockTab.value = 'advanced';
    const { api } = await import('../api');
    vi.mocked(api.previewConfig).mockImplementation(() => new Promise(() => {}));
    renderWithTheme(<SettingsView onToast={vi.fn()} />);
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

    renderWithTheme(
      <ErrorBoundary>
        <ThrowComponent />
      </ErrorBoundary>
    );

    expect(screen.getByText(/Test render error/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'errorBoundaryReload' })).toBeInTheDocument();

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
    renderWithTheme(<SettingsView onToast={vi.fn()} />);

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

    renderWithTheme(<SettingsView onToast={vi.fn()} />);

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
