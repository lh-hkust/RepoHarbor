import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRequestError, api } from '../api';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import type {
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoPage,
  RepositoryListItem,
} from '../domain';
import { getTranslator, translations } from '../i18n';
import { renderWithTheme } from '../test-utils';
import { logger } from '../utils/logger';
import { formatDateTime } from '../utils/formatDateTime';
import { RepositoryView } from '../components/RepositoryView';
import { RepoTable } from '../components/RepoTable';

/**
 * T5: the account filter of the repository page, rendered as the page shows
 * it, against the account endpoints of the api module (contract §4.2, §4.3
 * and §8). The page runs under a real router with the real English copy, so
 * what the filter writes into the URL is read back the way a refresh reads
 * it. The three account calls are replaced; no request leaves the test.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listPlatformAccounts: vi.fn(),
      listPlatformAccountRepos: vi.fn(),
      syncPlatformAccountList: vi.fn(),
      // CT3: the fleet panel mounted by the page reads the fleet tree on
      // mount; an empty list keeps the panel in its empty state instead of
      // erroring under the stubbed transport and rendering its own retry.
      listCollections: vi.fn().mockResolvedValue([]),
    },
  };
});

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

vi.mock('../components/RepositoryModal', () => ({ RepositoryModal: () => null }));
vi.mock('../components/AddSyncItemModal', () => ({ AddSyncItemModal: () => null }));
vi.mock('../components/ConfirmDeleteModal', () => ({ ConfirmDeleteModal: () => null }));
vi.mock('../components/ReleaseSyncPreviewModal', () => ({ ReleaseSyncPreviewModal: () => null }));
vi.mock('../components/RepoDeleteModal', () => ({ RepoDeleteModal: () => null }));
vi.mock('../components/InteractiveUrl', () => ({ InteractiveUrl: ({ url }: { url: string }) => <span>{url}</span> }));
vi.mock('../components/InteractivePath', () => ({ InteractivePath: ({ path }: { path: string }) => <span>{path}</span> }));

const listAccounts = () => vi.mocked(api.listPlatformAccounts);
const listRepos = () => vi.mocked(api.listPlatformAccountRepos);
const syncList = () => vi.mocked(api.syncPlatformAccountList);

const en = translations.en;
const GB = 1073741824;
const STARRED_FETCHED_AT = '2026-02-03T04:05:06Z';

/** A platform account in the shape the API returns. */
function account(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: 'The Octocat',
    avatar_url: null,
    profile_url: 'https://github.com/octocat',
    account_type: 'user',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_verified_at: null,
    lists: [],
    ...overrides,
  };
}

function listStatus(listKind: 'starred' | 'watched', syncedAt: string): PlatformAccountListStatus {
  return { list_kind: listKind, synced_at: syncedAt, item_count: 1, truncated: false };
}

/** One repository of a list. `repoId` is null for a listed repository the library does not hold. */
function entry(repoId: string | null, owner: string, name: string): PlatformAccountRepo {
  return {
    remote_id: 1,
    owner,
    repo: name,
    full_name: `${owner}/${name}`,
    html_url: `https://github.com/${owner}/${name}`,
    description: null,
    is_private: false,
    is_archived: false,
    is_fork: false,
    default_branch: 'main',
    listed_at: null,
    repo_id: repoId,
    in_dock: null,
    state: 'in_library',
  };
}

function page(items: PlatformAccountRepo[], total = items.length): PlatformAccountRepoPage {
  return { items, total, offset: 0, limit: 500, counts: null, synced_at: null, truncated: false };
}

/** A request that stays open until the test settles it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/** A repository of the library, shown in the table as `owner/name`. */
function repo(id: string, owner: string, name: string, size: number): RepositoryListItem {
  return {
    id,
    url: `https://github.com/${owner}/${name}`,
    protocol: 'https',
    platform: 'github',
    owner,
    repo: name,
    repo_created_at: null,
    repo_updated_at: null,
    created_at: '',
    total_size: size,
    sync_item_count: 1,
    dock_names: ['Default'],
    aggregated_status: 'synced',
    has_dirty_items: false,
    all_paused: false,
    has_active_tasks: false,
  };
}

const HELLO = 'octocat/hello-world';
const SECOND = 'octocat/second-world';
const OTHER = 'someone/other-repo';
const WATCHED = 'octocat/watched-repo';

