import { useCallback, useEffect, useRef, useState } from 'react';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import type { DockListItem, SyncItem } from '../domain';
import type { TranslationKey } from '../i18n';
import type { ToastType } from '../components/Toast';
import { api, ApiRequestError } from '../api';
import { toastError } from '../utils/errorMapping';
import { logger } from '../utils/logger';

/**
 * Lifecycle of a repository drop onto the dock bar (T18).
 *
 * - `settling`: the drop landed on a dock icon and the migration request is in
 *   flight. The target icon stays highlighted and the bar stays visible.
 * - `landing`: the request is over but the drop is not concluded yet, and the
 *   target icon keeps its landing highlight. The bar stays visible without
 *   the in-progress hint: while the landing confirmation plays, and for as
 *   long as the move-mode or file-conflict dialog waits for the user's
 *   choice.
 * - `grace`: the drop ended without a move (missed, failed or cancelled). The
 *   bar lingers for `DOCK_BAR_GRACE_MS` so the drop surface is still there
 *   for a retry (ER-29).
 * - `idle`: nothing in flight; the bar follows the persistent-bar preference.
 */
export type DockDropStatus = 'idle' | 'settling' | 'landing' | 'grace';

export interface DockDropState {
  status: DockDropStatus;
  /** Dock that received the drop while `settling` or `landing`; `null` otherwise. */
  dockId: string | null;
}

/** How long the dock bar stays after a drop that did not move anything (ER-29). */
export const DOCK_BAR_GRACE_MS = 2000;

/**
 * Duration of the landing confirmation the dock bar plays on the drop target.
 * A drop is held for at least this long before the bar may leave: a request
 * that settles faster must not cut the confirmation short, or the user still
 * cannot see which dock received the repository.
 */
export const DOCK_DROP_LANDING_MS = 300;

export const DOCK_DROP_IDLE: DockDropState = { status: 'idle', dockId: null };

export interface ConflictMoveData {
  items: Array<{ itemId: string; dockId: string; dockName: string }>;
  sourceDockName?: string;
  sourceDockPath?: string;
  targetDockPath?: string;
  conflictFiles?: string[];
}

export type ConflictMoveMode = 'skip' | 'config-only' | 'overwrite';

/**
 * A drop whose migration waits for the user's move-mode choice (T13): sent
 * when any item to migrate carries a local source path. Holds the items, the
 * dock they go to and the repository they belong to (for the conflict
 * follow-up), because no request is in flight until the user answers.
 */
export interface DropModeData {
  items: SyncItem[];
  repoId: string;
  dockId: string;
  dockName: string;
}

type DockDropOutcome = 'moved' | 'retry';

interface DockDropDragData {
  type?: 'repo' | 'dock';
  repoId?: string;
  dockId?: string;
}

interface DockDropDeps {
  docks: DockListItem[];
  refresh: () => Promise<void>;
  t: (key: TranslationKey) => string;
}

function emitToast(detail: { message: string; type: ToastType; action?: { label: string; route?: string } }): void {
  window.dispatchEvent(new CustomEvent('repoharbor-toast', { detail }));
}

/** What a 409 from the move endpoint triaged into (ER-24). */
export type DragMoveTriage =
  | { kind: 'file-conflict' }
  | { kind: 'toast'; toast: { message: string; type: ToastType; action?: { label: string; route?: string } } };

/**
 * Triages a 409 from the move endpoint by its machine-readable `error_code`
 * (ER-24). Only `path_exists` — and, on a legacy backend that sends no codes,
 * any conflict 409 — is a file conflict that may open the ConflictMoveDialog.
 * A dock that needs recovery, a running sync or a cross-dock path overlap is
 * a dead end for that dialog and triages into its own honest toast instead,
 * so the user is never offered a three-way file choice that cannot succeed.
 *
 * `dockId`/`dockName` name the move's target dock: the recovery toast uses
 * them for the same copy, action and route as the T18 pre-drop check.
 */
