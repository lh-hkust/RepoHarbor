import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithProviders } from '../test-utils';
import { api, ApiRequestError } from '../api';
import type { DockListItem, RepositoryListItem } from '../domain';
import { RepositoryView } from '../components/RepositoryView';

/**
 * T14 (Wave D-B) tests for the global repositories page batch
 * remove-from-dock: selecting repositories and clicking "Remove from Dock"
 * opens a proposal dialog that lists each repository's docks as
 * checkboxes, previews the impact per dock, and only executes the checked
 * (repo, dock) pairs through the shared batch runner.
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

// Keep the real ApiRequestError class available for V4; mock only the api
// object the way RepositoryView.test.tsx does (plus removeRepoFromDock).
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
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
      removeRepoFromDock: vi.fn(),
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

const mockDocks: DockListItem[] = [
  { id: 'dock-1', name: 'Default', root_path: '/d/default', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-2', name: 'Mirror', root_path: '/d/mirror', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-3', name: 'Twin', root_path: '/d/twin-a', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-4', name: 'Twin', root_path: '/d/twin-b', naming_strategy: '{owner}/{repo}/{type}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
];

const mockRepos: RepositoryListItem[] = [
  {
    id: 'repo-hw', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
    owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 4096, sync_item_count: 2, dock_names: ['Default', 'Mirror'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'repo-nd', url: 'https://github.com/someone/other-repo', protocol: 'https', platform: 'github',
    owner: 'someone', repo: 'other-repo', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 2048, sync_item_count: 1, dock_names: [],
    aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'repo-ghost', url: 'https://github.com/ghost/ghost-repo', protocol: 'https', platform: 'github',
    owner: 'ghost', repo: 'ghost-repo', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 1024, sync_item_count: 1, dock_names: ['Ghost'],
    aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'repo-twin', url: 'https://github.com/twin/twin-repo', protocol: 'https', platform: 'github',
    owner: 'twin', repo: 'twin-repo', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 512, sync_item_count: 1, dock_names: ['Twin'],
    aggregated_status: 'not_synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

function renderView() {
  return renderWithProviders(<RepositoryView onToast={vi.fn()} />, {
    config: { repositories: mockRepos, docks: mockDocks, syncItems: [], allSyncItems: [] },
  });
}

type User = ReturnType<typeof userEvent.setup>;

async function selectRepo(user: User, repoName: string) {
  const row = screen.getByText(repoName).closest('tr');
  if (!row) throw new Error(`row not found for ${repoName}`);
  // MUI v6 Checkbox forwards props to its span root, so the input carries no
  // accessible name; each repository row hosts exactly one checkbox.
  await user.click(within(row).getByRole('checkbox'));
}

/** Selects the given rows and opens the remove-from-dock proposal dialog. */
async function openRemoveDialog(user: User, repoNames: string[]) {
  for (const name of repoNames) await selectRepo(user, name);
  await user.click(screen.getByRole('button', { name: 'batchRemoveFromDock' }));
  return screen.findByRole('dialog');
}

