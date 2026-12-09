import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  // octocat/hello-world, Default dock
  makeItem({ id: 'item-s1', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'zeta', storage_size: 100 }),
  makeItem({ id: 'item-s2', repo_id: 'repo-hw', dock_id: 'dock-1', item_type: 'source', branch: 'alpha', storage_size: 200 }),
  // alibaba/fastjson, Mirror Hub dock (release keeps a hidden branch key)
  makeItem({ id: 'item-r1', repo_id: 'repo-fj', dock_id: 'dock-2', item_type: 'release', branch: 'main', storage_size: 50 }),
  makeItem({ id: 'item-f1', repo_id: 'repo-fj', dock_id: 'dock-1', item_type: 'source', branch: 'beta', storage_size: 300 }),
];

function renderListView() {
  return renderWithProviders(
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
    />,
    { config: { repositories: mockRepos } },
  );
}

function cardLabels(): string[] {
  return screen.getAllByTestId('sync-item-card').map(el => el.textContent ?? '');
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('SyncItemListView search semantics', () => {
  it('matches items by repository name', async () => {
    const user = userEvent.setup();
    renderListView();

    expect(screen.getAllByTestId('sync-item-card')).toHaveLength(4);
    await user.type(screen.getByPlaceholderText('searchItems'), 'hello-world');
    // Search preserves the current (size desc) ordering: alpha (200) before zeta (100).
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('matches items by repository owner (case-insensitive)', async () => {
    const user = userEvent.setup();
    renderListView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'OCTO');
    expect(cardLabels()).toEqual(['alpha', 'zeta']);
  });

  it('matches items by dock name', async () => {
    const user = userEvent.setup();
    renderListView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'Mirror Hub');
    expect(cardLabels()).toEqual(['release-item']);
  });

  it('does not match a release item by its hidden branch key', async () => {
    const user = userEvent.setup();
    renderListView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'main');
    expect(screen.queryAllByTestId('sync-item-card')).toHaveLength(0);
  });

  it('still matches by branch and source_path', async () => {
    const user = userEvent.setup();
    renderListView();

    await user.type(screen.getByPlaceholderText('searchItems'), 'zeta');
    expect(cardLabels()).toEqual(['zeta']);

    await user.clear(screen.getByPlaceholderText('searchItems'));
    await user.type(screen.getByPlaceholderText('searchItems'), 'packages/core');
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