export function triageDragMove409(
  err: unknown,
  dockId: string,
  dockName: string,
  t: (key: TranslationKey) => string,
): DragMoveTriage | null {
  if (!(err instanceof ApiRequestError) || err.errorCategory !== 'conflict') return null;
  switch (err.errorCode) {
    case 'migration_failed':
      // The dock needs recovery first: link straight to its dock page, where
      // recovery lives. Same copy, action and route as the T18 pre-drop
      // check, so one failure mode reads one way everywhere in the drag flow.
      return {
        kind: 'toast',
        toast: {
          message: t('dockDropBlockedToast').replace('{dockName}', dockName),
          type: 'error',
          action: { label: t('dockDropRecoverAction'), route: `/docks/${dockId}` },
        },
      };
    case 'sync_running':
      return { kind: 'toast', toast: { message: t('dockDropSyncRunningToast'), type: 'warning' } };
    case 'cross_dock':
      return { kind: 'toast', toast: { message: t('dockDropCrossDockToast'), type: 'warning' } };
    default:
      // `path_exists`, or a legacy conflict 409 without a code: the caller
      // re-lists the items and only takes the dialog over when conflicting
      // items are actually there.
      return { kind: 'file-conflict' };
  }
}

/**
 * Owns everything that happens after a repository is released over the dock
 * bar: the migration request (asking for the move mode first when local
 * files are involved), its result toasts, the file-conflict follow-up
 * dialog, and the drop state that keeps the dock bar on screen until the
 * result is visible.
 */
