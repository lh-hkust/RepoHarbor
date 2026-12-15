import { normalizeItemType, type DockListItem, type RepositoryListItem, type SyncItem } from '../domain';

/**
 * Resolves the user-visible names attached to a sync item row: the repository
 * full name (owner/repo) shown in the management table's first column and the
 * dock name shown per row/card.
 */
export interface SyncItemLookup {
  /** Repository full name (owner/repo) for the item's repository, or null when unknown. */
  getRepoFullName: (repoId: string) => string | null;
  /** Name of the dock the item belongs to, or null when unknown. */
  getDockName: (dockId: string) => string | null;
}

/**
 * Builds a sync item lookup from repository and dock collections.
 * Accepts arrays or id-keyed maps (`.values()` of a map also works).
 */
export function createSyncItemLookup(
  repositories: Iterable<RepositoryListItem>,
  docks: Iterable<DockListItem>,
): SyncItemLookup {
  const repoNames = new Map<string, string>();
  for (const repository of repositories) {
    repoNames.set(repository.id, `${repository.owner}/${repository.repo}`);
  }
  const dockNames = new Map<string, string>();
  for (const dock of docks) {
    dockNames.set(dock.id, dock.name);
  }
  return {
    getRepoFullName: (repoId) => repoNames.get(repoId) ?? null,
    getDockName: (dockId) => dockNames.get(dockId) ?? null,
  };
}

/**
 * The branch value the UI displays for a sync item. Source items show their
 * branch; release items render a constant localized placeholder instead of the
 * stored branch key, so searching/sorting must not use that hidden key.
 * Legacy 'repo' item types are normalized to source (see normalizeItemType).
 */
export function getSyncItemBranchDisplayValue(item: SyncItem): string {
  return normalizeItemType(item.item_type) === 'source' ? item.branch : '';
}

/**
 * T2: the DbItemNamer-aligned display name for preview-dialog titles and
 * other attribution surfaces: source items with a branch render as
 * `owner/repo (branch)`, everything else as `owner/repo`, falling back to
 * the branch and finally the item id. The branch is trimmed before it
 * joins the name, so the title matches the backend sync_completed event's
 * item_name (event_bridge DbItemNamer) character for character.
 */
export function formatSyncItemName(item: SyncItem, lookup: SyncItemLookup): string {
  const repo = lookup.getRepoFullName(item.repo_id);
  const branch = getSyncItemBranchDisplayValue(item).trim();
  if (repo && branch) return `${repo} (${branch})`;
  return repo || branch || item.id;
}

/**
 * Case-insensitive search over every field the user can see on a sync item
 * row: repository full name (owner/repo), dock name, branch (display value),
 * source path and item type (normalized to the source/release vocabulary).
 * An empty query matches everything.
 */
export function syncItemMatchesSearch(item: SyncItem, query: string, lookup: SyncItemLookup): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const values: (string | null)[] = [
    lookup.getRepoFullName(item.repo_id),
    lookup.getDockName(item.dock_id),
    getSyncItemBranchDisplayValue(item),
    item.source_path,
    normalizeItemType(item.item_type),
  ];
  return values.some((value) => value !== null && value !== '' && value.toLowerCase().includes(q));
}

export type SyncItemSortBy = 'size' | 'name' | 'branch';
export type SyncItemSortOrder = 'asc' | 'desc';

/**
 * Sort key semantics shared by the sync item table and card views:
 * - 'size'   compares stored size.
 * - 'name'   follows the row's primary display value: the repository full
 *            name, with the displayed branch as tiebreaker.
 * - 'branch' compares the displayed branch value; release items all render
 *            the same placeholder, so they keep their relative order.
 */
export function compareSyncItems(
  a: SyncItem,
  b: SyncItem,
  sortBy: SyncItemSortBy,
  lookup: SyncItemLookup,
): number {
  switch (sortBy) {
    case 'size':
      return a.storage_size - b.storage_size;
    case 'name': {
      const repoCmp = (lookup.getRepoFullName(a.repo_id) ?? '').localeCompare(
        lookup.getRepoFullName(b.repo_id) ?? '',
      );
      if (repoCmp !== 0) return repoCmp;
      return getSyncItemBranchDisplayValue(a).localeCompare(getSyncItemBranchDisplayValue(b));
    }
    case 'branch':
      return getSyncItemBranchDisplayValue(a).localeCompare(getSyncItemBranchDisplayValue(b));
  }
}

/** Returns a new sorted array; the input array is not mutated. */
export function sortSyncItems(
  items: SyncItem[],
  sortBy: SyncItemSortBy,
  order: SyncItemSortOrder,
  lookup: SyncItemLookup,
): SyncItem[] {
  return [...items].sort((a, b) => {
    const cmp = compareSyncItems(a, b, sortBy, lookup);
    return order === 'asc' ? cmp : -cmp;
  });
}
