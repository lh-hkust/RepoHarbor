import { useCallback, useEffect, useRef, useState } from 'react';
import { parseServiceRateLimitRetry } from '../utils/accountRepoImport';

/**
 * Queue that adds listed repositories to a dock.
 *
 * The rows of the "import from account" dialog each need one or two
 * requests, and an import can hold hundreds of rows, so they are sent by a
 * queue instead of all at once: a few at a time, in order, until the row is
 * done. The queue owns what the dialog shows about every row — not processed,
 * in progress, added, failed with its reason — and it reports how the run
 * ended.
 *
 * Three situations need care:
 * - The user stops the run. Requests already sent are aborted, and their
 *   rows go back to "not processed" rather than "failed": nothing is known
 *   about them, and a later run may send them again. Rows not started yet are
 *   never sent.
 * - RepoHarbor answers with its own rate limit (a plain 429 without an error
 *   code, see `isServiceRateLimit`). The row is not at fault, so it is not
 *   failed: the queue stops sending, waits, and then continues with the same
 *   rows.
 * - The dialog is closed or its view is switched while a run is in progress.
 *   The queue is stopped, and nothing is written to React afterwards.
 */

/** What became of a row handed to the queue. `queued` is the "not processed" state of the dialog. */
export type RepoAddRowStatus = 'queued' | 'running' | 'success' | 'failed';

/** One row of the queue. */
export interface RepoAddQueueEntry {
  /** Identity of the row, shared with the list it comes from. */
  id: string;
  /** Sends the requests of the row. It is given the signal that stopping the queue aborts. */
  run: (signal: AbortSignal) => Promise<void>;
}

/** `succeeded`: every row was added. `failed`: at least one row failed. `cancelled`: the run was stopped. */
export type RepoAddRunOutcome = 'succeeded' | 'failed' | 'cancelled';

export interface RepoAddRunSummary {
  outcome: RepoAddRunOutcome;
  /** Rows handed to the run. */
  total: number;
  succeeded: number;
  failed: number;
}

export interface RepoAddQueueOptions {
  /** Requests in flight at once. Defaults to 3. */
  concurrency?: number;
  /** How long the queue waits after RepoHarbor answered with its own rate limit. Defaults to 60 seconds. */
  rateLimitPauseMs?: number;
}

/** Requests the queue has in flight at once at most. */
export const MAX_CONCURRENT_REPO_ADDS = 3;
/** Waiting time after RepoHarbor answered with its own rate limit. */
export const RATE_LIMIT_PAUSE_MS = 60_000;
/**
 * How long a stopped run waits for its in-flight requests to settle. They are
 * aborted, and a request answers an abort at once; the bound only makes sure
 * that a run never stays open because a request ignored its signal.
 */
export const CANCEL_GRACE_MS = 3000;

export interface RepoAddQueue {
  /**
   * Sends the rows one after another, a few at a time. Resolves once the run
   * has ended, or with null at once when a run is already in progress or
   * `entries` is empty.
   */
  run: (entries: readonly RepoAddQueueEntry[]) => Promise<RepoAddRunSummary | null>;
  /** Stops the run in progress: in-flight requests are aborted and the rows not started are dropped. */
  cancel: () => void;
  /** Stops the run in progress and forgets every row status, error and result. */
  reset: () => void;
  /** Status of each row a run was handed, by row id. */
  statuses: ReadonlyMap<string, RepoAddRowStatus>;
  /** Error of each failed row, by row id. */
  errors: ReadonlyMap<string, unknown>;
  /** True from the first request of a run until its last one has settled, a pause included. */
  running: boolean;
  /** Seconds left of the wait after a rate limit; 0 when the queue is not waiting. */
  waitSeconds: number;
  /** Outcome of the run that ended last. */
  summary: RepoAddRunSummary | null;
}

