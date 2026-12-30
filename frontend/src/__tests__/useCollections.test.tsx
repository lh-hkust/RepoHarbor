import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api, ApiRequestError } from '../api';
import type { Collection } from '../domain';
import {
  buildCollectionTree, isSelfOrDescendant, planCollectionDrop, useCollections,
} from '../hooks/useCollections';
import { COLLECTIONS_CHANGED_EVENT } from '../hooks/useCollectionMembership';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      listCollections: vi.fn(),
      createCollection: vi.fn(),
      updateCollection: vi.fn(),
      deleteCollection: vi.fn(),
    },
  };
});

/** The real English dictionary, so the R3 copy chain is asserted end-to-end. */
const t = (key: TranslationKey) => translations.en[key] ?? key;

function fixture(id: string, overrides: Partial<Collection> = {}): Collection {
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

// Tree shape used by the pure-function tests:
//   a (root) ─ b ─ d
//   c (root)
const a = fixture('a', { name: 'Firmware', position: 0 });
const b = fixture('b', { name: 'Tools', parent_id: 'a', position: 0 });
const c = fixture('c', { name: 'Docs', position: 1 });
const d = fixture('d', { name: 'CLI', parent_id: 'b', position: 0 });
const tree = [a, b, c, d];

describe('buildCollectionTree', () => {
  it('nests children under parents with roots first (order by position)', () => {
    const forest = buildCollectionTree([c, d, b, a]);
    expect(forest.map(n => n.collection.id)).toEqual(['a', 'c']);
    const aNode = forest.find(n => n.collection.id === 'a')!;
    expect(aNode.children.map(n => n.collection.id)).toEqual(['b']);
    expect(aNode.children[0].children.map(n => n.collection.id)).toEqual(['d']);
    expect(forest.find(n => n.collection.id === 'c')!.children).toEqual([]);
  });

  it('orders siblings by position, id as the tiebreak', () => {
    const root = fixture('root');
    const x = fixture('x', { parent_id: 'root', position: 2 });
    const y = fixture('y', { parent_id: 'root', position: 1 });
    const forest = buildCollectionTree([root, x, y]);
    expect(forest.find(n => n.collection.id === 'root')!.children.map(n => n.collection.id))
      .toEqual(['y', 'x']);
    const tied1 = fixture('t1', { parent_id: 'root', position: 5 });
    const tied2 = fixture('t0', { parent_id: 'root', position: 5 });
    expect(
      buildCollectionTree([root, tied1, tied2]).find(n => n.collection.id === 'root')!
        .children.map(n => n.collection.id),
    ).toEqual(['t0', 't1']);
  });

  it('renders a node whose parent is missing from the list at the root', () => {
    const orphan = fixture('orphan', { parent_id: 'missing' });
    const forest = buildCollectionTree([a, orphan]);
    expect(forest.map(n => n.collection.id)).toContain('orphan');
  });
});

describe('isSelfOrDescendant (drag cycle pre-check)', () => {
  it('accepts the node itself, its child and any deeper descendant', () => {
    expect(isSelfOrDescendant(tree, 'a', 'a')).toBe(true);
    expect(isSelfOrDescendant(tree, 'a', 'b')).toBe(true);
    expect(isSelfOrDescendant(tree, 'a', 'd')).toBe(true);
  });

  it('rejects unrelated nodes and other-root nodes', () => {
    expect(isSelfOrDescendant(tree, 'a', 'c')).toBe(false);
    expect(isSelfOrDescendant(tree, 'b', 'c')).toBe(false);
    expect(isSelfOrDescendant(tree, 'd', 'b')).toBe(false); // grandchild onto grandparent: allowed
  });
});

describe('planCollectionDrop (design §5.1 drop semantics)', () => {
  it('returns null for the same node or unknown ids', () => {
    expect(planCollectionDrop(tree, 'a', 'a')).toBeNull();
    expect(planCollectionDrop(tree, 'nope', 'c')).toBeNull();
    expect(planCollectionDrop(tree, 'a', 'nope')).toBeNull();
  });

  it('refuses a drop onto the node itself or one of its descendants (cycle)', () => {
    expect(planCollectionDrop(tree, 'a', 'b')).toEqual({ kind: 'cycle' });
    expect(planCollectionDrop(tree, 'b', 'd')).toEqual({ kind: 'cycle' });
    expect(planCollectionDrop(tree, 'a', 'd')).toEqual({ kind: 'cycle' });
  });

  it('sorts on a same-level drop: the dragged node takes the target slot', () => {
    // Drop a (index 0 of the roots) onto c (index 1): siblings without a
    // are [c], so a takes slot 0.
    expect(planCollectionDrop(tree, 'a', 'c')).toEqual({ kind: 'sort', parentId: null, position: 0 });
    // With a third root, dropping the last onto the middle keeps the
    // middle's slot among the siblings without the dragged node.
    const e = fixture('e', { position: 2 });
    const withE = [...tree, e];
    expect(planCollectionDrop(withE, 'e', 'c')).toEqual({ kind: 'sort', parentId: null, position: 1 });
  });

  it('nests on a cross-level drop, appended after the target current children', () => {
    // b (child of a) onto c (root): nest under c; c has no children → 0.
    expect(planCollectionDrop(tree, 'b', 'c')).toEqual({ kind: 'nest', parentId: 'c', position: 0 });
    // c (root) onto b (child of a): nest under b; b has one child (d) → 1.
    expect(planCollectionDrop(tree, 'c', 'b')).toEqual({ kind: 'nest', parentId: 'b', position: 1 });
  });
});

describe('useCollections', () => {
  const onToast = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    onToast.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('loads the list on mount and settles loading', async () => {
    vi.mocked(api.listCollections).mockResolvedValue(tree);
    const { result } = renderHook(() => useCollections({ t, onToast }));
    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.collections).toEqual(tree);
    expect(result.current.loadFailure).toBeNull();
    expect(api.listCollections).toHaveBeenCalledTimes(1);
  });

  it('records a read failure and recovers through reload (C3-A7)', async () => {
    vi.mocked(api.listCollections)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(tree);
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.loadFailure).not.toBeNull());
    expect(result.current.collections).toEqual([]);
    expect(result.current.loading).toBe(false);

    await act(async () => { await result.current.reload(); });
    expect(result.current.loadFailure).toBeNull();
    expect(result.current.collections).toEqual(tree);
    expect(api.listCollections).toHaveBeenCalledTimes(2);
  });

  it('appends the created fleet and toasts (C3-A3 immediate update)', async () => {
    vi.mocked(api.listCollections).mockResolvedValue([a]);
    const created = fixture('new', { name: 'Firmware 2' });
    vi.mocked(api.createCollection).mockResolvedValue(created);
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));

    let ok = false;
    await act(async () => { ok = await result.current.createCollection({ name: 'Firmware 2' }); });
    expect(ok).toBe(true);
    expect(api.createCollection).toHaveBeenCalledWith({ name: 'Firmware 2', parent_id: undefined });
    expect(result.current.collections.map(c => c.id)).toEqual(['a', 'new']);
    expect(onToast).toHaveBeenCalledWith({ message: 'Fleet created', type: 'success' });
  });

  it('maps a 409 sibling-name conflict to the fleet copy and keeps the tree (R3)', async () => {
    vi.mocked(api.listCollections).mockResolvedValue([a]);
    vi.mocked(api.createCollection).mockRejectedValue(
      new ApiRequestError('Collection "Firmware" already exists at this level', 'conflict', 409, 'collection_name_conflict'),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));

    let ok = true;
    await act(async () => { ok = await result.current.createCollection({ name: 'Firmware' }); });
    expect(ok).toBe(false);
    expect(result.current.collections).toHaveLength(1);
    expect(onToast).toHaveBeenCalledTimes(1);
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('warning');
    expect(toast.message).toContain('A fleet with this name already exists at this level. Choose another name.');
    expect(toast.message).toContain('Failed to create fleet');
    expect(toast.message).toContain('Collection "Firmware" already exists at this level');
  });

  it('applies a rename optimistically, then follows the server resync', async () => {
    let serverList = [a];
    vi.mocked(api.listCollections).mockImplementation(async () => serverList);
    let resolveUpdate!: (value: Collection) => void;
    vi.mocked(api.updateCollection).mockImplementation(
      () => new Promise<Collection>(resolve => { resolveUpdate = resolve; }),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = result.current.renameCollection('a', 'Firmware 2'); });
    // Optimistic: the tree shows the new name before the request settles.
    expect(result.current.collections[0].name).toBe('Firmware 2');

    serverList = [fixture('a', { name: 'Firmware 2' })];
    await act(async () => {
      resolveUpdate(fixture('a', { name: 'Firmware 2' }));
      await pending;
    });
    expect(result.current.collections[0].name).toBe('Firmware 2');
    expect(api.updateCollection).toHaveBeenCalledWith('a', { name: 'Firmware 2' });
    expect(onToast).not.toHaveBeenCalled();
  });

  it('rolls a failed rename back to the server state and toasts (C3-A4 error path)', async () => {
    vi.mocked(api.listCollections).mockResolvedValue([a]);
    vi.mocked(api.updateCollection).mockRejectedValue(
      new ApiRequestError('Collection a not found', 'not_found', 404, 'collection_not_found'),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));

    let ok = true;
    await act(async () => { ok = await result.current.renameCollection('a', 'Firmware 2'); });
    expect(ok).toBe(false);
    expect(result.current.collections[0].name).toBe('Firmware');
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast.mock.calls[0][0].type).toBe('error');
    expect(onToast.mock.calls[0][0].message).toContain('This fleet no longer exists. Refresh the list and try again.');
  });

  it('applies a move optimistically (nest), then follows the server resync', async () => {
    let serverList: Collection[] = [a, b, c];
    vi.mocked(api.listCollections).mockImplementation(async () => serverList);
    let resolveUpdate!: (value: Collection) => void;
    vi.mocked(api.updateCollection).mockImplementation(
      () => new Promise<Collection>(resolve => { resolveUpdate = resolve; }),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(3));

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = result.current.moveCollection('b', 'c', 0); });
    // Optimistic: b is already under c before the request settles.
    expect(result.current.collections.find(x => x.id === 'b')!.parent_id).toBe('c');

    serverList = [a, c, fixture('b', { parent_id: 'c', position: 0 })];
    await act(async () => {
      resolveUpdate(fixture('b', { parent_id: 'c', position: 0 }));
      await pending;
    });
    expect(result.current.collections.find(x => x.id === 'b')!.parent_id).toBe('c');
    expect(api.updateCollection).toHaveBeenCalledWith('b', { parent_id: 'c', position: 0 });
  });

  it('rolls a failed move back and surfaces the 400 collection_cycle copy (C3-A6 backend fallback)', async () => {
    vi.mocked(api.listCollections).mockResolvedValue(tree);
    vi.mocked(api.updateCollection).mockRejectedValue(
      new ApiRequestError('The new parent would create a cycle in the collection tree', 'validation', 400, 'collection_cycle'),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(4));

    let ok = true;
    await act(async () => { ok = await result.current.moveCollection('a', 'b', 0); });
    expect(ok).toBe(false);
    expect(result.current.collections.find(x => x.id === 'a')!.parent_id).toBeNull();
    expect(onToast).toHaveBeenCalledTimes(1);
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('warning');
    expect(toast.message).toContain('A fleet cannot be moved under itself or one of its descendants.');
  });

  it('keeps the optimistic state when the post-mutation resync itself fails', async () => {
    let call = 0;
    vi.mocked(api.listCollections).mockImplementation(async () => {
      call++;
      return call === 1 ? [a, b] : Promise.reject(new TypeError('Failed to fetch'));
    });
    const updated = fixture('b', { parent_id: null, position: 1 });
    vi.mocked(api.updateCollection).mockResolvedValue(updated);
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(2));

    let ok = false;
    await act(async () => { ok = await result.current.moveCollection('b', null, 1); });
    expect(ok).toBe(true);
    // The resync failed silently: the optimistic state stays on screen.
    expect(result.current.collections.find(x => x.id === 'b')!.parent_id).toBeNull();
    expect(result.current.loadFailure).toBeNull();
    expect(onToast).not.toHaveBeenCalled();
  });

  it('deletes optimistically (children move up, INV-RC-2) and toasts on success (C3-A5)', async () => {
    let serverList: Collection[] = [a, b, d];
    vi.mocked(api.listCollections).mockImplementation(async () => serverList);
    let resolveDelete!: (value: void) => void;
    vi.mocked(api.deleteCollection).mockImplementation(
      () => new Promise<void>(resolve => { resolveDelete = resolve; }),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(3));

    let pending: Promise<boolean> = Promise.resolve(false);
    act(() => { pending = result.current.deleteCollection('b'); });
    // Optimistic (INV-RC-2): b is gone, d moved up one level, a untouched.
    expect(result.current.collections.map(x => x.id).sort()).toEqual(['a', 'd']);
    expect(result.current.collections.find(x => x.id === 'd')!.parent_id).toBe('a');

    serverList = [a, fixture('d', { parent_id: 'a' })];
    await act(async () => {
      resolveDelete(undefined);
      await pending;
    });
    expect(api.deleteCollection).toHaveBeenCalledWith('b');
    expect(result.current.collections.map(x => x.id)).toEqual(['a', 'd']);
    expect(onToast).toHaveBeenCalledWith({ message: 'Fleet deleted', type: 'success' });
  });

  it('rolls a failed delete back and toasts', async () => {
    vi.mocked(api.listCollections).mockResolvedValue([a]);
    vi.mocked(api.deleteCollection).mockRejectedValue(
      new ApiRequestError('Collection a not found', 'not_found', 404, 'collection_not_found'),
    );
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));

    let ok = true;
    await act(async () => { ok = await result.current.deleteCollection('a'); });
    expect(ok).toBe(false);
    expect(result.current.collections).toHaveLength(1);
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast.mock.calls[0][0].message).toContain('Failed to delete fleet');
  });

  it('resyncs the list when a membership change is announced elsewhere (C4-A1)', async () => {
    let serverList: Collection[] = [a];
    vi.mocked(api.listCollections).mockImplementation(async () => serverList);
    const { result } = renderHook(() => useCollections({ t, onToast }));
    await waitFor(() => expect(result.current.collections).toHaveLength(1));
    const reads = vi.mocked(api.listCollections).mock.calls.length;

    // A membership mutation performed by another hook instance (a drag, the
    // add-to-fleet dialog, a drawer chip removal) announces itself; the
    // list — counts included — re-reads without a loading flash.
    serverList = [fixture('a', { name: 'Firmware', repo_count: 5, repo_count_recursive: 6 })];
    await act(async () => {
      window.dispatchEvent(new CustomEvent(COLLECTIONS_CHANGED_EVENT));
    });

    await waitFor(() => expect(vi.mocked(api.listCollections).mock.calls.length).toBeGreaterThan(reads));
    expect(result.current.collections[0].repo_count).toBe(5);
    // The silent resync path: no failure state, no toast.
    expect(result.current.loadFailure).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(onToast).not.toHaveBeenCalled();
  });
});