export function useDockDrop({ docks, refresh, t }: DockDropDeps) {
  const [dockDrop, setDockDrop] = useState<DockDropState>(DOCK_DROP_IDLE);
  const [conflictMoveData, setConflictMoveData] = useState<ConflictMoveData | null>(null);
  const [conflictMoveMode, setConflictMoveMode] = useState<ConflictMoveMode>('skip');
  const [conflictApplyAll, setConflictApplyAll] = useState(false);
  const [dropModeData, setDropModeData] = useState<DropModeData | null>(null);

  // Every drop gets a sequence number: when a newer drop starts while an older
  // request is still in flight, the older outcome must not release the bar.
  const dropSeq = useRef(0);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const landingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Clock reading (ms) of the latest release on a dock icon; the landing
  // confirmation is held until this plus `DOCK_DROP_LANDING_MS`.
  const landedAt = useRef(0);

  const clearGraceTimer = useCallback(() => {
    if (graceTimer.current !== null) {
      clearTimeout(graceTimer.current);
      graceTimer.current = null;
    }
  }, []);

  const clearLandingTimer = useCallback(() => {
    if (landingTimer.current !== null) {
      clearTimeout(landingTimer.current);
      landingTimer.current = null;
    }
  }, []);

  /** Keeps the bar on screen for the grace window so the drop can be retried. */
  const holdBarForRetry = useCallback((seq: number) => {
    if (seq !== dropSeq.current) return;
    clearGraceTimer();
    setDockDrop({ status: 'grace', dockId: null });
    graceTimer.current = setTimeout(() => {
      graceTimer.current = null;
      setDockDrop(DOCK_DROP_IDLE);
    }, DOCK_BAR_GRACE_MS);
  }, [clearGraceTimer]);

  /** Applies the final state of a drop whose landing confirmation has played. */
  const finishDrop = useCallback((seq: number, outcome: DockDropOutcome) => {
    if (seq !== dropSeq.current) return;
    if (outcome === 'moved') {
      clearGraceTimer();
      setDockDrop(DOCK_DROP_IDLE);
    } else {
      holdBarForRetry(seq);
    }
  }, [clearGraceTimer, holdBarForRetry]);

  /**
   * Ends the current drop once its landing confirmation has played in full.
   * Callers dispatch the result toast first, so the result is on screen
   * before the bar is released; the toast and the final state land in the
   * same React batch whenever the landing time has already elapsed.
   */
  const concludeDrop = useCallback((seq: number, outcome: DockDropOutcome) => {
    if (seq !== dropSeq.current) return;
    clearLandingTimer();
    // The clock may jump; never hold the bar for longer than one landing.
    const remaining = Math.min(
      DOCK_DROP_LANDING_MS,
      Math.max(0, DOCK_DROP_LANDING_MS - (Date.now() - landedAt.current)),
    );
    if (remaining > 0) {
      // The request is over: only the confirmation on the icon is still due.
      setDockDrop(current => (
        current.status === 'settling' ? { status: 'landing', dockId: current.dockId } : current
      ));
      landingTimer.current = setTimeout(() => {
        landingTimer.current = null;
        finishDrop(seq, outcome);
      }, remaining);
      return;
    }
    finishDrop(seq, outcome);
  }, [clearLandingTimer, finishDrop]);

  /**
   * A dialog now waits for the user while no request is in flight (the
   * file-conflict follow-up or the move-mode choice). The bar must not keep
   * announcing a migration: the drop moves to the landing state, which keeps
   * the bar up on the target without the in-progress hint for as long as the
   * dialog needs. The dialog's answer concludes the drop like any other
   * result.
   */
  const holdDropForDialog = useCallback((seq: number) => {
    if (seq !== dropSeq.current) return;
    setDockDrop(current => (
      current.status === 'settling' ? { status: 'landing', dockId: current.dockId } : current
    ));
  }, []);

  /**
   * A migration request ended in a file conflict: re-list the repository's
   * items and, when some still sit on other docks, hand them to the
   * file-conflict dialog and hold the bar for its answer. Returns whether the
   * dialog took over; without conflicting items the caller falls back to the
   * ordinary failure path.
   */
  const openConflictDialogFor = useCallback(async (
    repoId: string,
    dockId: string,
    dockName: string,
    seq: number,
  ): Promise<boolean> => {
    const allItems = await api.listSyncItems({ repo_id: repoId }).catch(() => []);
    const conflictItems = allItems.filter(item => item.dock_id !== dockId);
    if (conflictItems.length === 0) return false;
    const targetDock = docks.find(d => d.id === dockId);
    const sourceDock = docks.find(d => d.id === conflictItems[0].dock_id);
    setConflictMoveData({
      items: conflictItems.map(item => ({ itemId: item.id, dockId, dockName })),
      sourceDockName: sourceDock?.name,
      sourceDockPath: sourceDock?.root_path,
      targetDockPath: targetDock?.root_path,
      conflictFiles: conflictItems.map(item => item.source_path).filter(Boolean),
    });
    setConflictMoveMode('skip');
    setConflictApplyAll(false);
    holdDropForDialog(seq);
    return true;
  }, [docks, holdDropForDialog]);

  useEffect(() => () => {
    clearGraceTimer();
    clearLandingTimer();
  }, [clearGraceTimer, clearLandingTimer]);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    const { active, over } = event;
    const activeData = active.data.current as DockDropDragData | undefined;
    if (activeData?.type !== 'repo') return;

    const seq = ++dropSeq.current;
    const overData = over?.data.current as DockDropDragData | undefined;
    const dockId = overData?.type === 'dock' ? overData.dockId : undefined;

    // The bar itself is a droppable zone, so releasing between its icons is a
    // detectable miss: say so instead of being a silent no-op (IN-29). A
    // release outside the bar needs no message; either way the bar stays for
    // the grace window instead of sinking at the release.
    if (!dockId) {
      if (over) emitToast({ message: t('dockDropMissedToast'), type: 'warning' });
      holdBarForRetry(seq);
      return;
    }

    const dock = docks.find(d => d.id === dockId);
    const dockName = dock?.name ?? dockId;

    clearGraceTimer();
    clearLandingTimer();
    landedAt.current = Date.now();
    setDockDrop({ status: 'settling', dockId });

    // ER-31: a dock locked by a failed migration cannot receive a move. Say so
    // before any request: the backend answers with a 409 that would otherwise
    // open the file-conflict dialog for an unrelated problem.
    if (dock?.migration_state === 'migration_failed') {
      emitToast({
        message: t('dockDropBlockedToast').replace('{dockName}', dockName),
        type: 'error',
        action: { label: t('dockDropRecoverAction'), route: `/docks/${dockId}` },
      });
      concludeDrop(seq, 'retry');
      return;
    }

    const repoId = activeData.repoId;
    if (!repoId) {
      concludeDrop(seq, 'retry');
      return;
    }

    try {
      const allItems = await api.listSyncItems({ repo_id: repoId });
      const itemsToMove = allItems.filter(item => item.dock_id !== dockId);
      // IN-01: dragging a repo onto a dock only migrates the repo's sync
      // items from other docks (config-only move). When there is nothing to
      // migrate, report an honest no-op instead of a "moved 0 items"
      // success toast.
      if (itemsToMove.length === 0) {
        emitToast({ message: t('dragMovedNoneToast').replace('{dockName}', dockName), type: 'info' });
        concludeDrop(seq, 'moved');
        return;
      }
      // T13: when any migrated item carries a local path, the drag flow
      // offers the same move-mode choice the row's move menu has, instead of
      // silently leaving the files behind on the source dock. No request is
      // sent until the user answers.
      if (itemsToMove.some(item => item.source_path)) {
        setDropModeData({ items: itemsToMove, repoId, dockId, dockName });
        holdDropForDialog(seq);
        return;
      }
      await Promise.all(itemsToMove.map(item => api.moveSyncItem(item.id, dockId, false)));
      await refresh();
      emitToast({
        message: t('movedItemsToast').replace('{count}', String(itemsToMove.length)).replace('{dockName}', dockName),
        type: 'success',
        action: { label: t('dockDropViewItemsAction'), route: `/sync-items?dock_id=${encodeURIComponent(dockId)}` },
      });
      concludeDrop(seq, 'moved');
    } catch (err) {
      // ER-24: a 409 is only a file conflict when its error_code says so; a
      // dock needing recovery, a running sync or a cross-dock overlap gets
      // its own honest toast instead of the three-way file choice.
      const triaged = triageDragMove409(err, dockId, dockName, t);
      if (triaged?.kind === 'file-conflict'
          && await openConflictDialogFor(repoId, dockId, dockName, seq)) {
        return;
      }
      if (triaged?.kind === 'toast') {
        emitToast(triaged.toast);
        concludeDrop(seq, 'retry');
        return;
      }
      logger.error('dnd: failed to move sync items:', err);
      const payload = toastError(t, err, 'moveFailedToast');
      emitToast({
        ...payload,
        // The failure offers its next step; an auth failure keeps its more specific action.
        action: payload.action ?? { label: t('dockDropGoToDockAction'), route: `/docks/${dockId}` },
      });
      concludeDrop(seq, 'retry');
    }
  }, [docks, refresh, t, clearGraceTimer, clearLandingTimer, concludeDrop, holdBarForRetry, holdDropForDialog, openConflictDialogFor]);

  /** dnd-kit aborted the drag without a drop: keep the bar for a retry. */
  const handleDragCancel = useCallback(() => {
    holdBarForRetry(++dropSeq.current);
  }, [holdBarForRetry]);

  const handleConfirmConflictMove = useCallback(async () => {
    if (!conflictMoveData) return;
    const itemsToProcess = conflictApplyAll
      ? conflictMoveData.items
      : [conflictMoveData.items[0]];
    // The drop is only over once the dialog closes; with several conflicting
    // items and no "apply to all" it stays open for the next one.
    const dialogCloses = conflictApplyAll || conflictMoveData.items.length <= 1;

    if (conflictMoveMode === 'skip') {
      emitToast({
        message: t('conflictSkipSuccessToast').replace('{count}', String(itemsToProcess.length)),
        type: 'info',
      });
      if (dialogCloses) {
        setConflictMoveData(null);
        concludeDrop(dropSeq.current, 'moved');
      } else {
        setConflictMoveData({
          ...conflictMoveData,
          items: conflictMoveData.items.slice(1),
        });
      }
      return;
    }

    const moveFiles = conflictMoveMode === 'overwrite';

    // ER-09: allSettled never rejects — count real outcomes instead of
    // reporting the request count as success.
    const results = await Promise.allSettled(
      // ER-24: overwrite must reach the backend, otherwise the same
      // path_exists 409 would reject the retry as well and only skip could
      // ever succeed.
      itemsToProcess.map(item => api.moveSyncItem(item.itemId, item.dockId, moveFiles, conflictMoveMode === 'overwrite')),
    );
    const succeeded = results.filter(r => r.status === 'fulfilled').length;
    const failed = results.length - succeeded;
    await refresh();
    if (failed > 0) {
      emitToast({
        message: t('batchCompletedPartial')
          .replace('{success}', String(succeeded))
          .replace('{failed}', String(failed)),
        type: 'warning',
        action: { label: t('dockDropGoToDockAction'), route: `/docks/${conflictMoveData.items[0].dockId}` },
      });
    } else {
      emitToast({
        message: t('movedItemsToast')
          .replace('{count}', String(succeeded))
          .replace('{dockName}', conflictMoveData.items[0].dockName),
        type: 'success',
        action: { label: t('dockDropViewItemsAction'), route: `/sync-items?dock_id=${encodeURIComponent(conflictMoveData.items[0].dockId)}` },
      });
    }
    const firstFailure = results.find(r => r.status === 'rejected');
    if (firstFailure && firstFailure.status === 'rejected') {
      logger.error('dnd: failed to move sync items after conflict:', firstFailure.reason);
    }

    if (dialogCloses) {
      setConflictMoveData(null);
      concludeDrop(dropSeq.current, failed > 0 ? 'retry' : 'moved');
    } else {
      setConflictMoveData({
        ...conflictMoveData,
        items: conflictMoveData.items.slice(1),
      });
    }
  }, [conflictMoveData, conflictMoveMode, conflictApplyAll, refresh, t, concludeDrop]);

  /** The conflict dialog was dismissed: the move is cancelled, so keep the bar for a retry. */
  const handleConflictCancel = useCallback(() => {
    if (!conflictMoveData) return;
    setConflictMoveData(null);
    concludeDrop(dropSeq.current, 'retry');
  }, [conflictMoveData, concludeDrop]);

  /**
   * The move-mode dialog was answered (T13): run the migration with the
   * chosen mode — the item-only answer is exactly what the direct drop used
   * to do, the with-files answer also moves the items' local directories. A
   * 409 file conflict hands the items to the conflict dialog (the same chain
   * a direct drop takes); any other failure keeps the bar for a retry.
   */
  const handleConfirmDropMode = useCallback(async (mode: 'item-only' | 'with-files') => {
    if (!dropModeData) return;
    const { items, repoId, dockId, dockName } = dropModeData;
    try {
      await Promise.all(items.map(item => api.moveSyncItem(item.id, dockId, mode === 'with-files')));
      await refresh();
      setDropModeData(null);
      emitToast({
        message: t('movedItemsToast').replace('{count}', String(items.length)).replace('{dockName}', dockName),
        type: 'success',
        action: { label: t('dockDropViewItemsAction'), route: `/sync-items?dock_id=${encodeURIComponent(dockId)}` },
      });
      concludeDrop(dropSeq.current, 'moved');
    } catch (err) {
      setDropModeData(null);
      // ER-24: the same 409 triage as a direct drop — only a real file
      // conflict opens the dialog; the other codes keep their own toasts.
      const triaged = triageDragMove409(err, dockId, dockName, t);
      if (triaged?.kind === 'file-conflict'
          && await openConflictDialogFor(repoId, dockId, dockName, dropSeq.current)) {
        return;
      }
      if (triaged?.kind === 'toast') {
        emitToast(triaged.toast);
        concludeDrop(dropSeq.current, 'retry');
        return;
      }
      logger.error('dnd: failed to move sync items after mode choice:', err);
      const payload = toastError(t, err, 'moveFailedToast');
      emitToast({
        ...payload,
        // The failure offers its next step; an auth failure keeps its more specific action.
        action: payload.action ?? { label: t('dockDropGoToDockAction'), route: `/docks/${dockId}` },
      });
      concludeDrop(dropSeq.current, 'retry');
    }
  }, [dropModeData, refresh, t, concludeDrop, openConflictDialogFor]);

  /**
   * The move-mode dialog was dismissed: no request was sent, so nothing
   * moved. The user already decided against the migration — the drop ends
   * with an honest info toast instead of the retry window.
   */
  const handleCancelDropMode = useCallback(() => {
    if (!dropModeData) return;
    setDropModeData(null);
    emitToast({ message: t('dropMoveCancelled'), type: 'info' });
    concludeDrop(dropSeq.current, 'moved');
  }, [dropModeData, t, concludeDrop]);

  return {
    dockDrop,
    handleDragEnd,
    handleDragCancel,
    conflictMoveData,
    conflictMoveMode,
    setConflictMoveMode,
    conflictApplyAll,
    setConflictApplyAll,
    handleConfirmConflictMove,
    handleConflictCancel,
    dropModeData,
    handleConfirmDropMode,
    handleCancelDropMode,
  };
}

