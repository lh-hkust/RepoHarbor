import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndContext, pointerWithin } from '@dnd-kit/core';
import type { DragCancelEvent, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api } from '../api';
import type { Collection, CollectionStats, RepositoryListItem, SyncItem } from '../domain';
import { renderWithTheme } from '../test-utils';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { useDragSensors } from '../hooks/useDragSensors';
import {
  collectionDragCancel, collectionDragEnd, collectionDragStart,
} from '../hooks/useCollectionMembership';
import { CollectionsCenterView } from '../components/CollectionsCenterView';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      listCollections: vi.fn(),
      listRepositories: vi.fn(),
      createCollection: vi.fn(),
      updateCollection: vi.fn(),
      deleteCollection: vi.fn(),
      addReposToCollection: vi.fn(),
      removeReposFromCollection: vi.fn(),
      listCollectionStats: vi.fn(),
      listSyncItems: vi.fn().mockResolvedValue([]),
      updateSyncItem: vi.fn().mockResolvedValue(undefined),
      preview: vi.fn().mockResolvedValue([]),
      execute: vi.fn().mockResolvedValue({}),
      cancelTask: vi.fn().mockResolvedValue({}),
      getDeletePreview: vi.fn(),
      deleteRepository: vi.fn().mockResolvedValue({}),
      // INV-RC-1 front-end assertion (C5-A5): a repository dropped on a
      // fleet node must never migrate a sync item.
      moveSyncItem: vi.fn().mockResolvedValue({}),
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

/** The real English dictionary: assertions check the copy users see. */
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
    created_at: '2026-01-01T00:00:00Z',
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

const firmware = fleet('a', { name: 'Firmware', position: 0, repo_count: 2, repo_count_recursive: 7 });
const tools = fleet('b', { name: 'Tools', parent_id: 'a', position: 0, repo_count: 1, repo_count_recursive: 5 });
const docs = fleet('c', { name: 'Docs', position: 1, repo_count: 0, repo_count_recursive: 0 });

function stats(id: string, overrides: Partial<CollectionStats> = {}): CollectionStats {
  return {
    id,
    repo_count: 0,
    repo_count_recursive: 0,
    total_size: 0,
    item_count: 0,
    status_breakdown: { success: 0, failed: 0, paused: 0, in_progress: 0, other: 0 },
    last_sync_at: null,
    ...overrides,
  };
}

/** Two hours ago, so the last-sync metric renders a relative time. */
const twoHoursAgo = () => new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();

const statsList = [
  stats('a', {
    repo_count: 2, repo_count_recursive: 7, total_size: 5 * 1024 ** 3, item_count: 9,
    status_breakdown: { success: 5, failed: 1, paused: 2, in_progress: 3, other: 4 },
    last_sync_at: twoHoursAgo(),
  }),
  stats('b', { repo_count: 1, repo_count_recursive: 5 }),
  stats('c'),
];

/** The one sync item the fake server lists under any repository. */
const syncItem = {
  id: 'i1', repo_id: 'r1', dock_id: 'dock-1', item_type: 'source', branch: 'main',
  source_path: '', mirror: false, proxy: null, exclude_patterns: [],
  release_filter: null, local_path_override: null, sync_frequency: null,
  sync_timeout_seconds: null, last_status: 'success', last_synced_at: null,
  last_commit: null, current_state: 'idle', dirty: false, storage_size: 0,
  paused: false, priority: 0, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z',
} satisfies SyncItem;

/* The App-level drag harness: the same wiring App.tsx uses — the session
   stubs stand in for useDragSession's handlers, and the collection
   dispatch helpers decide what a drop means. */

interface SessionStubs {
  start: ReturnType<typeof vi.fn<(event: DragStartEvent) => void>>;
  end: ReturnType<typeof vi.fn<(event: DragEndEvent) => void>>;
  cancel: ReturnType<typeof vi.fn<() => void>>;
}

function createSessionStubs(): SessionStubs {
  return { start: vi.fn(), end: vi.fn(), cancel: vi.fn() };
}

const onToast = vi.fn();

