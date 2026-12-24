import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import type { Mock } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { ApiRequestError, api } from '../api';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { createMockConfig } from '../__mocks__/config';
import { renderWithProviders, testTheme } from '../test-utils';
import { translations } from '../i18n';
import type {
  AccountRepoCounts,
  AccountRepoState,
  DockListItem,
  GitRepository,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoPage,
} from '../domain';
import { AccountRepoImportModal } from '../components/AccountRepoImportModal';
import type { AccountRepoImportModalProps } from '../components/AccountRepoImportModal';
import { RepoToolbar } from '../components/RepoToolbar';
import { RepositoryView } from '../components/RepositoryView';

/**
 * T4 tests of the "import from account" dialog and of its two entries. The
 * dialog is shown with the English copy of the application, so that what a
 * user reads is what is asserted.
 */

const T = translations.en;
const TITLE = T.accountImportTitle;
const SYNCED_AT = '2026-12-20T08:00:00Z';

const docks: DockListItem[] = [
  { id: 'dock-1', name: 'Default', root_path: '/d/default', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-2', name: 'Mirror', root_path: '/d/mirror', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
];

const starred: PlatformAccountListStatus = { list_kind: 'starred', synced_at: SYNCED_AT, item_count: 3, truncated: false };

function account(id: string, login: string, lists: PlatformAccountListStatus[] = [starred]): PlatformAccount {
  return {
    id,
    platform: 'github',
    login,
    display_name: login === 'octocat' ? 'The Octocat' : null,
    avatar_url: null,
    profile_url: `https://github.com/${login}`,
    account_type: 'user',
    created_at: '',
    updated_at: '',
    last_verified_at: null,
    lists,
  };
}

const octocat = account('account-1', 'octocat');
const OCTOCAT = 'The Octocat (octocat)';

/** A row of an account list as the list endpoint returns it. Its repository is in no dock unless said otherwise. */
function listed(name: string, state: AccountRepoState = 'new', overrides: Partial<PlatformAccountRepo> = {}): PlatformAccountRepo {
  const [owner, repo] = name.split('/');
  return {
    remote_id: [...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) * 31 + name.length,
    owner,
    repo,
    full_name: name,
    html_url: `https://github.com/${name}`,
    description: null,
    is_private: false,
    is_archived: false,
    is_fork: false,
    default_branch: null,
    listed_at: '2026-12-01T00:00:00Z',
    repo_id: state === 'new' ? null : `local-${repo}`,
    in_dock: state === 'in_dock',
    state,
    ...overrides,
  };
}

function countsOf(rows: readonly PlatformAccountRepo[]): AccountRepoCounts {
  const counts: AccountRepoCounts = { new: 0, in_dock: 0, in_other_dock: 0, not_in_dock: 0 };
  for (const row of rows) counts[row.state as keyof AccountRepoCounts] += 1;
  return counts;
}

function pageOf(items: PlatformAccountRepo[], overrides: Partial<PlatformAccountRepoPage> = {}): PlatformAccountRepoPage {
  return { items, total: items.length, offset: 0, limit: 100, counts: countsOf(items), synced_at: SYNCED_AT, truncated: false, ...overrides };
}

/** A repository as creating it returns it: its id is its name on the platform. */
function created(url: string): GitRepository {
  const name = url.split('/').pop() ?? 'repo';
  return { id: `created-${name}`, url, protocol: 'https', platform: 'github', owner: 'octocat', repo: name, repo_created_at: null, repo_updated_at: null, created_at: '' };
}

const listAccounts = vi.mocked(api.listPlatformAccounts);
const listRepos = vi.mocked(api.listPlatformAccountRepos);
const syncList = vi.mocked(api.syncPlatformAccountList);
const createRepository = vi.mocked(api.createRepository);
const addToDock = vi.mocked(api.addRepoToDock);

// Every API method is a mock; the five the dialog uses are set up per test.
vi.mock('../api', async (importOriginal) => {
  const [actual, mocks] = await Promise.all([
    importOriginal<typeof import('../api')>(),
    import('../__mocks__/api'),
  ]);
  return { ...actual, api: mocks.createMockApi() };
});

// The repositories page reads these contexts; none of them is in play here.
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

/** Serves `rows` the way the list endpoint does: a page at a time, narrowed by the search term and the view. */
function serveRows(getRows: () => PlatformAccountRepo[], facts: Partial<PlatformAccountRepoPage> = {}) {
  listRepos.mockImplementation(async (_id, _kind, params = {}) => {
    let selected = getRows();
    const term = params.q?.toLowerCase();
    if (term) selected = selected.filter((row) => row.full_name.toLowerCase().includes(term));
    if (params.only_actionable) selected = selected.filter((row) => row.state === 'new' || row.state === 'not_in_dock');
    const offset = params.offset ?? 0;
    const limit = params.limit ?? 100;
    return pageOf(selected.slice(offset, offset + limit), {
      total: selected.length,
      offset,
      limit,
      counts: countsOf(getRows()),
      ...facts,
    });
  });
}

/** A promise that settles only when the test says so. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const configValue = {
  ...createMockConfig({ docks, repositories: [], syncItems: [], allSyncItems: [] }),
  t: (key: keyof typeof translations.en) => translations.en[key] ?? key,
} as unknown as ConfigState;

type Toast = { message: string; type: 'success' | 'info' | 'warning' | 'error' };

interface Rendered {
  onClose: Mock<() => void>;
  onAdded: Mock<() => void | Promise<void>>;
  onToast: Mock<(toast: Toast) => void>;
}

function modalElement(overrides: Partial<AccountRepoImportModalProps>, hooks: Rendered) {
  return (
    <AccountRepoImportModal
      open
      docks={docks}
      defaultDockId="dock-1"
      onClose={hooks.onClose}
      onAdded={hooks.onAdded}
      onToast={hooks.onToast}
      {...overrides}
    />
  );
}

function withProviders(children: ReactNode) {
  return (
    <ConfigContext.Provider value={configValue}>
      <ThemeProvider theme={testTheme}>{children}</ThemeProvider>
    </ConfigContext.Provider>
  );
}

function renderModal(overrides: Partial<AccountRepoImportModalProps> = {}): Rendered {
  const hooks: Rendered = { onClose: vi.fn(), onAdded: vi.fn().mockResolvedValue(undefined), onToast: vi.fn() };
  render(withProviders(<MemoryRouter>{modalElement(overrides, hooks)}</MemoryRouter>));
  return hooks;
}

const dialog = (): HTMLElement => screen.getByRole('dialog', { name: TITLE });
const button = (name: string): HTMLButtonElement => within(dialog()).getByRole('button', { name });

async function choose(user: ReturnType<typeof userEvent.setup>, comboboxName: string, optionName: string): Promise<void> {
  await user.click(within(dialog()).getByRole('combobox', { name: comboboxName }));
  await user.click(await screen.findByRole('option', { name: optionName }));
}

/** Opens the list of the Octocat in the dock "Default", already chosen when the dialog opens. */
async function openList(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  await choose(user, T.accountImportAccountLabel, OCTOCAT);
  await within(dialog()).findByRole('table', { name: TITLE });
}

/** The table row that shows the repository `name`. */
function rowOf(name: string): HTMLElement {
  const row = screen.getByText(name).closest('tr');
  if (!row) throw new Error(`no row shows ${name}`);
  return row;
}

function checkboxOf(name: string): HTMLInputElement {
  return within(rowOf(name)).getByRole('checkbox', { name: T.accountImportSelectRepository.replace('{name}', name) });
}

/** Lists the mock calls of adding a repository to the dock, without the request signal. */
function addToDockCalls(): unknown[][] {
  return addToDock.mock.calls.map((call) => call.slice(0, 3).concat(call[4]));
}

beforeEach(() => {
  mockMatchMedia();
  listAccounts.mockResolvedValue([octocat]);
  syncList.mockResolvedValue(starred);
  createRepository.mockImplementation(async (url) => created(url));
  addToDock.mockResolvedValue({});
});

afterEach(() => {
  vi.useRealTimers();
  // A reply queued for a request that a failed test never sent must not leak into the next test.
  for (const mock of [listAccounts, listRepos, syncList, createRepository, addToDock]) mock.mockReset();
});

describe('AccountRepoImportModal - opening and choosing', () => {
  it('T4-A2: requests nothing while it is closed', () => {
    renderModal({ open: false });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(listAccounts).not.toHaveBeenCalled();
    expect(listRepos).not.toHaveBeenCalled();
    expect(syncList).not.toHaveBeenCalled();
  });

  it('T4-A2: reads the accounts once opened and offers the account, the list, the dock and the search', async () => {
    renderModal();

    await screen.findByRole('dialog', { name: TITLE });
    expect(listAccounts).toHaveBeenCalledTimes(1);
    expect(within(dialog()).getByRole('combobox', { name: T.accountImportAccountLabel })).toBeInTheDocument();
    expect(within(dialog()).getByRole('button', { name: T.accountImportListStarred })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog()).getByRole('button', { name: T.accountImportListWatched })).toHaveAttribute('aria-pressed', 'false');
    expect(within(dialog()).getByRole('textbox', { name: T.accountImportSearchPlaceholder })).toBeInTheDocument();
    // The dock the entry was started from is selected, and another one can be chosen.
    expect(within(dialog()).getByRole('combobox', { name: T.accountImportDockLabel })).toHaveTextContent('Default');
  });

  it('T4-A2: shows the placeholder and loads no list until both an account and a dock are chosen', async () => {
    const user = userEvent.setup();
    serveRows(() => [listed('octocat/new')]);
    renderModal({ defaultDockId: null });

    await screen.findByRole('dialog', { name: TITLE });
    await choose(user, T.accountImportAccountLabel, OCTOCAT);
    // An account alone is not enough.
    expect(within(dialog()).getByText(T.accountImportPickPrompt)).toBeInTheDocument();
    expect(listRepos).not.toHaveBeenCalled();

    await choose(user, T.accountImportDockLabel, 'Mirror');

    await waitFor(() => expect(listRepos).toHaveBeenCalledTimes(1));
    expect(listRepos).toHaveBeenCalledWith('account-1', 'starred', { dock_id: 'dock-2', offset: 0, limit: 100 }, expect.any(AbortSignal));
    expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument();
  });

  it('T4-A2: lists the Starred repositories by default and the Watched ones once that list is chosen', async () => {
    const watched: PlatformAccountListStatus = { list_kind: 'watched', synced_at: SYNCED_AT, item_count: 1, truncated: false };
    listAccounts.mockResolvedValue([account('account-1', 'octocat', [starred, watched])]);
    const user = userEvent.setup();
    serveRows(() => [listed('octocat/new')]);
    renderModal();

    await openList(user);
    expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', expect.objectContaining({ dock_id: 'dock-1' }), expect.any(AbortSignal));

    await user.click(button(T.accountImportListWatched));

    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'watched', expect.objectContaining({ dock_id: 'dock-1' }), expect.any(AbortSignal)));
    expect(within(dialog()).getByRole('button', { name: T.accountImportListWatched })).toHaveAttribute('aria-pressed', 'true');
  });

  it('T4-A2: explains that no account exists yet and opens the settings to add one', async () => {
    listAccounts.mockResolvedValue([]);
    const user = userEvent.setup();
    const hooks: Rendered = { onClose: vi.fn(), onAdded: vi.fn(), onToast: vi.fn() };
    render(
      withProviders(
        <MemoryRouter initialEntries={['/repositories']}>
          <Routes>
            <Route path="/repositories" element={modalElement({}, hooks)} />
            <Route path="/settings/sync" element={<SettingsRoute />} />
          </Routes>
        </MemoryRouter>,
      ),
    );

    await screen.findByRole('dialog', { name: TITLE });
    expect(within(dialog()).getByText(T.accountImportNoAccounts)).toBeInTheDocument();
    await user.click(button(T.accountImportOpenSettings));

    expect(hooks.onClose).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('settings-route')).toHaveTextContent('/settings/sync');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('shows why the accounts could not be read and reads them again on retry', async () => {
    listAccounts.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const user = userEvent.setup();
    renderModal();

    await waitFor(() => expect(within(dialog()).getByText(T.errorCodeAccountNoServer, { exact: false })).toBeInTheDocument());
    await user.click(button(T.retry));

    await waitFor(() => expect(listAccounts).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(dialog()).queryByText(T.errorCodeAccountNoServer)).toBeNull());
  });
});

