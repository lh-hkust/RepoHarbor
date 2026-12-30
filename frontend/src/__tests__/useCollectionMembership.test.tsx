import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { DragCancelEvent, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api, ApiRequestError } from '../api';
import {
  COLLECTIONS_CHANGED_EVENT,
  COLLECTION_REPO_DROP_EVENT,
  COLLECTION_TREE_DROP_EVENT,
  useCollectionMembership,
  collectionDragCancel, collectionDragEnd, collectionDragStart,
  type CollectionRepoDropDetail, type CollectionTreeDropDetail,
} from '../hooks/useCollectionMembership';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      addReposToCollection: vi.fn(),
      removeReposFromCollection: vi.fn(),
    },
  };
});

/** The real English dictionary, so the toast copy chain is asserted end-to-end. */
const t = (key: TranslationKey) => translations.en[key] ?? key;

const onToast = vi.fn();

/** Builds the smallest event objects the dispatcher reads. */
function dragEndEvent(activeData: unknown, overData: unknown): DragEndEvent {
  return {
    active: { data: { current: activeData } },
    over: { data: { current: overData } },
  } as unknown as DragEndEvent;
}

function dragStartEvent(activeData: unknown): DragStartEvent {
  return { active: { data: { current: activeData } } } as unknown as DragStartEvent;
}

function dragCancelEvent(activeData: unknown): DragCancelEvent {
  return { active: { data: { current: activeData } } } as unknown as DragCancelEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  onToast.mockClear();
  vi.mocked(api.addReposToCollection).mockResolvedValue({ added: 2, skipped: 0 });
  vi.mocked(api.removeReposFromCollection).mockResolvedValue({ removed: 2 });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useCollectionMembership addRepos (§5.2)', () => {
  it('adds through the api, toasts the single-repository copy and announces the change', async () => {
    vi.mocked(api.addReposToCollection).mockResolvedValueOnce({ added: 1, skipped: 0 });
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    let ok = false;
    await act(async () => { ok = await result.current.addRepos('a', 'Firmware', ['r1']); });

    expect(ok).toBe(true);
    expect(api.addReposToCollection).toHaveBeenCalledWith('a', ['r1']);
    expect(onToast).toHaveBeenCalledWith({ message: 'Added to "Firmware"', type: 'success' });
  });

  it('announces collections-changed, so the fleet list owners resync (C4-A1)', async () => {
    let announced = 0;
    const listener = () => { announced += 1; };
    window.addEventListener(COLLECTIONS_CHANGED_EVENT, listener);
    try {
      const { result } = renderHook(() => useCollectionMembership({ t, onToast }));
      await act(async () => { await result.current.addRepos('a', 'Firmware', ['r1']); });
      await act(async () => { await result.current.removeRepos('a', 'Firmware', ['r1']); });
    } finally {
      window.removeEventListener(COLLECTIONS_CHANGED_EVENT, listener);
    }
    expect(announced).toBe(2);
  });

  it('reports added/skipped for a batch drop (C4-A2)', async () => {
    vi.mocked(api.addReposToCollection).mockResolvedValueOnce({ added: 2, skipped: 1 });
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    await act(async () => { await result.current.addRepos('a', 'Firmware', ['r1', 'r2', 'r3']); });

    expect(api.addReposToCollection).toHaveBeenCalledWith('a', ['r1', 'r2', 'r3']);
    expect(onToast).toHaveBeenCalledWith({
      message: 'Added 2 repositories (1 already members)',
      type: 'success',
    });
  });

  it('says the single repository is already a member instead of a second success', async () => {
    vi.mocked(api.addReposToCollection).mockResolvedValueOnce({ added: 0, skipped: 1 });
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    await act(async () => { await result.current.addRepos('a', 'Firmware', ['r1']); });

    expect(onToast).toHaveBeenCalledWith({ message: 'Already in "Firmware"', type: 'info' });
  });

  it('maps a failed add to the friendly copy with the raw detail, and announces nothing', async () => {
    vi.mocked(api.addReposToCollection).mockRejectedValueOnce(
      new ApiRequestError('Repository nope not found', 'not_found', 404, 'repo_not_found'),
    );
    let announced = false;
    const listener = () => { announced = true; };
    window.addEventListener(COLLECTIONS_CHANGED_EVENT, listener);
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    let ok = true;
    await act(async () => { ok = await result.current.addRepos('a', 'Firmware', ['nope']); });

    window.removeEventListener(COLLECTIONS_CHANGED_EVENT, listener);
    expect(ok).toBe(false);
    expect(announced).toBe(false);
    expect(onToast).toHaveBeenCalledTimes(1);
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('error');
    expect(toast.message).toContain('One of the repositories no longer exists. Refresh the list and try again.');
    expect(toast.message).toContain('Failed to add repositories to the fleet');
  });

  it('sends nothing for an empty id list', async () => {
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    await act(async () => { await result.current.addRepos('a', 'Firmware', []); });

    expect(api.addReposToCollection).not.toHaveBeenCalled();
    expect(onToast).not.toHaveBeenCalled();
  });
});

