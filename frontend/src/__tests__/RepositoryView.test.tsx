import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';
import type { RepositoryListItem } from '../domain';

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
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'r2', url: 'https://github.com/someone/other-repo', protocol: 'https', platform: 'github',
    owner: 'someone', repo: 'other-repo', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 2048, sync_item_count: 1, dock_names: ['Mirror'],
    aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

const mockDocks = [
  { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
  { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
];

let mockSelectedRepo: string | null = null;
const mockSetSelectedRepo = vi.fn();
// ER-30: mutable router state so tests can mount /repositories with a real
// query string and observe the setSearchParams call that clears the open
// param after the deep link opens the drawer.
const routerState = {
  searchParams: new URLSearchParams(),
  setSearchParams: vi.fn(),
};

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    getRepository: vi.fn().mockResolvedValue({}),
    listSyncItems: vi.fn().mockResolvedValue([]),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    preview: vi.fn().mockResolvedValue([]),
    execute: vi.fn().mockResolvedValue({}),
    cancelTask: vi.fn().mockResolvedValue({}),
    deleteSyncItem: vi.fn().mockResolvedValue({}),
    moveSyncItem: vi.fn().mockResolvedValue({}),
    syncReleases: vi.fn().mockResolvedValue({}),
    previewReleaseSync: vi.fn().mockResolvedValue({}),
    subscribeTaskEvents: vi.fn().mockReturnValue(() => {}),
    getTaskStatus: vi.fn().mockResolvedValue({ state: 'running', phase: 'clone', current: 0, total: 0 }),
    // Account import dialog (mounted by RepositoryView, opened by none of these tests)
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    listPlatformAccountRepos: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100, counts: null, synced_at: null, truncated: false }),
    syncPlatformAccountList: vi.fn(),
    createRepository: vi.fn(),
    addRepoToDock: vi.fn(),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    repositories: mockRepos,
    syncItems: [],
    syncTasks: [],
    docks: mockDocks,
    selectedRepo: mockSelectedRepo,
    selectedSyncItem: null,
    setSelectedRepo: mockSetSelectedRepo,
    setSelectedSyncItem: vi.fn(),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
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
  }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    acquirePollSlot: vi.fn().mockReturnValue(true),
    releasePollSlot: vi.fn(),
    onOperationProgress: vi.fn().mockReturnValue(() => () => {}),
    onOperationCompleted: vi.fn().mockReturnValue(() => () => {}),
    onSyncEvent: vi.fn().mockReturnValue(() => () => {}),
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
  useSearchParams: () => [routerState.searchParams, routerState.setSearchParams],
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

import { RepositoryView } from '../components/RepositoryView';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
  mockSelectedRepo = null;
  routerState.searchParams = new URLSearchParams();
  routerState.setSearchParams = vi.fn();
});

describe('RepositoryView', () => {
  it('renders repository table with data', () => {
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
  });

  it('renders search input with placeholder', () => {
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);
    expect(screen.getByPlaceholderText('searchRepos')).toBeInTheDocument();
  });

  it('renders dock selector with all docks', () => {
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.getByText('Mirror')).toBeInTheDocument();
  });

  it('renders Add Repository button', () => {
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'addRepo' })).toBeInTheDocument();
  });

  it('search input filters repositories by repo name', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText('searchRepos');
    await user.type(searchInput, 'hello');

    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
      expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument();
    });
  });

  it('search input filters repositories by owner', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    const searchInput = screen.getByPlaceholderText('searchRepos');
    await user.type(searchInput, 'octocat');

    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
      expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument();
    });
  });

  it('renders empty state when no repos match search', async () => {
    const user = userEvent.setup();
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    const searchInput = screen.getByPlaceholderText('searchRepos');
    await user.type(searchInput, 'nonexistent');

    await waitFor(() => {
      expect(screen.getByText('noRepos')).toBeInTheDocument();
    });
  });
});

describe('T16 repository drawer tasks tab terminology', () => {
  it('tasks tab shows the Task History tooltip text with the short label kept', () => {
    mockSelectedRepo = 'r1';
    try {
      renderWithTheme(<RepositoryView onToast={vi.fn()} />);

      // The tooltip re-labels the tab's accessible name to 'Task History'
      // (navTaskHistory) while the visible short label 'Tasks'
      // (repoTabTasks) stays in the tab content.
      const tasksTab = screen.getByRole('tab', { name: 'navTaskHistory' });
      expect(tasksTab).toBeInTheDocument();
      expect(tasksTab.textContent).toBe('repoTabTasks');
    } finally {
      mockSelectedRepo = null;
    }
  });
});

describe('ER-30 deep link drawer open', () => {
  it('opens the drawer when exactly one repo matches the search and clears the open param', async () => {
    routerState.searchParams = new URLSearchParams('search=hello&open=drawer');
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The unique match is selected through the shared ConfigContext setter
    // (the same call a row click makes).
    await waitFor(() => expect(mockSetSelectedRepo).toHaveBeenCalledWith('r1'));
    // The open param is dropped so a back/forward navigation cannot
    // re-trigger the drawer; the search param survives to keep the list
    // filtered behind the drawer.
    expect(routerState.setSearchParams).toHaveBeenCalledTimes(1);
    const [nextParams] = routerState.setSearchParams.mock.calls[0];
    expect(nextParams.get('open')).toBeNull();
    expect(nextParams.get('search')).toBe('hello');
  });

  it('does not open the drawer when the search matches several repos', async () => {
    routerState.searchParams = new URLSearchParams('search=o&open=drawer');
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // Both mock repos match 'o' — the user sees the filtered list and picks;
    // no drawer is opened and the URL is left untouched.
    await waitFor(() => expect(screen.getByText('octocat/hello-world')).toBeInTheDocument());
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
    expect(mockSetSelectedRepo).not.toHaveBeenCalled();
    expect(routerState.setSearchParams).not.toHaveBeenCalled();
  });

  it('never auto-opens the drawer without the open param', async () => {
    routerState.searchParams = new URLSearchParams('search=hello');
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // A single repo matches the search, but without the deep-link flag the
    // page behaves exactly as before (regression lock).
    await waitFor(() => expect(screen.getByText('octocat/hello-world')).toBeInTheDocument());
    expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument();
    expect(mockSetSelectedRepo).not.toHaveBeenCalled();
    expect(routerState.setSearchParams).not.toHaveBeenCalled();
  });
});
