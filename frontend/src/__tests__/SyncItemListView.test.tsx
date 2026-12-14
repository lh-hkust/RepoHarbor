import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, act, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import type { RefObject } from 'react';
import { renderWithProviders } from '../test-utils';
import type { DockListItem, RepositoryListItem, SyncItem } from '../domain';
import { SyncItemListView } from '../components/SyncItemListView';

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
  },
}));

// The row internals are out of scope; render the item's visible name instead.
vi.mock('../components/SyncItemRow', () => ({
  SyncItemRow: ({ item }: { item: { item_type: string; branch: string } }) => (
    <div data-testid="sync-item-card">
      {item.item_type === 'source' ? item.branch : `release-item`}
    </div>
  ),
}));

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
  // octocat/hello-world, Default dock (failed items feed the status filter)
  makeItem({ id: 'item-s1', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'zeta', storage_size: 100, last_status: 'failed' }),
  makeItem({ id: 'item-s2', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'alpha', storage_size: 200, last_status: 'success' }),
  // alibaba/fastjson, Mirror Hub dock (release keeps a hidden branch key)
  makeItem({ id: 'item-r1', repo_id: 'repo-fj', dock_id: 'dock-2', item_type: 'release', branch: 'main', storage_size: 50, last_status: 'success' }),
  makeItem({ id: 'item-f1', repo_id: 'repo-fj', dock_id: 'dock-1', item_type: 'source', branch: 'beta', storage_size: 300, last_status: 'failed' }),
];

function renderListView(initialUrl = '/repositories', props: { filter?: string | null } = {}) {
  // H22: the filters live in the URL, so the view renders inside a real
  // MemoryRouter; a location probe exposes the current search string and
  // back/forward triggers for history-semantics assertions.
  let search = '';
  let goBack = () => {};
  let navigateTo: (url: string) => void = () => {};
  const LocationProbe = () => {
    const location = useLocation();
    const navigate = useNavigate();
    search = location.search;
    goBack = () => navigate(-1);
    navigateTo = (url: string) => navigate(url);
    return null;
  };
  return {
    ...renderWithProviders(
      <MemoryRouter initialEntries={[initialUrl]}>
        <LocationProbe />
        <SyncItemListView
          syncItems={items}
          selectedSyncItem={null}
          taskProgress={new Map()}
          onSync={vi.fn()}
          onCancel={vi.fn()}
          onTogglePause={vi.fn()}
          onEdit={vi.fn()}
          onDelete={vi.fn()}
          onSelect={vi.fn()}
          onToast={vi.fn()}
          showMoveMenu={null}
          targetDockId=""
          setTargetDockId={vi.fn()}
          moveMode="item-only"
          setMoveMode={vi.fn()}
          onToggleMoveMenu={vi.fn()}
          onMoveItem={vi.fn()}
          moveMenuRef={{ current: null } as RefObject<HTMLDivElement | null>}
          docks={mockDocks}
          filter={props.filter}
        />
      </MemoryRouter>,
      { config: { repositories: mockRepos } },
    ),
    getSearch: () => search,
    goBack: () => goBack(),
    navigateTo: (url: string) => navigateTo(url),
  };
}