/** The least the drag session needs to know about the item being dragged. */
export interface DockDragItem {
  type: 'repo' | 'dock';
}

/**
 * The App-level drag session: which item is being dragged and, once it is
 * released, the drop lifecycle of `useDockDrop`.
 *
 * A repository drag keeps the dock bar on screen by itself. Ending the drag
 * therefore clears the dragged item and starts the drop lifecycle in the same
 * update, so the bar passes from one to the other without a gap — and a drag
 * that is over never keeps the bar up through a stale "dragging" item.
 */
export function useDragSession<TDrag extends DockDragItem>(deps: DockDropDeps) {
  const {
    handleDragEnd: handleDockDrop,
    handleDragCancel: holdBarAfterDragCancel,
    ...drop
  } = useDockDrop(deps);
  const [activeDragItem, setActiveDragItem] = useState<TDrag | null>(null);

  const handleDragStart = useCallback((event: DragStartEvent) => {
    setActiveDragItem((event.active.data.current ?? null) as TDrag | null);
  }, []);

  const handleDragEnd = useCallback(async (event: DragEndEvent) => {
    setActiveDragItem(null);
    await handleDockDrop(event);
  }, [handleDockDrop]);

  const handleDragCancel = useCallback(() => {
    setActiveDragItem(null);
    holdBarAfterDragCancel();
  }, [holdBarAfterDragCancel]);

  return { ...drop, activeDragItem, handleDragStart, handleDragEnd, handleDragCancel };
}
