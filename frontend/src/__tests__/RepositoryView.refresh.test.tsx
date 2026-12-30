import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';
import type { RepositoryListItem, SyncItem, SyncTask } from '../domain';
import { formatDateTime } from '../utils/formatDateTime';

/**
 * T17 (H13) tests for RepositoryView's refresh self-heal loop:
 *  - mount fallback refetch of repositories (FB-21)
 *  - drawer task tab re-pulls on terminal sync events (FB-22/US-34)
 *  - task list load failure renders a retryable error state (ER-27)
 *  - saving a multi-item schedule requires an explicit confirm (IN-26)
 *  - review fixes: the terminal re-pull clears a stale load failure, ignores
 *    responses of a repository the drawer has left, and never resets the
 *    schedule editor's unsaved edits
 */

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

const mockRepos: RepositoryListItem[] = [
  {
    id: 'r1', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
    owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 1024, sync_item_count: 2, dock_names: ['Default'],
    aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

const mockSyncItems: SyncItem[] = [
  {
    id: 'si1', repo_id: 'r1', dock_id: 'dock1', item_type: 'source',
    branch: 'main', source_path: '', mirror: true,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: 'daily:09:00',
    last_status: 'success', last_synced_at: '2026-12-10T01:00:00Z',
    last_commit: null, current_state: 'idle', dirty: false, storage_size: 0,
    paused: false, priority: 0, created_at: '', updated_at: '',
  },
  {
    id: 'si2', repo_id: 'r1', dock_id: 'dock1', item_type: 'source',
    branch: 'main', source_path: '', mirror: true,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: 'hourly',
    last_status: null, last_synced_at: null,
    last_commit: null, current_state: 'idle', dirty: false, storage_size: 0,
    paused: false, priority: 0, created_at: '', updated_at: '',
  },
];

const configState = {
  t: (key: string) => key,
  repositories: mockRepos,
  syncItems: mockSyncItems,
  syncTasks: [],
  docks: [
    { id: 'dock1', name: 'Default', root_path: '/d', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
  ],
  selectedRepo: null as string | null,
  selectedSyncItem: null,
  setSelectedRepo: vi.fn(),
  setSelectedSyncItem: vi.fn(),
  refreshRepositories: vi.fn().mockResolvedValue(undefined),
  refreshSyncItems: vi.fn().mockResolvedValue(undefined),
  refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
  updateSyncItemState: vi.fn(),
  colorMode: 'dark',
  setColorMode: vi.fn(),
  toggleColorMode: vi.fn(),
  fontSize: 'base',
  setFontSize: vi.fn(),
  customColors: null,
  setCustomColors: vi.fn(),
  clearCustomColors: vi.fn(),
  useDockBar: false,
  setUseDockBar: vi.fn(),
  dockBarPromptShown: false,
  setDockBarPromptShown: vi.fn(),
  resolvedLang: 'en',
};

let syncEventCallback: ((eventType: string) => void) | null = null;

/** Second repository used to move the drawer away from r1 mid-flight. */
const secondRepo: RepositoryListItem = { ...mockRepos[0], id: 'r2', owner: 'octocat', repo: 'second-world' };

function makeTask(id: string, startedAt: string): SyncTask {
  return {
    id, sync_item_id: 'si1', dock_id: 'dock1', status: 'success', commit: null,
    files_added: 0, files_modified: 0, files_deleted: 0,
    error_message: null, error_category: null,
    started_at: startedAt, finished_at: null, created_at: startedAt,
    source: 'api', repo_name: null, runtime_config_snapshot: null,
  };
}

function taskListResponse(tasks: SyncTask[]) {
  return { tasks, total: tasks.length, limit: 20, offset: 0 };
}

/** The task row shows the start time, which identifies a task on screen. */
function taskStartDateText(task: SyncTask) {
  return formatDateTime(task.started_at);
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

/** The drawer's Tasks tab is the third tab. */
async function openTasksTab() {
  await userEvent.click(screen.getAllByRole('tab')[2]);
}

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    listSyncItems: vi.fn().mockResolvedValue([]),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    getRepository: vi.fn().mockResolvedValue({}),
    updateSyncItem: vi.fn().mockResolvedValue({}),
    preview: vi.fn().mockResolvedValue([]),
    execute: vi.fn().mockResolvedValue({}),
    cancelTask: vi.fn().mockResolvedValue({}),
    deleteSyncItem: vi.fn().mockResolvedValue({}),
    moveSyncItem: vi.fn().mockResolvedValue({}),
    syncReleases: vi.fn().mockResolvedValue({}),
    previewReleaseSync: vi.fn().mockResolvedValue({}),
    subscribeTaskEvents: vi.fn().mockReturnValue(() => {}),
    getTaskStatus: vi.fn().mockResolvedValue({ state: 'running', phase: 'clone', current: 0, total: 0 }),
    // Platform accounts, read by the account filter above the repository table (T5)
    // and by the account import dialog mounted by RepositoryView (T4).
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    listPlatformAccountRepos: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 500, counts: null, synced_at: null, truncated: false }),
    syncPlatformAccountList: vi.fn(),
    createRepository: vi.fn(),
    addRepoToDock: vi.fn(),
    // Collections (fleets): the fleet panel mounted by this view (CT3) reads
    // the tree on mount; an empty list keeps the panel in its empty state.
    listCollections: vi.fn().mockResolvedValue([]),
  },
  // Imported beside the api object by the account filter hook (T5). The real
  // one keys on the HTTP status alone, so a 404 status is all that is checked here.
  isNotFoundError: (error: unknown): boolean =>
    typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 404,
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => configState,
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    acquirePollSlot: vi.fn().mockReturnValue(true),
    releasePollSlot: vi.fn(),
    onOperationProgress: vi.fn().mockReturnValue(() => () => {}),
    onOperationCompleted: vi.fn().mockReturnValue(() => () => {}),
    onSyncEvent: (cb: (eventType: string) => void) => {
      syncEventCallback = cb;
      return () => { syncEventCallback = null; };
    },
  }),
}));