describe('useCollectionMembership removeRepos (§5.4, D8)', () => {
  it('removes through the membership endpoint only, toasts and announces', async () => {
    vi.mocked(api.removeReposFromCollection).mockResolvedValueOnce({ removed: 3 });
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    let ok = false;
    await act(async () => { ok = await result.current.removeRepos('a', 'Firmware', ['r1', 'r2', 'r3']); });

    expect(ok).toBe(true);
    expect(api.removeReposFromCollection).toHaveBeenCalledWith('a', ['r1', 'r2', 'r3']);
    expect(onToast).toHaveBeenCalledWith({
      message: 'Removed 3 repositories from "Firmware"',
      type: 'success',
    });
  });

  it('maps a failed removal to the friendly copy', async () => {
    vi.mocked(api.removeReposFromCollection).mockRejectedValueOnce(
      new ApiRequestError('Collection a not found', 'not_found', 404, 'collection_not_found'),
    );
    const { result } = renderHook(() => useCollectionMembership({ t, onToast }));

    let ok = true;
    await act(async () => { ok = await result.current.removeRepos('a', 'Firmware', ['r1']); });

    expect(ok).toBe(false);
    expect(onToast).toHaveBeenCalledTimes(1);
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('error');
    expect(toast.message).toContain('This fleet no longer exists. Refresh the list and try again.');
    expect(toast.message).toContain('Failed to remove repositories from the fleet');
  });
});

describe('collectionDragStart (R6b topology)', () => {
  it('keeps a fleet tree drag out of the dock session', () => {
    const sessionStart = vi.fn();
    collectionDragStart(dragStartEvent({ type: 'collection', collectionId: 'a' }), sessionStart);
    expect(sessionStart).not.toHaveBeenCalled();
  });

  it('starts the session for a repository drag as before', () => {
    const sessionStart = vi.fn();
    const event = dragStartEvent({ type: 'repo', repoId: 'r1' });
    collectionDragStart(event, sessionStart);
    expect(sessionStart).toHaveBeenCalledWith(event);
  });
});

describe('collectionDragEnd — dispatch by over.data.type (R6b)', () => {
  it('emits the repo-drop event for a repository over a collection node and concludes via cancel', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();
    const drops: CollectionRepoDropDetail[] = [];
    const listener = (e: Event) => { drops.push((e as CustomEvent<CollectionRepoDropDetail>).detail); };
    window.addEventListener(COLLECTION_REPO_DROP_EVENT, listener);

    collectionDragEnd(
      dragEndEvent({ type: 'repo', repoId: 'r1' }, { type: 'collection', collectionId: 'a' }),
      delegate,
      cancel,
    );

    window.removeEventListener(COLLECTION_REPO_DROP_EVENT, listener);
    expect(drops).toEqual([{ collectionId: 'a', repoIds: ['r1'] }]);
    // The dock-drop flow is never entered for a fleet drop.
    expect(delegate).not.toHaveBeenCalled();
    // The ghost clears through the session's cancel path.
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('carries the whole checked selection of a multi-select payload (C4-A2)', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();
    const drops: CollectionRepoDropDetail[] = [];
    const listener = (e: Event) => { drops.push((e as CustomEvent<CollectionRepoDropDetail>).detail); };
    window.addEventListener(COLLECTION_REPO_DROP_EVENT, listener);

    collectionDragEnd(
      dragEndEvent(
        { type: 'repo', repoId: 'r1', repoIds: ['r1', 'r2', 'r3'] },
        { type: 'collection', collectionId: 'a' },
      ),
      delegate,
      cancel,
    );

    window.removeEventListener(COLLECTION_REPO_DROP_EVENT, listener);
    expect(drops).toEqual([{ collectionId: 'a', repoIds: ['r1', 'r2', 'r3'] }]);
  });

  it('emits the tree-drop event for a fleet over a fleet node (nest/sort routing)', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();
    const drops: CollectionTreeDropDetail[] = [];
    const listener = (e: Event) => { drops.push((e as CustomEvent<CollectionTreeDropDetail>).detail); };
    window.addEventListener(COLLECTION_TREE_DROP_EVENT, listener);

    collectionDragEnd(
      dragEndEvent({ type: 'collection', collectionId: 'b' }, { type: 'collection', collectionId: 'c' }),
      delegate,
      cancel,
    );

    window.removeEventListener(COLLECTION_TREE_DROP_EVENT, listener);
    expect(drops).toEqual([{ draggedId: 'b', targetId: 'c' }]);
    // A fleet drag never started the session, so the delegated end is its
    // harmless no-op bookkeeping; the cancel path (grace bar) is not taken.
    expect(delegate).toHaveBeenCalledTimes(1);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('delegates every other over-target to the session unchanged (dock drops keep their flow)', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();
    const event = dragEndEvent({ type: 'repo', repoId: 'r1' }, { type: 'dock', dockId: 'd1' });

    collectionDragEnd(event, delegate, cancel);

    expect(delegate).toHaveBeenCalledWith(event);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('delegates a drop with no over-target to the session unchanged', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();
    const event = { active: { data: { current: { type: 'repo', repoId: 'r1' } } }, over: null } as unknown as DragEndEvent;

    collectionDragEnd(event, delegate, cancel);

    expect(delegate).toHaveBeenCalledWith(event);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('clears the ghost through cancel for a dock payload dropped on a fleet node', () => {
    const delegate = vi.fn();
    const cancel = vi.fn();

    collectionDragEnd(
      dragEndEvent({ type: 'dock', dockId: 'd1' }, { type: 'collection', collectionId: 'a' }),
      delegate,
      cancel,
    );

    expect(delegate).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});

describe('collectionDragCancel (R6b topology)', () => {
  it('does not raise the dock bar grace for a cancelled fleet tree drag', () => {
    const cancel = vi.fn();
    collectionDragCancel(dragCancelEvent({ type: 'collection', collectionId: 'a' }), cancel);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('cancels through the session for a cancelled repository drag', () => {
    const cancel = vi.fn();
    collectionDragCancel(dragCancelEvent({ type: 'repo', repoId: 'r1' }), cancel);
    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
