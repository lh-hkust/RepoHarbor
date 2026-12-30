import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { Collection } from '../domain';
import { logger } from '../utils/logger';
import { toastError, type TranslateFn } from '../utils/errorMapping';
import type { TranslationKey } from '../i18n';
import { COLLECTIONS_CHANGED_EVENT } from './useCollectionMembership';

/** Toast payload shape shared with the repository page's onToast callback. */
export interface CollectionToast {
  message: string;
  type: 'success' | 'error' | 'warning' | 'info';
}

/**
 * One node of the fleet tree: a collection plus its ordered children
 * (design §5.1). The tree is derived, never stored — every mutation
 * recomputes it from the flat list the API owns.
 */
export interface CollectionTreeNode {
  collection: Collection;
  children: CollectionTreeNode[];
}

/** The server's sibling order: position first, id as the stable tiebreak. */
function bySiblingOrder(a: Collection, b: Collection): number {
  return a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * Builds the fleet forest from the flat API list. Children are ordered by
 * (position, id) — the dense order the server renumbers on every mutation.
 * A node whose `parent_id` names a collection missing from the list is
 * rendered at the root rather than silently disappearing (defensive only;
 * the server's tree has no orphans).
 */
export function buildCollectionTree(collections: Collection[]): CollectionTreeNode[] {
  const byParent = new Map<string | null, Collection[]>();
  for (const collection of collections) {
    const key = collection.parent_id !== null && collections.some(c => c.id === collection.parent_id)
      ? collection.parent_id
      : null;
    const bucket = byParent.get(key);
    if (bucket) bucket.push(collection);
    else byParent.set(key, [collection]);
  }
  const build = (parentId: string | null): CollectionTreeNode[] =>
    (byParent.get(parentId) ?? [])
      .slice()
      .sort(bySiblingOrder)
      .map(collection => ({ collection, children: build(collection.id) }));
  return build(null);
}

/**
 * True when `nodeId` is `ancestorId` itself or lives anywhere in its
 * subtree. The drag pre-check of the tree (design §5.1): a fleet dropped
 * onto itself or one of its descendants would create a cycle, so the panel
 * refuses it before any request — the backend's 400 `collection_cycle`
 * stays the fallback (R3 wiring).
 */
export function isSelfOrDescendant(
  collections: Collection[],
  ancestorId: string,
  nodeId: string,
): boolean {
  const byId = new Map(collections.map(c => [c.id, c]));
  let current = byId.get(nodeId);
  while (current) {
    if (current.id === ancestorId) return true;
    current = current.parent_id !== null ? byId.get(current.parent_id) : undefined;
  }
  return false;
}

/** What dropping `draggedId` onto `targetId` means in the tree (design §5.1). */
export type CollectionDropPlan =
  /** Same-level drop: a reorder. `position` is the slot among the siblings without the dragged node. */
  | { kind: 'sort'; parentId: string | null; position: number }
  /** Cross-level drop: a re-parent under the target, appended after its current children. */
  | { kind: 'nest'; parentId: string; position: number }
  /** The target is the dragged node itself or one of its descendants: refuse locally. */
  | { kind: 'cycle' };

/**
 * Decides what a node-on-node drop means, without touching the API: a drop
 * within the same level sorts (the dragged node takes the target's slot,
 * landing before it), a drop across levels nests the dragged node under
 * the target, and a drop onto the node's own subtree is refused up front
 * (`kind: 'cycle'`) so the server's 400 `collection_cycle` stays the
 * fallback. Unknown ids or a node onto itself return null (no-op).
 */
export function planCollectionDrop(
  collections: Collection[],
  draggedId: string,
  targetId: string,
): CollectionDropPlan | null {
  if (draggedId === targetId) return null;
  const dragged = collections.find(c => c.id === draggedId);
  const target = collections.find(c => c.id === targetId);
  if (!dragged || !target) return null;
  if (isSelfOrDescendant(collections, draggedId, targetId)) return { kind: 'cycle' };
  if (dragged.parent_id === target.parent_id) {
    const siblings = collections
      .filter(c => c.parent_id === target.parent_id && c.id !== draggedId)
      .sort(bySiblingOrder);
    const slot = siblings.findIndex(c => c.id === targetId);
    if (slot < 0) return null;
    return { kind: 'sort', parentId: dragged.parent_id, position: slot };
  }
  const position = collections.filter(c => c.parent_id === targetId).length;
  return { kind: 'nest', parentId: targetId, position };
}

/**
 * Locally applies a move (reparent and/or reorder) to the flat list:
 * the node leaves its siblings, the target siblings are renumbered with the
 * node inserted at `slot`, and positions stay dense. `position: undefined`
 * appends to the end of the target parent's children.
 */
function applyLocalMove(
  list: Collection[],
  id: string,
  parentId: string | null,
  position: number | undefined,
): Collection[] {
  const node = list.find(c => c.id === id);
  if (!node) return list;
  const rest = list.filter(c => c.id !== id);
  const siblingCount = rest.filter(c => c.parent_id === parentId).length;
  const slot = position === undefined
    ? siblingCount
    : Math.max(0, Math.min(position, siblingCount));
  const moved: Collection = { ...node, parent_id: parentId, position: slot };
  const next: Collection[] = [];
  let index = 0;
  for (const c of rest) {
    if (c.parent_id === parentId) {
      if (index === slot) {
        next.push(moved);
        index++;
      }
      next.push({ ...c, position: index });
      index++;
    } else {
      next.push(c);
    }
  }
  if (index === slot) next.push(moved);
  return next;
}

/**
 * Locally applies a delete (INV-RC-2): the node disappears, its children
 * move up one level and are appended after the parent's current children
 * (the server's (position, id) append, R4). Repositories and files are
 * untouched — a fleet delete is pure metadata.
 */
function applyLocalDelete(list: Collection[], id: string): Collection[] {
  const node = list.find(c => c.id === id);
  if (!node) return list;
  const rest = list.filter(c => c.id !== id);
  const childIds = new Set(rest.filter(c => c.parent_id === id).map(c => c.id));
  const parentChildren = rest.filter(c => c.parent_id === node.parent_id && !childIds.has(c.id));
  const appendAt = parentChildren.reduce((max, c) => Math.max(max, c.position), -1) + 1;
  let promoted = 0;
  return rest.map(c => {
    if (!childIds.has(c.id)) return c;
    const position = appendAt + promoted;
    promoted++;
    return { ...c, parent_id: node.parent_id, position };
  });
}

export interface UseCollectionsOptions {
  t: TranslateFn;
  /** The host's toast sink; the hook reports every mutation failure. */
  onToast: (toast: CollectionToast) => void;
}

export interface UseCollectionsResult {
  /** The flat list in API order; empty until the first read settled. */
  collections: Collection[];
  /** True from the first render until the first read settled, and while an explicit reload runs. */
  loading: boolean;
  /** The failure of the last list read, as an error to render with a retry. */
  loadFailure: { error: unknown } | null;
  /** Reads the list again; the panel's retry button calls this. */
  reload: () => Promise<void>;
  /** Creates a fleet (root, or a child of `parent_id`); toasts on failure. */
  createCollection: (input: { name: string; parent_id?: string }) => Promise<boolean>;
  /** Renames a fleet optimistically; rolls back and toasts on failure. */
  renameCollection: (id: string, name: string) => Promise<boolean>;
  /**
   * Moves a fleet: re-parents it (`parent_id`, `null` = root) and/or sets
   * its slot among the target siblings (`position`, `undefined` = append).
   * Applies optimistically, rolls back and toasts on failure.
   */
  moveCollection: (id: string, parent_id: string | null, position?: number) => Promise<boolean>;
  /** Deletes a fleet optimistically (children move up); rolls back and toasts on failure. */
  deleteCollection: (id: string) => Promise<boolean>;
}

/**
 * Loads and mutates the fleet tree of the repositories page (design §5.1).
 *
 * The list owns the truth: every read replaces it wholesale, and every
 * mutation applies optimistically to it (the tree updates at once, C3-A3),
 * then reloads silently on success so the server's dense sibling positions
 * stay authoritative, and rolls the snapshot back on failure. A failed
 * silent reload is logged and keeps the current list — a fleet read must
 * never blank the tree over a transient error.
 */
export function useCollections({ t, onToast }: UseCollectionsOptions): UseCollectionsResult {
  const [collections, setCollections] = useState<Collection[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<{ error: unknown } | null>(null);
  const requestSeq = useRef(0);
  /** The latest list, so mutation snapshots stay correct across rapid successive calls. */
  const collectionsRef = useRef<Collection[]>([]);
  collectionsRef.current = collections;

  const reload = useCallback(async (): Promise<void> => {
    const seq = ++requestSeq.current;
    setLoading(true);
    try {
      const list = await api.listCollections();
      if (seq !== requestSeq.current) return;
      setCollections(list);
      setLoadFailure(null);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      logger.error('collections: failed to list collections:', error);
      setLoadFailure({ error });
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  /** The silent post-mutation read: keeps the list on failure. */
  const resync = useCallback(async (): Promise<void> => {
    const seq = ++requestSeq.current;
    try {
      const list = await api.listCollections();
      if (seq !== requestSeq.current) return;
      setCollections(list);
    } catch (error) {
      logger.error('collections: failed to resync collections:', error);
    }
  }, []);

  // CT4: a membership mutation performed elsewhere (a drag onto a tree
  // node, the add-to-fleet dialog, a drawer chip removal) announces itself
  // on the window bus; the panel's counts follow at once (C4-A1). The
  // silent resync keeps the current list on failure — a fleet read must
  // never blank the tree over a transient error.
  useEffect(() => {
    const onChanged = () => { void resync(); };
    window.addEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
  }, [resync]);

  const mutate = useCallback(async (options: {
    run: () => Promise<unknown>;
    apply: () => void;
    failureKey: TranslationKey;
  }): Promise<boolean> => {
    const snapshot = collectionsRef.current;
    options.apply();
    try {
      await options.run();
      await resync();
      return true;
    } catch (error) {
      logger.error('collections: mutation failed:', error);
      setCollections(snapshot);
      onToast(toastError(t, error, options.failureKey));
      return false;
    }
  }, [onToast, resync, t]);

  const createCollection = useCallback(async (input: { name: string; parent_id?: string }): Promise<boolean> => {
    try {
      const created = await api.createCollection({ name: input.name, parent_id: input.parent_id });
      setCollections(prev => [...prev, created]);
      onToast({ message: t('collectionCreatedToast'), type: 'success' });
      return true;
    } catch (error) {
      logger.error('collections: failed to create collection:', error);
      onToast(toastError(t, error, 'collectionCreateFailed'));
      return false;
    }
  }, [onToast, t]);

  const renameCollection = useCallback(async (id: string, name: string): Promise<boolean> => {
    return mutate({
      run: () => api.updateCollection(id, { name }),
      apply: () => setCollections(prev => prev.map(c => (c.id === id ? { ...c, name } : c))),
      failureKey: 'collectionRenameFailed',
    });
  }, [mutate]);

  const moveCollection = useCallback(async (
    id: string,
    parent_id: string | null,
    position?: number,
  ): Promise<boolean> => {
    return mutate({
      run: () => api.updateCollection(id, { parent_id, position }),
      apply: () => setCollections(prev => applyLocalMove(prev, id, parent_id, position)),
      failureKey: 'collectionMoveFailed',
    });
  }, [mutate]);

  const deleteCollection = useCallback(async (id: string): Promise<boolean> => {
    const succeeded = await mutate({
      run: () => api.deleteCollection(id),
      apply: () => setCollections(prev => applyLocalDelete(prev, id)),
      failureKey: 'collectionDeleteFailed',
    });
    if (succeeded) onToast({ message: t('collectionDeletedToast'), type: 'success' });
    return succeeded;
  }, [mutate, onToast, t]);

  return {
    collections,
    loading,
    loadFailure,
    reload,
    createCollection,
    renameCollection,
    moveCollection,
    deleteCollection,
  };
}
