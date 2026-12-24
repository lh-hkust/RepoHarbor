import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';
import type { AccountRepoState, DockListItem, GitRepository, PlatformAccount, PlatformAccountRepo } from '../domain';
import { DockCenterView } from '../components/DockCenterView';
import { api } from '../api';

/**
 * T4 tests for the entry of the "import from account" dialog on the dock
 * detail page: the header offers it, nothing about accounts is requested
 * while the dialog is closed, opening it brings in the dock of the page, and
 * the dialog can be left without adding anything.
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

const { refreshMock, refreshRepositoriesMock, docksRef } = vi.hoisted(() => ({
  refreshMock: vi.fn().mockResolvedValue(undefined),
  refreshRepositoriesMock: vi.fn().mockResolvedValue(undefined),
  docksRef: { current: [] as DockListItem[] },
}));

vi.mock('../api', () => ({
  api: {
    listSyncItems: vi.fn().mockResolvedValue([]),
    getStorageStats: vi.fn().mockResolvedValue({ docks: [] }),
    // The import dialog reads the accounts when it opens and the list of one
    // of them once an account and a dock are chosen.
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    listPlatformAccountRepos: vi.fn().mockResolvedValue({
      items: [], total: 0, offset: 0, limit: 100, counts: null, synced_at: null, truncated: false,
    }),
    syncPlatformAccountList: vi.fn(),
    createRepository: vi.fn(),
    addRepoToDock: vi.fn(),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    docks: docksRef.current,
    repositories: [],
    syncItems: [],
    schedulerStatus: { enabled: true },
    refresh: refreshMock,
    refreshRepositories: refreshRepositoriesMock,
    updateSyncItemState: vi.fn(),
    colorMode: 'dark',
    fontSize: 'base',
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
  }),
}));

vi.mock('../hooks/useSyncItemOperations', () => ({
  useSyncItemOperations: () => ({
    activeTaskIds: new Map(),
    operationProgress: null,
    taskProgress: new Map(),
    showMoveMenu: null,
    targetDockId: '',
    moveMode: 'item-only',
    moveMenuRef: { current: null },
    editSyncItem: null,
    deleteItemId: null,
    releasePreview: null,
    releasePreviewId: null,
    sourceConfirm: null,
    handleSync: vi.fn(),
    handleCancel: vi.fn(),
    handleTogglePause: vi.fn(),
    handleEditSyncItem: vi.fn(),
    handleDeleteSyncItem: vi.fn(),
    handleDeleteSyncItemClick: vi.fn(),
    handleMoveItem: vi.fn(),
    handleStopAll: vi.fn(),
    handleToggleMoveMenu: vi.fn(),
    updateMoveMode: vi.fn(),
    updateTargetDockId: vi.fn(),
    clearEditSyncItem: vi.fn(),
    clearDeleteItem: vi.fn(),
    handleReleasePreviewConfirm: vi.fn(),
    handleReleasePreviewCancel: vi.fn(),
    handleSourceConfirmExecute: vi.fn(),
    handleSourceConfirmCancel: vi.fn(),
  }),
}));

vi.mock('../hooks/useBatchOperations', () => ({
  useBatchOperations: () => ({
    batchProgress: { open: false, title: '', total: 0, completed: 0, failed: [] },
    runBatch: vi.fn(),
    retryBatchFailed: vi.fn(),
    closeBatchProgress: vi.fn(),
  }),
  createSyncBatchEntry: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useParams: () => ({ dockId: 'dock-ok' }),
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

// Heavy children are out of scope here.
vi.mock('../components/SyncItemRow', () => ({
  SyncItemRow: () => <div data-testid="sync-item-row-stub" />,
}));

vi.mock('../components/RepoTable', () => ({
  RepoTable: () => <div data-testid="repo-table-stub" />,
  DEFAULT_REPO_PAGE_SIZE: 50,
}));

const dock: DockListItem = {
  id: 'dock-ok',
  name: 'Quiet Harbor',
  root_path: '/d/quiet',
  naming_strategy: '{owner}/{repo}/{type}',
  default_proxy: null,
  default_sync_frequency: null,
  scheduler_enabled: true,
  created_at: '',
  total_size: 0,
  migration_state: 'idle',
};

const otherDock: DockListItem = { ...dock, id: 'dock-2', name: 'Second Harbor', root_path: '/d/second' };

const account: PlatformAccount = {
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
};

/** A repository of an account list, as the list endpoint returns it. */
function listedRepo(fullName: string, state: AccountRepoState = 'new'): PlatformAccountRepo {
  const [owner, repo] = fullName.split('/');
  return {
    remote_id: fullName.length,
    owner,
    repo,
    full_name: fullName,
    html_url: `https://github.com/${fullName}`,
    description: null,
    is_private: false,
    is_archived: false,
    is_fork: false,
    default_branch: 'main',
    listed_at: '2026-12-01T00:00:00Z',
    repo_id: state === 'new' ? null : `repo-${repo}`,
    in_dock: state === 'in_dock',
    state,
  };
}

function renderView() {
  return renderWithTheme(<DockCenterView onToast={vi.fn()} />);
}

