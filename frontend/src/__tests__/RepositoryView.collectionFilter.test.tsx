import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation, useNavigationType } from 'react-router-dom';
import { translations } from '../i18n';
import { api } from '../api';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import type { Collection, RepositoryListItem, RepositoryDetail } from '../domain';
import { renderWithTheme } from '../test-utils';
import { RepositoryView } from '../components/RepositoryView';

/**
 * CT4: the fleet filter of the repository page, the membership entry points
 * and the removal semantics (collections design §5.2–§5.7), rendered as the
 * page shows them. The page runs under a real router with the real English
 * copy, so what a click writes into the URL is read back the way a refresh
 * reads it. Every request is replaced; nothing leaves the test.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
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
      listPlatformAccounts: vi.fn().mockResolvedValue([]),
      listPlatformAccountRepos: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 500, counts: null, synced_at: null, truncated: false }),
      syncPlatformAccountList: vi.fn(),
      deleteRepository: vi.fn().mockResolvedValue({}),
      getDeletePreview: vi.fn().mockResolvedValue({ sync_item_count: 1, task_count: 2, total_size: 1024, collection_count: 0 }),
      // Collections (fleets): the tree panel, the filter and the picker.
      listCollections: vi.fn().mockResolvedValue([]),
      createCollection: vi.fn(),
      updateCollection: vi.fn().mockResolvedValue({}),
      deleteCollection: vi.fn().mockResolvedValue(undefined),
      addReposToCollection: vi.fn().mockResolvedValue({ added: 0, skipped: 0 }),
      removeReposFromCollection: vi.fn().mockResolvedValue({ removed: 0 }),
      listRepositories: vi.fn().mockResolvedValue([]),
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
    updateSyncItemProgress: vi.fn(),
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
vi.mock('../components/InteractiveUrl', () => ({ InteractiveUrl: ({ url }: { url: string }) => <span>{url}</span> }));
vi.mock('../components/InteractivePath', () => ({ InteractivePath: ({ path }: { path: string }) => <span>{path}</span> }));

const en = translations.en;

function repo(id: string, owner: string, name: string): RepositoryListItem {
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
    total_size: 1024,
    sync_item_count: 1,
    dock_names: ['Default'],
    aggregated_status: 'synced',
    has_dirty_items: false,
    all_paused: false,
    has_active_tasks: false,
  };
}

const r1 = repo('r1', 'octocat', 'hello-world');
const r2 = repo('r2', 'octocat', 'second-world');
const r3 = repo('r3', 'someone', 'other-repo');
const repos = [r1, r2, r3];

function fleet(id: string, overrides: Partial<Collection> = {}): Collection {
  return {
    id,
    parent_id: null,
    name: id,
    position: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    repo_count: 0,
    repo_count_recursive: 0,
    ...overrides,
  };
}

const firmware = fleet('a', { name: 'Firmware', repo_count: 2 });
const tools = fleet('b', { name: 'Tools', repo_count: 1 });
const fleets = [firmware, tools];

/** Where the router of the page is, read back by a probe inside it. */
const location = { search: '', pathname: '', navigation: '' as string };

function LocationProbe() {
  const here = useLocation();
  location.search = here.search;
  location.pathname = here.pathname;
  location.navigation = useNavigationType();
  return null;
}

interface ConfigOverrides {
  settings?: Record<string, unknown> | null;
  selectedRepo?: string | null;
}

function createConfig(libraries: RepositoryListItem[], overrides: ConfigOverrides = {}): ConfigState {
  return {
    t: (key: keyof typeof translations.en) => translations.en[key],
    repositories: libraries,
    syncItems: [],
    docks: [{ id: 'dock-1', name: 'Default', root_path: '/d', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null }],
    settings: overrides.settings ?? null,
    selectedRepo: overrides.selectedRepo ?? null,
    selectedSyncItem: null,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
  } as unknown as ConfigState;
}