function DndHost({ session, children }: { session: SessionStubs; children: React.ReactNode }) {
  const sensors = useDragSensors();
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(event: DragStartEvent) => collectionDragStart(event, session.start)}
      onDragEnd={(event: DragEndEvent) => collectionDragEnd(event, session.end, session.cancel)}
      onDragCancel={(event: DragCancelEvent) => collectionDragCancel(event, session.cancel)}
    >
      {children}
    </DndContext>
  );
}

interface RenderOptions {
  url?: string;
  settings?: Record<string, unknown> | null;
  session?: SessionStubs;
}

/** The fleet center page on a real router, with the contexts the test names. */
function renderPage(options: RenderOptions = {}) {
  const { url = '/collections', settings = null, session = createSessionStubs() } = options;
  const config = {
    t: (key: TranslationKey) => translations.en[key],
    repositories: repos,
    syncItems: [],
    syncTasks: [],
    docks: [{ id: 'dock-1', name: 'Default', root_path: '/d', naming_strategy: '{owner}/{repo}/{type}', scheduler_enabled: false, created_at: '', total_size: 0, default_proxy: null, default_sync_frequency: null }],
    settings,
    selectedRepo: null,
    selectedSyncItem: null,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
  } as unknown as ConfigState;
  const view = renderWithTheme(
    <ConfigContext.Provider value={config}>
      <DndHost session={session}>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route path="/collections" element={<CollectionsCenterView onToast={onToast} />} />
            <Route path="/repositories" element={<div>repositories-page</div>} />
          </Routes>
        </MemoryRouter>
      </DndHost>
    </ConfigContext.Provider>,
  );
  return { ...view, session };
}

const zeroRect = () =>
  ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;

/**
 * Drags one element onto a tree row through real dnd-kit pointer events
 * (the CollectionsPanel harness): jsdom reports 0x0 rects, so the dragged
 * element and every treeitem get a synthetic 260x40 row rect (stacked in
 * DOM order) before the pointer sequence runs — the same App-level
 * DndContext → sensor → collision → dispatch path a real drag takes.
 */