export function useRepoAddQueue({
  concurrency = MAX_CONCURRENT_REPO_ADDS,
  rateLimitPauseMs = RATE_LIMIT_PAUSE_MS,
}: RepoAddQueueOptions = {}): RepoAddQueue {
  const [statuses, setStatuses] = useState<ReadonlyMap<string, RepoAddRowStatus>>(() => new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, unknown>>(() => new Map());
  const [running, setRunning] = useState(false);
  const [waitSeconds, setWaitSeconds] = useState(0);
  const [summary, setSummary] = useState<RepoAddRunSummary | null>(null);

  /** Stops the run in progress; null while the queue is idle. Its argument ends the run at once, without waiting for in-flight requests. */
  const stopRef = useRef<((immediate: boolean) => void) | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopRef.current?.(true);
    };
  }, []);

  const setRowStatus = useCallback((id: string, status: RepoAddRowStatus) => {
    if (!mountedRef.current) return;
    setStatuses((prev) => {
      if (prev.get(id) === status) return prev;
      const next = new Map(prev);
      next.set(id, status);
      return next;
    });
  }, []);

  const setRowError = useCallback((id: string, error: unknown | undefined) => {
    if (!mountedRef.current) return;
    setErrors((prev) => {
      if (error === undefined ? !prev.has(id) : prev.get(id) === error) return prev;
      const next = new Map(prev);
      if (error === undefined) {
        next.delete(id);
      } else {
        next.set(id, error);
      }
      return next;
    });
  }, []);

  const run = useCallback(
    (entries: readonly RepoAddQueueEntry[]): Promise<RepoAddRunSummary | null> => {
      if (stopRef.current !== null || entries.length === 0) return Promise.resolve(null);

      return new Promise<RepoAddRunSummary>((resolve) => {
        const controller = new AbortController();
        /** Rows not sent yet, in order. */
        const waiting = [...entries];
        /** Rows that met the rate limit. Once the wait is over they are the first to be sent again. */
        const rateLimited: RepoAddQueueEntry[] = [];
        const concurrencyLimit = Math.max(1, Math.min(concurrency, entries.length));
        let inFlight = 0;
        let succeeded = 0;
        let failed = 0;
        let stopped = false;
        let settled = false;
        /** Timestamp until which nothing is sent; 0 while the queue is not waiting. */
        let pauseEndsAt = 0;
        let resumeTimer: ReturnType<typeof setTimeout> | null = null;
        let countdownTimer: ReturnType<typeof setInterval> | null = null;
        let graceTimer: ReturnType<typeof setTimeout> | null = null;

        const secondsLeft = () => Math.max(0, Math.ceil((pauseEndsAt - Date.now()) / 1000));

        const clearTimers = () => {
          if (resumeTimer !== null) clearTimeout(resumeTimer);
          if (countdownTimer !== null) clearInterval(countdownTimer);
          resumeTimer = null;
          countdownTimer = null;
          pauseEndsAt = 0;
          if (mountedRef.current) setWaitSeconds(0);
        };

        const settle = (outcome: RepoAddRunOutcome) => {
          if (settled) return;
          settled = true;
          clearTimers();
          if (graceTimer !== null) clearTimeout(graceTimer);
          graceTimer = null;
          stopRef.current = null;
          const result: RepoAddRunSummary = { outcome, total: entries.length, succeeded, failed };
          if (mountedRef.current) {
            setSummary(result);
            setRunning(false);
          }
          resolve(result);
        };

        /** Sends the next rows while the queue may, and ends the run when nothing is left. */
        const pump = () => {
          if (settled) return;
          if (stopped) {
            if (inFlight === 0) settle('cancelled');
            return;
          }
          while (pauseEndsAt === 0 && inFlight < concurrencyLimit && waiting.length > 0) {
            // A queue shorter than `entries` is the only source, so the entry exists.
            launch(waiting.shift() as RepoAddQueueEntry);
          }
          if (inFlight === 0 && waiting.length === 0 && rateLimited.length === 0) {
            settle(failed === 0 ? 'succeeded' : 'failed');
          }
        };

        /** Waits out the rate limit, then sends the rows that met it first. */
        const pause = (pauseMs: number) => {
          pauseEndsAt = Date.now() + pauseMs;
          if (resumeTimer !== null) clearTimeout(resumeTimer);
          if (countdownTimer !== null) clearInterval(countdownTimer);
          setWaitSeconds(secondsLeft());
          countdownTimer = setInterval(() => setWaitSeconds(secondsLeft()), 1000);
          resumeTimer = setTimeout(() => {
            resumeTimer = null;
            if (countdownTimer !== null) clearInterval(countdownTimer);
            countdownTimer = null;
            pauseEndsAt = 0;
            setWaitSeconds(0);
            waiting.unshift(...rateLimited.splice(0).reverse());
            pump();
          }, pauseMs);
        };

        const launch = (entry: RepoAddQueueEntry) => {
          inFlight += 1;
          setRowStatus(entry.id, 'running');
          setRowError(entry.id, undefined);
          let attempt: Promise<void>;
          try {
            attempt = Promise.resolve(entry.run(controller.signal));
          } catch (error) {
            attempt = Promise.reject(error);
          }
          attempt
            .then(
              () => {
                // A request that settled after the run ended belongs to no run any more.
                if (settled) return;
                succeeded += 1;
                setRowStatus(entry.id, 'success');
              },
              (error: unknown) => {
                if (settled) return;
                if (stopped) {
                  // Aborted by the stop: nothing is known about the row.
                  setRowStatus(entry.id, 'queued');
                  return;
                }
                const retrySeconds = parseServiceRateLimitRetry(error, Math.round(rateLimitPauseMs / 1000));
                if (retrySeconds !== null) {
                  rateLimited.push(entry);
                  setRowStatus(entry.id, 'queued');
                  pause(retrySeconds * 1000);
                  return;
                }
                failed += 1;
                setRowError(entry.id, error);
                setRowStatus(entry.id, 'failed');
              },
            )
            .finally(() => {
              inFlight -= 1;
              pump();
            });
        };

        stopRef.current = (immediate: boolean) => {
          if (settled) return;
          stopped = true;
          waiting.length = 0;
          rateLimited.length = 0;
          clearTimers();
          controller.abort();
          if (immediate || inFlight === 0) {
            settle('cancelled');
            return;
          }
          // The run ends once the aborted requests have answered. A request that
          // ignored its signal must not keep it open.
          graceTimer = setTimeout(() => settle('cancelled'), CANCEL_GRACE_MS);
        };

        for (const entry of entries) {
          setRowStatus(entry.id, 'queued');
          setRowError(entry.id, undefined);
        }
        if (mountedRef.current) {
          setSummary(null);
          setRunning(true);
        }
        pump();
      });
    },
    [concurrency, rateLimitPauseMs, setRowError, setRowStatus],
  );

  const cancel = useCallback(() => {
    stopRef.current?.(false);
  }, []);

  const reset = useCallback(() => {
    stopRef.current?.(true);
    setStatuses(new Map());
    setErrors(new Map());
    setSummary(null);
  }, []);

  // Leaving the page while rows are being added loses the rest of the import,
  // so the browser is asked to confirm it, as for a form with unsaved input.
  useEffect(() => {
    if (!running) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [running]);

  return { run, cancel, reset, statuses, errors, running, waitSeconds, summary };
}