const repos = [
  repo('r1', 'octocat', 'hello-world', GB / 2),
  repo('r2', 'octocat', 'second-world', 2 * GB),
  repo('r3', 'someone', 'other-repo', GB),
  repo('r4', 'octocat', 'watched-repo', 20 * GB),
];

/** The first page of the starred list: two repositories of the library and one it does not hold. */
const STARRED_FIRST_PAGE = [entry('r1', 'octocat', 'hello-world'), entry('r2', 'octocat', 'second-world'), entry(null, 'someone', 'other-repo')];
/** Its second page: a repository with the same name as one of the library that the list does not hold under an id. */
const STARRED_SECOND_PAGE = [entry(null, 'someone', 'other-repo')];

const octocat = account({ lists: [listStatus('starred', STARRED_FETCHED_AT)] });
const hubot = account({ id: 'account-2', login: 'hubot', display_name: null, profile_url: 'https://github.com/hubot' });

/** What the answers of the list endpoint depend on; every test starts with the plain answers. */
const listing = {
  /** The second page of the starred list cannot be read. */
  failSecondPage: false,
  /** The watched list was fetched from the platform, so it has a repository. */
  watchedFetched: false,
};

/** Where the router of the page is, read back by a probe inside it. */
const location = { search: '', pathname: '', navigation: '' as string };

function LocationProbe() {
  const here = useLocation();
  location.search = here.search;
  location.pathname = here.pathname;
  location.navigation = useNavigationType();
  return null;
}

function createConfig(libraries: RepositoryListItem[]): ConfigState {
  return {
    t: getTranslator('en'),
    repositories: libraries,
    syncItems: [],
    docks: [{ id: 'dock-1', name: 'Default', root_path: '/d', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null }],
    selectedRepo: null,
    selectedSyncItem: null,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
  } as unknown as ConfigState;
}

/** The repository page on a real router, with the page's contexts in the state the test names. */
function renderPage(url = '/repositories', libraries: RepositoryListItem[] = repos) {
  const onToast = vi.fn();
  const view = renderWithTheme(
    <ConfigContext.Provider value={createConfig(libraries)}>
      <MemoryRouter initialEntries={[url]}>
        <Routes>
          <Route
            path="/repositories"
            element={(
              <>
                <LocationProbe />
                <RepositoryView onToast={onToast} />
              </>
            )}
          />
          <Route path="*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </ConfigContext.Provider>,
  );
  return { ...view, onToast };
}

const accountSelect = (): HTMLElement => screen.getByRole('combobox', { name: en.repoAccountFilterAccount });
const listSwitch = (): HTMLElement => screen.getByRole('group', { name: en.repoAccountFilterListLabel });
const fetchedTime = (): string => `List fetched ${formatDateTime(STARRED_FETCHED_AT)}`;

/** Picks an account in the filter row. `name` is the label of its entry. */
async function chooseAccount(user: ReturnType<typeof userEvent.setup>, name: string): Promise<void> {
  await user.click(accountSelect());
  await user.click(await screen.findByRole('option', { name }));
}

/** Presses one of the two lists in the filter row. */
async function chooseList(user: ReturnType<typeof userEvent.setup>, name: 'Starred' | 'Watching'): Promise<void> {
  await user.click(within(listSwitch()).getByRole('button', { name }));
}

async function expectRows(names: string[]): Promise<void> {
  await waitFor(() => {
    for (const name of names) expect(screen.getByText(name)).toBeInTheDocument();
  });
  for (const name of [HELLO, SECOND, OTHER, WATCHED].filter((item) => !names.includes(item))) {
    expect(screen.queryByText(name)).not.toBeInTheDocument();
  }
}

/** Reads the source of a file next to this test's folder. */
function sourceOf(...segments: string[]): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, ...segments), 'utf-8');
}