function dragElementOntoRow(dragged: HTMLElement, target: HTMLElement) {
  const treeRows = Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const stack = [dragged, ...treeRows.filter(el => el !== dragged)];
  const rectFor = (el: HTMLElement): DOMRect => {
    const top = stack.indexOf(el) * 40;
    return { x: 0, y: top, top, left: 0, right: 260, bottom: top + 40, width: 260, height: 40, toJSON: () => ({}) } as DOMRect;
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('aria-level') || this === dragged ? rectFor(this) : zeroRect();
  });
  const from = rectFor(dragged);
  const to = rectFor(target);
  fireEvent.pointerDown(dragged, { pointerId: 1, isPrimary: true, button: 0, clientX: from.x + 10, clientY: from.y + 20 });
  // First move passes the 8px activation distance, the second lands on the target row.
  fireEvent.pointerMove(document, { pointerId: 1, clientX: from.x + 60, clientY: from.y + 20 });
  fireEvent.pointerMove(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
  fireEvent.pointerUp(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
}

/** The drag handle of a member row, the element the row's listeners sit on. */
function dragHandleOf(rowText: string): HTMLElement {
  const row = screen.getByText(rowText).closest('tr')!;
  const icon = within(row).getByTestId('DragIndicatorIcon');
  return icon.parentElement as HTMLElement;
}

/** The row checkbox of a member row. */
function checkboxOf(rowText: string): HTMLElement {
  const row = screen.getByText(rowText).closest('tr')!;
  return within(row).getByRole('checkbox');
}

const directMembersOfA = [r1, r2];
const recursiveMembersOfA = [r1, r2, r3];

beforeEach(() => {
  onToast.mockClear();
  vi.mocked(api.listCollections).mockResolvedValue([firmware, tools, docs]);
  vi.mocked(api.createCollection).mockImplementation(async ({ name, parent_id }) =>
    fleet(`new-${name}`, { name, parent_id: parent_id ?? null }));
  vi.mocked(api.updateCollection).mockResolvedValue(firmware);
  vi.mocked(api.deleteCollection).mockResolvedValue(undefined);
  vi.mocked(api.addReposToCollection).mockImplementation(async (_id, ids) => ({ added: ids.length, skipped: 0 }));
  vi.mocked(api.removeReposFromCollection).mockImplementation(async (_id, ids) => ({ removed: ids.length }));
  vi.mocked(api.listCollectionStats).mockResolvedValue(statsList);
  // The fake server answers the fleet filter (§4.3): an explicit
  // include_descendants=false means direct members, anything else the
  // recursive subtree.
  vi.mocked(api.listRepositories).mockImplementation(async (_dockId, params) => {
    if (params?.collection_id === 'a') return params.include_descendants === false ? directMembersOfA : recursiveMembersOfA;
    if (params?.collection_id === 'b') return [r1];
    if (params?.collection_id === 'c') return [];
    return repos;
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('CollectionsCenterView layout (C5-A2)', () => {
  it('renders the tree left, the member grid right, and every repository without a selection', async () => {
    renderPage();
    // The shared controlled tree (CT3) with the All repositories root row.
    const tree = await screen.findByRole('tree', { name: en.collectionPanelTitle });
    expect(tree).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: en.collectionAllRepos })).toHaveAttribute('aria-selected', 'true');

    // The grid shows every repository (rows carry the drag handle).
    expect(await screen.findByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('octocat/second-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
  });

  it('shows the selected fleet\'s recursive members and its breadcrumb', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole('treeitem', { name: /Firmware/ });

    // The tree click drives the selection (the URL records it, §5.7).
    await user.click(screen.getByRole('treeitem', { name: /Firmware/ }));

    await waitFor(() => {
      expect(screen.getByRole('treeitem', { name: en.collectionAllRepos })).toHaveAttribute('aria-selected', 'false');
    });
    // Recursive by default (collection_filter_recursive missing = true):
    // other-repo is a member of the sub-fleet Tools.
    await waitFor(() => expect(api.listRepositories).toHaveBeenCalledWith(undefined, { collection_id: 'a', include_descendants: true }));
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('someone/other-repo')).toBeInTheDocument();
    expect(screen.getByText('octocat/second-world')).toBeInTheDocument();

    // The header: the page h1 names the fleet, the breadcrumb its chain
    // (scoped to the nav: the h1 and the tree share the fleet name).
    expect(screen.getByRole('heading', { level: 1, name: 'Firmware' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Dashboard')).toBeInTheDocument();
    expect(within(nav).getByText('Firmware')).toBeInTheDocument();
  });

  it('narrows to direct members when collection_filter_recursive=false (typed setting)', async () => {
    renderPage({ url: '/collections?collection=a', settings: { collection_filter_recursive: false } });
    await screen.findByRole('heading', { level: 1, name: 'Firmware' });

    // The tri-state include_descendants carries the setting: an explicit
    // false means direct members only (other-repo is in the sub-fleet).
    await waitFor(() => expect(api.listRepositories).toHaveBeenCalledWith(undefined, { collection_id: 'a', include_descendants: false }));
    await waitFor(() => {
      expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
      expect(screen.queryByText('someone/other-repo')).not.toBeInTheDocument();
    });
  });

  it('walks the breadcrumb chain of a sub-fleet and selects an ancestor crumb', async () => {
    const user = userEvent.setup();
    renderPage({ url: '/collections?collection=b' });
    await screen.findByRole('heading', { level: 1, name: 'Tools' });

    // Root > Firmware > Tools, and the parent crumb selects the parent
    // (scoped to the nav: the tree also shows the fleet names).
    const nav = screen.getByRole('navigation');
    expect(within(nav).getByText('Dashboard')).toBeInTheDocument();
    const firmwareCrumb = within(nav).getByText('Firmware');
    await user.click(firmwareCrumb);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Firmware' })).toBeInTheDocument());
  });
});

describe('CollectionsCenterView metrics bar (C5-A3)', () => {
  it('renders members, storage, the health distribution and the last sync from listCollectionStats', async () => {
    renderPage({ url: '/collections?collection=a' });
    await screen.findByRole('heading', { level: 1, name: 'Firmware' });

    expect(api.listCollectionStats).toHaveBeenCalled();
    // Members (direct/recursive), storage (formatSize), relative last sync.
    expect(screen.getByText('Direct 2 · with sub-fleets 7')).toBeInTheDocument();
    expect(screen.getByText('5.0 GB')).toBeInTheDocument();
    expect(screen.getByText('2 hours ago')).toBeInTheDocument();
    expect(screen.getByText(en.collectionStatsHealth)).toBeInTheDocument();
    expect(screen.getByText(en.lastSynced)).toBeInTheDocument();

    // The health distribution: five status dots with their counts, in the
    // canonical order success/failed/in-progress/paused/other.
    const health = screen.getByLabelText(en.collectionStatsHealth);
    const counts = within(health).getAllByRole('generic').length;
    expect(counts).toBeGreaterThan(0);
    expect(within(health).getByText('5')).toBeInTheDocument();
    expect(within(health).getByText('1')).toBeInTheDocument();
    expect(within(health).getByText('3')).toBeInTheDocument();
    expect(within(health).getByText('2')).toBeInTheDocument();
    expect(within(health).getByText('4')).toBeInTheDocument();
  });

  it('shows the all-zero state of an empty fleet', async () => {
    renderPage({ url: '/collections?collection=c' });
    await screen.findByRole('heading', { level: 1, name: 'Docs' });

    expect(screen.getByText('Direct 0 · with sub-fleets 0')).toBeInTheDocument();
    expect(screen.getByText('0 B')).toBeInTheDocument();
    expect(screen.getByText(en.collectionStatsNeverSynced)).toBeInTheDocument();
    const health = screen.getByLabelText(en.collectionStatsHealth);
    expect(within(health).getAllByText('0')).toHaveLength(5);
  });
});

describe('CollectionsCenterView batch toolbar (C5-A4)', () => {
  it('reveals sync/pause/resume/add/remove/delete for the checked rows and runs them', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listSyncItems).mockResolvedValue([syncItem]);
    renderPage({ url: '/collections?collection=a' });
    await screen.findByRole('heading', { level: 1, name: 'Firmware' });

    await user.click(checkboxOf('octocat/hello-world'));
    expect(screen.getByText(en.batchSelectedRepos.replace('{count}', '1'))).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.batchSyncRepos })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.batchPauseRepos })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.batchResumeRepos })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.collectionBatchAddTo })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.collectionBatchRemoveFrom })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.batchDeleteRepos })).toBeInTheDocument();

    // Pause runs the established per-item update through the batch runner;
    // the progress dialog stays open with the per-repo results until it is
    // closed, and the batch clears the row selection when it starts — so
    // each next action closes the dialog and re-checks its rows (the app's
    // own behavior).
    await user.click(screen.getByRole('button', { name: en.batchPauseRepos }));
    await waitFor(() => expect(api.updateSyncItem).toHaveBeenCalledWith('i1', { paused: true }));
    await waitFor(() => screen.getByRole('button', { name: en.batchProgressClose }));
    await user.click(screen.getByRole('button', { name: en.batchProgressClose }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());

    // Sync wires the per-repo "sync all" flow (list + preview).
    await user.click(checkboxOf('octocat/hello-world'));
    await user.click(screen.getByRole('button', { name: en.batchSyncRepos }));
    await waitFor(() => expect(api.listSyncItems).toHaveBeenCalledWith({ repo_id: 'r1' }));

    // Remove from this fleet removes the membership only (D8/INV-RC-5):
    // no deleteRepository request ever leaves the remove path.
    await user.click(checkboxOf('octocat/hello-world'));
    await user.click(screen.getByRole('button', { name: en.collectionBatchRemoveFrom }));
    await waitFor(() => expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1']));
    expect(api.deleteRepository).not.toHaveBeenCalled();
    expect(onToast).toHaveBeenCalledWith({ message: en.collectionRemovedToast.replace('{count}', '1').replace('{name}', 'Firmware'), type: 'success' });
  });

  it('opens the shared RepoDeleteModal from a row, with the cascade preview and delete_files option', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getDeletePreview).mockResolvedValue({
      sync_item_count: 3, task_count: 5, total_size: 1024, collection_count: 2,
    });
    renderPage({ url: '/collections?collection=a' });
    await screen.findByText('octocat/hello-world');

    // The row's delete menu entry → handleAction('delete') → RepoDeleteModal.
    const row = screen.getByText('octocat/hello-world').closest('tr')!;
    await user.click(within(row).getByRole('button', { name: en.deleteRepository }));
    await user.click(screen.getByText(en.deleteRepoAction));

    // The cascade preview counts, the fleet line (R7) and the delete_files
    // option all render before anything is destructive.
    expect(await screen.findByText(en.deleteRepoWarning)).toBeInTheDocument();
    expect(screen.getByText(/3 sync items \(local files\)/)).toBeInTheDocument();
    expect(screen.getByText(/5 task records/)).toBeInTheDocument();
    expect(screen.getByText(/Removed from 2 fleets/)).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: en.alsoDeleteFiles })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: en.delete }));
    await waitFor(() => expect(api.deleteRepository).toHaveBeenCalledWith('r1', false));
  });

  it('confirms a fleet removal first when collection_removal_behavior=ask, with the two explicit paths', async () => {
    const user = userEvent.setup();
    renderPage({ url: '/collections?collection=a', settings: { collection_removal_behavior: 'ask' } });
    await screen.findByText('octocat/hello-world');

    await user.click(checkboxOf('octocat/hello-world'));
    await user.click(screen.getByRole('button', { name: en.collectionBatchRemoveFrom }));

    // The ask confirm (§5.4): nothing removed yet, two explicit paths.
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(api.removeReposFromCollection).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: en.collectionRemovalRemoveOnly }));
    await waitFor(() => expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1']));
    expect(api.deleteRepository).not.toHaveBeenCalled();
  });
});