/** Marks that the router reached the settings page. */
function SettingsRoute() {
  const location = useLocation();
  return <div data-testid="settings-route">{location.pathname}</div>;
}

describe('AccountRepoImportModal - reading the list', () => {
  it('T4-A3: reads 100 rows at a time, shows 50 at once and pages through the rows that were read', async () => {
    const many = Array.from({ length: 250 }, (_, index) => listed(`octocat/repo-${index}`, index % 5 === 0 ? 'in_dock' : 'new'));
    serveRows(() => many);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(listRepos).toHaveBeenCalledTimes(1);
    expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', { dock_id: 'dock-1', offset: 0, limit: 100 }, expect.any(AbortSignal));
    // One page of the dialog: its 50 rows and the header.
    expect(within(dialog()).getAllByRole('row')).toHaveLength(51);
    expect(within(dialog()).getByText('Page 1 of 5')).toBeInTheDocument();
    expect(within(dialog()).getByText('100 of 250 loaded')).toBeInTheDocument();

    // The next page of the dialog lies inside the rows that were read.
    await user.click(button(T.accountImportPageNext));
    expect(within(dialog()).getByText('Page 2 of 5')).toBeInTheDocument();
    expect(listRepos).toHaveBeenCalledTimes(1);
    expect(within(dialog()).getByText('octocat/repo-50')).toBeInTheDocument();
    expect(within(dialog()).queryByText('octocat/repo-0')).not.toBeInTheDocument();

    // The page after that needs the next 100 rows.
    await user.click(button(T.accountImportPageNext));
    await waitFor(() => expect(listRepos).toHaveBeenCalledTimes(2));
    expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', { dock_id: 'dock-1', offset: 100, limit: 100 }, expect.any(AbortSignal));
    await waitFor(() => expect(within(dialog()).getByText('Page 3 of 5')).toBeInTheDocument());
    expect(within(dialog()).getByText('200 of 250 loaded')).toBeInTheDocument();
    expect(within(dialog()).getAllByRole('row')).toHaveLength(51);
    expect(within(dialog()).getByText('octocat/repo-100')).toBeInTheDocument();
  });

  it('T4-A3: a changed search term reads the list again from the first page', async () => {
    const rows = [
      ...Array.from({ length: 60 }, (_, index) => listed(`octocat/alpha-${index}`)),
      ...Array.from({ length: 60 }, (_, index) => listed(`octocat/beta-${index}`)),
    ];
    serveRows(() => rows);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(within(dialog()).getByText('Page 1 of 3')).toBeInTheDocument();
    expect(within(dialog()).getByText('octocat/alpha-0')).toBeInTheDocument();
    // The second page of the dialog lies inside the rows that were read.
    await user.click(button(T.accountImportPageNext));
    expect(within(dialog()).getByText('Page 2 of 3')).toBeInTheDocument();
    expect(within(dialog()).getByText('octocat/beta-0')).toBeInTheDocument();
    await user.type(within(dialog()).getByRole('textbox', { name: T.accountImportSearchPlaceholder }), 'alp');

    // One request once typing paused, not one per character.
    await waitFor(() => expect(listRepos).toHaveBeenCalledTimes(2));
    expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', { dock_id: 'dock-1', q: 'alp', offset: 0, limit: 100 }, expect.any(AbortSignal));
    await waitFor(() => expect(within(dialog()).queryByText('octocat/beta-0')).not.toBeInTheDocument());
    expect(within(dialog()).getByText('octocat/alpha-0')).toBeInTheDocument();
    expect(within(dialog()).getByText('octocat/alpha-49')).toBeInTheDocument();
    // The pager of the dialog is back on the first page of the narrowed list.
    expect(within(dialog()).getByText('Page 1 of 2')).toBeInTheDocument();
  });

  it('T4-A5: the view "Only repositories that can be added" asks the server for those rows only', async () => {
    serveRows(() => [
      listed('octocat/new'),
      listed('octocat/no-dock', 'not_in_dock'),
      listed('octocat/other-dock', 'in_other_dock'),
      listed('octocat/in-dock', 'in_dock'),
    ]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(within(dialog()).getByText('octocat/in-dock')).toBeInTheDocument();

    await user.click(button(T.accountImportViewActionable));

    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', { dock_id: 'dock-1', only_actionable: true, offset: 0, limit: 100 }, expect.any(AbortSignal)));
    await waitFor(() => expect(within(dialog()).queryByText('octocat/in-dock')).not.toBeInTheDocument());
    expect(within(dialog()).queryByText('octocat/other-dock')).not.toBeInTheDocument();
    expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument();
  });

  it('T4-A5: every row shows its state, private rows are marked, and the counts are those of the whole list', async () => {
    serveRows(
      () => [
        listed('octocat/new'),
        listed('octocat/no-dock', 'not_in_dock', { is_private: true }),
        listed('octocat/other-dock', 'in_other_dock'),
        listed('octocat/in-dock', 'in_dock'),
      ],
      // The counts do not match the four rows: they come from the response, not from counting rows.
      { counts: { new: 7, in_dock: 30, in_other_dock: 4, not_in_dock: 9 } },
    );
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    for (const [label, count] of [
      [T.accountImportStateNew, 7],
      [T.accountImportStateNotInDock, 9],
      [T.accountImportStateInOtherDock, 4],
      [T.accountImportStateInDock, 30],
    ]) {
      expect(within(dialog()).getByText(`${label} ${count}`)).toBeInTheDocument();
    }

    expect(within(rowOf('octocat/new')).getByText(T.accountImportStateNew)).toBeInTheDocument();
    expect(within(rowOf('octocat/no-dock')).getByText(T.accountImportStateNotInDock)).toBeInTheDocument();
    expect(within(rowOf('octocat/other-dock')).getByText(T.accountImportStateInOtherDock)).toBeInTheDocument();
    expect(within(rowOf('octocat/in-dock')).getByText(T.accountImportStateInDock)).toBeInTheDocument();
    expect(within(rowOf('octocat/no-dock')).getByText(T.accountImportPrivate)).toBeInTheDocument();
    expect(within(rowOf('octocat/new')).queryByText(T.accountImportPrivate)).not.toBeInTheDocument();
  });

  it('T4-A5: ticks new rows and rows in no dock, leaves rows in another dock unticked but tickable, and disables rows in the dock', async () => {
    serveRows(() => [
      listed('octocat/new'),
      listed('octocat/no-dock', 'not_in_dock'),
      listed('octocat/other-dock', 'in_other_dock'),
      listed('octocat/in-dock', 'in_dock'),
    ]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(checkboxOf('octocat/new')).toBeChecked();
    expect(checkboxOf('octocat/no-dock')).toBeChecked();
    expect(checkboxOf('octocat/other-dock')).not.toBeChecked();
    expect(checkboxOf('octocat/other-dock')).toBeEnabled();
    expect(checkboxOf('octocat/in-dock')).not.toBeChecked();
    expect(checkboxOf('octocat/in-dock')).toBeDisabled();

    await user.click(checkboxOf('octocat/other-dock'));
    expect(checkboxOf('octocat/other-dock')).toBeChecked();
    await user.click(checkboxOf('octocat/new'));
    expect(checkboxOf('octocat/new')).not.toBeChecked();
  });

  it('T4-A6: the header checkbox ticks and unticks every tickable row that was read, on every page of the dialog', async () => {
    const many = [
      listed('octocat/in-dock', 'in_dock'),
      ...Array.from({ length: 119 }, (_, index) => listed(`octocat/repo-${index}`)),
    ];
    serveRows(() => many);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    const tickAll = () => within(dialog()).getByRole('checkbox', { name: T.accountImportSelectAllLoaded });
    // Every row that can be added was ticked by the default rule.
    expect(tickAll()).toBeChecked();

    // One row unticked: in between.
    await user.click(checkboxOf('octocat/repo-0'));
    // MUI marks the in-between state with a data attribute; the checkbox itself is not ticked.
    expect(tickAll()).toHaveAttribute('data-indeterminate', 'true');
    expect(tickAll()).not.toBeChecked();
    // Ticking all completes the ticks, also for the pages of the dialog not on screen.
    await user.click(tickAll());
    expect(tickAll()).toBeChecked();
    expect(checkboxOf('octocat/repo-0')).toBeChecked();

    // Unticking all clears every page of the dialog.
    await user.click(tickAll());
    expect(tickAll()).not.toBeChecked();
    expect(checkboxOf('octocat/repo-0')).not.toBeChecked();
    expect(button(T.accountImportAddSelected)).toBeDisabled();
    await user.click(button(T.accountImportPageNext));
    expect(checkboxOf('octocat/repo-50')).not.toBeChecked();

    // Ticking all again reaches that page too, and never the row already in the dock.
    await user.click(tickAll());
    expect(checkboxOf('octocat/repo-50')).toBeChecked();
    await user.click(button(T.accountImportPagePrevious));
    expect(checkboxOf('octocat/repo-5')).toBeChecked();
    expect(checkboxOf('octocat/in-dock')).not.toBeChecked();
    expect(checkboxOf('octocat/in-dock')).toBeDisabled();
    expect(button(T.accountImportAddSelected)).toBeEnabled();
    // The test pages through 120 rows several times; under the load of the whole suite that takes a moment.
  }, 20000);
});

describe('AccountRepoImportModal - fetching the list from the platform', () => {
  const unfetched = account('account-1', 'octocat', []);

  // The account exists, but none of its lists was ever fetched.
  beforeEach(() => {
    listAccounts.mockResolvedValue([unfetched]);
  });

  async function chooseUnfetchedAccount(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    await choose(user, T.accountImportAccountLabel, OCTOCAT);
  }

  it('T4-A4: says that the list was not fetched yet, requests none, and fetches it on request', async () => {
    const user = userEvent.setup();
    const pending = deferred<PlatformAccountListStatus>();
    syncList.mockReturnValue(pending.promise);
    renderModal();
    await chooseUnfetchedAccount(user);

    expect(within(dialog()).getByText(T.accountImportNotFetched)).toBeInTheDocument();
    expect(within(dialog()).getByText(T.accountImportNotFetchedHint)).toBeInTheDocument();
    expect(listRepos).not.toHaveBeenCalled();

    await user.click(button(T.accountImportFetchNow));
    expect(syncList).toHaveBeenCalledTimes(1);
    expect(syncList).toHaveBeenCalledWith('account-1', 'starred');
    // While the platform is being read nothing else can be started.
    expect(within(dialog()).getAllByText(T.accountImportSyncing).length).toBeGreaterThan(0);
    expect(within(dialog()).getByRole('button', { name: T.accountImportSyncing })).toBeDisabled();
    expect(listRepos).not.toHaveBeenCalled();

    const fetched: PlatformAccountListStatus = { ...starred, synced_at: '2026-12-23T09:15:00Z', item_count: 2 };
    serveRows(() => [listed('octocat/new'), listed('octocat/no-dock', 'not_in_dock')]);
    await act(async () => { pending.resolve(fetched); });

    await waitFor(() => expect(listRepos).toHaveBeenCalledTimes(1));
    expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument();
    expect(within(dialog()).getByText(`Last fetched: ${new Date(fetched.synced_at).toLocaleString()}`)).toBeInTheDocument();
    expect(within(dialog()).queryByText(T.accountImportNotFetched)).not.toBeInTheDocument();
    expect(within(dialog()).getByText(`${T.accountImportStateNew} 1`)).toBeInTheDocument();
  });

  it('T4-A4: points out a list that was cut short', async () => {
    syncList.mockResolvedValue({ ...starred, truncated: true });
    serveRows(() => [listed('octocat/new')], { truncated: true });
    const user = userEvent.setup();
    renderModal();
    await chooseUnfetchedAccount(user);

    expect(within(dialog()).queryByText(T.accountImportTruncated)).not.toBeInTheDocument();
    await user.click(button(T.accountImportFetchNow));

    await within(dialog()).findByText(T.accountImportTruncated);
  });

  it('T4-A4: fetches the list again on request once it exists', async () => {
    listAccounts.mockResolvedValue([octocat]);
    serveRows(() => [listed('octocat/new')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    await user.click(button(T.accountImportRefreshList));

    await waitFor(() => expect(syncList).toHaveBeenCalledWith('account-1', 'starred'));
    expect(listRepos).toHaveBeenCalledTimes(2);
  });

  it('T4-A4: shows why a fetch failed when the token lacks the permissions', async () => {
    syncList.mockRejectedValueOnce(
      new ApiRequestError('The access token is missing required permissions', 'auth', 403, 'account_insufficient_permissions'),
    );
    const user = userEvent.setup();
    renderModal();
    await chooseUnfetchedAccount(user);

    await user.click(button(T.accountImportFetchNow));

    await waitFor(() => expect(within(dialog()).getByText(T.errorCodeAccountPermissions)).toBeInTheDocument());
    // The copy names the permissions and what to do: it points to the settings page.
    expect(T.errorCodeAccountPermissions).toContain('Starring and Watching');
    expect(T.errorCodeAccountPermissions).toContain('Settings');
    expect(listRepos).not.toHaveBeenCalled();
    // The list may have been replaced after all, so its state was read once more.
    expect(listAccounts).toHaveBeenCalledTimes(2);
  });

  it('T4-A4: shows why a fetch failed when the platform could not be reached', async () => {
    syncList.mockRejectedValueOnce(
      new ApiRequestError('Could not reach the platform', 'network', 502, 'account_upstream_unavailable'),
    );
    const user = userEvent.setup();
    renderModal();
    await chooseUnfetchedAccount(user);

    await user.click(button(T.accountImportFetchNow));

    await waitFor(() => expect(within(dialog()).getByText(T.errorCodeAccountUpstream)).toBeInTheDocument());
    expect(within(dialog()).queryByText(T.accountImportNotFetched)).toBeInTheDocument();
  });

  it('T4-A13: treats a fetch that timed out as done once the list turns out to have been replaced', async () => {
    syncList.mockRejectedValueOnce(new DOMException('signal timed out', 'AbortError'));
    // The dialog read the accounts before the fetch and found no fetched
    // list; the read after the failed fetch finds one.
    serveRows(() => [listed('octocat/new')]);
    const user = userEvent.setup();
    renderModal();
    listAccounts.mockResolvedValue([{ ...unfetched, lists: [starred] }]);
    await chooseUnfetchedAccount(user);

    await user.click(button(T.accountImportFetchNow));

    await waitFor(() => expect(listRepos).toHaveBeenCalledTimes(1));
    expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument();
    expect(listAccounts).toHaveBeenCalledTimes(2);
    expect(within(dialog()).queryByText(T.errorCategoryTimeout)).not.toBeInTheDocument();
  });

  it('T4-A13: shows why a fetch failed when the list was not replaced', async () => {
    syncList.mockRejectedValueOnce(
      new ApiRequestError('The platform did not respond in time', 'timeout', 504, 'account_timeout'),
    );
    const user = userEvent.setup();
    renderModal();
    await chooseUnfetchedAccount(user);

    await user.click(button(T.accountImportFetchNow));

    await waitFor(() => expect(within(dialog()).getByText(T.errorCodeAccountUpstream)).toBeInTheDocument());
    expect(listAccounts).toHaveBeenCalledTimes(2);
    expect(listRepos).not.toHaveBeenCalled();
  });

  it('T4-A11: clears the ticks when another dock is chosen', async () => {
    listAccounts.mockResolvedValue([octocat]);
    serveRows(() => [listed('octocat/new'), listed('octocat/no-dock', 'not_in_dock')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(checkboxOf('octocat/new')).toBeChecked();

    await choose(user, T.accountImportDockLabel, 'Mirror');

    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', { dock_id: 'dock-2', offset: 0, limit: 100 }, expect.any(AbortSignal)));
    await waitFor(() => expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument());
    expect(checkboxOf('octocat/new')).not.toBeChecked();
    expect(checkboxOf('octocat/no-dock')).not.toBeChecked();
  });

  it('T4-A11: clears the ticks when another account is chosen', async () => {
    listAccounts.mockResolvedValue([octocat, account('account-2', 'hubot')]);
    serveRows(() => [listed('octocat/new')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(checkboxOf('octocat/new')).toBeChecked();

    await choose(user, T.accountImportAccountLabel, 'hubot');

    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-2', 'starred', expect.objectContaining({ dock_id: 'dock-1' }), expect.any(AbortSignal)));
    await waitFor(() => expect(checkboxOf('octocat/new')).not.toBeChecked());
  });

  it('T4-A11: clears the ticks when the Watched list is chosen instead of the Starred one', async () => {
    const watched: PlatformAccountListStatus = { list_kind: 'watched', synced_at: SYNCED_AT, item_count: 2, truncated: false };
    listAccounts.mockResolvedValue([account('account-1', 'octocat', [starred, watched])]);
    serveRows(() => [listed('octocat/new'), listed('octocat/no-dock', 'not_in_dock')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    expect(checkboxOf('octocat/new')).toBeChecked();

    await user.click(button(T.accountImportListWatched));

    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'watched', { dock_id: 'dock-1', offset: 0, limit: 100 }, expect.any(AbortSignal)));
    await waitFor(() => expect(within(dialog()).getByText('octocat/new')).toBeInTheDocument());
    expect(checkboxOf('octocat/new')).not.toBeChecked();
    expect(checkboxOf('octocat/no-dock')).not.toBeChecked();
  });
});

describe('AccountRepoImportModal - adding repositories', () => {
  it('T4-A8: "Add selected to dock" needs a dock and a tick, and says what is missing', async () => {
    const user = userEvent.setup();
    serveRows(() => [listed('octocat/new')]);
    renderModal({ defaultDockId: null });

    await screen.findByRole('dialog', { name: TITLE });
    await choose(user, T.accountImportAccountLabel, OCTOCAT);
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportNeedDock)).toBeInTheDocument());
    expect(button(T.accountImportAddSelected)).toBeDisabled();
    expect(button(T.accountImportAddAll)).toBeDisabled();

    await choose(user, T.accountImportDockLabel, 'Default');
    await within(dialog()).findByRole('table', { name: TITLE });
    expect(within(dialog()).queryByText(T.accountImportNeedDock)).not.toBeInTheDocument();
    expect(button(T.accountImportAddSelected)).toBeEnabled();

    // New rows are ticked by default; untick them and the button needs a tick.
    await user.click(checkboxOf('octocat/new'));
    expect(button(T.accountImportAddSelected)).toBeDisabled();
    expect(within(dialog()).getByText(T.accountImportNeedSelection)).toBeInTheDocument();
    expect(createRepository).not.toHaveBeenCalled();
  });

  it('T4-A11: says so, and sends nothing, when no row can be added to the dock', async () => {
    const user = userEvent.setup();
    serveRows(() => [listed('octocat/in-dock', 'in_dock')]);
    renderModal();

    await openList(user);
    expect(within(dialog()).getByText(T.accountImportNothingToAdd)).toBeInTheDocument();
    expect(button(T.accountImportAddSelected)).toBeDisabled();
    expect(button(T.accountImportAddAll)).toBeDisabled();
    expect(listRepos).toHaveBeenCalledTimes(1);
    expect(createRepository).not.toHaveBeenCalled();
    expect(addToDock).not.toHaveBeenCalled();
  });

  it('T4-A8: creates a repository missing from the library and adds it with its default branch; rows already in the library are only added; a row already in the dock sends nothing', async () => {
    serveRows(() => [
      listed('octocat/new', 'new', { default_branch: 'develop' }),
      listed('octocat/no-dock', 'not_in_dock', { default_branch: 'release' }),
      listed('octocat/other-dock', 'in_other_dock'),
      listed('octocat/in-dock', 'in_dock'),
    ]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    // A row in another dock is added only on purpose.
    await user.click(checkboxOf('octocat/other-dock'));
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(addToDock).toHaveBeenCalledTimes(3));
    // Only the repository that is missing from the library is created, from its page address.
    expect(createRepository).toHaveBeenCalledTimes(1);
    expect(createRepository).toHaveBeenCalledWith('https://github.com/octocat/new', expect.any(AbortSignal));
    // The rows are added a few at a time, so their order is not fixed.
    expect(addToDockCalls()).toEqual(expect.arrayContaining([
      ['dock-1', 'created-new', true, 'develop'],
      ['dock-1', 'local-no-dock', true, 'release'],
      // A row without a default branch adds its repository without one.
      ['dock-1', 'local-other-dock', true, undefined],
    ]));
    expect(addToDock.mock.calls.every((call) => call.length === 5 && call[2] === true && call[3] instanceof AbortSignal)).toBe(true);
    expect(addToDock.mock.calls.some((call) => call[1] === 'local-in-dock')).toBe(false);
  });

  it('T4-A7: names the switch as agreed, has it on by default, and passes false to the dock once it is off', async () => {
    serveRows(() => [listed('octocat/new'), listed('octocat/no-dock', 'not_in_dock')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    const syncItems = within(dialog()).getByRole('switch', { name: T.accountImportCreateSyncItems });
    expect(syncItems).toBeChecked();
    // The help says which repositories the switch is about.
    expect(within(dialog()).getByText(T.accountImportCreateSyncItemsHelp)).toBeInTheDocument();
    expect(T.accountImportCreateSyncItemsHelp).toContain('no sync item in this dock');

    await user.click(syncItems);
    expect(syncItems).not.toBeChecked();
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(addToDock).toHaveBeenCalledTimes(2));
    // The rows are added at the same time, so their order is not fixed.
    expect(addToDockCalls()).toEqual(expect.arrayContaining([
      ['dock-1', 'created-new', false, undefined],
      ['dock-1', 'local-no-dock', false, undefined],
    ]));
  });

  it('T4-A11: when every row was added it tells how many, tells the page behind it once, and closes', async () => {
    serveRows(() => [listed('octocat/one'), listed('octocat/two')]);
    const user = userEvent.setup();
    const hooks = renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(hooks.onAdded).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hooks.onToast).toHaveBeenCalledWith({
      message: T.accountImportAllAddedToast.replace('{count}', '2'),
      type: 'success',
    }));
    await waitFor(() => expect(hooks.onClose).toHaveBeenCalledTimes(1));
  });

  it('T4-A11: when some rows fail the dialog stays open with both counts, the ticks are cleared, the list is read again, and the failed rows can be sent again', async () => {
    const conflict = new ApiRequestError('Repo path conflicts with an existing sync item', 'conflict', 409, 'path_conflict');
    createRepository.mockImplementation(async (url) => {
      if (url.endsWith('/second')) throw conflict;
      return created(url);
    });
    serveRows(() => [listed('octocat/first'), listed('octocat/second')]);
    const user = userEvent.setup();
    const hooks = renderModal();

    await openList(user);
    const readsBefore = listRepos.mock.calls.length;
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportPartialResult.replace('{succeeded}', '1').replace('{failed}', '1'))).toBeInTheDocument());
    expect(hooks.onClose).not.toHaveBeenCalled();
    expect(hooks.onToast).not.toHaveBeenCalled();
    // The repository that made it is on the page behind the dialog as well.
    expect(hooks.onAdded).toHaveBeenCalledTimes(1);
    // The failed row shows the dedicated copy of a path conflict.
    const failedText = within(rowOf('octocat/second')).getByText(new RegExp(`^${T.accountImportStatusFailed}:`)).textContent ?? '';
    expect(failedText).toContain(T.errorCodePathConflict);
    expect(within(rowOf('octocat/first')).getByText(T.accountImportStatusSuccess)).toBeInTheDocument();
    // The list was read again, and the ticks did not survive it.
    await waitFor(() => expect(listRepos.mock.calls.length).toBeGreaterThan(readsBefore));
    expect(checkboxOf('octocat/first')).not.toBeChecked();
    expect(checkboxOf('octocat/second')).not.toBeChecked();

    // "Retry failed" sends the failed rows only. This time it works.
    createRepository.mockImplementation(async (url) => created(url));
    const createsBefore = createRepository.mock.calls.length;
    await user.click(button(T.accountImportRetryFailed));

    await waitFor(() => expect(hooks.onClose).toHaveBeenCalledTimes(1));
    expect(createRepository.mock.calls.length).toBe(createsBefore + 1);
    expect(createRepository).toHaveBeenLastCalledWith('https://github.com/octocat/second', expect.any(AbortSignal));
    await waitFor(() => expect(hooks.onAdded).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hooks.onToast).toHaveBeenCalledWith({
      message: T.accountImportAllAddedToast.replace('{count}', '1'),
      type: 'success',
    }));
  });

  it('T4-A11: keeps the rows and their results on screen when the list cannot be read again after a run, and offers a retry', async () => {
    const conflict = new ApiRequestError('Repo path conflicts with an existing sync item', 'conflict', 409, 'path_conflict');
    createRepository.mockImplementation(async (url) => {
      if (url.endsWith('/second')) throw conflict;
      return created(url);
    });
    serveRows(() => [listed('octocat/first'), listed('octocat/second')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    // The reading of the list that follows the run fails; the accounts are fine.
    listRepos.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportLoadFailed, { exact: false })).toBeInTheDocument());
    // What the run came to stays visible, next to the report of the failed reading.
    expect(within(dialog()).getByRole('table', { name: TITLE })).toBeInTheDocument();
    expect(within(rowOf('octocat/first')).getByText(T.accountImportStatusSuccess)).toBeInTheDocument();
    expect(within(rowOf('octocat/second')).getByText(new RegExp(`^${T.accountImportStatusFailed}:`))).toBeInTheDocument();

    await user.click(button(T.retry));

    await waitFor(() => expect(within(dialog()).queryByText(T.accountImportLoadFailed, { exact: false })).not.toBeInTheDocument());
    expect(within(dialog()).getByRole('table', { name: TITLE })).toBeInTheDocument();
    expect(within(rowOf('octocat/second')).getByText(new RegExp(`^${T.accountImportStatusFailed}:`))).toBeInTheDocument();
  });

  it('T4-A10: tells why a row failed, also for a conflict that has no copy of its own', async () => {
    const busy = new ApiRequestError('Another account operation is still running, please retry shortly', 'conflict', 409, 'account_busy');
    addToDock.mockRejectedValueOnce(busy);
    serveRows(() => [listed('octocat/first'), listed('octocat/second')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(within(dialog()).getAllByText(new RegExp(`^${T.accountImportStatusFailed}:`)).length).toBe(1));
    const row = within(dialog()).getByText(new RegExp(`^${T.accountImportStatusFailed}:`));
    // The generic conflict copy, with the original text of the service as the detail.
    expect(row.textContent).toContain(T.errorCategoryConflict);
    expect(row.textContent).toContain(busy.message);
    expect(row.textContent).not.toContain(T.errorCodeAccountPermissions);
  });

  it('T4-A12: a 404 for one row during the run is shown as that row failing, not as a removed account', async () => {
    addToDock.mockRejectedValueOnce(new ApiRequestError('Repository not found', 'not_found', 404));
    serveRows(() => [listed('octocat/first'), listed('octocat/second')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddSelected));

    await waitFor(() => expect(within(dialog()).getAllByText(new RegExp(`^${T.accountImportStatusFailed}:`)).length).toBe(1));
    expect(within(dialog()).getByText(new RegExp(`^${T.accountImportStatusFailed}:`)).textContent).toContain(T.errorCategoryNotFound);
    // The list stays where it is: it was one repository that vanished, not the account.
    expect(within(dialog()).queryByText(T.accountImportAccountRemoved)).not.toBeInTheDocument();
    expect(within(dialog()).getByRole('table', { name: TITLE })).toBeInTheDocument();
    expect(listAccounts).toHaveBeenCalledTimes(1);
  });

  it('T4-A10: Stop aborts the rows in progress, returns them to "Not processed", sends nothing for the rest, and the dialog can be closed again', async () => {
    const signals: AbortSignal[] = [];
    createRepository.mockImplementation((_url, signal) => new Promise<GitRepository>((_resolve, reject) => {
      signals.push(signal as AbortSignal);
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    serveRows(() => Array.from({ length: 5 }, (_, index) => listed(`octocat/repo-${index}`)));
    const user = userEvent.setup();
    const hooks = renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddSelected));
    // Three rows are in progress at once, the two others wait.
    await waitFor(() => expect(within(dialog()).getAllByText(T.accountImportStatusRunning)).toHaveLength(3));
    expect(createRepository).toHaveBeenCalledTimes(3);

    await user.click(button(T.accountImportStop));

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportStopped)).toBeInTheDocument());
    await waitFor(() => expect(signals.every((signal) => signal.aborted)).toBe(true));
    expect(within(dialog()).getAllByText(T.accountImportStatusQueued)).toHaveLength(5);
    // Nothing was sent after the stop, and nothing reached the dock.
    expect(createRepository).toHaveBeenCalledTimes(3);
    expect(addToDock).not.toHaveBeenCalled();
    expect(hooks.onAdded).not.toHaveBeenCalled();
    // The run is over, so the dialog can be closed.
    await waitFor(() => expect(within(dialog()).queryByRole('button', { name: T.accountImportStop })).not.toBeInTheDocument());
    await user.click(button(T.close));
    expect(hooks.onClose).toHaveBeenCalledTimes(1);
  });

  it('T4-A10: while rows are being added the dialog stays put, and leaving the page is confirmed first', async () => {
    createRepository.mockImplementation((_url, signal) => new Promise<GitRepository>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    }));
    serveRows(() => [listed('octocat/repo')]);
    const user = userEvent.setup();
    const hooks = renderModal();

    const beforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    await openList(user);
    expect(beforeUnload()).toBe(false);

    await user.click(button(T.accountImportAddSelected));
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportStatusRunning)).toBeInTheDocument());
    expect(beforeUnload()).toBe(true);
    expect(button(T.cancel)).toBeDisabled();
    expect(button(T.accountImportAddSelected)).toBeDisabled();
    expect(button(T.accountImportAddAll)).toBeDisabled();

    // Escape, a click on the backdrop and the account and dock fields are all out of play.
    await user.keyboard('{Escape}');
    expect(hooks.onClose).not.toHaveBeenCalled();
    const backdrop = document.querySelector('.MuiBackdrop-root');
    if (backdrop) await user.click(backdrop);
    expect(hooks.onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();

    await user.click(button(T.accountImportStop));
    await waitFor(() => expect(beforeUnload()).toBe(false));
    // The run ended: the button to leave the dialog is back.
    await waitFor(() => expect(button(T.close)).toBeEnabled());
    expect(hooks.onClose).not.toHaveBeenCalled();
  });

  it('T4-A10: when RepoHarbor answers a row with its own rate limit the run waits 60 seconds, shows it, and then goes on by itself', async () => {
    vi.useFakeTimers();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    createRepository
      .mockRejectedValueOnce(new ApiRequestError('Rate limit exceeded. Retry later', undefined, 429))
      .mockImplementation(async (url) => created(url));
    serveRows(() => [listed('octocat/first'), listed('octocat/second')]);
    const hooks = renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddSelected));
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportRateLimitWait.replace('{seconds}', '60'))).toBeInTheDocument());
    // Both rows were sent at once; the other one went through.
    expect(createRepository).toHaveBeenCalledTimes(2);
    expect(addToDock).toHaveBeenCalledTimes(1);
    // The row that met the limit has not failed.
    expect(within(dialog()).queryByText(new RegExp(`^${T.accountImportStatusFailed}:`))).not.toBeInTheDocument();
    expect(within(dialog()).getAllByText(T.accountImportStatusQueued)).toHaveLength(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(59_000); });
    expect(within(dialog()).getByText(T.accountImportRateLimitWait.replace('{seconds}', '1'))).toBeInTheDocument();
    expect(createRepository).toHaveBeenCalledTimes(2);

    await act(async () => { await vi.advanceTimersByTimeAsync(1_000); });
    // The row that met the limit is sent again, and only then.
    await waitFor(() => expect(createRepository).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(hooks.onClose).toHaveBeenCalledTimes(1));
    expect(addToDock).toHaveBeenCalledTimes(2);
    expect(hooks.onAdded).toHaveBeenCalledTimes(1);
  });
});