function cardLabels(): string[] {
  return screen.getAllByTestId('sync-item-card').map(el => el.textContent ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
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

describe('SyncItemListView search semantics', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('matches items by repository name', async () => {
    renderListView();

    expect(screen.getAllByTestId('sync-item-card')).toHaveLength(4);
    await typeIntoSearchBox('hello-world');
    await settleSearchDebounce();
    // Search preserves the current (size desc) ordering: alpha (200) before zeta (100).
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('completes async userEvent typing under fake timers', async () => {
    const user = userEvent.setup({
      advanceTimers: (delay: number) => vi.advanceTimersByTime(delay),
    });
    renderListView();

    // The async userEvent path previously hung inside RTL's asyncWrapper:
    // its setTimeout(0) microtask drain is released only through the jest
    // global that src/test-setup.ts now shims (the advanceTimers option
    // covers userEvent's own inter-key waits). Completing this await is the
    // direct proof — without the shim the call hangs and the test times out.
    await user.type(screen.getByPlaceholderText('searchItems'), 'hello');

    expect(screen.getByPlaceholderText('searchItems')).toHaveValue('hello');
    await settleSearchDebounce();
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('matches items by repository owner (case-insensitive)', async () => {
    renderListView();

    await typeIntoSearchBox('OCTO');
    await settleSearchDebounce();
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('matches items by dock name', async () => {
    renderListView();

    await typeIntoSearchBox('Mirror Hub');
    await settleSearchDebounce();
    expect(cardLabels()).toEqual(['release-item']);
  });

  it('does not match a release item by its hidden branch key', async () => {
    renderListView();

    await typeIntoSearchBox('main');
    await settleSearchDebounce();
    expect(screen.queryAllByTestId('sync-item-card')).toHaveLength(0);
  });

  it('still matches by branch and source_path', async () => {
    renderListView();

    await typeIntoSearchBox('zeta');
    await settleSearchDebounce();
    expect(cardLabels()).toEqual(['zeta']);

    // Clearing takes effect immediately (no debounce window on empty);
    // the next query settles again before the list re-filters.
    clearSearchBox();
    await typeIntoSearchBox('packages/core');
    await settleSearchDebounce();
    expect(screen.queryAllByTestId('sync-item-card')).toHaveLength(0);
  });
});

describe('SyncItemListView sort semantics', () => {
  it('sorts by size descending by default', () => {
    renderListView();
    // storage sizes: item-f1 300, item-s2 200, item-s1 100, item-r1 50
    expect(cardLabels()).toEqual(['beta', 'alpha', 'zeta', 'release-item']);
  });

  it('name sort follows the repository full name, then the displayed branch', async () => {
    const user = userEvent.setup();
    renderListView();

    await user.click(screen.getByRole('button', { name: 'filters' }));
    // The toggle button shows the current sort state; clicking it switches to name sort.
    await user.click(screen.getByRole('button', { name: 'sortBySize' }));

    // Name sort (desc by default order): repo-z octocat before repo-a alibaba,
    // tiebroken by displayed branch within the same repo; release contributes
    // no branch display value.
    expect(cardLabels()).toEqual(['zeta', 'alpha', 'beta', 'release-item']);
  });
});

describe('SyncItemListView URL filter sync (H22)', () => {
  it('holds the q param during typing and lands one write when the debounce elapses', async () => {
    vi.useFakeTimers();
    const { getSearch, goBack } = renderListView();

    // Typing echoes in the input but leaves the URL (and the list filter)
    // untouched until the debounce window closes.
    const searchBox = await typeIntoSearchBox('hello');
    expect(getSearch()).not.toContain('q=');
    expect(searchBox).toHaveValue('hello');
    expect(cardLabels()).toHaveLength(4);

    await settleSearchDebounce();
    expect(getSearch()).toContain('q=hello');
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
    // The whole typed word collapsed into one replace navigation: no
    // per-keystroke history entries exist, so back cannot step into an
    // intermediate query — the single replaced entry stays current.
    act(() => goBack());
    expect(getSearch()).toContain('q=hello');
  });

  it('writes q only after the full 300ms debounce has elapsed', async () => {
    vi.useFakeTimers();
    const { getSearch } = renderListView();

    // A single change pins the write to one exact clock tick, so the window
    // boundary is precise: one millisecond short keeps the URL untouched.
    await typeIntoSearchBox('h');
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS - 1); });
    expect(getSearch()).not.toContain('q=');

    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(getSearch()).toContain('q=h');
  });

  it('removes the q param when the search is cleared', async () => {
    vi.useFakeTimers();
    const { getSearch } = renderListView();

    await typeIntoSearchBox('hello');
    await settleSearchDebounce();
    expect(getSearch()).toContain('q=hello');

    // Clearing is a terminal state: the param leaves at once instead of
    // waiting out the debounce window.
    clearSearchBox();
    expect(getSearch()).not.toContain('q=');
    expect(cardLabels()).toHaveLength(4);
  });

  it('clearing inside the debounce window flushes at once and drops the pending write', async () => {
    vi.useFakeTimers();
    const { getSearch } = renderListView();

    // The typed query never reached the URL; the clear must not let the
    // pending write land afterwards either.
    await typeIntoSearchBox('hello');
    const searchBox = clearSearchBox();
    expect(getSearch()).not.toContain('q=');
    expect(searchBox).toHaveValue('');

    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 2); });
    expect(getSearch()).not.toContain('q=');
  });

  it('drops the pending search write when the view unmounts', async () => {
    vi.useFakeTimers();
    const { getSearch, unmount } = renderListView();

    await typeIntoSearchBox('hello');
    unmount();

    // The debounce timer died with the view: the URL keeps its pre-typing
    // state and the pending query never lands.
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 2); });
    expect(getSearch()).not.toContain('q=');
  });

  it('drops the pending search write when the q param changes externally', async () => {
    vi.useFakeTimers();
    const { getSearch, navigateTo } = renderListView();

    // A typed query leaves its 300ms write pending.
    const searchBox = await typeIntoSearchBox('hello');
    expect(getSearch()).not.toContain('q=');

    // An external navigation (back/forward, deep link) changes q before the
    // debounce window closes.
    act(() => navigateTo('/repositories?q=deep'));

    // The URL value wins: the input re-syncs to it immediately and the
    // queued keystrokes are cancelled.
    expect(searchBox).toHaveValue('deep');

    // Twice the debounce window later the stale word never landed: the URL
    // keeps the externally set value and the box still echoes it.
    await act(async () => { await vi.advanceTimersByTimeAsync(SEARCH_DEBOUNCE_MS * 2); });
    expect(getSearch()).toContain('q=deep');
    expect(getSearch()).not.toContain('q=hello');
    expect(searchBox).toHaveValue('deep');
  });

  it('pre-filters the list from the q param on entry', () => {
    renderListView('/repositories?q=hello-world');

    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('pre-filters the list from the status param on entry', () => {
    renderListView('/repositories?status=failed');

    // Failed items are beta (300) and zeta (100); size desc keeps the order.
    expect(cardLabels()).toEqual(['beta', 'zeta']);
  });

  it('pre-filters the list from the type param on entry', () => {
    renderListView('/repositories?type=release');

    expect(cardLabels()).toEqual(['release-item']);
  });

  it('combines a URL filter with the failed-only deep link prop', () => {
    // The parent passes filter=failed (repository drawer deep link); the URL
    // narrows further by search. Only hello-world items are failed: zeta.
    renderListView('/repositories?q=octocat', { filter: 'failed' });

    expect(cardLabels()).toEqual(['zeta']);
  });

  it('writes the status param from the select and removes it on All', async () => {
    const user = userEvent.setup();
    const { getSearch } = renderListView();

    await user.click(screen.getByRole('button', { name: 'filters' }));
    // Filter order inside the panel: status select, then type select.
    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'statusFailed' }));

    expect(getSearch()).toContain('status=failed');
    expect(cardLabels()).toEqual(['beta', 'zeta']);

    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'allStatuses' }));

    expect(getSearch()).not.toContain('status=');
    expect(cardLabels()).toEqual(['beta', 'alpha', 'zeta', 'release-item']);
  });

  it('writes the type param from the select and removes it on All', async () => {
    const user = userEvent.setup();
    const { getSearch } = renderListView();

    await user.click(screen.getByRole('button', { name: 'filters' }));
    await user.click(screen.getAllByRole('combobox')[1]);
    await user.click(await screen.findByRole('option', { name: 'source' }));

    expect(getSearch()).toContain('type=source');
    expect(cardLabels()).toEqual(['beta', 'alpha', 'zeta']);

    await user.click(screen.getAllByRole('combobox')[1]);
    await user.click(await screen.findByRole('option', { name: 'allTypes' }));

    expect(getSearch()).not.toContain('type=');
    expect(cardLabels()).toEqual(['beta', 'alpha', 'zeta', 'release-item']);
  });
});
