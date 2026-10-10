import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import type { SyncItem, DockListItem, RepositoryListItem } from '../domain';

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

const mockDocks: DockListItem[] = [
  { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
  { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
];

const mockRepositories: RepositoryListItem[] = [
  { id: 'repo1', url: 'https://github.com/test/repo', protocol: 'https', platform: 'github', owner: 'test', repo: 'repo', repo_created_at: null, repo_updated_at: null, created_at: '', total_size: 0, sync_item_count: 0, dock_names: [], aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false },
];

const mockEditItem: SyncItem = {
  id: 'item-1',
  repo_id: 'repo1',
  dock_id: 'dock1',
  item_type: 'source',
  branch: 'develop',
  source_path: 'src/',
  mirror: false,
  proxy: null,
  exclude_patterns: [],
  release_filter: null,
  local_path_override: null,
  sync_frequency: 'daily',
  sync_timeout_seconds: null,
  last_status: null,
  last_synced_at: null,
  last_commit: null,
  current_state: 'idle',
  dirty: false,
  storage_size: 0,
  paused: false,
  priority: 0,
  created_at: '',
  updated_at: '',
};

vi.mock('../api', () => ({
  api: {
    listBranches: vi.fn().mockResolvedValue({
      branches: ['main', 'develop'],
      default_branch: 'main',
      truncated: false,
      error: false,
    }),
    createSyncItem: vi.fn().mockResolvedValue({ id: 'item-1' }),
    updateSyncItem: vi.fn().mockResolvedValue({}),
    configPreviewSyncItem: vi.fn().mockResolvedValue({ has_impact: false }),
    classifyReleases: vi.fn().mockResolvedValue({ assets: [], summary: { platforms: [], architectures: [] } }),
    listDestinations: vi.fn().mockResolvedValue([]),
    createDestination: vi.fn().mockResolvedValue({}),
    updateDestination: vi.fn().mockResolvedValue({}),
    deleteDestination: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../components/FolderPickerModal', () => ({
  FolderPickerModal: () => null,
}));

vi.mock('../components/BatchEditPropertiesModal', () => ({
  migrateOldFrequency: (oldKey: string) => {
    const mapping: Record<string, string> = {
      'every-hour': 'hourly',
      'every-6-hours': '6h',
      'daily': 'daily',
      'weekly': 'weekly',
    };
    return mapping[oldKey] || null;
  },
  migrateOldPriority: (oldValue: number) => {
    const mapping: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 2, 5: 3 };
    return mapping[oldValue] ?? 0;
  },
}));

import { AddSyncItemModal } from '../components/AddSyncItemModal';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

async function selectOption(
  user: ReturnType<typeof userEvent.setup>,
  selectDisplayText: string,
  optionText: string,
) {
  const selectDisplays = document.querySelectorAll('.MuiSelect-select');
  let target: Element | null = null;
  for (const el of Array.from(selectDisplays)) {
    if (el.textContent === selectDisplayText) {
      target = el;
      break;
    }
  }
  if (!target) throw new Error(`Select display "${selectDisplayText}" not found`);
  fireEvent.mouseDown(target);
  await screen.findAllByText(optionText);
  const options = screen.getAllByText(optionText);
  await user.click(options[options.length - 1]);
}

const defaultProps = () => ({
  owner: 'test',
  repo: 'repo',
  docks: mockDocks,
  defaultDockId: 'dock1',
  repoId: 'repo1',
  repositories: mockRepositories,
  onClose: vi.fn(),
  onToast: vi.fn(),
  onCreated: vi.fn().mockResolvedValue(undefined),
});

async function navigateToStep2(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'stepperNext' }));
  await screen.findByText('excludePatterns');
  await user.click(screen.getByRole('button', { name: 'stepperNext' }));
  await screen.findByText('syncFrequency');
}

describe('AddSyncItemModal', () => {
  it('renders form fields when open', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    expect(screen.getByText('addSyncItemTitle')).toBeInTheDocument();
    expect(screen.getByText('repository')).toBeInTheDocument();
    expect(screen.getByText('selectDock')).toBeInTheDocument();
    expect(screen.getByText('type')).toBeInTheDocument();
    await navigateToStep2(user);
    expect(screen.getByText('syncFrequency')).toBeInTheDocument();
    expect(screen.getByText('priority')).toBeInTheDocument();
  });

  it('selecting a frequency preset hides custom input', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToStep2(user);
    expect(screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m')).toBeInTheDocument();
    await selectOption(user, 'frequencyCustom', 'frequencyEveryHour');
    expect(screen.queryByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m')).not.toBeInTheDocument();
  });

  it.each(['1d', '12h', '30m', '1h30m', 'daily:9:00', 'weekly:1:9:00'])(
    'accepts valid custom frequency: %s',
    async (freq: string) => {
      const user = userEvent.setup();
      renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
      await navigateToStep2(user);
      const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
      await user.type(input, freq);
      expect(screen.queryByText('syncFrequencyError')).not.toBeInTheDocument();
    },
  );

  it('shows error for invalid custom frequency', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToStep2(user);
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, 'invalid');
    expect(screen.getByText('syncFrequencyError')).toBeInTheDocument();
  });

  it('rejects zero duration frequency "0h"', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToStep2(user);
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, '0h');
    expect(screen.getByText('syncFrequencyError')).toBeInTheDocument();
  });

  it('accepts case-insensitive frequency HOURLY', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToStep2(user);
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, 'HOURLY');
    expect(screen.queryByText('syncFrequencyError')).not.toBeInTheDocument();
  });

  it('form submission calls api.createSyncItem', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToStep2(user);
    const freqInput = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(freqInput, '1d');
    const nextBtn = screen.queryByRole('button', { name: 'stepperNext' });
    if (nextBtn) await user.click(nextBtn);
    await user.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() => {
      expect(api.createSyncItem).toHaveBeenCalledWith(
        'repo1', 'dock1', 'source', 'main', undefined, undefined,
      );
    });
  });

  it('edit mode loads existing item data', () => {
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    expect(screen.getByText('editSyncItemTitle')).toBeInTheDocument();
    expect(screen.getByDisplayValue('develop')).toBeInTheDocument();
    expect(screen.getByDisplayValue('src/')).toBeInTheDocument();
  });

  it('edit mode submission calls api.updateSyncItem', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    await navigateToStep2(user);
    await selectOption(user, 'frequencyDaily', 'frequencyEveryHour');
    const nextBtn = screen.queryByRole('button', { name: 'stepperNext' });
    if (nextBtn) await user.click(nextBtn);
    await user.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => {
      expect(api.configPreviewSyncItem).toHaveBeenCalledWith('item-1', expect.objectContaining({ sync_frequency: 'hourly' }));
      expect(api.updateSyncItem).toHaveBeenCalledWith('item-1', expect.objectContaining({ sync_frequency: 'hourly' }));
    });
  });

  it('loads branches from API on mount', async () => {
    const { api } = await import('../api');
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalledWith('repo1');
    });
    expect(screen.getByDisplayValue('main')).toBeInTheDocument();
  });
});
