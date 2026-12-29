import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';
import type { SyncItem, DockListItem, RepositoryListItem } from '../domain';

function mockMatchMedia() {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  );
}

const mockDocks: DockListItem[] = [
  {
    id: 'dock1',
    name: 'Default',
    root_path: '/repos/default',
    naming_strategy: '{owner}/{repo}/{type}',
    scheduler_enabled: false,
    created_at: '',
    total_size: 0,
    default_proxy: null,
    default_sync_frequency: null,
  },
  {
    id: 'dock2',
    name: 'Mirror',
    root_path: '/repos/mirror',
    naming_strategy: '{owner}/{repo}/{type}',
    scheduler_enabled: false,
    created_at: '',
    total_size: 0,
    default_proxy: null,
    default_sync_frequency: 'daily',
  },
];

const mockRepositories: RepositoryListItem[] = [
  {
    id: 'repo1',
    url: 'https://github.com/test/repo',
    protocol: 'https',
    platform: 'github',
    owner: 'test',
    repo: 'repo',
    repo_created_at: null,
    repo_updated_at: null,
    created_at: '',
    total_size: 0,
    sync_item_count: 0,
    dock_names: [],
    aggregated_status: 'not_synced',
    has_dirty_items: false,
    all_paused: false,
    has_active_tasks: false,
  },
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
      page: 1,
      has_more: false,
    }),
    createSyncItem: vi.fn().mockResolvedValue({ id: 'item-1' }),
    updateSyncItem: vi.fn().mockResolvedValue({}),
    configPreviewSyncItem: vi.fn().mockResolvedValue({ has_impact: false }),
    classifyReleases: vi
      .fn()
      .mockResolvedValue({ assets: [], summary: { platforms: [], architectures: [] } }),
    listDestinations: vi.fn().mockResolvedValue([]),
    createDestination: vi.fn().mockResolvedValue({}),
    updateDestination: vi.fn().mockResolvedValue({}),
    deleteDestination: vi.fn().mockResolvedValue({}),
  },
}));

vi.mock('../context/ConfigContext', () => {
  // Keep t referentially stable across renders: effects depending on t
  // (destination reload) must not refetch on every keystroke.
  const t = (key: string) => key;
  return {
    useConfig: () => ({ t, settings: null }),
  };
});

// The real picker renders through a portal; the mock keeps that property so
// Enter handling inside portal content can be regression-tested.
vi.mock('../components/FolderPickerModal', async () => {
  const { createPortal } = await import('react-dom');
  const React = await import('react');
  return {
    FolderPickerModal: ({ onSelect }: { onSelect: (path: string) => void }) =>
      createPortal(
        React.createElement('input', {
          'aria-label': 'folderPickerInput',
          onKeyDown: (e: { key: string }) => {
            if (e.key === 'Enter') onSelect('/picked/path');
          },
        }),
        document.body,
      ),
  };
});

vi.mock('../components/BatchEditPropertiesModal', () => ({
  migrateOldFrequency: (oldKey: string) => {
    const mapping: Record<string, string> = {
      'every-hour': 'hourly',
      'every-6-hours': '6h',
      daily: 'daily',
      weekly: 'weekly',
    };
    return mapping[oldKey] || null;
  },
  migrateOldPriority: (oldValue: number) => {
    const mapping: Record<number, number> = { 1: 0, 2: 1, 3: 2, 4: 2, 5: 3 };
    return mapping[oldValue] ?? 0;
  },
}));

import { AddSyncItemModal } from '../components/AddSyncItemModal';
import { api } from '../api';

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

/** Frequency lives on step 2 (Execution Policy) of the 4-step wizard. */
async function navigateToFrequencyStep(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'stepperNext' }));
  await user.click(screen.getByRole('button', { name: 'stepperNext' }));
}

/** The final submit action lives on the last step (Storage Target). */
async function navigateToFinalStep(user: ReturnType<typeof userEvent.setup>) {
  for (let i = 0; i < 3; i++) {
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
  }
}