vi.mock('../context/ProgressContext', () => ({
  useProgress: () => ({
    taskProgress: new Map(),
    updateTaskProgress: vi.fn(),
    removeTaskProgress: vi.fn(),
    activeTaskIds: new Map(),
    setActiveTask: vi.fn(),
    removeActiveTask: vi.fn(),
    isItemActive: vi.fn().mockReturnValue(false),
    setEventSource: vi.fn(),
    removeEventSource: vi.fn(),
    getEventSource: vi.fn().mockReturnValue(undefined),
    hasEventSource: vi.fn().mockReturnValue(false),
    setPollInterval: vi.fn(),
    removePollInterval: vi.fn(),
    getPollInterval: vi.fn().mockReturnValue(undefined),
    cleanupAllEventSources: vi.fn(),
  }),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useParams: () => ({}),
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null }),
  Navigate: ({ to }: { to: string }) => <div>Redirect to {to}</div>,
  Outlet: () => null,
}));

vi.mock('../components/RepositoryModal', () => ({ RepositoryModal: () => null }));
vi.mock('../components/AddSyncItemModal', () => ({ AddSyncItemModal: () => null }));
vi.mock('../components/ConfirmDeleteModal', () => ({ ConfirmDeleteModal: () => null }));
vi.mock('../components/ReleaseSyncPreviewModal', () => ({ ReleaseSyncPreviewModal: () => null }));
vi.mock('../components/RepoDeleteModal', () => ({ RepoDeleteModal: () => null }));
vi.mock('../components/InteractiveUrl', () => ({ InteractiveUrl: ({ url }: { url: string }) => <span>{url}</span> }));
vi.mock('../components/InteractivePath', () => ({ InteractivePath: ({ path }: { path: string }) => <span>{path}</span> }));

import { api } from '../api';
import { RepositoryView } from '../components/RepositoryView';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  configState.selectedRepo = null;
  configState.syncItems = mockSyncItems;
  configState.repositories = mockRepos;
  syncEventCallback = null;
  window.localStorage.clear();
});

beforeEach(() => {
  mockMatchMedia();
});

function renderView() {
  return renderWithTheme(<RepositoryView onToast={vi.fn()} />);
}

async function openDrawer() {
  // The drawer opens when selectedRepo is set; simulate the row click path
  // by setting the context state and rendering fresh.
  configState.selectedRepo = 'r1';
  const result = renderView();
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
  return result;
}