describe('AccountRepoImportModal - "Add all to dock"', () => {
  const rowsOfTheWholeList = () => [
    listed('octocat/new-1'),
    listed('octocat/new-2'),
    listed('octocat/no-dock-1', 'not_in_dock'),
    listed('octocat/other-dock-1', 'in_other_dock'),
    listed('octocat/in-dock-1', 'in_dock'),
  ];
  /** Counts of a whole list that goes beyond the rows a page shows. */
  const wholeCounts: AccountRepoCounts = { new: 150, in_dock: 20, in_other_dock: 3, not_in_dock: 7 };

  const confirmDialog = (): HTMLElement => screen.getByRole('dialog', { name: T.accountImportConfirmTitle });
  const assertNothingSent = () => {
    expect(createRepository).not.toHaveBeenCalled();
    expect(addToDock).not.toHaveBeenCalled();
  };

  async function openConfirm(user: ReturnType<typeof userEvent.setup>): Promise<HTMLElement> {
    await openList(user);
    await user.click(button(T.accountImportAddAll));
    return confirmDialog();
  }

  it('T4-A9: asks first, with the numbers by state, the dock and the rows left out', async () => {
    serveRows(rowsOfTheWholeList, { counts: wholeCounts });
    const user = userEvent.setup();
    renderModal();

    const confirm = await openConfirm(user);
    expect(within(confirm).getByText(
      T.accountImportConfirmBody.replace('{newCount}', '150').replace('{notInDockCount}', '7').replace('{dock}', 'Default'),
    )).toBeInTheDocument();
    expect(within(confirm).getByText(T.accountImportConfirmExcluded.replace('{count}', '3'))).toBeInTheDocument();
    expect(within(confirm).queryByText(T.accountImportConfirmTruncated)).not.toBeInTheDocument();
    assertNothingSent();

    // Leaving the confirmation sends nothing and keeps the dialog.
    await user.click(within(confirm).getByRole('button', { name: T.cancel }));
    expect(screen.queryByRole('dialog', { name: T.accountImportConfirmTitle })).toBeNull();
    expect(screen.getByRole('dialog', { name: TITLE })).toBeInTheDocument();
    assertNothingSent();
  });

  it('T4-A9: says in the confirmation that the list is incomplete', async () => {
    serveRows(rowsOfTheWholeList, { counts: wholeCounts, truncated: true });
    const user = userEvent.setup();
    renderModal();

    const confirm = await openConfirm(user);
    expect(within(confirm).getByText(T.accountImportConfirmTruncated)).toBeInTheDocument();
  });

  it('T4-A9: reads the whole list page by page before the first request, unhindered by the search term and the view, then adds those rows', async () => {
    const many = [
      ...Array.from({ length: 150 }, (_, index) => listed(`octocat/new-${index}`)),
      ...Array.from({ length: 7 }, (_, index) => listed(`octocat/no-dock-${index}`, 'not_in_dock')),
      ...Array.from({ length: 3 }, (_, index) => listed(`octocat/other-dock-${index}`, 'in_other_dock')),
      ...Array.from({ length: 20 }, (_, index) => listed(`octocat/in-dock-${index}`, 'in_dock')),
    ];
    const firstWholePage = deferred<PlatformAccountRepoPage>();
    let wholeReads = 0;
    listRepos.mockImplementation(async (_id, _kind, params = {}) => {
      const readingTheWholeList = params.only_actionable && !params.q;
      if (readingTheWholeList) wholeReads += 1;
      // The list on screen serves the rows of the search term and the view; the whole list is read for "Add all".
      const source = readingTheWholeList ? many : many.filter((row) => row.full_name.startsWith('octocat/new-'));
      const term = params.q?.toLowerCase();
      const selected = term ? source.filter((row) => row.full_name.toLowerCase().includes(term)) : source;
      const offset = params.offset ?? 0;
      const items = selected.slice(offset, offset + (params.limit ?? 100));
      const response = pageOf(items, { total: selected.length, offset, limit: params.limit ?? 100, counts: wholeCounts });
      return readingTheWholeList && wholeReads === 1 ? firstWholePage.promise : response;
    });
    const user = userEvent.setup();
    const hooks = renderModal();

    await openList(user);
    // Neither a search term nor the view narrows what "Add all to dock" takes.
    await user.type(within(dialog()).getByRole('textbox', { name: T.accountImportSearchPlaceholder }), 'new-1');
    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', expect.objectContaining({ q: 'new-1' }), expect.any(AbortSignal)));
    await user.click(button(T.accountImportViewActionable));
    await waitFor(() => expect(listRepos).toHaveBeenLastCalledWith('account-1', 'starred', expect.objectContaining({ only_actionable: true, q: 'new-1' }), expect.any(AbortSignal)));
    const readsOnScreen = listRepos.mock.calls.length;
    expect(createRepository).not.toHaveBeenCalled();

    await user.click(button(T.accountImportAddAll));
    await user.click(within(confirmDialog()).getByRole('button', { name: T.confirm }));

    // The reading of the whole list shows its progress and asks for every page, without the search term.
    await waitFor(() => expect(listRepos.mock.calls.length).toBe(readsOnScreen + 1));
    expect(listRepos).toHaveBeenNthCalledWith(readsOnScreen + 1, 'account-1', 'starred', { dock_id: 'dock-1', only_actionable: true, offset: 0, limit: 100 }, expect.any(AbortSignal));
    // The reading shows how far it is, and nothing is added before it is done.
    expect(within(dialog()).getByText(T.accountImportReadingList.replace('{loaded}', '0').replace('{total}', '157'))).toBeInTheDocument();
    assertNothingSent();

    await act(async () => { firstWholePage.resolve(pageOf(many.slice(0, 100), { total: 157 })); });
    await waitFor(() => expect(listRepos).toHaveBeenNthCalledWith(readsOnScreen + 2, 'account-1', 'starred', { dock_id: 'dock-1', only_actionable: true, offset: 100, limit: 100 }, expect.any(AbortSignal)));

    // Every row that can be added is added, 157 in all.
    await waitFor(() => expect(addToDock).toHaveBeenCalledTimes(157));
    expect(createRepository).toHaveBeenCalledTimes(150);
    expect(addToDock.mock.calls.every((call) => !String(call[1]).includes('other-dock') && !String(call[1]).includes('in-dock'))).toBe(true);
    await waitFor(() => expect(hooks.onAdded).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(hooks.onToast).toHaveBeenCalledWith({
      message: T.accountImportAllAddedToast.replace('{count}', '157'),
      type: 'success',
    }));
    // 157 rows go through the queue; under the load of the whole suite that takes a moment.
  }, 20000);

  it('T4-A9: when the whole list cannot be read it says so, sends nothing, and the reading can be retried', async () => {
    listRepos.mockImplementation(async (_id, _kind, params = {}) => {
      if (params.only_actionable && !params.q) throw new TypeError('Failed to fetch');
      return pageOf(rowsOfTheWholeList());
    });
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    await user.click(button(T.accountImportAddAll));
    await user.click(within(confirmDialog()).getByRole('button', { name: T.confirm }));

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportReadListFailed, { exact: false })).toBeInTheDocument());
    expect(within(dialog()).getByText(T.errorCodeAccountNoServer, { exact: false })).toBeInTheDocument();
    assertNothingSent();

    listRepos.mockImplementation(async () => pageOf(rowsOfTheWholeList()));
    await user.click(button(T.retry));

    await waitFor(() => expect(addToDock).toHaveBeenCalledTimes(3));
  });

  it('T4-A9/A11: sends nothing, and says so, when the whole list holds no row left to add', async () => {
    serveRows(() => [listed('octocat/in-dock-1', 'in_dock')], { counts: { ...wholeCounts, new: 2, in_dock: 20, in_other_dock: 0, not_in_dock: 0 } });
    const user = userEvent.setup();
    const hooks = renderModal();

    await openList(user);
    expect(button(T.accountImportAddAll)).toBeEnabled();
    await user.click(button(T.accountImportAddAll));
    await user.click(within(confirmDialog()).getByRole('button', { name: T.confirm }));

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportNothingToAdd)).toBeInTheDocument());
    assertNothingSent();
    expect(hooks.onAdded).not.toHaveBeenCalled();
    expect(hooks.onToast).not.toHaveBeenCalled();
  });
});