describe('AddSyncItemModal', () => {
  it('renders form fields when open', () => {
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    expect(screen.getByText('addSyncItemTitle')).toBeInTheDocument();
    expect(screen.getByText('repository')).toBeInTheDocument();
    expect(screen.getByText('selectDock')).toBeInTheDocument();
    expect(screen.getByText('type')).toBeInTheDocument();
  });

  it('previews the resolved storage path under the dock field on the first step', async () => {
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // dock1 naming strategy {owner}/{repo}/{type} with the default repo and
    // dock selected resolves the primary path up front.
    expect(screen.getByText(/dockPathPreviewLabel/)).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByText(/\/repos\/default\/test\/repo\/source/)).toBeInTheDocument();
    });
  });

  it('refreshes the first-step path preview after the branch changes on the content step', async () => {
    // jsdom lacks scrollIntoView, which MUI Autocomplete calls when its
    // options list is interacted with.
    Element.prototype.scrollIntoView = vi.fn();
    const user = userEvent.setup();
    // A dock whose naming strategy interpolates {branch} keeps the preview
    // dependent on live wizard state.
    const branchDocks: DockListItem[] = mockDocks.map((d) =>
      d.id === 'dock1' ? { ...d, naming_strategy: '{owner}/{repo}/{branch}/{type}' } : d,
    );
    renderWithTheme(<AddSyncItemModal {...defaultProps()} docks={branchDocks} />);
    // Step 0 previews the path with the default branch once branches load.
    await waitFor(() => {
      expect(screen.getByText(/\/repos\/default\/test\/repo\/main\/source/)).toBeInTheDocument();
    });

    // Pick another branch on the sync content step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByDisplayValue('main'));
    await user.click(await screen.findByRole('option', { name: 'develop' }));

    // Returning to step 0 recomputes the preview with the new branch.
    await user.click(screen.getByText('stepBasicInfo'));
    expect(screen.getByText(/\/repos\/default\/test\/repo\/develop\/source/)).toBeInTheDocument();
    expect(
      screen.queryByText(/\/repos\/default\/test\/repo\/main\/source/),
    ).not.toBeInTheDocument();
  });

  it('shows content descriptions for both sync type options in create mode', () => {
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    expect(screen.getByText(/typeSourceContentHint/)).toBeInTheDocument();
    expect(screen.getByText(/typeReleaseContentHint/)).toBeInTheDocument();
  });

  it('hides type content descriptions in edit mode where the type is locked', () => {
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    expect(screen.queryByText(/typeSourceContentHint/)).not.toBeInTheDocument();
    expect(screen.queryByText(/typeReleaseContentHint/)).not.toBeInTheDocument();
  });

  it('renders the same four steps for source and release item types', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    const labels = ['stepBasicInfo', 'stepSyncContent', 'stepExecution', 'stepStorageTarget'];
    for (const label of labels) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
    // Switch to release in create mode; the step set stays identical.
    await selectOption(user, 'source', 'releases');
    await user.click(screen.getByRole('button', { name: 'confirm' }));
    for (const label of labels) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('selecting a frequency preset hides custom input', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    // Docks without a default frequency preselect the manual option.
    expect(
      screen.queryByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m'),
    ).not.toBeInTheDocument();
    await selectOption(user, 'frequencyManual', 'frequencyCustom');
    expect(screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m')).toBeInTheDocument();
    await selectOption(user, 'frequencyCustom', 'frequencyEveryHour');
    expect(
      screen.queryByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m'),
    ).not.toBeInTheDocument();
  });

  it.each(['1d', '12h', '30m', '1h30m', 'daily:9:00', 'weekly:1:9:00'])(
    'accepts valid custom frequency: %s',
    async (freq) => {
      const user = userEvent.setup();
      renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
      await navigateToFrequencyStep(user);
      await selectOption(user, 'frequencyManual', 'frequencyCustom');
      const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
      await user.type(input, freq);
      expect(screen.queryByText('syncFrequencyError')).not.toBeInTheDocument();
    },
  );

  it('shows error for invalid custom frequency', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyManual', 'frequencyCustom');
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, 'invalid');
    expect(screen.getByText('syncFrequencyError')).toBeInTheDocument();
  });

  it('rejects zero duration frequency "0h"', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyManual', 'frequencyCustom');
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, '0h');
    expect(screen.getByText('syncFrequencyError')).toBeInTheDocument();
  });

  it('accepts case-insensitive frequency HOURLY', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyManual', 'frequencyCustom');
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, 'HOURLY');
    expect(screen.queryByText('syncFrequencyError')).not.toBeInTheDocument();
  });

  it('form submission calls api.createSyncItem', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFinalStep(user);
    // Wait for the branch to load (default_branch: 'main') before submit.
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalled();
    });
    await user.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() => {
      expect(api.createSyncItem).toHaveBeenCalledWith(
        'repo1',
        'dock1',
        'source',
        'main',
        undefined,
        undefined,
      );
    });
  });

  it('manual frequency submits an explicit null after creation', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await navigateToFinalStep(user);
    await user.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() => {
      expect(api.createSyncItem).toHaveBeenCalled();
      expect(api.updateSyncItem).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ sync_frequency: null }),
      );
    });
  });

  it('prefills the frequency from the dock default when untouched', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    // dock1 has no default: manual is preselected.
    const selectDisplays = Array.from(document.querySelectorAll('.MuiSelect-select'));
    const freqDisplay = selectDisplays.find((el) => el.textContent === 'frequencyManual');
    expect(freqDisplay).toBeDefined();
  });

  it('prefills a preset when the dock defines a default frequency', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} defaultDockId="dock2" />);
    await navigateToFrequencyStep(user);
    const selectDisplays = Array.from(document.querySelectorAll('.MuiSelect-select'));
    const freqDisplay = selectDisplays.find((el) => el.textContent === 'frequencyDaily');
    expect(freqDisplay).toBeDefined();
  });

  it('groups the proxy field under a network access label on the execution step', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFrequencyStep(user);
    // The advanced accordion is collapsed by default in create mode; expand
    // it to reach the proxy field and network access group inside.
    const advancedSummary = screen.getByText('advancedSectionTitle');
    await user.click(advancedSummary);
    expect(screen.getByText('networkAccessGroup')).toBeInTheDocument();
    expect(screen.getByText('proxyField')).toBeInTheDocument();
    // The sync timeout stays above the group title in the DOM: it belongs to
    // the execution policy block, not the network access group.
    const timeoutLabel = screen.getByText('releaseSyncTimeout');
    const groupTitle = screen.getByText('networkAccessGroup');
    expect(
      timeoutLabel.compareDocumentPosition(groupTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it('edit mode loads existing item data', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    expect(screen.getByText('editSyncItemTitle')).toBeInTheDocument();
    // Branch and subdirectory live on the Sync Content step.
    expect(screen.queryByDisplayValue('develop')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    expect(screen.getByDisplayValue('develop')).toBeInTheDocument();
    expect(screen.getByDisplayValue('src/')).toBeInTheDocument();
  });

  it('edit mode maps legacy repo item_type to the source chip', () => {
    const legacyEditItem = {
      ...mockEditItem,
      item_type: 'repo' as unknown as SyncItem['item_type'],
    };
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={legacyEditItem} />);
    // Type is a locked read-only chip in edit mode.
    expect(screen.getByText('typeLockedHint')).toBeInTheDocument();
    expect(screen.getByText('source')).toBeInTheDocument();
    const selectDisplays = Array.from(document.querySelectorAll('.MuiSelect-select'));
    const typeDisplay = selectDisplays.find(
      (el) =>
        el.textContent === 'source' || el.textContent === 'releases' || el.textContent === 'repo',
    );
    expect(typeDisplay).toBeUndefined();
  });

  it('edit mode locks the type and patches never carry item_type', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    // The type select has no switch entry in edit mode: only the chip remains.
    expect(screen.getByText('typeLockedHint')).toBeInTheDocument();
    // Edit the frequency only and save; the patch must not carry item_type.
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyDaily', 'frequencyEveryHour');
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => {
      expect(api.updateSyncItem).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ sync_frequency: 'hourly' }),
      );
    });
    const patchArg = (api.updateSyncItem as ReturnType<typeof vi.fn>).mock.calls[0][1];
    expect(patchArg.item_type).toBeUndefined();
  });

  it('create mode type switch asks for confirmation and clears type-specific fields', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    const subInput = screen.getByPlaceholderText('src/');
    await user.type(subInput, 'lib/');
    await user.click(screen.getByRole('button', { name: 'stepperBack' }));
    await selectOption(user, 'source', 'releases');
    expect(screen.getByText('typeSwitchConfirmTitle')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'confirm' }));
    await waitFor(() => {
      expect(screen.queryByText('typeSwitchConfirmTitle')).not.toBeInTheDocument();
    });
    // The release branch has no subdirectory field; the stale value is cleared.
    expect(screen.queryByPlaceholderText('src/')).not.toBeInTheDocument();
    await selectOption(user, 'releases', 'source');
    await user.click(screen.getByRole('button', { name: 'confirm' }));
    await waitFor(() => {
      expect(screen.queryByText('typeSwitchConfirmTitle')).not.toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    expect((screen.getByPlaceholderText('src/') as HTMLInputElement).value).toBe('');
  });

  it('cancelling the create mode type switch keeps the original type', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await selectOption(user, 'source', 'releases');
    expect(screen.getByText('typeSwitchConfirmTitle')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('typeSwitchConfirmTitle')).not.toBeInTheDocument();
    });
    const selectDisplays = Array.from(document.querySelectorAll('.MuiSelect-select'));
    const typeDisplay = selectDisplays.find((el) => el.textContent === 'source');
    expect(typeDisplay).toBeDefined();
  });

  it('edit mode submission calls api.updateSyncItem', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyDaily', 'frequencyEveryHour');
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => {
      expect(api.configPreviewSyncItem).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ sync_frequency: 'hourly' }),
      );
      expect(api.updateSyncItem).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ sync_frequency: 'hourly' }),
      );
    });
  });

  it('edit mode submission persists a custom frequency', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    await navigateToFrequencyStep(user);
    await selectOption(user, 'frequencyDaily', 'frequencyCustom');
    const input = screen.getByPlaceholderText('hourly, daily, weekly, 1d, 12h, 30m');
    await user.type(input, '6h');
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'save' }));
    await waitFor(() => {
      expect(api.updateSyncItem).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ sync_frequency: '6h' }),
      );
    });
  });

  it('loads branches from API on mount', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalledWith('repo1', expect.objectContaining({ page: 1 }));
    });
    // The branch field lives on the Sync Content step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('main')).toBeInTheDocument();
    });
  });

  it('renders the branch field beside subdirectory on the sync content step', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // The Basic Info step holds identity fields only: no branch input there.
    expect(screen.queryByDisplayValue('main')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('main')).toBeInTheDocument();
    });
    expect(screen.getByPlaceholderText('src/')).toBeInTheDocument();
  });

  it('stepper labels jump directly to completed steps in edit mode', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItem} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    // Jump straight back to the first step via the stepper label.
    await user.click(screen.getByText('stepBasicInfo'));
    // The branch field lives on the Sync Content step, so the first step
    // shows identity fields only.
    expect(screen.getByText('selectDock')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('develop')).not.toBeInTheDocument();
    // In edit mode, jumping forward to any step is allowed.
    await user.click(screen.getByText('stepStorageTarget'));
    expect(screen.getByText('primaryPathLabel')).toBeInTheDocument();
  });

  it('stepper forward jumps in create mode require valid earlier steps', async () => {
    const user = userEvent.setup();
    const props = { ...defaultProps(), repoId: undefined as string | undefined };
    renderWithTheme(<AddSyncItemModal {...props} />);
    await user.click(screen.getByText('stepStorageTarget'));
    // Without a repo, step 0 is invalid so the jump is refused.
    expect(screen.queryByText('primaryPathLabel')).not.toBeInTheDocument();
  });

  it('Enter in a single-line input advances to the next step', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    const subInput = screen.getByPlaceholderText('src/');
    await user.type(subInput, 'lib/{Enter}');
    await waitFor(() => {
      expect(screen.getByText('syncFrequency')).toBeInTheDocument();
    });
  });

  it('cancel closes directly when the form is clean', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    expect(props.onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('stepperCancelConfirmTitle')).not.toBeInTheDocument();
  });

  it('Esc on a clean form closes without confirmation', async () => {
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', code: 'Escape' });
    await waitFor(() => {
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('stepperCancelConfirmTitle')).not.toBeInTheDocument();
  });

  it('cancelling a dirty form asks for confirmation', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.type(screen.getByPlaceholderText('src/'), 'lib/');
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    expect(screen.getByText('stepperCancelConfirmTitle')).toBeInTheDocument();
    expect(props.onClose).not.toHaveBeenCalled();
    // Cancelling the dialog keeps editing.
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    await waitFor(() => {
      expect(screen.queryByText('stepperCancelConfirmTitle')).not.toBeInTheDocument();
    });
    expect(props.onClose).not.toHaveBeenCalled();
    // Confirming discards and closes.
    await user.click(screen.getByRole('button', { name: 'cancel' }));
    await user.click(screen.getByRole('button', { name: 'confirm' }));
    await waitFor(() => {
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('creation keeps the wizard open on the storage step with destination access', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await navigateToFinalStep(user);
    await user.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() => {
      // Success banner with the two exits (US-09).
      expect(screen.getByText('createdConfigureDestinations')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'done' })).toBeInTheDocument();
    });
    // Destination section is unlocked after creation (no save-first hint).
    expect(screen.queryByText('destinationSaveFirst')).not.toBeInTheDocument();
    expect(api.listDestinations).toHaveBeenCalledWith('item-1');
    expect(props.onClose).not.toHaveBeenCalled();
    // Finishing from the banner closes the wizard.
    await user.click(screen.getByRole('button', { name: 'done' }));
    await waitFor(() => {
      expect(props.onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('destinations can be added right after creation', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await navigateToFinalStep(user);
    await user.click(screen.getByRole('button', { name: 'add' }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'done' })).toBeInTheDocument();
    });
    await user.click(screen.getByRole('button', { name: 'createdConfigureDestinations' }));
    const nameInput = screen.getByLabelText('destinationName');
    await user.type(nameInput, 'mirror-target');
    // Enter in the destination name submits the destination form.
    await user.type(nameInput, '{Enter}');
    await waitFor(() => {
      expect(api.createDestination).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ destination_name: 'mirror-target', mode: 'symlink' }),
      );
    });
    // The wizard is still open after adding a destination.
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('storage step shows a read-only primary path preview', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await navigateToFinalStep(user);
    expect(screen.getByText('primaryPathLabel')).toBeInTheDocument();
    expect(screen.getByText('/repos/default/test/repo/source')).toBeInTheDocument();
  });

  it('Enter in the destination folder-group input submits the destination, not the wizard', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} editItem={mockEditItem} />);
    await navigateToFinalStep(user);
    await user.click(screen.getByRole('button', { name: 'destinationAdd' }));
    await user.type(screen.getByLabelText('destinationName'), 'lab-target');
    const groupInput = screen.getByLabelText('destinationFolderGroup');
    await user.type(groupInput, 'group-a{Enter}');
    await waitFor(() => {
      expect(api.createDestination).toHaveBeenCalledWith(
        'item-1',
        expect.objectContaining({ destination_name: 'lab-target', folder_group: 'group-a' }),
      );
    });
    // The wizard itself was neither submitted nor closed.
    expect(api.updateSyncItem).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('Enter inside the folder picker does not submit the wizard', async () => {
    const user = userEvent.setup();
    const props = defaultProps();
    renderWithTheme(<AddSyncItemModal {...props} />);
    await navigateToFinalStep(user);
    await user.click(screen.getByRole('button', { name: 'selectFolder' }));
    const pickerInput = screen.getByLabelText('folderPickerInput');
    await user.type(pickerInput, '{Enter}');
    // Selecting a folder applies the override without creating the item.
    expect(screen.getByDisplayValue('/picked/path')).toBeInTheDocument();
    expect(api.createSyncItem).not.toHaveBeenCalled();
    expect(props.onClose).not.toHaveBeenCalled();
  });

  it('defaults the branch to the repository default_branch', async () => {
    vi.mocked(api.listBranches).mockResolvedValueOnce({
      branches: ['dev', 'feature/x'],
      default_branch: 'dev',
      truncated: false,
      error: false,
      page: 1,
      has_more: false,
    });
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(screen.getByDisplayValue('dev')).toBeInTheDocument();
    });
  });

  it('shows an empty branch when the repository has no default_branch', async () => {
    vi.mocked(api.listBranches).mockResolvedValueOnce({
      branches: [],
      default_branch: null,
      truncated: false,
      error: false,
      page: 1,
      has_more: false,
    });
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    // No default branch means the input stays empty — freeSolo lets the
    // user type a custom branch name.
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalled();
    });
    const branchInput = screen.getByRole('combobox');
    expect((branchInput as HTMLInputElement).value).toBe('');
  });

  it('triggers search with debounce when typing in the branch field', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalledWith('repo1', expect.objectContaining({ page: 1 }));
    });
    // Reset call history but keep the mock resolved value intact.
    vi.mocked(api.listBranches).mockClear();
    // Type into the Autocomplete's input element (the combobox's inner input).
    const branchInput = screen.getByRole('combobox');
    await user.type(branchInput, 'dev');
    // Wait for the debounce to fire and listBranches to be called with a
    // search parameter (the final debounced value after typing 'dev').
    await waitFor(
      () => {
        expect(api.listBranches).toHaveBeenCalled();
        const calls = vi.mocked(api.listBranches).mock.calls;
        // At least one call should include a search parameter.
        const hasSearchCall = calls.some(
          (c) => c[1] && typeof c[1] === 'object' && 'search' in (c[1] as object),
        );
        expect(hasSearchCall).toBe(true);
      },
      { timeout: 5000 },
    );
  });

  it('loads more branches when scrolling to the bottom of the list', async () => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.mocked(api.listBranches).mockResolvedValueOnce({
      branches: ['main', 'develop'],
      default_branch: 'main',
      truncated: false,
      error: false,
      page: 1,
      has_more: true,
    });
    vi.mocked(api.listBranches).mockResolvedValueOnce({
      branches: ['feature/a', 'feature/b'],
      default_branch: null,
      truncated: false,
      error: false,
      page: 2,
      has_more: false,
    });
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalledWith('repo1', expect.objectContaining({ page: 1 }));
    });
    // Reset call history only; keep mock resolved values intact.
    vi.mocked(api.listBranches).mockClear();
    // Open the autocomplete dropdown and scroll the listbox to the bottom.
    await user.click(screen.getByDisplayValue('main'));
    const listbox = await screen.findByRole('listbox');
    listbox.scrollTop = 9999;
    fireEvent.scroll(listbox);
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalledWith(
        'repo1',
        expect.objectContaining({ page: 2 }),
      );
    });
  });

  it('freeSolo allows submitting a custom branch name not in the list', async () => {
    const user = userEvent.setup();
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => {
      expect(api.listBranches).toHaveBeenCalled();
    });
    // Type a custom branch name that is not in the options list.
    const combobox = screen.getByRole('combobox');
    await user.type(combobox, 'custom-branch');
    // The typed value is the current branch (freeSolo).
    expect((combobox as HTMLInputElement).value).toContain('custom-branch');
  });
});
