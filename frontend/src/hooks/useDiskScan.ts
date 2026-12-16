import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { logger } from '../utils/logger';
import {
  diskScanEtaSeconds,
  diskScanPercent,
  formatDiskScanEta,
  formatDiskScanFileCount,
  formatDiskScanSize,
  initialDiskScanState,
  reduceDiskScan,
  type DiskScanInput,
  type DiskScanNotice,
  type DiskScanSample,
  type DiskScanState,
  type DiskScanStatusValue,
} from '../utils/diskScanProgress';
import { useSseReconnect, type ConnectionState } from './useSseReconnect';

const SSE_URL = '/api/events/stream';

/**
 * Module level on purpose: useSseReconnect keys its subscription on the array
 * identity, so an inline literal would tear down and reopen the event stream
 * on every render and drop the events emitted in between. The scan reports
 * through `operation_progress` and `operation_completed`. The legacy `sync_*`
 * events of the `snapshot` item are listened for as well, so a service that
 * does not emit the outcome event still ends the scan: `sync_completed` when
 * it wrote a snapshot, `sync_failed` when it aborted the round without one.
 */
export const DISK_SCAN_SSE_EVENT_TYPES: string[] = ['operation_progress', 'operation_completed', 'sync_completed', 'sync_failed'];

export interface UseDiskScanOptions {
  /**
   * Called once per settled scan, whether it succeeded, succeeded with read
   * errors or failed. The page re-fetches its data here: a failed scan may
   * have written the snapshot of some docks already.
   */
  onFinished?: () => void;
}

export interface UseDiskScanResult {
  /** `idle` while nothing is requested or running; the other values follow the request and the scan's phases. */
  status: DiskScanStatusValue;
  /** True from the click until the scan ended: the scan button is disabled and `aria-busy`. */
  busy: boolean;
  /** Latest reading of the running scan; null before the first one and once it ended. */
  sample: DiskScanSample | null;
  /** Share of the expected bytes scanned, 0 to 99; null when the total cannot be estimated (indeterminate bar). */
  percent: number | null;
  /** Seconds the rest of the scan is expected to take, rounded up to 5; null when it cannot be estimated. */
  etaSeconds: number | null;
  /** The estimate as `m:ss`, or `h:mm:ss` from an hour up; null whenever `etaSeconds` is. */
  etaLabel: string | null;
  /** Files scanned so far, with digit grouping; null without a reading. */
  filesLabel: string | null;
  /** Bytes scanned so far in the page's unit ladder; null without a reading. */
  sizeLabel: string | null;
  /** What to tell the user once a scan ended or a request was refused; null after a clean success. */
  notice: DiskScanNotice | null;
  /**
   * State of the event stream. The numbers shown freeze while it is down;
   * the status endpoint fills in what it missed once it returns.
   */
  connectionState: ConnectionState;
  /**
   * Starts a scan: requests it and follows it; the notice of the previous scan
   * goes. Resolves to true once the service accepted the request, and to false
   * when it refused or failed it.
   */
  startScan: () => Promise<boolean>;
  /** Closes the notice. */
  dismissNotice: () => void;
}

/**
 * Follows the disk scan for the storage page: the scan the user starts here,
 * and the one a schedule or another page started that is already running.
 *
 * The state lives in the pure reducer `reduceDiskScan`. This hook feeds it the
 * trigger answer, the event stream and the status endpoint, which it asks on
 * mount and whenever the stream comes back, because the stream does not
 * replay what was emitted while it was down.
 */