describe('CollectionsCenterView member drag onto the tree (C5-A5)', () => {
  it('adds a dragged member row to another fleet — append-only, no ownership dialog', async () => {
    renderPage({ url: '/collections?collection=a' });
    await screen.findByText('octocat/hello-world');
    const statsCallsBefore = vi.mocked(api.listCollectionStats).mock.calls.length;
    const listCallsBefore = vi.mocked(api.listCollections).mock.calls.length;

    // A member row of Firmware dragged onto the Docs node = appended to
    // Docs (N:N): no dialog ever asks about a "sole ownership".
    dragElementOntoRow(dragHandleOf('octocat/hello-world'), screen.getByRole('treeitem', { name: /Docs/ }));

    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('c', ['r1']));
    expect(api.moveSyncItem).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // The single-add toast names the fleet.
    expect(onToast).toHaveBeenCalledWith({ message: en.collectionAddedToast.replace('{name}', 'Docs'), type: 'success' });

    // The tree counts, the member read and the metrics all follow the
    // collections-changed announcement at once.
    await waitFor(() => expect(vi.mocked(api.listCollections).mock.calls.length).toBeGreaterThan(listCallsBefore));
    await waitFor(() => expect(vi.mocked(api.listCollectionStats).mock.calls.length).toBeGreaterThan(statsCallsBefore));
    await waitFor(() => expect(api.listRepositories).toHaveBeenCalledWith(undefined, { collection_id: 'a', include_descendants: true }));
  });

  it('carries every checked row when the dragged row is checked', async () => {
    const user = userEvent.setup();
    renderPage({ url: '/collections?collection=a' });
    await screen.findByText('octocat/hello-world');

    await user.click(checkboxOf('octocat/hello-world'));
    await user.click(checkboxOf('octocat/second-world'));
    dragElementOntoRow(dragHandleOf('octocat/hello-world'), screen.getByRole('treeitem', { name: /Docs/ }));

    // The multi-select payload: both checked repositories join Docs, and
    // the toast reports the added/skipped outcome.
    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('c', ['r1', 'r2']));
    expect(onToast).toHaveBeenCalledWith({
      message: en.collectionAddedMultiToast.replace('{added}', '2').replace('{skipped}', '0'),
      type: 'success',
    });
  });
});