describe('RepositoryView mount refetch (T17/FB-21)', () => {
  it('refetches repositories once on mount', async () => {
    renderView();
    await waitFor(() => {
      expect(configState.refreshRepositories).toHaveBeenCalledTimes(1);
    });
  });

  it('LF-T2: shows the pagination footer without interfering with the mount refetch', async () => {
    renderView();
    await waitFor(() => {
      expect(configState.refreshRepositories).toHaveBeenCalledTimes(1);
    });
    // The pagination footer is present (the rows-per-page label proves it).
    expect(screen.getByText('paginationRowsPerPage')).toBeInTheDocument();
  });
});

describe('RepositoryView drawer terminal refresh (T17/FB-22/US-34)', () => {
  it('re-pulls the drawer task list when a terminal sync event arrives', async () => {
    await openDrawer();
    expect(api.listTasksFiltered).toHaveBeenCalledWith({ repo_id: 'r1', limit: 20 });
    const initialCalls = (api.listTasksFiltered as ReturnType<typeof vi.fn>).mock.calls.length;

    expect(syncEventCallback).toBeTypeOf('function');
    act(() => {
      syncEventCallback?.('sync_completed');
    });
    await waitFor(() => {
      expect((api.listTasksFiltered as ReturnType<typeof vi.fn>).mock.calls.length).toBeGreaterThan(initialCalls);
    });
    expect(api.listTasksFiltered).toHaveBeenLastCalledWith({ repo_id: 'r1', limit: 20 });
    // The owning repo's items are refetched too (drawer same-source refresh).
    expect(configState.refreshSyncItems).toHaveBeenCalledWith('r1');
  });

  it('ignores non-terminal sync events for the task refetch', async () => {
    await openDrawer();
    const callsBefore = (api.listTasksFiltered as ReturnType<typeof vi.fn>).mock.calls.length;
    act(() => {
      syncEventCallback?.('sync_started');
    });
    await act(async () => {
      await Promise.resolve();
      await new Promise(r => setTimeout(r, 0));
    });
    expect((api.listTasksFiltered as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
  });
});

describe('RepositoryView task list error state (T17/ER-27)', () => {
  it('renders a load-failed state with retry, distinct from the empty state', async () => {
    (api.listTasksFiltered as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('network down'));
    await openDrawer();
    // Tasks tab is index 2.
    const tabs = screen.getAllByRole('tab');
    await userEvent.click(tabs[2]);
    await waitFor(() => {
      expect(screen.getByText('loadFailed')).toBeInTheDocument();
    });
    expect(screen.getByText('network down')).toBeInTheDocument();
    expect(screen.queryByText('noTasks')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'retry' }));
    await waitFor(() => {
      expect(screen.queryByText('loadFailed')).not.toBeInTheDocument();
    });
  });
});

describe('RepositoryView schedule confirm (T17/IN-26)', () => {
  it('shows the mixed-frequency warning and requires confirmation before saving', async () => {
    await openDrawer();

    // Two items with differing frequencies (daily vs hourly) -> warning chip.
    expect(screen.getByText('scheduleMixedFrequencies'.replace('{count}', '2'))).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'saveSchedule' }));
    await waitFor(() => {
      expect(screen.getByText('scheduleConfirmTitle')).toBeInTheDocument();
    });
    // Confirmation discloses the blast radius: 2 items.
    expect(screen.getByText(/scheduleConfirmAppliesToAll/)).toBeInTheDocument();
    // No write happened yet.
    expect(api.updateSyncItem).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'confirm' }));
    await waitFor(() => {
      expect(api.updateSyncItem).toHaveBeenCalledTimes(2);
    });
  });
});

describe('RepositoryView last-sync from items (T17/IN-36)', () => {
  it('shows the latest item last_synced_at and "not synced" when none', async () => {
    await openDrawer();
    // One item has 2026-12-10T01:00:00Z, the other null -> show the time.
    expect(screen.getByText(formatDateTime('2026-12-10T01:00:00Z'))).toBeInTheDocument();

    // All-null case renders the explicit "not synced" wording, not nothing.
    const nullItems = mockSyncItems.map(item => ({ ...item, last_synced_at: null }));
    configState.syncItems = nullItems;
    const { unmount } = renderView();
    await act(async () => {
      await Promise.resolve();
      await new Promise(r => setTimeout(r, 0));
    });
    expect(screen.getAllByText('notSynced').length).toBeGreaterThan(0);
    unmount();
    configState.syncItems = mockSyncItems;
  });
});

