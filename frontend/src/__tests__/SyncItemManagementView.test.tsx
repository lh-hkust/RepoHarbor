import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithProviders } from '../test-utils';
import { useConfig } from '../context/ConfigContext';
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

vi.mock('../api', () => ({
  api: {
    updateSyncItem: vi.fn().mockResolvedValue({}),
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

/** Search params are per test: the dock deep-link tests set them before rendering. */
const mockRouter = vi.hoisted(() => ({ searchParams: new URLSearchParams() }));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mockRouter.searchParams, vi.fn()],
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useParams: () => ({}),
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null }),
}));

// Render the visible identity of each row: repository full name + displayed branch.
vi.mock('../components/SyncItemTableRow', () => ({
  SyncItemTableRow: ({ item, repo }: { item: SyncItem; repo: { owner: string; repo: string } | undefined }) => (
    <div data-testid="sync-item-row">
      {repo ? `${repo.owner}/${repo.repo}` : item.repo_id}|{item.item_type === 'source' ? item.branch : 'release'}
    </div>
  ),
}));

vi.mock('../components/AddSyncItemModal', () => ({ AddSyncItemModal: () => null }));
vi.mock('../components/ConfirmDeleteModal', () => ({ ConfirmDeleteModal: () => null }));
vi.mock('../components/ReleaseSyncPreviewModal', () => ({ ReleaseSyncPreviewModal: () => null }));
vi.mock('../components/BatchProgressDialog', () => ({ BatchProgressDialog: () => null }));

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
  makeItem({ id: 'item-f1', repo_id: 'repo-fj', dock_id: 'dock-1', item_type: 'source', branch: 'beta', storage_size: 300 }),
];

function renderManagementView(before?: ReactNode) {
  return renderWithProviders(
    <>
      {before}
      <SyncItemManagementView onToast={vi.fn()} />
    </>,
    {
    config: {
      repositories: mockRepos,
      docks: mockDocks,
      allSyncItems: items,
      allSyncItemsLoading: false,
      allSyncItemsError: null,
    },
  });
}

function rowLabels(): string[] {
  return screen.getAllByTestId('sync-item-row').map(el => el.textContent ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  mockRouter.searchParams = new URLSearchParams();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('SyncItemManagementView search semantics', () => {
  it('renders all rows without a query', () => {
    renderManagementView();
    expect(rowLabels()).toHaveLength(4);
  });

  it('matches rows by repository name shown in the first column', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'hello-world');
    // Search preserves the current (size desc) ordering: alpha (200) before zeta (100).
    expect(rowLabels()).toEqual(['octocat/hello-world|alpha', 'octocat/hello-world|zeta']);
  });

  it('matches rows by repository owner (case-insensitive)', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'OCTO');
    expect(rowLabels()).toHaveLength(2);
  });

  it('matches rows by dock name', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'Mirror Hub');
    expect(rowLabels()).toEqual(['alibaba/fastjson|release']);
  });

  it('does not match a release row by its hidden branch key', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'main');
    expect(screen.queryAllByTestId('sync-item-row')).toHaveLength(0);
  });
});

describe('SyncItemManagementView sort semantics', () => {
  it('sorts by size descending by default', () => {
    renderManagementView();
    expect(rowLabels()).toEqual([
      'alibaba/fastjson|beta',
      'octocat/hello-world|alpha',
      'octocat/hello-world|zeta',
      'alibaba/fastjson|release',
    ]);
  });

  it('repository column header sorts by the displayed repository name', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.click(screen.getByRole('button', { name: 'repository' }));

    // Ascending by repo full name, tiebroken by displayed branch
    // (release items contribute no branch display value).
    expect(rowLabels()).toEqual([
      'alibaba/fastjson|release',
      'alibaba/fastjson|beta',
      'octocat/hello-world|alpha',
      'octocat/hello-world|zeta',
    ]);
  });

  it('branch column header sorts by the displayed branch value', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.click(screen.getByRole('button', { name: 'branch' }));

    // Ascending by displayed branch; the release row has no branch display
    // value, so it comes first regardless of its hidden branch key.
    expect(rowLabels()).toEqual([
      'alibaba/fastjson|release',
      'octocat/hello-world|alpha',
      'alibaba/fastjson|beta',
      'octocat/hello-world|zeta',
    ]);
  });

  it('repository column header toggles to descending on a second click', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.click(screen.getByRole('button', { name: 'repository' }));
    await user.click(screen.getByRole('button', { name: 'repository' }));

    expect(rowLabels()).toEqual([
      'octocat/hello-world|zeta',
      'octocat/hello-world|alpha',
      'alibaba/fastjson|beta',
      'alibaba/fastjson|release',
    ]);
  });
});

describe('SyncItemManagementView dock_id deep-link (T18 / IN-30)', () => {
  it('narrows the list to the dock in the URL without changing the global repository selection', () => {
    mockRouter.searchParams = new URLSearchParams('dock_id=dock-2');
    let setSelectedRepo: ((id: string | null) => void) | undefined;
    const SelectionProbe = () => {
      setSelectedRepo = useConfig().setSelectedRepo;
      return null;
    };

    renderManagementView(<SelectionProbe />);

    // Only the Mirror Hub (dock-2) row is listed...
    expect(rowLabels()).toEqual(['alibaba/fastjson|release']);
    // ...and the global repository selection was left alone, unlike repo_id.
    expect(setSelectedRepo).not.toHaveBeenCalled();
  });

  it('follows a dock_id navigation that happens while the page is open', () => {
    const { rerender } = renderManagementView();
    expect(rowLabels()).toHaveLength(4);

    // The "View sync items" toast action navigates to another dock.
    mockRouter.searchParams = new URLSearchParams('dock_id=dock-1');
    rerender(<SyncItemManagementView onToast={vi.fn()} />);

    expect(rowLabels()).toEqual([
      'alibaba/fastjson|beta',
      'octocat/hello-world|alpha',
      'octocat/hello-world|zeta',
    ]);
  });
});

describe('T16 breadcrumb terminology', () => {
  it('breadcrumb uses the navSyncItems label for the current page', () => {
    renderManagementView();
    expect(screen.getByText('navSyncItems')).toBeInTheDocument();
    expect(screen.queryByText('navSyncConfigurations')).not.toBeInTheDocument();
  });
});