/** The repository page on a real router, with the contexts the test names. */
function renderPage(url = '/repositories', libraries: RepositoryListItem[] = repos, overrides: ConfigOverrides = {}) {
  const onToast = vi.fn();
  const view = renderWithTheme(
    <ConfigContext.Provider value={createConfig(libraries, overrides)}>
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

/** The fleet member ids the fake server currently answers for fleet 'a'. */
let fleetMembers: RepositoryListItem[];

/** A repository detail that names the two fleets the drawer shows as chips. */
const detailWithFleets = (): Partial<RepositoryDetail> => ({
  collections: [
    { id: 'a', name: 'Firmware' },
    { id: 'b', name: 'Tools' },
  ],
});

beforeEach(() => {
  fleetMembers = [r1, r2];
  vi.mocked(api.listCollections).mockResolvedValue(fleets);
  // The fake server answers the collection filter (§4.3): members of the
  // named fleet; an unknown fleet answers an empty list.
  vi.mocked(api.listRepositories).mockImplementation(async (_dockId, params) => {
    if (params?.collection_id === 'a') return fleetMembers;
    if (params?.collection_id === 'missing') return [];
    return repos;
  });
  // Membership mutations report honest counts for the toasts.
  vi.mocked(api.addReposToCollection).mockImplementation(async (_id, ids) => ({ added: ids.length, skipped: 0 }));
  vi.mocked(api.removeReposFromCollection).mockImplementation(async (_id, ids) => ({ removed: ids.length }));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('C4-A5: the fleet filter of the repository table (§5.7)', () => {
  it('filters by the URL-named fleet through the server-answered members, recursive by default', async () => {
    renderPage('/repositories?collection=a');

    // The filter asks the server: collection_id plus include_descendants
    // (true unless the setting says otherwise — the key is missing here).
    await waitFor(() => expect(api.listRepositories).toHaveBeenCalledWith(
      undefined,
      { collection_id: 'a', include_descendants: true },
    ));
    // Only the members stay; the non-member is gone.
    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
      expect(screen.getByText('octocat/second-world')).toBeInTheDocument();
      expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument();
    });
    // The fleet chip names the filter (the tree shows the fleet name too).
    expect(screen.getAllByText('Firmware').length).toBeGreaterThanOrEqual(2);
  });

  it('sends include_descendants=false explicitly when the setting turns recursion off', async () => {
    renderPage('/repositories?collection=a', repos, { settings: { collection_filter_recursive: false } });

    await waitFor(() => expect(api.listRepositories).toHaveBeenCalledWith(
      undefined,
      { collection_id: 'a', include_descendants: false },
    ));
  });

  it('ANDs with the search: the fleet members narrow further by the query', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?collection=a');

    await waitFor(() => expect(screen.getByText('octocat/hello-world')).toBeInTheDocument());
    await user.type(screen.getByPlaceholderText('Search repositories...'), 'hello');

    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
      expect(screen.queryByText('octocat/second-world')).not.toBeInTheDocument();
    });
  });

  it('the fleet chip × clears the filter and every repository returns', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?collection=a');

    await waitFor(() => expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument());
    await user.click(screen.getByTitle('Clear fleet filter'));

    await waitFor(() => {
      expect(screen.queryByText('Firmware')).toBeInTheDocument();
      expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
    });
    // The parameter left the URL, so a refresh keeps the page unfiltered.
    await waitFor(() => expect(location.search).not.toContain('collection'));
  });

  it('clicking a tree node writes collection=<id> into the URL as a replace', async () => {
    const user = userEvent.setup();
    renderPage('/repositories');

    const firmwareItem = await screen.findByRole('treeitem', { name: /Firmware/ });
    await user.click(within(firmwareItem).getByText('Firmware'));

    await waitFor(() => expect(location.search).toContain('collection=a'));
    // A selection replaces the URL entry instead of pushing one (the
    // account-filter precedent): Back leaves the page.
    expect(location.navigation).toBe('REPLACE');
    await waitFor(() => expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument());
  });

  it('the「全部仓库」root row clears the filter', async () => {
    const user = userEvent.setup();
    renderPage('/repositories?collection=a');

    const allItem = await screen.findByRole('treeitem', { name: 'All repositories' });
    await user.click(within(allItem).getByText('All repositories'));

    await waitFor(() => expect(location.search).not.toContain('collection'));
    await waitFor(() => expect(screen.getByText('someone/other-repo')).toBeInTheDocument());
  });

  it('a filter that leaves no repository shows the filtered empty state with the way back', async () => {
    const user = userEvent.setup();
    fleetMembers = [];
    renderPage('/repositories?collection=a');

    expect(await screen.findByText(en.repoAccountFilterNoMatchTitle)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: en.repoAccountFilterClearFilters }));

    // Clearing takes the collection parameter with it.
    await waitFor(() => expect(location.search).not.toContain('collection'));
    await waitFor(() => expect(screen.getByText('someone/other-repo')).toBeInTheDocument());
  });

  it('C4-A9: a fleet the URL names but the server no longer lists is cleared with a notice', async () => {
    const { onToast } = renderPage('/repositories?collection=missing');

    await waitFor(() => expect(onToast).toHaveBeenCalledWith({
      message: 'This fleet no longer exists; the filter was cleared.',
      type: 'warning',
    }));
    await waitFor(() => expect(location.search).not.toContain('collection'));
    // The page stays honest: every repository is listed again.
    await waitFor(() => expect(screen.getByText('someone/other-repo')).toBeInTheDocument());
  });
});

