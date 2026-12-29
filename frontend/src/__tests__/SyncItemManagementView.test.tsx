import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, act, fireEvent } from '@testing-library/react';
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

/**
 * Search params are per test: the dock deep-link tests set them before rendering.
 * H22: the filters live in the URL now, so setSearchParams applies updates to
 * the mutable params and re-renders the mounted view, like a real router.
 */
const mockRouter = vi.hoisted(() => ({
  searchParams: new URLSearchParams(),
  setSearchParams: vi.fn(),
  rerender: null as (() => void) | null,
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [mockRouter.searchParams, mockRouter.setSearchParams],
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
  // failed items feed the status filter tests.
  // D-03: last_synced_at values are set so the default sort (last_synced_at
  // desc) produces the same order the tests expect (size desc): beta, alpha,
  // zeta, release.
  makeItem({ id: 'item-s1', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'zeta', storage_size: 100, last_status: 'failed', last_synced_at: '2026-03-01T00:00:00Z' }),
  makeItem({ id: 'item-s2', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'alpha', storage_size: 200, last_status: 'success', last_synced_at: '2026-06-01T00:00:00Z' }),
  makeItem({ id: 'item-r1', repo_id: 'repo-fj', dock_id: 'dock-2', item_type: 'release', branch: 'main', storage_size: 50, last_status: 'success', last_synced_at: '2026-01-01T00:00:00Z' }),
  makeItem({ id: 'item-f1', repo_id: 'repo-fj', dock_id: 'dock-1', item_type: 'source', branch: 'beta', storage_size: 300, last_status: 'failed', last_synced_at: '2026-09-01T00:00:00Z' }),
];

function renderManagementView(before?: ReactNode) {
  const view = renderWithProviders(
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
  // H22: replayed URL updates re-render a fresh element (same types, so
  // state is preserved and React does not bail out on an identical ref).
  mockRouter.rerender = () => view.rerender(
    <>
      {before}
      <SyncItemManagementView onToast={vi.fn()} />
    </>,
  );
  return view;
}

function rowLabels(): string[] {
  return screen.getAllByTestId('sync-item-row').map(el => el.textContent ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
  mockRouter.searchParams = new URLSearchParams();
  // D-03: useSortPreference persists the chosen sort to localStorage; clear
  // it between tests so each test starts from the default last_synced_at desc.
  window.localStorage.clear();
});

beforeEach(() => {
  mockMatchMedia();
  // jsdom lacks scrollIntoView, which MUI Autocomplete calls when options
  // are highlighted; typing into the repo filter needs it.
  Element.prototype.scrollIntoView = vi.fn();
  mockRouter.rerender = null;
  // H22: act like a real router — apply both setSearchParams forms (plain
  // URLSearchParams and the updater function useUrlState uses) to the
  // mutable params and re-render the mounted view.
  mockRouter.setSearchParams = vi.fn((init: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => {
    const next = typeof init === 'function' ? init(mockRouter.searchParams) : init;
    mockRouter.searchParams = next;
    mockRouter.rerender?.();
  });
});

// The search box debounces its URL write-back by 300ms (the URL stays the
// filter's single source of truth; only the write is throttled), so typing
// tests run under fake timers and settle the debounce before asserting.
const SEARCH_DEBOUNCE_MS = 300;

/** Settles the search box debounce so the pending q write-back lands. */
async function settleSearchDebounce() {
  await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS); });
}

/**
 * Types into the search box keystroke by keystroke through userEvent. The
 * async path survives fake timers through two cooperating layers: the jest
 * shim in src/test-setup.ts releases RTL's asyncWrapper microtask drain,
 * and the setup's advanceTimers option covers userEvent's inter-key waits.
 */
async function typeIntoSearchBox(text: string) {
  const input = screen.getByPlaceholderText('searchItems');
  const user = userEvent.setup({
    advanceTimers: (delay: number) => vi.advanceTimersByTime(delay),
  });
  await user.type(input, text);
  return input;
}

/** Clears the search box (the value becoming empty is the clear path). */
function clearSearchBox() {
  const input = screen.getByPlaceholderText('searchItems');
  fireEvent.change(input, { target: { value: '' } });
  return input;
}

/** How many URL writes carried replace navigation (the search write-back). */
function replaceWriteCount(): number {
  return mockRouter.setSearchParams.mock.calls.filter(c => c[1]?.replace).length;
}

describe('SyncItemManagementView search semantics', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('renders all rows without a query', () => {
    renderManagementView();
    expect(rowLabels()).toHaveLength(4);
  });

  it('matches rows by repository name shown in the first column', async () => {
    renderManagementView();

    await typeIntoSearchBox('hello-world');
    await settleSearchDebounce();
    // Search preserves the current (size desc) ordering: alpha (200) before zeta (100).
    expect(rowLabels()).toEqual(['octocat/hello-world|alpha', 'octocat/hello-world|zeta']);
  });

  it('matches rows by repository owner (case-insensitive)', async () => {
    renderManagementView();

    await typeIntoSearchBox('OCTO');
    await settleSearchDebounce();
    expect(rowLabels()).toHaveLength(2);
  });

  it('matches rows by dock name', async () => {
    renderManagementView();

    await typeIntoSearchBox('Mirror Hub');
    await settleSearchDebounce();
    expect(rowLabels()).toEqual(['alibaba/fastjson|release']);
  });

  it('does not match a release row by its hidden branch key', async () => {
    renderManagementView();

    await typeIntoSearchBox('main');
    await settleSearchDebounce();
    expect(screen.queryAllByTestId('sync-item-row')).toHaveLength(0);
  });
});

