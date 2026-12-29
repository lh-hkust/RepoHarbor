import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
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

const mockEditItemWithAdvanced: SyncItem = {
  id: 'item-adv',
  repo_id: 'repo1',
  dock_id: 'dock1',
  item_type: 'source',
  branch: 'develop',
  source_path: 'src/',
  mirror: true,
  proxy: 'http://127.0.0.1:7890',
  exclude_patterns: ['*.log'],
  release_filter: null,
  local_path_override: null,
  sync_frequency: 'daily',
  sync_timeout_seconds: 600,
  last_status: null,
  last_synced_at: null,
  last_commit: null,
  current_state: 'idle',
  dirty: false,
  storage_size: 0,
  paused: false,
  priority: 1,
  created_at: '',
  updated_at: '',
};

let editorMode: 'stepper' | 'single-page' | null = null;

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
  const t = (key: string) => key;
  return {
    useConfig: () => ({ t, settings: { sync_item_editor_mode: editorMode } }),
  };
});

vi.mock('../components/FolderPickerModal', async () => {
  const { createPortal } = await import('react-dom');
  const React = await import('react');
  return {
    FolderPickerModal: ({ onSelect: _onSelect }: { onSelect: (path: string) => void }) =>
      createPortal(
        React.createElement('input', { 'aria-label': 'folderPickerInput' }),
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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  editorMode = null;
});

beforeEach(() => {
  mockMatchMedia();
});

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

describe('AddSyncItemModal editor modes', () => {
  it('renders the stepper layout when editor mode is stepper (default)', () => {
    editorMode = null;
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // Stepper labels are visible only in stepper mode.
    expect(screen.getByText('stepBasicInfo')).toBeInTheDocument();
    expect(screen.getByText('stepSyncContent')).toBeInTheDocument();
    expect(screen.getByText('stepExecution')).toBeInTheDocument();
    expect(screen.getByText('stepStorageTarget')).toBeInTheDocument();
    // Single-page section titles are NOT rendered in stepper mode.
    expect(screen.queryByText('singlePageSectionIdentity')).not.toBeInTheDocument();
  });

  it('renders the single-page layout when editor mode is single-page', () => {
    editorMode = 'single-page';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // Single-page section titles are visible.
    expect(screen.getByText('singlePageSectionIdentity')).toBeInTheDocument();
    expect(screen.getByText('singlePageSectionContent')).toBeInTheDocument();
    expect(screen.getByText('singlePageSectionExecution')).toBeInTheDocument();
    expect(screen.getByText('singlePageSectionStorage')).toBeInTheDocument();
    // Stepper labels are NOT rendered in single-page mode.
    expect(screen.queryByText('stepBasicInfo')).not.toBeInTheDocument();
  });

  it('both modes expose the same set of critical field labels (identity + content + execution + storage)', async () => {
    const user = userEvent.setup();
    Element.prototype.scrollIntoView = vi.fn();

    // Stepper mode: collect critical field labels by walking through steps.
    editorMode = 'stepper';
    const { unmount: unmountStepper } = renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    const stepperLabels = new Set<string>();
    // Step 0: identity
    stepperLabels.add(screen.getByText('repository').textContent!);
    stepperLabels.add(screen.getByText('selectDock').textContent!);
    stepperLabels.add(screen.getByText('type').textContent!);
    // Step 1: content (source)
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => expect(screen.getByPlaceholderText('src/')).toBeInTheDocument());
    stepperLabels.add(screen.getByText('subdirectory').textContent!);
    // Step 2: execution
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    stepperLabels.add(screen.getByText('syncFrequency').textContent!);
    // Step 3: storage
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    stepperLabels.add(screen.getByText('primaryPathLabel').textContent!);
    unmountStepper();

    // Single-page mode: all sections visible at once.
    editorMode = 'single-page';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    const singlePageLabels = new Set<string>();
    singlePageLabels.add(screen.getByText('repository').textContent!);
    singlePageLabels.add(screen.getByText('selectDock').textContent!);
    singlePageLabels.add(screen.getByText('type').textContent!);
    await waitFor(() => expect(screen.getByPlaceholderText('src/')).toBeInTheDocument());
    singlePageLabels.add(screen.getByText('subdirectory').textContent!);
    singlePageLabels.add(screen.getByText('syncFrequency').textContent!);
    singlePageLabels.add(screen.getByText('primaryPathLabel').textContent!);

    // The critical field label sets must match between modes.
    for (const label of stepperLabels) {
      expect(singlePageLabels.has(label)).toBe(true);
    }
  });

  it('execution advanced accordion is collapsed by default in create mode', async () => {
    const user = userEvent.setup();
    editorMode = 'stepper';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // Navigate to execution step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    // The advanced accordion summary is visible.
    expect(screen.getByText('advancedSectionTitle')).toBeInTheDocument();
    // But the proxy field inside is NOT rendered (collapsed with unmountOnExit).
    expect(screen.queryByText('proxyField')).not.toBeInTheDocument();
    expect(screen.queryByText('networkAccessGroup')).not.toBeInTheDocument();
  });

  it('execution advanced accordion auto-expands when editing an item with non-default advanced values', async () => {
    const user = userEvent.setup();
    editorMode = 'stepper';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItemWithAdvanced} />);
    // Navigate to execution step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    // The advanced accordion auto-expanded: proxy field is visible.
    expect(screen.getByText('proxyField')).toBeInTheDocument();
    expect(screen.getByText('networkAccessGroup')).toBeInTheDocument();
  });

  it('source advanced accordion is collapsed by default in create mode', async () => {
    const user = userEvent.setup();
    editorMode = 'stepper';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // Navigate to content step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => expect(screen.getByPlaceholderText('src/')).toBeInTheDocument());
    // Advanced accordion summary visible.
    expect(screen.getByText('advancedSectionTitle')).toBeInTheDocument();
    // But mirror field inside is NOT rendered (collapsed).
    expect(screen.queryByText('mirrorMode')).not.toBeInTheDocument();
  });

  it('source advanced accordion auto-expands when editing with mirror enabled', async () => {
    const user = userEvent.setup();
    editorMode = 'stepper';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} editItem={mockEditItemWithAdvanced} />);
    // Navigate to content step.
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await waitFor(() => expect(screen.getByDisplayValue('develop')).toBeInTheDocument());
    // Advanced accordion auto-expanded: mirror field is visible.
    expect(screen.getByText('mirrorMode')).toBeInTheDocument();
    expect(screen.getByText('excludePatterns')).toBeInTheDocument();
  });

  it('clicking the advanced accordion summary expands the proxy field', async () => {
    const user = userEvent.setup();
    editorMode = 'stepper';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    await user.click(screen.getByRole('button', { name: 'stepperNext' }));
    // Collapsed initially.
    expect(screen.queryByText('proxyField')).not.toBeInTheDocument();
    // Expand.
    await user.click(screen.getByText('advancedSectionTitle'));
    expect(screen.getByText('proxyField')).toBeInTheDocument();
  });

  it('single-page mode renders all section titles without stepper navigation', () => {
    editorMode = 'single-page';
    renderWithTheme(<AddSyncItemModal {...defaultProps()} />);
    // No stepper Next/Back buttons in single-page mode.
    expect(screen.queryByRole('button', { name: 'stepperNext' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'stepperBack' })).not.toBeInTheDocument();
    // Cancel and Add buttons are present.
    expect(screen.getByRole('button', { name: 'cancel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'add' })).toBeInTheDocument();
  });
});