describe('CollectionsCenterView tree operations (C5-A6)', () => {
  it('creates a root fleet and a sub-fleet through the shared tree\'s entries', async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText('Firmware');

    // Root, from the tree column's header button (the panel's precedent).
    await user.click(screen.getByRole('button', { name: en.collectionCreateRoot }));
    await user.type(screen.getByPlaceholderText(en.collectionNamePlaceholder), 'Emulators');
    await user.click(screen.getByRole('button', { name: en.confirm }));
    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith({ name: 'Emulators', parent_id: undefined }));
    await screen.findByText('Emulators');

    // Sub-fleet, through the node's ⋯ menu (shared CollectionTree).
    const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
    await user.click(within(firmwareItem).getByRole('button', { name: en.collectionNodeMenu }));
    await user.click(screen.getByText(en.collectionCreateChild));
    await user.type(screen.getByPlaceholderText(en.collectionNamePlaceholder), 'CLI');
    await user.click(screen.getByRole('button', { name: en.confirm }));
    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith({ name: 'CLI', parent_id: 'a' }));

    // A created fleet refreshes the metrics read so its zero stats exist.
    await waitFor(() => expect(vi.mocked(api.listCollectionStats).mock.calls.length).toBeGreaterThan(1));
  });

  it('deletes a fleet through the shared confirm and clears the selection of the deleted fleet', async () => {
    const user = userEvent.setup();
    renderPage({ url: '/collections?collection=c' });
    await screen.findByRole('heading', { level: 1, name: 'Docs' });

    const docsItem = screen.getByRole('treeitem', { name: /Docs/ });
    await user.click(within(docsItem).getByRole('button', { name: en.collectionNodeMenu }));
    await user.click(screen.getByText(en.delete));

    // The shared delete confirm writes the semantics out (INV-RC-2).
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(en.collectionDeleteConfirmText)).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: en.confirm }));

    await waitFor(() => expect(api.deleteCollection).toHaveBeenCalledWith('c'));
    // The selection of the deleted fleet cleared back to every repository.
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: en.collectionNounPlural })).toBeInTheDocument());
    expect(screen.getByText('octocat/hello-world')).toBeInTheDocument();
  });
});