function mockMatchMedia(): void {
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

beforeEach(() => {
  mockMatchMedia();
  // The hook behind the filter reports failed requests on the logger; the assertions below read the calls.
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  // Every test starts from the plain answers; one changed by an earlier test must not leak in.
  listing.failSecondPage = false;
  listing.watchedFetched = false;
  location.search = '';
  location.pathname = '';
  listAccounts().mockReset();
  listRepos().mockReset();
  syncList().mockReset();
  listAccounts().mockResolvedValue([octocat, hubot]);
  listRepos().mockImplementation(async (accountId, listKind, params) => {
    if (accountId === 'account-1' && listKind === 'starred') {
      if ((params?.offset ?? 0) > 0) {
        if (listing.failSecondPage) throw new TypeError('Failed to fetch');
        return page(STARRED_SECOND_PAGE, 4);
      }
      return page(STARRED_FIRST_PAGE, 4);
    }
    if (accountId === 'account-1' && listKind === 'watched') {
      return page(listing.watchedFetched ? [entry('r4', 'octocat', 'watched-repo')] : []);
    }
    return page([]);
  });
  syncList().mockImplementation(async (accountId, listKind) => {
    if (accountId === 'account-1' && listKind === 'watched') listing.watchedFetched = true;
    return listStatus(listKind, '2026-05-06T07:08:09Z');
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('T5-A1: the account filter row above the table', () => {
  it('offers the account, with "All accounts" first, and the Starred / Watching switch', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    expect(accountSelect()).toHaveTextContent('All accounts');

    // The lists belong to an account: there is nothing to switch while no account is chosen.
    // Both are read before the account menu opens: an open menu hides the page behind it.
    const starred = within(listSwitch()).getByRole('button', { name: 'Starred' });
    const watching = within(listSwitch()).getByRole('button', { name: 'Watching' });
    expect(starred).toBeDisabled();
    expect(watching).toBeDisabled();

    await user.click(accountSelect());
    const options = await screen.findAllByRole('option');
    expect(options[0]).toHaveTextContent('All accounts');
    expect(options.slice(1).map((option) => option.textContent)).toEqual(['The Octocat (octocat)', 'hubot']);

    await user.click(screen.getByRole('option', { name: 'The Octocat (octocat)' }));
    expect(starred).toBeEnabled();
    expect(starred).toHaveAttribute('aria-pressed', 'true');
    expect(watching).toHaveAttribute('aria-pressed', 'false');
  });

  it('wraps when the row is too narrow for its controls', async () => {
    renderPage();
    await screen.findByText(HELLO);

    const row = accountSelect().closest('.MuiFormControl-root')?.parentElement;
    expect(row).not.toBeNull();
    expect(getComputedStyle(row as HTMLElement).flexWrap).toBe('wrap');
  });

  it('leads to the settings page while there is no account', async () => {
    listAccounts().mockResolvedValue([]);
    renderPage();
    await screen.findByText(HELLO);

    expect(await screen.findByText(en.repoAccountFilterNoAccounts)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: en.repoAccountFilterAddAccount })).toHaveAttribute('href', '/settings/sync');
    expect(accountSelect()).toHaveTextContent('All accounts');
  });

  it('asks for a retry while the accounts could not be read, and offers the accounts once one succeeded', async () => {
    const user = userEvent.setup();
    listAccounts().mockRejectedValueOnce(new TypeError('Failed to fetch'));
    renderPage();

    expect(await screen.findByText(en.repoAccountFilterAccountsLoadFailed)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: en.repoAccountFilterAddAccount })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.retry }));

    await user.click(await screen.findByRole('combobox', { name: en.repoAccountFilterAccount }));
    expect((await screen.findAllByRole('option')).map((option) => option.textContent)).toEqual(['All accounts', 'The Octocat (octocat)', 'hubot']);
    expect(listAccounts()).toHaveBeenCalledTimes(2);
  });

  it('stays away from a table that is not given the filter: no row, and the empty state of the dock page', () => {
    const props = {
      sortBy: 'size' as const,
      sortOrder: 'desc' as const,
      onSort: vi.fn(),
      onOpenDrawer: vi.fn(),
      onAction: vi.fn(),
      getHasActiveTasks: () => false,
      getIsPaused: () => false,
      selectedRepoIds: [],
      onSelectRepo: vi.fn(),
      onSelectAllRepos: vi.fn(),
      sizeRangeFilter: 'all' as const,
      onSizeRangeChange: vi.fn(),
    };
    const page = (rows: RepositoryListItem[]) => (
      <MemoryRouter>
        <ConfigContext.Provider value={createConfig(rows)}>
          <RepoTable {...props} repos={rows} />
        </ConfigContext.Provider>
      </MemoryRouter>
    );
    const empty = renderWithTheme(page([]));

    expect(screen.queryByRole('combobox', { name: en.repoAccountFilterAccount })).not.toBeInTheDocument();
    expect(screen.queryByRole('group', { name: en.repoAccountFilterListLabel })).not.toBeInTheDocument();
    expect(screen.getByText(en.noRepos)).toBeInTheDocument();
    expect(screen.queryByText(en.repoAccountFilterNoMatchTitle)).not.toBeInTheDocument();

    empty.unmount();
    renderWithTheme(page(repos));

    expect(screen.getByText(HELLO)).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: en.repoAccountFilterAccount })).not.toBeInTheDocument();
  });

  it('keeps every property the table gained optional', () => {
    const tableSource = sourceOf('..', 'components', 'RepoTable.tsx');
    for (const name of ['accountFilter', 'emptyReason', 'onClearFilters']) {
      expect(tableSource).toMatch(new RegExp(`^  ${name}\\?:`, 'm'));
    }
  });
});

