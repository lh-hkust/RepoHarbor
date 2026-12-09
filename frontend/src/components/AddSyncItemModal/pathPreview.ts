import type { DockListItem, RepositoryListItem } from '../../domain';

/**
 * Frontend mirror of the backend `resolve_dest_path` logic
 * (crates/core/src/paths.rs) used to preview the primary storage path of a
 * sync item. The preview is read-only; the backend remains authoritative.
 */
export function resolvePrimaryPath(opts: {
  dock: DockListItem | null | undefined;
  repo: RepositoryListItem | null | undefined;
  itemType: 'source' | 'release';
  branch: string;
  localPathOverride: string;
}): string | null {
  const { dock, repo, itemType, branch, localPathOverride } = opts;
  if (localPathOverride.trim()) return localPathOverride.trim();
  if (!dock || !repo) return null;

  const typeName = itemType === 'release' ? 'releases' : 'source';
  const host = repo.url.replace(/^https?:\/\//, '').split('/')[0] || 'unknown';
  const strategy = dock.naming_strategy || '{type}';
  const subPath = strategy
    .replace(/\{owner\}/g, repo.owner)
    .replace(/\{repo\}/g, repo.repo)
    .replace(/\{branch\}/g, branch)
    .replace(/\{type\}/g, typeName)
    .replace(/\{host\}/g, host);
  const cleaned = subPath
    .split('/')
    .filter((s) => s !== '' && !s.includes('{') && !s.includes('}'));
  let path =
    cleaned.length > 0
      ? `${dock.root_path.replace(/\\/g, '/').replace(/\/+$/, '')}/${cleaned.join('/')}`
      : dock.root_path;
  if (!strategy.includes('{type}') && itemType === 'release') {
    const last = path.split('/').filter(Boolean).pop();
    if (last) {
      path = path.slice(0, path.length - last.length) + `${last}-releases`;
    }
  }
  return path;
}