export function useDiskScan({ onFinished }: UseDiskScanOptions = {}): UseDiskScanResult {
  const [state, setState] = useState<DiskScanState>(initialDiskScanState);
  // Every input is reduced against the latest state, also for events that
  // arrive between a setState and the render it schedules.
  const stateRef = useRef(state);
  const onFinishedRef = useRef(onFinished);
  onFinishedRef.current = onFinished;
  // A scan that ends once the page unmounted must not reach the page's callback.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const dispatch = useCallback((input: DiskScanInput) => {
    const prev = stateRef.current;
    const next = reduceDiskScan(prev, input);
    if (next === prev) return;
    stateRef.current = next;
    if (!mountedRef.current) return;
    setState(next);
    // A new settlement object marks a scan that just ended; a repeated report of
    // an old one keeps the previous object and refreshes nothing.
    if (next.lastSettlement !== prev.lastSettlement) onFinishedRef.current?.();
  }, []);

  const statusQueryRef = useRef<Promise<void> | null>(null);
  const refreshStatus = useCallback((): Promise<void> => {
    // Mount and the first connection ask at nearly the same moment: one request answers both.
    if (statusQueryRef.current !== null) return statusQueryRef.current;
    const query = (async () => {
      try {
        const status = await api.getStorageSnapshotStatus();
        dispatch({ kind: 'status', status });
      } catch (e) {
        logger.warn('storage stats: scan status query failed:', e);
        dispatch({ kind: 'status_failed' });
      }
    })();
    statusQueryRef.current = query.finally(() => {
      statusQueryRef.current = null;
    });
    return statusQueryRef.current;
  }, [dispatch]);

  const handleMessage = useCallback((message: unknown) => {
    dispatch({ kind: 'message', message });
  }, [dispatch]);

  const subscription = useSseReconnect(SSE_URL, handleMessage, DISK_SCAN_SSE_EVENT_TYPES);
  // A useSseReconnect replaced by one that returns nothing leaves the stream
  // "reconnecting", so only the query on mount is made.
  const connectionState: ConnectionState = subscription?.connectionState ?? 'reconnecting';

  const wasConnectedRef = useRef(false);
  useEffect(() => {
    const connected = connectionState === 'connected';
    if (connected && !wasConnectedRef.current) void refreshStatus();
    wasConnectedRef.current = connected;
  }, [connectionState, refreshStatus]);

  // Entering the page asks once: a scan that is already running is joined, and
  // one that ended while the page was closed raises its notice.
  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  const startScan = useCallback(async (): Promise<boolean> => {
    dispatch({ kind: 'start' });
    try {
      const accepted = await api.triggerStorageSnapshot();
      // An answer without a task id is still accepted: the scan's events are
      // then followed without a task to match them against.
      const taskId = typeof accepted?.task_id === 'string' ? accepted.task_id : null;
      dispatch({ kind: 'accepted', taskId });
      return true;
    } catch (e) {
      // Keyed on the HTTP status like the page's trigger handler. It is read
      // off the error itself rather than its class, so a 409 is recognised
      // however the error object was created.
      const conflict = typeof e === 'object' && e !== null && (e as { status?: unknown }).status === 409;
      if (!conflict) logger.error('storage stats: snapshot failed:', e);
      dispatch({ kind: 'rejected', conflict });
      // The scan that refused this one is joined from the status endpoint,
      // unless it has just ended, in which case the page returns to idle.
      if (conflict) void refreshStatus();
      return false;
    }
  }, [dispatch, refreshStatus]);

  const dismissNotice = useCallback(() => {
    dispatch({ kind: 'dismiss' });
  }, [dispatch]);

  const { status, sample, notice } = state;
  const etaSeconds = diskScanEtaSeconds(sample);

  return useMemo(() => ({
    status,
    busy: status !== 'idle',
    sample,
    percent: diskScanPercent(sample),
    etaSeconds,
    etaLabel: etaSeconds === null ? null : formatDiskScanEta(etaSeconds),
    filesLabel: sample === null ? null : formatDiskScanFileCount(sample.filesScanned),
    sizeLabel: sample === null ? null : formatDiskScanSize(sample.bytesScanned),
    notice,
    connectionState,
    startScan,
    dismissNotice,
  }), [status, sample, etaSeconds, notice, connectionState, startScan, dismissNotice]);
}
