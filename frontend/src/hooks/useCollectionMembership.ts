import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { DragCancelEvent, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { api } from '../api';
import type { Collection, Settings } from '../domain';
import { logger } from '../utils/logger';
import { toastError, type TranslateFn } from '../utils/errorMapping';

/**
 * Membership of repositories in fleets (collections design §5.2–§5.4) plus
 * the fleet filter of the repository table (§5.7) — the CT4 half of the
 * collections feature.
 *
 * Membership lives in more components than one: the repositories page (batch
 * toolbar, drawer chips, the add-to-fleet dialog) and the fleet tree panel
 * (drops from the App-level drag dispatch). The hook instances therefore stay
 * stateless — every mutation goes to the api, reports through its toast
 * sink, and announces itself on the window bus below so the fleet list
 * owners (`useCollections`) and the active fleet filter can resync.
 */

/**
 * Announced after a membership mutation succeeded: repositories were added
 * to or removed from a fleet. The fleet panel's list (counts included) and
 * the active collection filter listen and re-read their data — the same
 * window-event convention the app's toasts use.
 */
export const COLLECTIONS_CHANGED_EVENT = 'repoharbor-collections-changed';

/**
 * A repository drag released over a fleet tree node (design §5.2). Emitted
 * by the App-level drag dispatcher; the fleet panel — the component that
 * owns the tree and the membership toast sink — performs the add.
 */
export const COLLECTION_REPO_DROP_EVENT = 'repoharbor-collection-repo-drop';

/** A fleet tree node released over another node (nest or same-level sort). */
export const COLLECTION_TREE_DROP_EVENT = 'repoharbor-collection-tree-drop';

/** Payload of {@link COLLECTION_REPO_DROP_EVENT}. */
export interface CollectionRepoDropDetail {
  collectionId: string;
  repoIds: string[];
}

/** Payload of {@link COLLECTION_TREE_DROP_EVENT}. */
export interface CollectionTreeDropDetail {
  draggedId: string;
  targetId: string;
}

function emitCollectionsChanged(): void {
  window.dispatchEvent(new CustomEvent(COLLECTIONS_CHANGED_EVENT));
}

export interface UseCollectionMembershipOptions {
  t: TranslateFn;
  /** The host's toast sink; every outcome (success and failure) is reported. */
  onToast: (toast: { message: string; type: 'success' | 'error' | 'warning' | 'info' }) => void;
}

export interface UseCollectionMembershipResult {
  /**
   * Adds repositories to a fleet. Pure metadata (INV-RC-1): no sync item,
   * dock or file is ever touched. Toasts「已编入 {name}」for a single
   * addition, reports `{added}`/`{skipped}` for a batch, and announces
   * {@link COLLECTIONS_CHANGED_EVENT} on success.
   */
  addRepos: (collectionId: string, collectionName: string, repoIds: string[]) => Promise<boolean>;
  /**
   * Removes repositories from a fleet — remove-only by construction
   * (INV-RC-5): the only request sent is the membership removal; nothing is
   * ever deleted. Deletion stays a separate explicit action elsewhere.
   */
  removeRepos: (collectionId: string, collectionName: string, repoIds: string[]) => Promise<boolean>;
}

/**
 * Membership mutations shared by every CT4 entry point. The hook keeps no
 * fleet state of its own — the fleet list owners resync off the
 * {@link COLLECTIONS_CHANGED_EVENT} announcement, so the counts of the tree
 * panel refresh at once (C4-A1).
 */
export function useCollectionMembership({ t, onToast }: UseCollectionMembershipOptions): UseCollectionMembershipResult {
  const addRepos = useCallback(async (
    collectionId: string,
    collectionName: string,
    repoIds: string[],
  ): Promise<boolean> => {
    if (repoIds.length === 0) return true;
    try {
      const outcome = await api.addReposToCollection(collectionId, repoIds);
      emitCollectionsChanged();
      if (repoIds.length === 1 && outcome.added === 0) {
        // Idempotent add: the one repository was already a member. An honest
        // info toast instead of a second "added" success.
        onToast({ message: t('collectionAlreadyMemberToast').replace('{name}', collectionName), type: 'info' });
      } else if (repoIds.length === 1) {
        onToast({ message: t('collectionAddedToast').replace('{name}', collectionName), type: 'success' });
      } else {
        onToast({
          message: t('collectionAddedMultiToast')
            .replace('{added}', String(outcome.added))
            .replace('{skipped}', String(outcome.skipped)),
          type: 'success',
        });
      }
      return true;
    } catch (error) {
      // The batch is atomic on the server (C2-A5: all-or-nothing, no
      // residue), so one error toast with the mapped copy and the raw
      // detail is the whole-batch failure report.
      logger.error('collections: failed to add repositories to collection:', error);
      onToast(toastError(t, error, 'collectionAddFailed'));
      return false;
    }
  }, [onToast, t]);

  const removeRepos = useCallback(async (
    collectionId: string,
    collectionName: string,
    repoIds: string[],
  ): Promise<boolean> => {
    if (repoIds.length === 0) return true;
    try {
      const outcome = await api.removeReposFromCollection(collectionId, repoIds);
      emitCollectionsChanged();
      onToast({
        message: t('collectionRemovedToast')
          .replace('{count}', String(outcome.removed))
          .replace('{name}', collectionName),
        type: 'success',
      });
      return true;
    } catch (error) {
      logger.error('collections: failed to remove repositories from collection:', error);
      onToast(toastError(t, error, 'collectionRemoveFailed'));
      return false;
    }
  }, [onToast, t]);

  return { addRepos, removeRepos };
}

/* --------------------------------------------------------------------- *
 * App-level drag dispatch (design §5.2, R6b).
 *
 * The fleet tree nodes are droppables of the App-level DndContext — a
 * repository drag must see them, and a tree drag must not start a dock
 * session. These three pure helpers wrap the useDragSession handlers App
 * already owns, so App and the tests share one dispatch definition:
 * a drop over a `collection` node never reaches the dock-drop flow (no
 * moveSyncItem request, INV-RC-1), and every other target is delegated to
 * the session unchanged — the dock bar keeps its exact current behavior.
 * --------------------------------------------------------------------- */

/** The part of a drag payload the dispatcher reads. */
interface DragPayloadView {
  type?: unknown;
  collectionId?: unknown;
  repoId?: unknown;
  repoIds?: unknown;
}

function payloadOf(source: unknown): DragPayloadView {
  const data = (source as { data?: { current?: unknown } } | null | undefined)?.data?.current;
  if (data === null || typeof data !== 'object') return {};
  return data as DragPayloadView;
}

function collectionIdsOf(payload: DragPayloadView): string[] {
  if (Array.isArray(payload.repoIds) && payload.repoIds.every(id => typeof id === 'string')) {
    return payload.repoIds as string[];
  }
  return typeof payload.repoId === 'string' && payload.repoId !== '' ? [payload.repoId] : [];
}

/**
 * Drag start: a fleet tree drag never enters the dock drag session — the
 * dock bar must not rise and the overlay shows no ghost while the user
 * sorts the tree. Everything else starts the session as before.
 */
export function collectionDragStart(
  event: DragStartEvent,
  sessionDragStart: (event: DragStartEvent) => void,
): void {
  if (payloadOf(event.active).type === 'collection') return;
  sessionDragStart(event);
}

/**
 * Drag end, dispatched by `over.data.type` (R6b):
 * - a `collection` over-target with a repo payload emits
 *   {@link COLLECTION_REPO_DROP_EVENT} (the fleet panel adds the members —
 *   zero moveSyncItem requests);
 * - a `collection` over-target with a collection payload emits
 *   {@link COLLECTION_TREE_DROP_EVENT} (the panel's nest/sort logic);
 * - any other over-target is delegated to the session's drag end unchanged
 *   (the dock drop flow and its misses keep their exact behavior).
 *
 * A non-fleet drag that ends on a fleet node still has a session ghost to
 * clear: the drag concludes through the session's cancel path, which keeps
 * the dock bar for its retry grace window — the only way the frozen
 * useDockDrop session exposes to end a drag that did not land on the bar.
 */
export function collectionDragEnd(
  event: DragEndEvent,
  sessionDragEnd: (event: DragEndEvent) => void | Promise<void>,
  sessionDragCancel: () => void,
): void {
  const overPayload = payloadOf(event.over);
  if (overPayload.type !== 'collection') {
    void sessionDragEnd(event);
    return;
  }
  const activePayload = payloadOf(event.active);
  if (activePayload.type === 'collection') {
    // Tree nest/sort: routed to the tree owner. The delegated end is the
    // session's harmless no-op (a fleet active never started the session),
    // it merely keeps the end-of-drag bookkeeping in one place.
    window.dispatchEvent(new CustomEvent<CollectionTreeDropDetail>(COLLECTION_TREE_DROP_EVENT, {
      detail: {
        draggedId: typeof activePayload.collectionId === 'string' ? activePayload.collectionId : '',
        targetId: typeof overPayload.collectionId === 'string' ? overPayload.collectionId : '',
      },
    }));
    void sessionDragEnd(event);
    return;
  }
  if (activePayload.type === 'repo' && typeof overPayload.collectionId === 'string') {
    const repoIds = collectionIdsOf(activePayload);
    if (repoIds.length > 0) {
      window.dispatchEvent(new CustomEvent<CollectionRepoDropDetail>(COLLECTION_REPO_DROP_EVENT, {
        detail: { collectionId: overPayload.collectionId, repoIds },
      }));
    }
  }
  // Repo (and dock) actives: the session's drag never landed on the bar, so
  // conclude it through the cancel path — the ghost clears and the bar
  // keeps its short grace window.
  sessionDragCancel();
}

/**
 * Drag cancel: a cancelled fleet tree drag must not raise the dock bar's
 * retry grace — the bar was never part of that drag. Everything else
 * cancels through the session as before.
 */
export function collectionDragCancel(
  event: DragCancelEvent,
  sessionDragCancel: () => void,
): void {
  if (payloadOf(event.active).type === 'collection') return;
  sessionDragCancel();
}

/* --------------------------------------------------------------------- *
 * The fleet filter of the repository table (design §5.7, C4-A5).
 * --------------------------------------------------------------------- */

/** The query parameter that names the fleet filter (`collection=<id>`). */
export const COLLECTION_FILTER_PARAM = 'collection';

/** How the member ids of the filtered fleet stand. */
export type CollectionRepoIdsStatus = 'idle' | 'loading' | 'ready' | 'failed';

export interface UseCollectionFilterOptions {
  t: TranslateFn;
  /** Receives the notice that goes with clearing a filter whose fleet is gone (C4-A9). */
  onToast: (toast: { message: string; type: 'warning' }) => void;
  /** The host's settings; `collection_filter_recursive` is read off it (missing key = true). */
  settings: Settings | null;
}

export interface UseCollectionFilterResult {
  /** The fleet id the URL names, or null when the page lists every repository. */
  selection: string | null;
  /**
   * Chooses a fleet or clears the filter with null. The change replaces the
   * current URL entry instead of adding one (the account-filter precedent),
   * so a refresh keeps the filter and Back leaves the page.
   */
  setCollection: (id: string | null) => void;
  /** The fleet the selection names, once the list read settled; null while unknown or gone. */
  selectedCollection: Collection | null;
  /** True while the fleet list is being read to resolve the selection. */
  collectionsLoading: boolean;
  /** Re-reads the fleet list (the retry of a failed read). */
  retryCollections: () => void;
  /**
   * The member repository ids of the selected fleet (recursive or direct
   * per the `collection_filter_recursive` setting). Null until a read has
   * succeeded — the filter narrows nothing until then.
   */
  repoIds: ReadonlySet<string> | null;
  repoIdsStatus: CollectionRepoIdsStatus;
  repoIdsFailure: { error: unknown } | null;
  /** Reads the members of the selected fleet again. */
  retryRepoIds: () => void;
}

/**
 * The fleet filter of the repository page (design §5.7). The selection
 * lives in the URL (`collection=<id>`, replace), the members are answered
 * by the server (`listRepositories` with `collection_id` and the tri-state
 * `include_descendants` that carries the `collection_filter_recursive`
 * setting — missing key reads as true), and the result narrows the page's
 * repositories by id the way the account filter does, so it ANDs with the
 * search, the account filter and the dock choice.
 *
 * A fleet the URL names but the server no longer lists is cleared with a
 * notice (the account-filter precedent, C4-A9) — never an emptied table
 * pretending to be filtered.
 */
export function useCollectionFilter({ t, onToast, settings }: UseCollectionFilterOptions): UseCollectionFilterResult {
  const [searchParams, setSearchParams] = useSearchParams();
  const collectionId = searchParams.get(COLLECTION_FILTER_PARAM);
  const selection = collectionId === null || collectionId === '' ? null : collectionId;

  // The recursive setting: the typed Settings shape gets the key with CT6;
  // until then the raw key is read with a narrow cast (the
  // collection_panel_visible precedent), and a missing key falls back to
  // the documented default: include sub-fleets.
  const includeDescendants =
    (settings as { collection_filter_recursive?: boolean } | null | undefined)
      ?.collection_filter_recursive ?? true;

  // A request that settles after the page closed must not touch the state.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  /* The fleet list: read while a selection exists, to resolve its name and
     to notice a fleet the server no longer lists. */

  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [collectionsLoading, setCollectionsLoading] = useState(false);
  const [collectionsFailure, setCollectionsFailure] = useState<{ error: unknown } | null>(null);
  const [collectionsRetryTick, setCollectionsRetryTick] = useState(0);
  const collectionsSeq = useRef(0);

  const setCollection = useCallback((id: string | null) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id === null || id === '') next.delete(COLLECTION_FILTER_PARAM);
      else next.set(COLLECTION_FILTER_PARAM, id);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (selection === null) {
      setCollections(null);
      setCollectionsFailure(null);
      setCollectionsLoading(false);
      return;
    }
    const seq = ++collectionsSeq.current;
    setCollectionsLoading(true);
    api.listCollections()
      .then((list) => {
        if (seq !== collectionsSeq.current || !mountedRef.current) return;
        setCollections(list);
        setCollectionsFailure(null);
        setCollectionsLoading(false);
      })
      .catch((error: unknown) => {
        if (seq !== collectionsSeq.current || !mountedRef.current) return;
        logger.warn('collection filter: failed to load the fleet list:', error);
        setCollectionsFailure({ error });
        setCollectionsLoading(false);
      });
  }, [selection, collectionsRetryTick]);

  const selectedCollection = useMemo(
    () => (selection === null || collections === null
      ? null
      : collections.find((c) => c.id === selection) ?? null),
    [collections, selection],
  );

  // The URL can name a fleet that was deleted since (C4-A9). Only a read
  // that succeeded is allowed to judge: a failed read says nothing about
  // the fleet, so the selection survives for a retry.
  useEffect(() => {
    if (selection === null || collectionsLoading || collectionsFailure !== null || collections === null) return;
    if (collections.some((c) => c.id === selection)) return;
    setCollection(null);
    onToast({ message: t('collectionFilterRemovedToast'), type: 'warning' });
  }, [selection, collections, collectionsLoading, collectionsFailure, setCollection, onToast, t]);

  /* The members of the selected fleet, as the server answers them. */

  const [repoIdsState, setRepoIdsState] = useState<{
    key: string | null;
    ids: ReadonlySet<string> | null;
    status: CollectionRepoIdsStatus;
    failure: { error: unknown } | null;
  }>({ key: null, ids: null, status: 'idle', failure: null });
  const [repoIdsRetryTick, setRepoIdsRetryTick] = useState(0);
  const [membershipTick, setMembershipTick] = useState(0);
  const repoIdsSeq = useRef(0);

  useEffect(() => {
    if (selection === null) {
      setRepoIdsState((prev) => (prev.key === null ? prev : { key: null, ids: null, status: 'idle', failure: null }));
      return;
    }
    const key = selection;
    const seq = ++repoIdsSeq.current;
    setRepoIdsState((prev) => (prev.key === key
      ? { ...prev, status: 'loading', failure: null }
      : { key, ids: null, status: 'loading', failure: null }));
    api.listRepositories(undefined, { collection_id: key, include_descendants: includeDescendants })
      .then((repos) => {
        if (seq !== repoIdsSeq.current || !mountedRef.current) return;
        setRepoIdsState({ key, ids: new Set(repos.map((r) => r.id)), status: 'ready', failure: null });
      })
      .catch((error: unknown) => {
        if (seq !== repoIdsSeq.current || !mountedRef.current) return;
        logger.warn('collection filter: failed to read the members of a fleet:', { collectionId: key, error });
        setRepoIdsState((prev) => ({
          key,
          ids: prev.key === key ? prev.ids : null,
          status: 'failed',
          failure: { error },
        }));
      });
  }, [selection, includeDescendants, repoIdsRetryTick, membershipTick]);

  // Membership changed under the filter (a drop, the add dialog, a chip
  // removal): re-read the members so the table follows at once.
  useEffect(() => {
    const onChanged = () => { setMembershipTick((tick) => tick + 1); };
    window.addEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(COLLECTIONS_CHANGED_EVENT, onChanged);
  }, []);

  const currentKey = selection;
  const repoIds = currentKey !== null && repoIdsState.key === currentKey ? repoIdsState.ids : null;
  const repoIdsStatus: CollectionRepoIdsStatus = currentKey === null
    ? 'idle'
    : repoIdsState.key === currentKey ? repoIdsState.status : 'loading';
  const repoIdsFailure = currentKey !== null && repoIdsState.key === currentKey ? repoIdsState.failure : null;

  return {
    selection,
    setCollection,
    selectedCollection,
    collectionsLoading,
    retryCollections: () => { setCollectionsRetryTick((tick) => tick + 1); },
    repoIds,
    repoIdsStatus,
    repoIdsFailure,
    retryRepoIds: () => { setRepoIdsRetryTick((tick) => tick + 1); },
  };
}
