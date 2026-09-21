import type { Dock } from '../domain';

export interface PathOverlap {
  dockId: string;
  dockName: string;
  dockPath: string;
  namingStrategy: string;
  relation: 'parent' | 'child' | 'same_path';
}

function normalizePath(path: string): string {
  return path.toLowerCase().replace(/\\/g, '/').replace(/\/+$/, '');
}

function isPathParent(parent: string, child: string): boolean {
  const p = normalizePath(parent);
  const c = normalizePath(child);
  if (p === c) return false;
  return c.startsWith(p + '/');
}

export function detectPathOverlaps(docks: Dock[]): Map<string, PathOverlap[]> {
  const result = new Map<string, PathOverlap[]>();
  for (const dock of docks) {
    const overlaps: PathOverlap[] = [];
    for (const other of docks) {
      if (dock.id === other.id) continue;
      if (normalizePath(dock.root_path) === normalizePath(other.root_path)) {
        overlaps.push({
          dockId: other.id,
          dockName: other.name,
          dockPath: other.root_path,
          namingStrategy: other.naming_strategy,
          relation: 'same_path',
        });
      } else if (isPathParent(dock.root_path, other.root_path)) {
        overlaps.push({
          dockId: other.id,
          dockName: other.name,
          dockPath: other.root_path,
          namingStrategy: other.naming_strategy,
          relation: 'child',
        });
      } else if (isPathParent(other.root_path, dock.root_path)) {
        overlaps.push({
          dockId: other.id,
          dockName: other.name,
          dockPath: other.root_path,
          namingStrategy: other.naming_strategy,
          relation: 'parent',
        });
      }
    }
    if (overlaps.length > 0) {
      result.set(dock.id, overlaps);
    }
  }
  return result;
}
