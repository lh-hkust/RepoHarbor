import type { ToastItem, ToastType } from '../components/Toast';

/**
 * T3: short-window aggregation of same-group success toasts. When several
 * sync items succeed within a few seconds, their identical "Sync completed"
 * toasts stack up at the same anchor. Grouped successes instead merge into
 * the first toast of their burst, which rewrites its message into a count
 * ("N sync item(s) completed") while keeping its queue id — so the rendered
 * Snackbar never remounts and its auto-hide timer never restarts.
 */

/** Aggregation window: same-group successes within this many milliseconds of the burst's first toast merge into it. */
export const TOAST_AGGREGATION_WINDOW_MS = 2000;

/** The only aggregation group today: the sync success toasts of T3's eight call sites. */
export const SYNC_COMPLETED_TOAST_GROUP = 'sync-completed';

/** A toast on its way into the queue, with its queue id already assigned by the caller. */
export interface AggregatableToast {
  id: number;
  message: string;
  type: ToastType;
  action?: { label: string; route?: string };
  retryAfter?: number;
  /** Aggregation group; only grouped success toasts participate in merging. */
  group?: string;
}

/** Renders the merged message for a burst of `count` same-group successes. */
export type AggregatedCountMessage = (count: number) => string;

/**
 * Applies one incoming toast to the queue with short-window aggregation.
 *
 * Only `type === 'success'` toasts carrying a `group` participate. A grouped
 * success whose burst is still inside the window (`nowMs - burstStartedAt <
 * TOAST_AGGREGATION_WINDOW_MS`, strictly) merges into that burst's queue
 * entry: the entry keeps its id, `burstStartedAt` and type, its count grows
 * and its message becomes `formatCountMessage(count)`. Everything else —
 * errors, warnings, infos, groupless or differently-grouped toasts, and
 * grouped successes whose window already elapsed — appends as a new entry;
 * an appended grouped success opens a fresh burst (`count: 1`,
 * `burstStartedAt: nowMs`).
 *
 * Pure with respect to time: the caller passes `nowMs` explicitly, so the
 * window math is deterministic under fake timers and direct unit tests.
 */
export function applyToastAggregation(
  queue: ToastItem[],
  incoming: AggregatableToast,
  nowMs: number,
  formatCountMessage: AggregatedCountMessage,
): ToastItem[] {
  const groupable = incoming.type === 'success' && incoming.group !== undefined;
  if (groupable) {
    // Scan from the end so a burst opened later wins over an earlier one.
    for (let i = queue.length - 1; i >= 0; i--) {
      const candidate = queue[i];
      if (candidate.type !== 'success' || candidate.group !== incoming.group) continue;
      const startedAt = candidate.burstStartedAt;
      if (startedAt === undefined || nowMs - startedAt >= TOAST_AGGREGATION_WINDOW_MS) continue;
      const count = (candidate.count ?? 1) + 1;
      const next = [...queue];
      next[i] = { ...candidate, count, message: formatCountMessage(count) };
      return next;
    }
  }
  const entry: ToastItem = groupable
    ? { ...incoming, count: 1, burstStartedAt: nowMs }
    : { ...incoming };
  return [...queue, entry];
}