describe('CollectionsCenterView empty states (C5-A7)', () => {
  it('shows the create guidance and the permanent clarification when there are no fleets', async () => {
    vi.mocked(api.listCollections).mockResolvedValue([]);
    renderPage();
    await screen.findByText(en.collectionEmptyTitle);
    expect(screen.getByText(en.collectionEmptyHint)).toBeInTheDocument();
    expect(screen.getByText(en.collectionClarify)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: en.collectionCreateRoot })).toHaveLength(2);
    // The member grid is unaffected: every repository is still listed.
    expect(await screen.findByText('octocat/hello-world')).toBeInTheDocument();
  });

  it('shows the member guidance when a fleet has no members', async () => {
    renderPage({ url: '/collections?collection=c' });
    await screen.findByText(en.collectionMembersEmptyTitle);
    expect(screen.getByText(en.collectionMembersEmptyHint)).toBeInTheDocument();
    expect(screen.queryByText('octocat/hello-world')).not.toBeInTheDocument();
  });
});

describe('CollectionsCenterView stats failure (C5-A8)', () => {
  it('shows the metrics error with a retry while the member grid keeps rendering', async () => {
    vi.mocked(api.listCollectionStats).mockRejectedValue(new Error('stats down'));
    renderPage({ url: '/collections?collection=a' });

    expect(await screen.findByText(en.collectionStatsFailed)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: en.retry })).toBeInTheDocument();
    // The member grid is not blocked by the metrics failure.
    expect(await screen.findByText('octocat/hello-world')).toBeInTheDocument();
    expect(screen.getByText('octocat/second-world')).toBeInTheDocument();

    // The retry re-reads and recovers.
    vi.mocked(api.listCollectionStats).mockResolvedValue(statsList);
    await userEvent.setup().click(screen.getByRole('button', { name: en.retry }));
    await waitFor(() => expect(screen.getByText('Direct 2 · with sub-fleets 7')).toBeInTheDocument());
  });
});

describe('CollectionsCenterView a11y (C5-A9)', () => {
  it('keeps the page h1, a named focusable grid and the tree roles', async () => {
    renderPage({ url: '/collections?collection=a' });
    await screen.findByRole('heading', { level: 1, name: 'Firmware' });

    // The member grid is a focusable region with its accessible name.
    const grid = screen.getByRole('region', { name: en.collectionMembersLabel });
    expect(grid).toHaveAttribute('tabIndex', '0');
    grid.focus();
    expect(grid).toHaveFocus();

    // The shared tree keeps its roles (§5.8).
    expect(screen.getByRole('tree', { name: en.collectionPanelTitle })).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /Firmware/ })).toHaveAttribute('aria-level', '1');
    expect(screen.getByRole('treeitem', { name: /Tools/ })).toHaveAttribute('aria-level', '2');
  });
});
