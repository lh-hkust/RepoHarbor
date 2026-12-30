import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';
import { api } from '../api';
import type { PlatformAccount, RepositoryListItem } from '../domain';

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

/** Repositories for pagination tests: 60 rows, more than one page of 50. */
let paginationRepos: RepositoryListItem[] = [];
for (let i = 1; i <= 60; i++) {
  paginationRepos.push({
    id: `p${i}`, url: `https://github.com/user/repo-${i}`, protocol: 'https', platform: 'github',
    owner: 'user', repo: `repo-${i}`, repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: i * 1024, sync_item_count: 1, dock_names: ['Default'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  });
}

/** The repository list the ConfigContext returns; tests may swap it for pagination. */
let activeRepos: RepositoryListItem[] = mockRepos;

const mockDocks = [
  { id: 'dock1', name: 'Default', root_path: '/repos/default', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
  { id: 'dock2', name: 'Mirror', root_path: '/repos/mirror', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null },
];

let mockSelectedRepo: string | null = null;
const mockSetSelectedRepo = vi.fn();
/** Settings the mocked useConfig reports; CT3 reads collection_panel_visible off it. */
let mockSettings: Record<string, unknown> | null = null;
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
    listCollectionStats: vi.fn().mockResolvedValue([]),
    createCollection: vi.fn().mockResolvedValue({}),
    updateCollection: vi.fn().mockResolvedValue({}),
    deleteCollection: vi.fn().mockResolvedValue(undefined),
    addReposToCollection: vi.fn().mockResolvedValue({ added: 0, skipped: 0 }),
    removeReposFromCollection: vi.fn().mockResolvedValue({ removed: 0 }),
  },
  // Imported beside the api object by the account filter hook (T5). The real
  // one keys on the HTTP status alone, so a 404 status is all that is checked here.
  isNotFoundError: (error: unknown): boolean =>
    typeof error === 'object' && error !== null && (error as { status?: unknown }).status === 404,
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    repositories: activeRepos,
    syncItems: [],
    syncTasks: [],
    docks: mockDocks,
    settings: mockSettings,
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
  activeRepos = mockRepos;
  mockSettings = null;
  // D-01: useSortPreference persists the chosen sort to localStorage; clear
  // it between tests so each starts from the default created_at desc.
  window.localStorage.clear();
});

