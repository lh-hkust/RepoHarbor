import { describe, it, expect } from 'vitest';
import {
  compareSyncItems,
  createSyncItemLookup,
  formatSyncItemName,
  getSyncItemBranchDisplayValue,
  sortSyncItems,
  syncItemMatchesSearch,
} from '../utils/syncItemFilter';
import type { DockListItem, RepositoryListItem, SyncItem } from '../domain';

const repositories: RepositoryListItem[] = [
  {
    id: 'repo-z', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
    owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 1024, sync_item_count: 2, dock_names: ['Default'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
  {
    id: 'repo-a', url: 'https://github.com/alibaba/fastjson', protocol: 'https', platform: 'github',
    owner: 'alibaba', repo: 'fastjson', repo_created_at: null, repo_updated_at: null, created_at: '',
    total_size: 2048, sync_item_count: 1, dock_names: ['Mirror Hub'],
    aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
  },
];

const docks: DockListItem[] = [
  { id: 'dock-1', name: 'Default', root_path: '/d/default', naming_strategy: '{owner}/{repo}/{branch}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
  { id: 'dock-2', name: 'Mirror Hub', root_path: '/d/mirror', naming_strategy: '{owner}/{repo}/{branch}', default_proxy: null, default_sync_frequency: null, scheduler_enabled: false, created_at: '', total_size: 0 },
];

const lookup = createSyncItemLookup(repositories, docks);

function makeItem(partial: Partial<SyncItem> & Pick<SyncItem, 'id' | 'repo_id' | 'dock_id' | 'item_type' | 'branch'>): SyncItem {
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
    storage_size: 0,
    paused: false,
    priority: 0,
    created_at: '',
    updated_at: '',
    last_commit_date: null,
    latest_release_date: null,
    ...partial,
  };
}

const sourceItem = makeItem({
  id: 'item-1', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source',
  branch: 'feature/search', source_path: 'packages/core', storage_size: 100,
});

const releaseItem = makeItem({
  id: 'item-2', repo_id: 'repo-a', dock_id: 'dock-2', item_type: 'release',
  branch: 'main', storage_size: 50,
});

// Legacy row shape from databases that have not run the m20261209 migration:
// the backend still returns 'repo', which the frontend normalizes to source.
const legacyRepoItem = makeItem({
  id: 'item-6', repo_id: 'repo-z', dock_id: 'dock-1',
  item_type: 'repo' as unknown as SyncItem['item_type'],
  branch: 'legacy-branch', storage_size: 20,
});

describe('createSyncItemLookup', () => {
  it('resolves repository full names and dock names by id', () => {
    expect(lookup.getRepoFullName('repo-z')).toBe('octocat/hello-world');
    expect(lookup.getRepoFullName('repo-a')).toBe('alibaba/fastjson');
    expect(lookup.getDockName('dock-1')).toBe('Default');
    expect(lookup.getDockName('dock-2')).toBe('Mirror Hub');
  });

  it('returns null for unknown ids', () => {
    expect(lookup.getRepoFullName('missing')).toBeNull();
    expect(lookup.getDockName('missing')).toBeNull();
  });

  it('accepts id-keyed maps as input', () => {
    const repoMap = new Map(repositories.map(r => [r.id, r]));
    const dockMap = new Map(docks.map(d => [d.id, d]));
    const mapLookup = createSyncItemLookup(repoMap.values(), dockMap.values());
    expect(mapLookup.getRepoFullName('repo-z')).toBe('octocat/hello-world');
    expect(mapLookup.getDockName('dock-2')).toBe('Mirror Hub');
  });
});

describe('getSyncItemBranchDisplayValue', () => {
  it('returns the branch for source items', () => {
    expect(getSyncItemBranchDisplayValue(sourceItem)).toBe('feature/search');
  });

  it('returns an empty value for release items (branch key is hidden behind a placeholder)', () => {
    expect(getSyncItemBranchDisplayValue(releaseItem)).toBe('');
  });

  it('treats legacy repo item types as source for the branch display value', () => {
    expect(getSyncItemBranchDisplayValue(legacyRepoItem)).toBe('legacy-branch');
  });
});

describe('formatSyncItemName', () => {
  it('renders owner/repo (branch) for a source item with a branch', () => {
    const item = makeItem({
      id: 'item-10', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source', branch: 'main',
    });
    expect(formatSyncItemName(item, lookup)).toBe('octocat/hello-world (main)');
  });

  it('renders owner/repo for a release item (branch display value is empty)', () => {
    const item = makeItem({
      id: 'item-11', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'release', branch: 'main',
    });
    expect(formatSyncItemName(item, lookup)).toBe('octocat/hello-world');
  });

  it('falls back to the branch when the repository is unknown', () => {
    const item = makeItem({
      id: 'item-12', repo_id: 'missing', dock_id: 'dock-1', item_type: 'source', branch: 'dev',
    });
    expect(formatSyncItemName(item, lookup)).toBe('dev');
  });

  it('falls back to the item id when neither the repository nor the branch display value resolves', () => {
    const item = makeItem({
      id: 'item-13', repo_id: 'missing', dock_id: 'dock-1', item_type: 'release', branch: 'main',
    });
    expect(formatSyncItemName(item, lookup)).toBe('item-13');
  });

  it('trims a padded branch before formatting (DbItemNamer alignment)', () => {
    const item = makeItem({
      id: 'item-14', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source', branch: ' main ',
    });
    expect(formatSyncItemName(item, lookup)).toBe('octocat/hello-world (main)');
  });
});

describe('syncItemMatchesSearch', () => {
  it('matches by repository full name', () => {
    expect(syncItemMatchesSearch(sourceItem, 'octocat/hello-world', lookup)).toBe(true);
  });

  it('matches by repository owner (case-insensitive)', () => {
    expect(syncItemMatchesSearch(sourceItem, 'OCTO', lookup)).toBe(true);
  });

  it('matches by repository name', () => {
    expect(syncItemMatchesSearch(sourceItem, 'hello-world', lookup)).toBe(true);
    expect(syncItemMatchesSearch(releaseItem, 'fastjson', lookup)).toBe(true);
  });

  it('matches by dock name (case-insensitive)', () => {
    expect(syncItemMatchesSearch(sourceItem, 'default', lookup)).toBe(true);
    expect(syncItemMatchesSearch(releaseItem, 'Mirror Hub', lookup)).toBe(true);
    expect(syncItemMatchesSearch(sourceItem, 'mirror hub', lookup)).toBe(false);
  });

  it('matches by branch and source_path and item_type', () => {
    expect(syncItemMatchesSearch(sourceItem, 'feature/search', lookup)).toBe(true);
    expect(syncItemMatchesSearch(sourceItem, 'packages/core', lookup)).toBe(true);
    expect(syncItemMatchesSearch(sourceItem, 'source', lookup)).toBe(true);
    expect(syncItemMatchesSearch(releaseItem, 'release', lookup)).toBe(true);
  });

  it('does not match a release item by its hidden branch key', () => {
    // Release items display a placeholder instead of the stored branch value.
    expect(syncItemMatchesSearch(releaseItem, 'main', lookup)).toBe(false);
  });

  it('matches a legacy repo item when searching for source (normalized vocabulary)', () => {
    expect(syncItemMatchesSearch(legacyRepoItem, 'source', lookup)).toBe(true);
    expect(syncItemMatchesSearch(legacyRepoItem, 'legacy-branch', lookup)).toBe(true);
    // The raw legacy value is not user-visible, so it must not be searchable.
    expect(syncItemMatchesSearch(legacyRepoItem, 'repo', lookup)).toBe(false);
  });

  it('matches everything for an empty or whitespace query', () => {
    expect(syncItemMatchesSearch(sourceItem, '', lookup)).toBe(true);
    expect(syncItemMatchesSearch(sourceItem, '   ', lookup)).toBe(true);
  });

  it('does not match unrelated queries', () => {
    expect(syncItemMatchesSearch(sourceItem, 'no-such-thing', lookup)).toBe(false);
  });
});

describe('compareSyncItems / sortSyncItems', () => {
  const sameRepoSourceB = makeItem({
    id: 'item-3', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source',
    branch: 'dev', storage_size: 10,
  });

  it('name sort follows the displayed repository name, not branch', () => {
    // repo-a (alibaba/fastjson) sorts before repo-z (octocat/hello-world).
    expect(compareSyncItems(releaseItem, sourceItem, 'name', lookup)).toBeLessThan(0);
    expect(compareSyncItems(sourceItem, releaseItem, 'name', lookup)).toBeGreaterThan(0);
  });

  it('name sort tiebreaks by displayed branch within the same repository', () => {
    expect(compareSyncItems(sameRepoSourceB, sourceItem, 'name', lookup)).toBeLessThan(0);
    expect(compareSyncItems(sourceItem, sameRepoSourceB, 'name', lookup)).toBeGreaterThan(0);
  });

  it('name sort ties for same repo and same branch display value', () => {
    const clone = makeItem({ ...sourceItem, id: 'item-4' });
    expect(compareSyncItems(sourceItem, clone, 'name', lookup)).toBe(0);
  });

  it('branch sort compares displayed branch values', () => {
    expect(compareSyncItems(sameRepoSourceB, sourceItem, 'branch', lookup)).toBeLessThan(0);
  });

  it('branch sort ties release items (placeholder) instead of their hidden branch keys', () => {
    const releaseItemSameRepo = makeItem({
      id: 'item-5', repo_id: 'repo-a', dock_id: 'dock-2', item_type: 'release',
      branch: 'v1.x', storage_size: 5,
    });
    // Both release items display the same placeholder, so they tie.
    expect(compareSyncItems(releaseItem, releaseItemSameRepo, 'branch', lookup)).toBe(0);
  });

  it('size sort compares storage sizes', () => {
    expect(compareSyncItems(releaseItem, sourceItem, 'size', lookup)).toBeLessThan(0);
  });

  it('sortSyncItems returns a sorted copy without mutating the input', () => {
    const input = [sourceItem, releaseItem, sameRepoSourceB];
    const asc = sortSyncItems(input, 'name', 'asc', lookup);
    expect(asc.map(i => i.id)).toEqual(['item-2', 'item-3', 'item-1']);
    const desc = sortSyncItems(input, 'name', 'desc', lookup);
    expect(desc.map(i => i.id)).toEqual(['item-1', 'item-3', 'item-2']);
    expect(input.map(i => i.id)).toEqual(['item-1', 'item-2', 'item-3']);
  });

  describe('last_synced_at / created_at sort', () => {
    const early = makeItem({
      id: 'ts-1', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source',
      branch: 'a', storage_size: 1,
      last_synced_at: '2026-01-01T00:00:00Z',
      created_at: '2026-01-01T00:00:00Z',
    });
    const late = makeItem({
      id: 'ts-2', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source',
      branch: 'b', storage_size: 1,
      last_synced_at: '2026-06-01T00:00:00Z',
      created_at: '2026-06-01T00:00:00Z',
    });
    const never = makeItem({
      id: 'ts-3', repo_id: 'repo-z', dock_id: 'dock-1', item_type: 'source',
      branch: 'c', storage_size: 1,
      last_synced_at: null,
      created_at: '',
    });

    it('last_synced_at asc: earlier first, nulls last', () => {
      const out = sortSyncItems([never, late, early], 'last_synced_at', 'asc', lookup);
      expect(out.map(i => i.id)).toEqual(['ts-1', 'ts-2', 'ts-3']);
    });

    it('last_synced_at desc: later first, nulls still last', () => {
      const out = sortSyncItems([never, early, late], 'last_synced_at', 'desc', lookup);
      expect(out.map(i => i.id)).toEqual(['ts-2', 'ts-1', 'ts-3']);
    });

    it('created_at asc: earlier first, nulls last', () => {
      const out = sortSyncItems([never, late, early], 'created_at', 'asc', lookup);
      expect(out.map(i => i.id)).toEqual(['ts-1', 'ts-2', 'ts-3']);
    });

    it('created_at desc: later first, nulls still last', () => {
      const out = sortSyncItems([never, early, late], 'created_at', 'desc', lookup);
      expect(out.map(i => i.id)).toEqual(['ts-2', 'ts-1', 'ts-3']);
    });

    it('compareSyncItems last_synced_at: null sorts after a date', () => {
      expect(compareSyncItems(early, never, 'last_synced_at', lookup)).toBeLessThan(0);
      expect(compareSyncItems(never, early, 'last_synced_at', lookup)).toBeGreaterThan(0);
    });
  });
});