beforeEach(() => {
  mockMatchMedia();
  vi.mocked(api.removeRepoFromDock).mockReset();
  vi.mocked(api.removeRepoFromDock).mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('RepositoryView global batch remove-from-dock (T14)', () => {
  it('V1: proposal dialog lists per-repo dock checkboxes (all checked by default) with a per-dock impact summary', async () => {
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['octocat/hello-world']);

    expect(within(dialog).getByText('removeFromDockDialogTitle')).toBeInTheDocument();
    expect(within(dialog).getByText('removeFromDockWarning')).toBeInTheDocument();

    const defaultCb = within(dialog).getByRole('checkbox', { name: 'Default' });
    const mirrorCb = within(dialog).getByRole('checkbox', { name: 'Mirror' });
    expect(defaultCb).toBeChecked();
    expect(mirrorCb).toBeChecked();

    // Dock-centric summary: the user sees which repos leave which dock.
    expect(within(dialog).getByText('removeFromDockSummaryTitle')).toBeInTheDocument();
    expect(within(dialog).getByText('Default: octocat/hello-world')).toBeInTheDocument();
    expect(within(dialog).getByText('Mirror: octocat/hello-world')).toBeInTheDocument();
  });

  it('V2: unchecking a dock and confirming removes only the checked (repo, dock) pair', async () => {
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['octocat/hello-world']);

    await user.click(within(dialog).getByRole('checkbox', { name: 'Mirror' }));
    // The impact summary follows the checkboxes live.
    expect(within(dialog).queryByText('Mirror: octocat/hello-world')).toBeNull();

    await user.click(within(dialog).getByRole('button', { name: 'removeFromDock' }));

    await waitFor(() => expect(vi.mocked(api.removeRepoFromDock)).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.removeRepoFromDock)).toHaveBeenCalledWith('dock-1', 'repo-hw');
  });

  it('V3: repositories without any dock are excluded with a hint and never executed', async () => {
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['octocat/hello-world', 'someone/other-repo']);

    expect(within(dialog).getByText('removeFromDockNoDockHint: someone/other-repo')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'removeFromDock' }));

    await waitFor(() => expect(vi.mocked(api.removeRepoFromDock)).toHaveBeenCalledTimes(2));
    const calls = vi.mocked(api.removeRepoFromDock).mock.calls;
    expect(calls).toEqual(expect.arrayContaining([['dock-1', 'repo-hw'], ['dock-2', 'repo-hw']]));
    expect(calls.every(([, repoId]) => repoId === 'repo-hw')).toBe(true);
  });

  it('V4: entries failing with a 409 conflict land in the readable, retryable failure list', async () => {
    vi.mocked(api.removeRepoFromDock).mockRejectedValue(
      new ApiRequestError('sync task is running', 'conflict', 409),
    );
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['octocat/hello-world']);

    await user.click(within(dialog).getByRole('button', { name: 'removeFromDock' }));

    // Both (repo, dock) pairs fail into the batch progress dialog's list.
    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world @ Default')).toBeInTheDocument();
      expect(screen.getByText('octocat/hello-world @ Mirror')).toBeInTheDocument();
    });
    expect(screen.getAllByText('sync task is running')).toHaveLength(2);

    // The retry button re-runs the failed entries (ER-08).
    const retry = screen.getByRole('button', { name: 'batchProgressRetryFailed' });
    expect(retry).toBeEnabled();
    await user.click(retry);
    await waitFor(() => expect(vi.mocked(api.removeRepoFromDock)).toHaveBeenCalledTimes(4));
  });

  it('V5: duplicate or unknown dock names disable their checkbox to prevent wrong-dock removal', async () => {
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['ghost/ghost-repo', 'twin/twin-repo']);

    // 'Ghost' is not in the dock list; 'Twin' matches two docks.
    const ghostCb = within(dialog).getByRole('checkbox', { name: 'Ghost (removeFromDockUnresolvable)' });
    const twinCb = within(dialog).getByRole('checkbox', { name: 'Twin (removeFromDockUnresolvable)' });
    expect(ghostCb).toBeDisabled();
    expect(ghostCb).not.toBeChecked();
    expect(twinCb).toBeDisabled();
    expect(twinCb).not.toBeChecked();

    // Nothing is executable: no impact summary and the confirm stays disabled.
    expect(within(dialog).queryByText('removeFromDockSummaryTitle')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'removeFromDock' })).toBeDisabled();
  });

  it('cancel closes the dialog without removing anything', async () => {
    const user = userEvent.setup();
    renderView();
    const dialog = await openRemoveDialog(user, ['octocat/hello-world']);

    await user.click(within(dialog).getByRole('button', { name: 'cancel' }));

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(vi.mocked(api.removeRepoFromDock)).not.toHaveBeenCalled();
  });
});