describe('T5-A2: what the filter keeps', () => {
  it('keeps the repositories the server listed for the account and the list, and the others go', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);

    // The ids come from the list endpoint, read page by page with the largest page it hands out.
    expect(listRepos().mock.calls.map(([, listKind, params]) => [listKind, params?.offset, params?.limit])).toEqual([
      ['starred', 0, 500],
      ['starred', 3, 500],
    ]);
    // The second page lists a repository under a name the library also holds, but without an id:
    // sharing a name is no match, the comparison is by the id the server reported.
    expect(screen.queryByText(OTHER)).not.toBeInTheDocument();
  });

  it('reads another list when the switch is pressed', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);
    listing.watchedFetched = true;

    await chooseList(user, 'Watching');

    await expectRows([WATCHED]);
    expect(syncList()).not.toHaveBeenCalled();
    expect(listRepos().mock.calls.map(([, listKind]) => listKind)).toEqual(['starred', 'starred', 'watched']);
  });

  it('narrows what the other filters left, instead of replacing them', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);
    await user.type(screen.getByPlaceholderText(en.searchRepos), 'second');

    await expectRows([SECOND]);
  });

  it('shows every repository again when "All accounts" is chosen', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);

    await chooseAccount(user, 'All accounts');

    await expectRows([HELLO, SECOND, OTHER, WATCHED]);
    expect(accountSelect()).toHaveTextContent('All accounts');
  });

  it('lists every repository until the list is read, then narrows to it', async () => {
    const user = userEvent.setup();
    const pending = deferred<PlatformAccountRepoPage>();
    listRepos().mockReturnValueOnce(pending.promise);
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');

    // Unknown ids are no reason to show an empty table that claims nothing matches.
    expect(await screen.findByText(en.repoAccountFilterReposLoading)).toBeInTheDocument();
    expect(screen.getByText(OTHER)).toBeInTheDocument();
    expect(screen.queryByText(en.repoAccountFilterNoMatchTitle)).not.toBeInTheDocument();

    await act(async () => {
      pending.resolve(page([entry('r1', 'octocat', 'hello-world')]));
    });

    await expectRows([HELLO]);
    expect(screen.queryByText(en.repoAccountFilterReposLoading)).not.toBeInTheDocument();
  });
});

describe('T5-A3: the filter in the URL', () => {
  it('writes the account and its list into the URL in place of the page entry', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?filter=synced&search=second');
    await screen.findByText(SECOND);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([SECOND]);

    await waitFor(() => expect(location.search).toBe('?filter=synced&search=second&account=account-1&accountList=starred'));
    expect(location.navigation).toBe('REPLACE');

    await chooseList(user, 'Watching');

    await waitFor(() => expect(location.search).toBe('?filter=synced&search=second&account=account-1&accountList=watched'));
    expect(location.navigation).toBe('REPLACE');
  });

  it('is still in place after the page is loaded again from that URL', async () => {
    const user = userEvent.setup();
    const first = renderPage();
    await screen.findByText(HELLO);
    await chooseAccount(user, 'hubot');
    await waitFor(() => expect(location.search).toBe('?account=account-2&accountList=starred'));
    const shared = `${location.pathname}${location.search}`;
    first.unmount();

    renderPage(shared);
    await screen.findByText(HELLO);

    expect(accountSelect()).toHaveTextContent('hubot');
    expect(within(listSwitch()).getByRole('button', { name: 'Starred' })).toHaveAttribute('aria-pressed', 'true');
    // The account lists nothing the library holds: the table is empty, and the state says why.
    expect(await screen.findByText(en.repoAccountFilterNoMatchTitle)).toBeInTheDocument();
  });

  it('takes its parameters out of the URL when the filter is cleared, and leaves the others', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?filter=synced&account=account-1&accountList=watched');
    await screen.findByText(HELLO);

    await waitFor(() => expect(accountSelect()).toHaveTextContent('The Octocat (octocat)'));

    await chooseAccount(user, 'All accounts');

    await waitFor(() => expect(location.search).toBe('?filter=synced'));
    await expectRows([HELLO, SECOND, OTHER, WATCHED]);
  });
});