/** The closest element that contains both given elements. */
function lowestCommonAncestor(a: Element, b: Element): Element {
  let node: Element | null = a;
  while (node && !node.contains(b)) node = node.parentElement;
  if (!node) throw new Error('the elements share no ancestor');
  return node;
}

beforeEach(() => {
  mockMatchMedia();
  docksRef.current = [dock, otherDock];
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  docksRef.current = [];
});

describe('DockCenterView import-from-account entry', () => {
  it('T4-A1: offers "Import from account" in the header of the dock page', () => {
    renderView();

    const entry = screen.getByRole('button', { name: 'accountImportButton' });
    expect(entry).toHaveAttribute('data-tour', 'import-from-account');
    // It sits in the page header: the title of the dock, "Add Repos" and the
    // import entry share one container there.
    const header = lowestCommonAncestor(
      screen.getByRole('heading', { name: 'Quiet Harbor' }),
      screen.getByRole('button', { name: 'batchAddRepos' }),
    );
    expect(header).toContainElement(entry);
    expect(header).toContainElement(screen.getByRole('button', { name: 'editDockButton' }));
  });

  it('T4-A2: requests nothing about accounts while the dialog is closed', () => {
    renderView();

    expect(api.listPlatformAccounts).not.toHaveBeenCalled();
    expect(api.listPlatformAccountRepos).not.toHaveBeenCalled();
    expect(api.syncPlatformAccountList).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'accountImportTitle' })).toBeNull();
  });

  it('T4-A1/A2: opens the dialog, reads the accounts and brings in the dock of the page', async () => {
    vi.mocked(api.listPlatformAccounts).mockResolvedValue([account]);
    const user = userEvent.setup();
    renderView();

    await user.click(screen.getByRole('button', { name: 'accountImportButton' }));

    const dialog = await screen.findByRole('dialog', { name: 'accountImportTitle' });
    expect(within(dialog).getByText('accountImportTitle')).toBeInTheDocument();
    expect(api.listPlatformAccounts).toHaveBeenCalledTimes(1);
    // The dock of the page is selected, and it can be changed.
    expect(within(dialog).getByRole('combobox', { name: 'accountImportDockLabel' })).toHaveTextContent('Quiet Harbor');
    await user.click(within(dialog).getByRole('combobox', { name: 'accountImportDockLabel' }));
    expect(await screen.findByRole('option', { name: 'Second Harbor' })).toBeInTheDocument();
    // No list is requested before an account is chosen.
    expect(api.listPlatformAccountRepos).not.toHaveBeenCalled();
  });

  it('closes the dialog from its Cancel button without adding anything', async () => {
    const user = userEvent.setup();
    renderView();

    await user.click(screen.getByRole('button', { name: 'accountImportButton' }));
    const dialog = await screen.findByRole('dialog', { name: 'accountImportTitle' });
    await user.click(within(dialog).getByRole('button', { name: 'cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'accountImportTitle' })).toBeNull());
    expect(api.createRepository).not.toHaveBeenCalled();
    expect(api.addRepoToDock).not.toHaveBeenCalled();
  });

  it('reloads the repositories and the sync items of the dock once the dialog added a repository', async () => {
    vi.mocked(api.listPlatformAccounts).mockResolvedValue([{
      ...account,
      lists: [{ list_kind: 'starred', synced_at: '2026-12-23T08:00:00Z', item_count: 1, truncated: false }],
    }]);
    vi.mocked(api.listPlatformAccountRepos).mockResolvedValue({
      items: [listedRepo('octocat/hello-world')],
      total: 1,
      offset: 0,
      limit: 100,
      counts: { new: 1, in_dock: 0, in_other_dock: 0, not_in_dock: 0 },
      synced_at: '2026-12-23T08:00:00Z',
      truncated: false,
    });
    vi.mocked(api.createRepository).mockResolvedValue({ id: 'repo-new', url: 'https://github.com/octocat/hello-world' } as GitRepository);
    vi.mocked(api.addRepoToDock).mockResolvedValue({});
    const user = userEvent.setup();
    renderView();

    await user.click(screen.getByRole('button', { name: 'accountImportButton' }));
    const dialog = await screen.findByRole('dialog', { name: 'accountImportTitle' });
    await user.click(within(dialog).getByRole('combobox', { name: 'accountImportAccountLabel' }));
    await user.click(await screen.findByRole('option', { name: 'The Octocat (octocat)' }));
    await within(dialog).findByText('octocat/hello-world');

    // New repositories are ticked by default, so "Add selected to dock" is ready.
    const syncItemReads = vi.mocked(api.listSyncItems).mock.calls.length;
    expect(refreshRepositoriesMock).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'accountImportAddSelected' }));

    await waitFor(() => expect(api.addRepoToDock).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.addRepoToDock).mock.calls[0].slice(0, 4)).toEqual(['dock-ok', 'repo-new', true, expect.any(AbortSignal)]);
    // The page behind the dialog shows the repository that made it: the
    // repositories and the sync items of the dock are read again.
    await waitFor(() => expect(refreshRepositoriesMock).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.listSyncItems).mock.calls.length).toBeGreaterThan(syncItemReads);
    // Every row was added, so the dialog closes on its own.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'accountImportTitle' })).toBeNull());
  });
});
