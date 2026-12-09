import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithProviders } from '../test-utils';
import type { DockListItem, RepositoryListItem, SyncItem } from '../domain';
import { SyncItemManagementView } from '../components/SyncItemManagementView';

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

const updateSyncItem = vi.fn();

vi.mock('../api', () => ({
  api: {
    updateSyncItem: (...args: unknown[]) => updateSyncItem(...args),
    deleteSyncItem: vi.fn().mockResolvedValue(undefined),
    moveSyncItem: vi.fn().mockResolvedValue(undefined),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
  },
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    onOperationProgress: vi.fn(),
    onOperationCompleted: vi.fn(),
    acquirePollSlot: vi.fn().mockReturnValue(true),
    releasePollSlot: vi.fn(),
  }),
}));

vi.mock('../hooks/useSyncItemOperations', () => ({
  useSyncItemOperations: () => ({
    taskProgress: new Map(),
    updateTaskProgress: vi.fn(),
    removeTaskProgress: vi.fn(),
    activeTaskIds: new Map(),
    setActiveTask: vi.fn(),
    removeActiveTask: vi.fn(),
    getEventSource: vi.fn(),
    removeEventSource: vi.fn(),
    hasEventSource: vi.fn(),
    getPollInterval: vi.fn(),
    removePollInterval: vi.fn(),
    startRestPolling: vi.fn(),
    subscribeToTaskEventsTwoPhase: vi.fn(),
    syncPhases: new Map(),
    setSyncPhase: vi.fn(),
    clearSyncPhase: vi.fn(),
    showMoveMenu: null,
    targetDockId: '',
    moveMode: 'item-only',
    checksumMismatches: null,
    releasePreview: null,
    releasePreviewId: null,
    releasePreviewItemId: null,
    sourceConfirm: null,
    handleSourceConfirmExecute: vi.fn(),
    handleSourceConfirmCancel: vi.fn(),
    deleteItemId: null,
    editSyncItem: null,
    operationProgress: new Map(),
    moveMenuRef: { current: null },
    handleSync: vi.fn(),
    handleCancel: vi.fn(),
    handleTogglePause: vi.fn(),
    handleStopAll: vi.fn(),
    handleDeleteSyncItem: vi.fn(),
    handleMoveItem: vi.fn(),
    handleChecksumAction: vi.fn(),
    handleReleasePreviewConfirm: vi.fn(),
    handleReleasePreviewCancel: vi.fn(),
    handleEditSyncItem: vi.fn(),
    handleDeleteSyncItemClick: vi.fn(),
    handleToggleMoveMenu: vi.fn(),
    handleCopyUrl: vi.fn(),
    clearEditSyncItem: vi.fn(),
    clearDeleteItem: vi.fn(),
    updateTargetDockId: vi.fn(),
    updateMoveMode: vi.fn(),
    clearChecksumMismatches: vi.fn(),
    clearPendingMismatchItemId: vi.fn(),
    releasePollSlot: vi.fn(),
    cleanupAllEventSources: vi.fn(),
  }),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useParams: () => ({}),
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null }),
}));

// Row stub: renders the visible identity and a working selection checkbox.
vi.mock('../components/SyncItemTableRow', () => ({
  SyncItemTableRow: ({ item, isSelected, onToggleSelect }: { item: SyncItem; isSelected: boolean; onToggleSelect: (id: string) => void }) => (
    <div data-testid="sync-item-row">
      <input
        type="checkbox"
        aria-label={`select ${item.id}`}
        checked={isSelected}
        onChange={() => onToggleSelect(item.id)}
      />
      <span>{item.id}</span>
    </div>
  ),
}));

vi.mock('../components/AddSyncItemModal', () => ({ AddSyncItemModal: () => null }));
vi.mock('../components/ConfirmDeleteModal', () => ({ ConfirmDeleteModal: () => null }));
vi.mock('../components/ReleaseSyncPreviewModal', () => ({ ReleaseSyncPreviewModal: () => null }));
// BatchEditPropertiesModal is only opened via the edit button; keep it inert.
vi.mock('../components/BatchEditPropertiesModal', () => ({ BatchEditPropertiesModal: () => null }));