describe('T5-A4: the time the list was fetched', () => {
  it('shows when the chosen list was fetched the last time', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    expect(screen.queryByText(fetchedTime())).not.toBeInTheDocument();

    await chooseAccount(user, 'The Octocat (octocat)');

    expect(await screen.findByText(fetchedTime())).toBeInTheDocument();
    expect(screen.queryByText(en.repoAccountFilterNeverSynced)).not.toBeInTheDocument();
  });

  it('asks to fetch a list that never was, fetches it only when asked, and applies the filter once it is', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?account=account-1&accountList=watched');
    await screen.findByText(HELLO);

    expect(await screen.findByText(en.repoAccountFilterNeverSynced)).toBeInTheDocument();
    const fetchNow = screen.getByRole('button', { name: en.repoAccountFilterSyncNow });
    expect(syncList()).not.toHaveBeenCalled();

    await user.click(fetchNow);

    await waitFor(() => expect(syncList()).toHaveBeenCalledWith('account-1', 'watched'));
    expect(await screen.findByText('List fetched ' + formatDateTime('2026-05-06T07:08:09Z'))).toBeInTheDocument();
    expect(screen.queryByText(en.repoAccountFilterNeverSynced)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.repoAccountFilterSyncNow })).toBeEnabled();
    // The fetched list names a repository of the library: the filter keeps it.
    await expectRows([WATCHED]);
  });

  it('choosing an account or a list never asks the platform for it', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);
    await chooseList(user, 'Watching');
    await chooseAccount(user, 'hubot');
    await chooseAccount(user, 'All accounts');

    expect(syncList()).not.toHaveBeenCalled();
  });
});

describe('T5-A5: an account that no longer exists', () => {
  it('clears the filter, takes it out of the URL and tells the page', async () => {
    const { onToast } = renderPage('/repositories?account=removed&accountList=watched&filter=synced');
    await screen.findByText(HELLO);

    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    expect(onToast).toHaveBeenCalledWith({ message: en.repoAccountFilterAccountRemoved, type: 'warning' });
    await waitFor(() => expect(location.search).toBe('?filter=synced'));
    await waitFor(() => expect(accountSelect()).toHaveTextContent('All accounts'));
    await expectRows([HELLO, SECOND, OTHER, WATCHED]);
  });
});

describe('T5-A6: an empty table', () => {
  it('says that the filters leave no repository, where a search alone leaves none', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    await user.type(screen.getByPlaceholderText(en.searchRepos), 'zzz');

    expect(await screen.findByText(en.repoAccountFilterNoMatchTitle)).toBeInTheDocument();
    expect(screen.getByText(en.repoAccountFilterNoMatchHint)).toBeInTheDocument();
    expect(screen.queryByText(en.noRepos)).not.toBeInTheDocument();
  });

  it('clears every filter on request, the search and the status filter included', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?filter=synced');
    await screen.findByText(HELLO);

    await user.type(screen.getByPlaceholderText(en.searchRepos), 'zzz');
    await chooseAccount(user, 'hubot');
    expect(await screen.findByText(en.repoAccountFilterNoMatchTitle)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.repoAccountFilterClearFilters }));

    await expectRows([HELLO, SECOND, OTHER, WATCHED]);
    expect(screen.getByPlaceholderText(en.searchRepos)).toHaveValue('');
    await waitFor(() => expect(location.search).toBe(''));
    expect(accountSelect()).toHaveTextContent('All accounts');
  });

  it('keeps the "no repositories" state of a library without any, whatever the URL says', async () => {
    renderPage('/repositories?search=zzz&account=account-1', []);
    await screen.findByText(en.noRepos);

    expect(screen.getByText(en.noRepos)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.addRepo })).toBeInTheDocument();
    expect(screen.queryByText(en.repoAccountFilterNoMatchTitle)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: en.repoAccountFilterClearFilters })).not.toBeInTheDocument();
  });
});