describe('AccountRepoImportModal - nothing to show', () => {
  it('T4-A12: an empty list and a search term without a match each have their own text', async () => {
    serveRows(() => [listed('octocat/alpha')]);
    const user = userEvent.setup();
    renderModal();
    await openList(user);

    await user.type(within(dialog()).getByRole('textbox', { name: T.accountImportSearchPlaceholder }), 'zzz');
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportNoSearchMatch.replace('{query}', 'zzz'))).toBeInTheDocument());
    expect(within(dialog()).queryByText(T.accountImportEmptyList)).not.toBeInTheDocument();

    serveRows(() => []);
    await user.type(within(dialog()).getByRole('textbox', { name: T.accountImportSearchPlaceholder }), '[Backspace]'.repeat(3));
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportEmptyList, { exact: false })).toBeInTheDocument());
    expect(within(dialog()).getByText(T.accountImportEmptyListHint, { exact: false })).toBeInTheDocument();
    expect(within(dialog()).queryByText(T.accountImportNoSearchMatch.replace('{query}', 'zzz'))).not.toBeInTheDocument();
    // Two debounced searches run in this test; under the load of the whole suite they take a moment.
  }, 20000);

  it('T4-A12: a list that could not be loaded says so with its reason, and the load can be retried', async () => {
    listRepos.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    serveRows(() => [listed('octocat/alpha')]);
    const user = userEvent.setup();
    renderModal();

    await choose(user, T.accountImportAccountLabel, OCTOCAT);
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportLoadFailed, { exact: false })).toBeInTheDocument());
    expect(within(dialog()).getByText(T.errorCodeAccountNoServer, { exact: false })).toBeInTheDocument();
    expect(within(dialog()).queryByRole('table', { name: TITLE })).not.toBeInTheDocument();

    await user.click(button(T.retry));
    await within(dialog()).findByRole('table', { name: TITLE });
    expect(within(dialog()).getByText('octocat/alpha')).toBeInTheDocument();
  });

  it('T4-A12: when the account is gone the dialog returns to its placeholder and says why', async () => {
    serveRows(() => [listed('octocat/alpha')]);
    const user = userEvent.setup();
    renderModal();

    await openList(user);
    listRepos.mockRejectedValueOnce(new ApiRequestError('Account not found', 'not_found', 404));
    await choose(user, T.accountImportDockLabel, 'Mirror');

    await waitFor(() => expect(within(dialog()).getByText(T.accountImportAccountRemoved)).toBeInTheDocument());
    await waitFor(() => expect(within(dialog()).getByText(T.accountImportPickPrompt)).toBeInTheDocument());
    expect(within(dialog()).queryByRole('table', { name: TITLE })).not.toBeInTheDocument();
    // No account is selected any more, and the accounts are known again.
    expect(within(dialog()).getByRole('combobox', { name: T.accountImportAccountLabel })).toHaveTextContent(T.accountImportAccountPlaceholder);
    await waitFor(() => expect(listAccounts).toHaveBeenCalledTimes(2));
  });
});