describe('RepositoryView terminal task refetch state (T17 review)', () => {
  it('clears the load-failed state once the terminal re-pull succeeds', async () => {
    const listTasks = api.listTasksFiltered as unknown as ReturnType<typeof vi.fn>;
    listTasks.mockRejectedValueOnce(new Error('network down'));
    await openDrawer();
    await openTasksTab();
    expect(await screen.findByText('loadFailed')).toBeInTheDocument();

    const recovered = makeTask('t-recovered', '2026-12-01T01:00:00Z');
    listTasks.mockResolvedValueOnce(taskListResponse([recovered]));
    act(() => {
      syncEventCallback?.('sync_completed');
    });
    await waitFor(() => {
      expect(screen.getByText(taskStartDateText(recovered))).toBeInTheDocument();
    });
    // The data arrived: the retryable error state must be gone.
    expect(screen.queryByText('loadFailed')).not.toBeInTheDocument();
    expect(screen.queryByText('network down')).not.toBeInTheDocument();
    expect(screen.queryByText('noTasks')).not.toBeInTheDocument();
  });

  it('ignores a terminal re-pull that lands after the drawer moved to another repository', async () => {
    const listTasks = api.listTasksFiltered as unknown as ReturnType<typeof vi.fn>;
    configState.repositories = [...mockRepos, secondRepo];
    configState.selectedRepo = 'r1';
    const { rerender } = renderView();
    await settle();

    // The re-pull triggered for r1 stays in flight ...
    let resolveStale!: (value: unknown) => void;
    listTasks.mockReturnValueOnce(new Promise(resolve => { resolveStale = resolve; }));
    act(() => {
      syncEventCallback?.('sync_completed');
    });

    // ... while the drawer moves on to r2, whose own task list loads.
    const currentRepoTask = makeTask('t-r2', '2026-12-02T02:00:00Z');
    listTasks.mockResolvedValueOnce(taskListResponse([currentRepoTask]));
    configState.selectedRepo = 'r2';
    rerender(<RepositoryView onToast={vi.fn()} />);
    await settle();
    await openTasksTab();
    expect(await screen.findByText(taskStartDateText(currentRepoTask))).toBeInTheDocument();

    // The late r1 response belongs to a repository the drawer has left.
    const leftRepoTask = makeTask('t-r1', '2026-12-01T01:00:00Z');
    await act(async () => {
      resolveStale(taskListResponse([leftRepoTask]));
      await Promise.resolve();
    });
    expect(screen.queryByText(taskStartDateText(leftRepoTask))).not.toBeInTheDocument();
    expect(screen.getByText(taskStartDateText(currentRepoTask))).toBeInTheDocument();
  });
});

describe('RepositoryView schedule editor stability (T17 review)', () => {
  it('keeps unsaved schedule edits when a terminal sync event refreshes the items', async () => {
    const { rerender } = await openDrawer();
    // The frequency Select has no accessible name of its own: locate it
    // through its "frequency" form label (the repository table also has a
    // "frequency" column header, hence the label selector).
    const frequencySelect = () => {
      const formControl = screen.getByText('frequency', { selector: 'label' }).closest('.MuiFormControl-root');
      expect(formControl).not.toBeNull();
      return within(formControl as HTMLElement).getByRole('combobox');
    };
    // Seeded from the repository's first item (daily:09:00).
    expect(frequencySelect()).toHaveTextContent('daily');

    // The user picks another frequency and has not saved yet.
    await userEvent.click(frequencySelect());
    await userEvent.click(await screen.findByRole('option', { name: 'weekly' }));
    expect(frequencySelect()).toHaveTextContent('weekly');

    // A settled sync refreshes the repository's items: same data, new array.
    configState.syncItems = mockSyncItems.map(item => ({ ...item }));
    act(() => {
      syncEventCallback?.('sync_completed');
    });
    rerender(<RepositoryView onToast={vi.fn()} />);
    expect(frequencySelect()).toHaveTextContent('weekly');

    // Selecting the repository again still re-seeds the editor from its items.
    configState.selectedRepo = null;
    rerender(<RepositoryView onToast={vi.fn()} />);
    configState.selectedRepo = 'r1';
    rerender(<RepositoryView onToast={vi.fn()} />);
    expect(frequencySelect()).toHaveTextContent('daily');
  });
});