describe('C4-A4: the batch toolbar fleet actions', () => {
  it('「编入船队…」 opens the picker for every selected repository', async () => {
    const user = userEvent.setup();
    renderPage('/repositories');

    // Two rows checked: the toolbar appears with the fleet actions.
    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);
    await user.click(checkboxes[2]);
    await user.click(screen.getByRole('button', { name: 'Add to Fleet…' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('2 repositories selected')).toBeInTheDocument();
    // Picking the fleet adds both — the picker is tested in its own file;
    // here the toolbar wiring is what matters.
    await user.click(within(screen.getByRole('dialog')).getByText('Tools'));
    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('b', ['r1', 'r2']));
  });

  it('「从当前船队移出」 appears only while a fleet filters the page', async () => {
    const user = userEvent.setup();
    const unfiltered = renderPage('/repositories');

    const checkboxes = screen.getAllByRole('checkbox');
    await user.click(checkboxes[1]);
    expect(screen.queryByRole('button', { name: 'Remove from Fleet' })).not.toBeInTheDocument();
    unfiltered.unmount();

    renderPage('/repositories?collection=a');
    const boxes = screen.getAllByRole('checkbox');
    await user.click(boxes[1]);
    expect(await screen.findByRole('button', { name: 'Remove from Fleet' })).toBeInTheDocument();
  });

  it('「从当前船队移出」 removes the selection from the filtering fleet (remove-only)', async () => {
    const user = userEvent.setup();
    const { onToast } = renderPage('/repositories?collection=a');

    const boxes = screen.getAllByRole('checkbox');
    await user.click(boxes[1]);
    await user.click(screen.getByRole('button', { name: 'Remove from Fleet' }));

    await waitFor(() => expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1']));
    // D8: removal never deletes — no delete request on this path.
    expect(api.deleteRepository).not.toHaveBeenCalled();
    await waitFor(() => expect(onToast).toHaveBeenCalledWith({
      message: 'Removed 1 repositories from "Firmware"',
      type: 'success',
    }));
  });
});

describe('C4-A6: the drawer fleet chips', () => {
  it('shows the repository fleets as chips with the add entry beside them', async () => {
    vi.mocked(api.getRepository).mockResolvedValue(detailWithFleets() as RepositoryDetail);
    renderPage('/repositories', repos, { selectedRepo: 'r1' });

    // The drawer's fleet row: the two chips of the detail and the add button.
    const chipIcons = await screen.findAllByTitle('Remove from fleet');
    expect(chipIcons).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Add to fleet' })).toBeInTheDocument();
  });

  it('chip × removes only that membership and refreshes the detail at once (default remove-only)', async () => {
    vi.mocked(api.getRepository)
      .mockResolvedValueOnce(detailWithFleets() as RepositoryDetail)
      .mockResolvedValueOnce({ collections: [{ id: 'b', name: 'Tools' }] } as RepositoryDetail);
    const { onToast } = renderPage('/repositories', repos, { selectedRepo: 'r1' });

    const chipIcons = await screen.findAllByTitle('Remove from fleet');
    fireEvent.click(chipIcons[0]);

    // Only the membership removal is requested — never a delete (D8).
    await waitFor(() => expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1']));
    expect(api.deleteRepository).not.toHaveBeenCalled();
    await waitFor(() => expect(onToast).toHaveBeenCalledWith({
      message: 'Removed 1 repositories from "Firmware"',
      type: 'success',
    }));
    // The detail is re-read, so the removed chip disappears.
    await waitFor(() => expect(screen.getAllByTitle('Remove from fleet')).toHaveLength(1));
  });

  it('「编入船队」 from the drawer opens the picker for that repository', async () => {
    vi.mocked(api.getRepository).mockResolvedValue(detailWithFleets() as RepositoryDetail);
    renderPage('/repositories', repos, { selectedRepo: 'r1' });

    await screen.findAllByTitle('Remove from fleet');
    await userEvent.click(screen.getByRole('button', { name: 'Add to fleet' }));

    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText('1 repositories selected')).toBeInTheDocument();
  });
});

describe('C4-A7: the removal behavior setting (D8)', () => {
  it('ask shows the confirm with the two explicit paths; remove-only stays the only request', async () => {
    vi.mocked(api.getRepository).mockResolvedValue(detailWithFleets() as RepositoryDetail);
    const { onToast } = renderPage('/repositories', repos, {
      selectedRepo: 'r1',
      settings: { collection_removal_behavior: 'ask' },
    });

    const chipIcons = await screen.findAllByTitle('Remove from fleet');
    fireEvent.click(chipIcons[0]);

    // The confirm names the semantics: only a removal, nothing deleted.
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Remove from fleet?')).toBeInTheDocument();
    expect(within(dialog).getByText(/1 repositories will be removed from "Firmware" only/)).toBeInTheDocument();

    // Nothing has been requested while the dialog waits.
    expect(api.removeReposFromCollection).not.toHaveBeenCalled();
    expect(api.deleteRepository).not.toHaveBeenCalled();

    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove only' }));

    await waitFor(() => expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1']));
    expect(api.deleteRepository).not.toHaveBeenCalled();
    await waitFor(() => expect(onToast).toHaveBeenCalled());
  });

  it('ask offers the delete options path, which opens the repo delete modal (never a silent delete)', async () => {
    vi.mocked(api.getRepository).mockResolvedValue(detailWithFleets() as RepositoryDetail);
    renderPage('/repositories', repos, {
      selectedRepo: 'r1',
      settings: { collection_removal_behavior: 'ask' },
    });

    const chipIcons = await screen.findAllByTitle('Remove from fleet');
    fireEvent.click(chipIcons[0]);

    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'View delete options' }));

    // The destructive flow is the established modal with its cascade
    // preview — and still no request until its own confirm.
    const deleteDialog = await screen.findByRole('dialog');
    expect(within(deleteDialog).getByText(en.deleteRepository)).toBeInTheDocument();
    await waitFor(() => expect(api.getDeletePreview).toHaveBeenCalledWith('r1'));
    expect(api.removeReposFromCollection).not.toHaveBeenCalled();
    expect(api.deleteRepository).not.toHaveBeenCalled();
  });
});