describe('T5-A7: what fails while the filter is at work', () => {
  it('says that the filter is not applied while its list cannot be read, and reads again on retry', async () => {
    const user = userEvent.setup();
    listing.failSecondPage = true;
    renderPage();
    await screen.findByText(HELLO);

    await chooseAccount(user, 'The Octocat (octocat)');

    expect(await screen.findByText(en.repoAccountFilterReposLoadFailed, { exact: false })).toBeInTheDocument();
    expect(screen.getByText(en.repoAccountFilterReposLoadFailedNone, { exact: false })).toBeInTheDocument();
    await expectRows([HELLO, SECOND, OTHER, WATCHED]);

    listing.failSecondPage = false;
    await user.click(screen.getByRole('button', { name: en.retry }));

    await expectRows([HELLO, SECOND]);
    expect(screen.queryByText(en.repoAccountFilterReposLoadFailed)).not.toBeInTheDocument();
  });

  it('keeps what the last read returned when a later page fails, and reads again on retry', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);
    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);

    // The list is fetched again; reading its new copy fails on the second page.
    listing.failSecondPage = true;
    await user.click(screen.getByRole('button', { name: en.repoAccountFilterSyncNow }));

    expect(await screen.findByText(en.repoAccountFilterReposLoadFailedStale, { exact: false })).toBeInTheDocument();
    await expectRows([HELLO, SECOND]);

    listing.failSecondPage = false;
    await user.click(screen.getByRole('button', { name: en.retry }));

    await waitFor(() => expect(screen.queryByText(en.repoAccountFilterReposLoadFailedStale, { exact: false })).not.toBeInTheDocument());
    await expectRows([HELLO, SECOND]);
  });

  it('names the cause of a failed fetch the way the account errors are mapped', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?account=account-1&accountList=watched');
    await screen.findByText(HELLO);
    await screen.findByText(en.repoAccountFilterNeverSynced);
    syncList().mockRejectedValueOnce(new ApiRequestError(
      'API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)',
      'rate_limit',
      429,
      'account_rate_limited',
    ));

    await user.click(screen.getByRole('button', { name: en.repoAccountFilterSyncNow }));

    expect(await screen.findByText('The platform is rate limiting this account. Retry in about 45 seconds.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.repoAccountFilterSyncNow })).toBeEnabled();
    expect(screen.getByText(en.repoAccountFilterNeverSynced)).toBeInTheDocument();
  });

  it("shows the server's own reason as the detail where a failure has no copy of its own", async () => {
    const user = userEvent.setup();
    renderPage('/repositories?account=account-1&accountList=watched');
    await screen.findByText(HELLO);
    await screen.findByText(en.repoAccountFilterNeverSynced);
    syncList().mockRejectedValueOnce(new ApiRequestError('another request for this account is running', 'conflict', 409, 'account_busy'));

    await user.click(screen.getByRole('button', { name: en.repoAccountFilterSyncNow }));

    expect(await screen.findByText(en.errorCategoryConflict)).toBeInTheDocument();
    expect(screen.getByText('another request for this account is running', { exact: false })).toBeInTheDocument();
  });
});

describe('the repository page and the filter', () => {
  const viewSource = sourceOf('..', 'components', 'RepositoryView.tsx');
  const tableSource = sourceOf('..', 'components', 'RepoTable.tsx');

  it('logs through the logger instead of the browser console', () => {
    // Assembled at runtime so that this file does not contain the call it forbids.
    const browserConsoleCall = new RegExp(`\\bconsole\\s*\\.`);
    expect(tableSource).not.toMatch(browserConsoleCall);
    expect(viewSource).not.toMatch(browserConsoleCall);
  });

  it('narrows the table by the ids of the account list and by nothing else', () => {
    expect(viewSource).toMatch(/accountRepoIds\.has\(r\.id\)/);
    expect(viewSource).not.toMatch(/accountFilter[^\n]*owner|accountFilter[^\n]*full_name/);
  });
});

describe('LF-T2: pagination and the account filter coexist', () => {
  it('T2-A8: shows the pagination footer alongside the account filter row', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText(HELLO);

    // The pagination footer is present on the unfiltered table.
    expect(screen.getByText(en.paginationRowsPerPage)).toBeInTheDocument();

    // Choosing an account narrows the table; the footer stays.
    await chooseAccount(user, 'The Octocat (octocat)');
    await expectRows([HELLO, SECOND]);
    expect(screen.getByText(en.paginationRowsPerPage)).toBeInTheDocument();
  });
});