describe('SyncItemManagementView sort semantics', () => {
  // D-03: the default sort is last_synced_at desc. The test items' timestamps
  // are set so this order matches the previous size-desc order.
  it('defaults to last_synced_at desc', () => {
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

describe('SyncItemManagementView URL filter sync (H22)', () => {
  /** Captures ConfigContext's setSelectedRepo so calls can be asserted. */
  function selectionProbe() {
    let setSelectedRepo: ((id: string | null) => void) | undefined;
    const SelectionProbe = () => {
      setSelectedRepo = useConfig().setSelectedRepo;
      return null;
    };
    return { SelectionProbe, getSetSelectedRepo: () => setSelectedRepo };
  }

  it('holds the q param during typing, then lands one replace write when the debounce elapses', async () => {
    vi.useFakeTimers();
    renderManagementView();

    // Typing echoes in the input but leaves the URL (and the row filter)
    // untouched until the debounce window closes — five keystrokes produce
    // no navigation at all.
    const searchBox = await typeIntoSearchBox('hello');
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(searchBox).toHaveValue('hello');
    expect(rowLabels()).toHaveLength(4);

    await settleSearchDebounce();
    expect(mockRouter.searchParams.get('q')).toBe('hello');
    expect(rowLabels()).toEqual(['octocat/hello-world|alpha', 'octocat/hello-world|zeta']);
    // The whole typed word collapsed into exactly one replace navigation,
    // so no per-keystroke history entries exist.
    expect(replaceWriteCount()).toBe(1);
    const lastCall = mockRouter.setSearchParams.mock.calls[mockRouter.setSearchParams.mock.calls.length - 1];
    expect(lastCall[1]).toEqual({ replace: true });

    // Clearing is a terminal state: the param leaves at once instead of
    // waiting out the debounce window.
    clearSearchBox();
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(replaceWriteCount()).toBe(2);
  });

  it('writes q only after the full 300ms debounce has elapsed', async () => {
    vi.useFakeTimers();
    renderManagementView();

    // A single change pins the write to one exact clock tick, so the window
    // boundary is precise: one millisecond short keeps the URL untouched.
    await typeIntoSearchBox('h');
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1); });
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(replaceWriteCount()).toBe(0);

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(mockRouter.searchParams.get('q')).toBe('h');
    expect(replaceWriteCount()).toBe(1);
  });

  it('clearing inside the debounce window flushes at once and drops the pending write', async () => {
    vi.useFakeTimers();
    renderManagementView();

    // The typed query never reached the URL; the clear must not let the
    // pending write land afterwards either.
    await typeIntoSearchBox('hello');
    const searchBox = clearSearchBox();
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(searchBox).toHaveValue('');

    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 2); });
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(replaceWriteCount()).toBe(1);
  });

  it('drops the pending search write when the view unmounts', async () => {
    vi.useFakeTimers();
    const view = renderManagementView();

    await typeIntoSearchBox('hello');
    view.unmount();

    // The debounce timer died with the view: the URL keeps its pre-typing
    // state and the pending query never lands.
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 2); });
    expect(mockRouter.searchParams.get('q')).toBeNull();
    expect(replaceWriteCount()).toBe(0);
  });

  it('pre-filters the list from q, status and type params on entry', () => {
    mockRouter.searchParams = new URLSearchParams('q=octocat');
    renderManagementView();
    expect(rowLabels()).toEqual(['octocat/hello-world|alpha', 'octocat/hello-world|zeta']);
  });

  it('pre-filters the list from the status param on entry', () => {
    mockRouter.searchParams = new URLSearchParams('status=failed');
    renderManagementView();
    expect(rowLabels()).toEqual(['alibaba/fastjson|beta', 'octocat/hello-world|zeta']);
  });

  it('pre-filters the list from the type param on entry', () => {
    mockRouter.searchParams = new URLSearchParams('type=release');
    renderManagementView();
    expect(rowLabels()).toEqual(['alibaba/fastjson|release']);
  });

  it('the repo_id deep link filters the list and drives the global selection', () => {
    mockRouter.searchParams = new URLSearchParams('repo_id=repo-hw');
    const { SelectionProbe, getSetSelectedRepo } = selectionProbe();

    renderManagementView(<SelectionProbe />);

    expect(rowLabels()).toEqual(['octocat/hello-world|alpha', 'octocat/hello-world|zeta']);
    expect(getSetSelectedRepo()).toHaveBeenCalledWith('repo-hw');
  });

  it('a user repo pick writes repo_id back without touching the global selection', async () => {
    const user = userEvent.setup();
    const { SelectionProbe, getSetSelectedRepo } = selectionProbe();
    renderManagementView(<SelectionProbe />);

    const input = screen.getByPlaceholderText('filterByRepo');
    await user.click(input);
    await user.type(input, 'fastjson');
    await user.click(await screen.findByRole('option', { name: 'alibaba/fastjson' }));

    expect(mockRouter.searchParams.get('repo_id')).toBe('repo-fj');
    expect(rowLabels()).toEqual(['alibaba/fastjson|beta', 'alibaba/fastjson|release']);
    // Picking a repo narrows only this page's filter — the global selection
    // stays untouched, exactly like before the URL wiring.
    expect(getSetSelectedRepo()).not.toHaveBeenCalled();
  });

  it('clearing a picked repo removes the repo_id param', async () => {
    const user = userEvent.setup();
    renderManagementView();

    const input = screen.getByPlaceholderText('filterByRepo');
    await user.click(input);
    await user.type(input, 'fastjson');
    await user.click(await screen.findByRole('option', { name: 'alibaba/fastjson' }));
    expect(mockRouter.searchParams.get('repo_id')).toBe('repo-fj');

    const clearButton = document.querySelector('.MuiAutocomplete-clearIndicator');
    if (!(clearButton instanceof HTMLElement)) throw new Error('autocomplete clear button not rendered');
    await user.click(clearButton);

    expect(mockRouter.searchParams.get('repo_id')).toBeNull();
    expect(rowLabels()).toHaveLength(4);
  });

  it('writes the dock_id param from the dock select and removes it on All', async () => {
    const user = userEvent.setup();
    renderManagementView();

    // Filter order: repo Autocomplete, dock select.
    await user.click(screen.getAllByRole('combobox')[1]);
    await user.click(await screen.findByRole('option', { name: 'Mirror Hub' }));

    expect(mockRouter.searchParams.get('dock_id')).toBe('dock-2');
    expect(rowLabels()).toEqual(['alibaba/fastjson|release']);

    await user.click(screen.getAllByRole('combobox')[1]);
    await user.click(await screen.findByRole('option', { name: 'allDocks' }));

    expect(mockRouter.searchParams.get('dock_id')).toBeNull();
    expect(rowLabels()).toHaveLength(4);
  });

  it('writes the status and type params from the selects and removes them on All', async () => {
    const user = userEvent.setup();
    renderManagementView();

    await user.click(screen.getByRole('button', { name: 'moreFilters' }));
    // Combobox order once the panel is open: repo, dock, status, type.
    await user.click(screen.getAllByRole('combobox')[2]);
    await user.click(await screen.findByRole('option', { name: 'statusFailed' }));
    expect(mockRouter.searchParams.get('status')).toBe('failed');
    expect(rowLabels()).toEqual(['alibaba/fastjson|beta', 'octocat/hello-world|zeta']);

    await user.click(screen.getAllByRole('combobox')[2]);
    await user.click(await screen.findByRole('option', { name: 'allStatuses' }));
    expect(mockRouter.searchParams.get('status')).toBeNull();

    await user.click(screen.getAllByRole('combobox')[3]);
    await user.click(await screen.findByRole('option', { name: 'source' }));
    expect(mockRouter.searchParams.get('type')).toBe('source');
    expect(rowLabels()).toEqual(['alibaba/fastjson|beta', 'octocat/hello-world|alpha', 'octocat/hello-world|zeta']);

    await user.click(screen.getAllByRole('combobox')[3]);
    await user.click(await screen.findByRole('option', { name: 'allTypes' }));
    expect(mockRouter.searchParams.get('type')).toBeNull();
  });

  it('follows a filter change that arrives while the page is open (back/forward)', () => {
    renderManagementView();
    expect(rowLabels()).toHaveLength(4);

    mockRouter.searchParams = new URLSearchParams('status=failed');
    act(() => mockRouter.rerender?.());

    expect(rowLabels()).toEqual(['alibaba/fastjson|beta', 'octocat/hello-world|zeta']);
  });
});