describe('import entry points', () => {
  it('T4-A1: the toolbar of the repositories page offers "Import from account", aimed at by the tour', async () => {
    const import_ = vi.fn();
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        {withProviders(
          <RepoToolbar
            docks={docks}
            selectedDock={null}
            searchQuery=""
            onDockChange={vi.fn()}
            onSearchChange={vi.fn()}
            onAddRepo={vi.fn()}
            onBatchAddRepo={vi.fn()}
            onImportFromAccount={import_}
          />,
        )}
      </MemoryRouter>,
    );

    const entry = screen.getByRole('button', { name: T.accountImportButton });
    expect(entry).toHaveAttribute('data-tour', 'import-from-account');
    await user.click(entry);
    expect(import_).toHaveBeenCalledTimes(1);
  });

  it('T4-A1: the repositories page opens the dialog from its toolbar and hands it the dock chosen there', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <MemoryRouter initialEntries={['/repositories']}>
        <RepositoryView onToast={vi.fn()} />
      </MemoryRouter>,
      { config: { docks, repositories: [], syncItems: [], allSyncItems: [] } },
    );

    // The account filter of the page asks for the accounts once at mount; the
    // closed dialog asks for nothing of its own and loads no list.
    expect(listAccounts).toHaveBeenCalledTimes(1);
    expect(listRepos).not.toHaveBeenCalled();
    expect(syncList).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'accountImportButton' }));

    // No dock was chosen on the page: the dialog opens without one and loads no list.
    await screen.findByRole('dialog', { name: 'accountImportTitle' });
    expect(listAccounts).toHaveBeenCalledTimes(2);
    expect(within(screen.getByRole('dialog')).getByRole('combobox', { name: 'accountImportDockLabel' })).toHaveTextContent('accountImportDockPlaceholder');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(listRepos).not.toHaveBeenCalled();

    // With a dock chosen on the page the dialog starts with that dock.
    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'Default' }));
    await user.click(screen.getByRole('button', { name: 'accountImportButton' }));

    const dialog = await screen.findByRole('dialog', { name: 'accountImportTitle' });
    expect(within(dialog).getByRole('combobox', { name: 'accountImportDockLabel' })).toHaveTextContent('Default');
  });
});