describe('C4-A8: the filter follows membership changes', () => {
  it('a repository removed from the filtering fleet leaves the filtered table', async () => {
    vi.mocked(api.getRepository).mockResolvedValue({ collections: [{ id: 'a', name: 'Firmware' }] } as RepositoryDetail);
    // The filter is active; r1 and r2 are members of the fleet.
    const { onToast } = renderPage('/repositories?collection=a', repos, { selectedRepo: 'r1' });
    await waitFor(() => expect(screen.getByText('octocat/second-world')).toBeInTheDocument());

    // The fake server loses r1 from the fleet once the removal happens.
    const removeMock = vi.mocked(api.removeReposFromCollection);
    removeMock.mockImplementationOnce(async () => {
      fleetMembers = [r2];
      return { removed: 1 };
    });

    const chipIcons = await screen.findAllByTitle('Remove from fleet');
    fireEvent.click(chipIcons[0]);

    await waitFor(() => expect(removeMock).toHaveBeenCalledWith('a', ['r1']));
    // The membership change re-read the members: r1 left the filtered table
    // — the still-member r2 stays. (The drawer keeps showing the repository
    // it has open — the table row is what the filter answers for; only
    // table text has a <tr> ancestor.)
    await waitFor(() => {
      const tableRows = screen.getAllByText('octocat/hello-world')
        .map(el => el.closest('tr'))
        .filter(el => el !== null);
      expect(tableRows).toHaveLength(0);
    });
    expect(screen.getByText('octocat/second-world').closest('tr')).not.toBeNull();
    expect(onToast).toHaveBeenCalled();
  });
});