const mockRepos: RepositoryListItem[] = [
  {
    id: 'repo-hw', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
    owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 1024, sync_item_count: 2, dock_names: ['Default'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'repo-fj', url: 'https://github.com/alibaba/fastjson', protocol: 'https', platform: 'github',
    owner: 'alibaba', repo: 'fastjson', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 2048, sync_item_count: 2, dock_names: ['Mirror Hub'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

const mockDocks: DockListItem[] = [
  { id: 'dock-1', name: 'Default', root_path: '/d/default', naming_strategy: '{owner}/{repo}/{branch}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-2', name: 'Mirror Hub', root_path: '/d/mirror', naming_strategy: '{owner}/{repo}/{branch}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
];

function makeItem(partial: Partial<SyncItem> & Pick<SyncItem, 'id' | 'repo_id' | 'dock_id' | 'item_type' | 'branch' | 'storage_size'>): SyncItem {
  return {
    source_path: '',
    mirror: false,
    proxy: null,
    exclude_patterns: [],
    release_filter: null,
    local_path_override: null,
    sync_frequency: null,
    sync_timeout_seconds: null,
    last_status: null,
    last_synced_at: null,
    last_commit: null,
    current_state: 'idle',
    dirty: false,
    paused: false,
    priority: 0,
    created_at: '',
    updated_at: '',
    last_commit_date: null,
    latest_release_date: null,
    ...partial,
  };
}

const items: SyncItem[] = [
  makeItem({ id: 'item-s1', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'zeta', storage_size: 100 }),
  makeItem({ id: 'item-s2', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'alpha', storage_size: 200 }),
  makeItem({ id: 'item-r1', repo_id: 'repo-fj', dock_id: 'dock-2', item_type: 'release', branch: 'main', storage_size: 50 }),
];

// Size desc: s2 (200), s1 (100), r1 (50).
const SELECT_ALL_ORDER = ['item-s2', 'item-s1', 'item-r1'];

function renderManagementView() {
  return renderWithProviders(<SyncItemManagementView onToast={vi.fn()} />, {
    config: {
      repositories: mockRepos,
      docks: mockDocks,
      allSyncItems: items,
      allSyncItemsLoading: false,
      allSyncItemsError: null,
    },
  });
}

async function selectAllRows() {
  const user = userEvent.setup();
  // The table header hosts the select-all checkbox before any selection exists.
  await user.click(screen.getAllByRole('checkbox')[0]);
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'batchSyncItems' })).toBeInTheDocument();
  });
}

beforeEach(() => {
  mockMatchMedia();
  updateSyncItem.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('SyncItemManagementView batch operations (T4.6/T4.7)', () => {
  it('shows the full batch toolbar once rows are selected (US-16)', async () => {
    renderManagementView();
    await selectAllRows();

    // MockConfigProvider's t returns the key itself.
    for (const key of ['batchSyncItems', 'batchPauseSyncItems', 'batchResumeSyncItems', 'batchMoveSyncItems', 'batchDeleteSyncItems']) {
      expect(screen.getByRole('button', { name: key })).toBeInTheDocument();
    }
    expect(screen.getByRole('button', { name: 'batchEditPropertiesTitle' })).toBeInTheDocument();
  });

  it('batch pause runs immediately without a confirmation dialog (US-14)', async () => {
    updateSyncItem.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderManagementView();
    await selectAllRows();

    await user.click(screen.getByRole('button', { name: 'batchPauseSyncItems' }));

    await waitFor(() => {
      expect(updateSyncItem).toHaveBeenCalledTimes(SELECT_ALL_ORDER.length);
    });
    SELECT_ALL_ORDER.forEach(id => {
      expect(updateSyncItem).toHaveBeenCalledWith(id, { paused: true });
    });
    // No pause confirmation dialog ever opens.
    expect(screen.queryByText('syncItemBatchConfirmTitle')).toBeNull();
  });

  it('reports partial failures in the progress dialog and retry re-runs only the failed item (ER-08/ER-09)', async () => {
    let s2FailedOnce = false;
    updateSyncItem.mockImplementation(async (id: string) => {
      if (id === 'item-s2' && !s2FailedOnce) {
        s2FailedOnce = true;
        throw new Error('network down');
      }
      return undefined;
    });
    const user = userEvent.setup();
    renderManagementView();
    await selectAllRows();

    await user.click(screen.getByRole('button', { name: 'batchPauseSyncItems' }));

    // Failure list becomes visible in the (real) progress dialog.
    const retryButton = await screen.findByRole('button', { name: 'batchProgressRetryFailed' });
    expect(retryButton).toBeEnabled();
    // Failed item is listed with repo name context and the error reason.
    expect(await screen.findByText(/octocat\/hello-world \(alpha\)/)).toBeInTheDocument();
    expect(screen.getByText('network down')).toBeInTheDocument();
    expect(updateSyncItem).toHaveBeenCalledTimes(3);

    // Real retry: only the failed entry is re-run.
    await user.click(retryButton);
    await waitFor(() => {
      expect(updateSyncItem).toHaveBeenCalledTimes(4);
    });
    expect(updateSyncItem).toHaveBeenLastCalledWith('item-s2', { paused: true });
    // After a successful retry the dialog closes and the failure list is gone.
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: 'batchProgressRetryFailed' })).toBeNull();
    });
  });

  it('opens the move dialog with dock picker and mode options', async () => {
    const user = userEvent.setup();
    renderManagementView();
    await selectAllRows();

    await user.click(screen.getByRole('button', { name: 'batchMoveSyncItems' }));

    // Move dialog appears (title + dock select + mode radios), then a confirm dialog.
    expect(await screen.findByText('batchMoveTitle')).toBeInTheDocument();
    expect(screen.getByText('moveItemOnly')).toBeInTheDocument();
    expect(screen.getByText('moveWithFiles')).toBeInTheDocument();
  });
});