beforeEach(() => {
  mockMatchMedia();
  mockSelectedRepo = null;
  routerState.searchParams = new URLSearchParams();
  routerState.setSearchParams = vi.fn();
  activeRepos = mockRepos;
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

    // Filters leave no repository: the empty state names that cause (T5-A6),
    // not the "no repositories yet" state of a library without any.
    await waitFor(() => {
      expect(screen.getByText('repoAccountFilterNoMatchTitle')).toBeInTheDocument();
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

describe('T5 account filter list read failure', () => {
  it('shows the retry hint when the list of the selected account cannot be read', async () => {
    // The account filter comes from the URL the way a refresh keeps it. The
    // account it names exists, and the read of its list fails on the network.
    routerState.searchParams = new URLSearchParams('account=account-1&accountList=starred');
    const account: PlatformAccount = {
      id: 'account-1', platform: 'github', login: 'octocat', display_name: null,
      avatar_url: null, profile_url: null, account_type: 'user', created_at: '', updated_at: '',
      last_verified_at: null, lists: [],
    };
    (api.listPlatformAccounts as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([account]);
    (api.listPlatformAccountRepos as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TypeError('Failed to fetch'));

    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The read failed — isNotFoundError runs on that path — and the filter row
    // says so with a retry, while the page keeps every repository on its feet:
    // until the list can be read the account filter is not applied.
    expect(await screen.findByText('repoAccountFilterReposLoadFailed', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('repoAccountFilterReposLoadFailedNone', { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'retry' })).toBeInTheDocument();
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
  });
});

describe('LF-T2: repository table pagination', () => {
  it('T2-A1: shows pagination controls at the table bottom', () => {
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The rows-per-page label and the displayed-rows text come from the
    // pagination footer; their presence means the footer is rendered.
    expect(screen.getByText('paginationRowsPerPage')).toBeInTheDocument();
  });

  it('T2-A2: renders only the first 50 rows on page 1 with 60 repos', async () => {
    activeRepos = paginationRepos;
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The pagination footer is present, and with 60 rows / 50 per page the
    // "next page" button is enabled (there is a page 2 to go to).
    await waitFor(() => {
      expect(screen.getByText('paginationRowsPerPage')).toBeInTheDocument();
    });
    const nextButton = screen.getByRole('button', { name: /next page/i });
    expect(nextButton).not.toBeDisabled();
    // The "previous page" button is disabled on page 1.
    expect(screen.getByRole('button', { name: /previous page/i })).toBeDisabled();
  });

  it('T2-A2: renders the second page when the URL asks for it', async () => {
    activeRepos = paginationRepos;
    routerState.searchParams = new URLSearchParams('page=2');
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // On page 2 the "previous page" button is enabled and "next page" is
    // disabled (page 2 of 2 is the last page with 60 rows / 50 per page).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /previous page/i })).not.toBeDisabled();
    });
    expect(screen.getByRole('button', { name: /next page/i })).toBeDisabled();
  });

  it('T2-A3: select-all checks only the rows on the current page', async () => {
    const user = userEvent.setup();
    activeRepos = paginationRepos;
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The header checkbox is the first checkbox in the table head.
    const headerCheckbox = screen.getAllByRole('checkbox')[0];
    expect(headerCheckbox).not.toBeChecked();

    await user.click(headerCheckbox);

    // After ticking select-all, the header checkbox reflects the page state:
    // all 50 rows on this page are selected, so it is checked.
    expect(headerCheckbox).toBeChecked();
  });

  it('T2-A4: writes the page into the URL when paginating', async () => {
    const user = userEvent.setup();
    activeRepos = paginationRepos;
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // The pagination "next page" button has an aria-label from MUI.
    const nextButton = screen.getByRole('button', { name: /next page/i });
    await user.click(nextButton);

    // setSearchParams receives an updater function; run it against the
    // current params to see what it writes.
    expect(routerState.setSearchParams).toHaveBeenCalled();
    const lastCall = routerState.setSearchParams.mock.calls[routerState.setSearchParams.mock.calls.length - 1];
    const updater = lastCall[0] as (prev: URLSearchParams) => URLSearchParams;
    const result = updater(new URLSearchParams());
    expect(result.get('page')).toBe('2');
  });

  it('T2-A4: reads page and pageSize from the URL on mount', async () => {
    activeRepos = paginationRepos;
    routerState.searchParams = new URLSearchParams('page=2&pageSize=10');
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // Page 2 with pageSize 10: 6 pages total (60 / 10). On page 2 the
    // "previous" button is enabled and "next" is not disabled (page 2 of 6).
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /previous page/i })).not.toBeDisabled();
    });
    expect(screen.getByRole('button', { name: /next page/i })).not.toBeDisabled();
  });

  it('T2-A5: pagination follows a sorted and filtered list', async () => {
    const user = userEvent.setup();
    activeRepos = paginationRepos;
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    // Search narrows the list to repo-5x (repo-50 through repo-59 = 10 repos).
    await user.type(screen.getByPlaceholderText('searchRepos'), 'repo-5');

    // All 10 matching repos are on one page (10 < 50), so repo-50 and
    // repo-59 are visible and repo-1 is not.
    const matchExact = (text: string) => (content: string) => content === text;
    await waitFor(() => {
      expect(screen.getByText(matchExact('user/repo-50'))).toBeInTheDocument();
      expect(screen.getByText(matchExact('user/repo-59'))).toBeInTheDocument();
    });
    expect(screen.queryByText(matchExact('user/repo-1'))).not.toBeInTheDocument();
  });
});

describe('CT3 fleet panel mounting', () => {
  /** A fleet the mocked API lists, in the shape the panel consumes. */
  const fleet = {
    id: 'c1', parent_id: null, name: 'Fleet', position: 0,
    created_at: '', updated_at: '', repo_count: 1, repo_count_recursive: 2,
  };

  it('renders the fleet tree panel beside the repository table', async () => {
    (api.listCollections as unknown as ReturnType<typeof vi.fn>).mockResolvedValueOnce([fleet]);
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    expect(await screen.findByText('Fleet')).toBeInTheDocument();
    expect(screen.getByRole('tree')).toBeInTheDocument();
    // The repository table stays on its feet.
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
  });

  it('shows the panel error state with retry without blocking the repository list (C3-A7)', async () => {
    (api.listCollections as unknown as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    expect(await screen.findByText('collectionLoadFailed')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'retry' })).toBeInTheDocument();
    // The collections failure never blocks the repository list itself.
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
  });

  it('hides the panel when the collection_panel_visible setting is false', async () => {
    mockSettings = { collection_panel_visible: false };
    renderWithTheme(<RepositoryView onToast={vi.fn()} />);

    await waitFor(() => expect(screen.getByText('octocat/hello-world')).toBeInTheDocument());
    expect(screen.queryByText('collectionEmptyTitle')).not.toBeInTheDocument();
    expect(screen.queryByText('collectionDragHint')).not.toBeInTheDocument();
    // Hidden means not loaded at all.
    expect(api.listCollections).not.toHaveBeenCalled();
  });
});
