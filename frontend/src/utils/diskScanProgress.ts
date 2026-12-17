import type { DiskScanRunningState, DiskScanStatus, DiskScanStatusRecord } from '../domain';
import type { TranslationKey } from '../i18n';
import { formatSize } from './format';

/**
 * Pure state machine of the storage page's disk scan. It has no React and no
 * I/O: `useDiskScan` hands it the trigger answer, the SSE envelopes and the
 * status endpoint's answer, and the page renders what it returns.
 */

/** The scan block of the page: idle, the trigger request in flight, or one of the scan's own phases. */
export type DiskScanStatusValue = 'idle' | 'requesting' | DiskScanRunningState;

const RUNNING_PHASES: readonly DiskScanRunningState[] = ['waiting', 'scanning', 'finalizing'];

/** `item_id` of the pseudo item the legacy `sync_*` events of a disk scan are tagged with. */
const SNAPSHOT_ITEM_ID = 'snapshot';

/** An estimate is shown only once the walk has run this long; sooner than that the rate is noise. */
export const DISK_SCAN_ETA_MIN_ELAPSED_SECS = 3;
/** Estimates are rounded up to this many seconds so the figure does not jitter with every event. */
export const DISK_SCAN_ETA_STEP_SECS = 5;
/** The percent shown never reaches 100: the block disappears when the scan ends. */
export const DISK_SCAN_MAX_PERCENT = 99;
/** Longest current path shown in full; the server already caps the path at 120 characters. */
export const DISK_SCAN_PATH_MAX_LENGTH = 80;

/**
 * One reading of a running scan, merged from an `operation_progress` event or
 * from the status record. Every counter is cumulative for the whole scan.
 */
export interface DiskScanSample {
  taskId: string;
  phase: DiskScanRunningState;
  docksDone: number;
  docksTotal: number;
  /** Id, name and 1-based index of the dock being walked; null while no dock is active. */
  dockId: string | null;
  dockName: string | null;
  dockIndex: number | null;
  filesScanned: number;
  bytesScanned: number;
  /** Sum of the previous snapshot's dock sizes; null when it cannot be estimated. */
  totalBytesExpected: number | null;
  /** Relative to the dock root and truncated by the server. */
  currentPath: string | null;
  /** Number of entries that could not be read. */
  errors: number;
  lastError: string | null;
  /** Seconds since the walk started, excluding the waiting phase. */
  elapsedSecs: number;
}

export type DiskScanNoticeKind = 'info' | 'warning' | 'error';

/** What the page tells the user once a scan ended, or why a trigger request was refused. */
export interface DiskScanNotice {
  kind: DiskScanNoticeKind;
  /** Message key. The page replaces `{count}`, and for `storageScanFailed` `{reason}` with `t(reasonKey)`. */
  key: TranslationKey;
  /** Unreadable locations behind `storageScanCompletedWithErrors`; null otherwise. */
  count: number | null;
  /** Message key of the failure reason behind `storageScanFailed`; null otherwise. */
  reasonKey: TranslationKey | null;
  /** The server's own error text for a second line; it only ever holds relative paths. */
  detail: string | null;
}

export interface DiskScanState {
  status: DiskScanStatusValue;
  /** Task being followed; null until the trigger answer, an event or a status record names one. */
  taskId: string | null;
  /** Latest reading while a scan runs; null before the first one and once it ended. */
  sample: DiskScanSample | null;
  notice: DiskScanNotice | null;
  /**
   * The scan that settled last. A fresh object per settled scan, so the page
   * can tell a completion it has to refresh for from a repeated report of the
   * same one.
   */
  lastSettlement: { taskId: string | null } | null;
  /**
   * `lastSettlement` came from the legacy `sync_completed` event, which
   * carries no outcome: the outcome event or the status record of the same
   * task may still complete the notice.
   */
  settledByLegacy: boolean;
}

/** Everything that moves the state: the user's click, the trigger answer, one SSE envelope, the status answer. */
export type DiskScanInput =
  | { kind: 'start' }
  | { kind: 'accepted'; taskId: string | null }
  | { kind: 'rejected'; conflict: boolean }
  | { kind: 'message'; message: unknown }
  | { kind: 'status'; status: DiskScanStatus }
  | { kind: 'status_failed' }
  | { kind: 'dismiss' };

/** A disk scan event extracted from one SSE envelope. */
export type DiskScanMessage =
  | { kind: 'progress'; taskId: string; sample: DiskScanSample }
  | { kind: 'outcome'; taskId: string; outcome: DiskScanOutcomeView }
  | { kind: 'legacy_completed' }
  | { kind: 'legacy_failed'; error: string | null };

/** The fields of a scan outcome the notices are built from; a missing field reads as absent. */
export interface DiskScanOutcomeView {
  success: boolean;
  errors: number;
  lastError: string | null;
  errorCode: string | null;
  error: string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** A finite non-negative number; anything else reads as zero. */
function readCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
}

/** A finite non-negative number; anything else reads as absent. */
function readOptionalCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : null;
}

/** A non-empty string; anything else reads as absent, including the empty id that means "no dock". */
function readName(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function readPhase(value: unknown): DiskScanRunningState | null {
  return RUNNING_PHASES.find(phase => phase === value) ?? null;
}

function sampleFromEvent(data: Record<string, unknown>): DiskScanSample | null {
  const phase = readPhase(data.phase);
  const taskId = readName(data.task_id);
  // The nested `scan` object is what tells a disk scan from every other
  // operation that reports through `operation_progress`.
  if (phase === null || taskId === null || !isRecord(data.scan)) return null;
  const scan = data.scan;
  return {
    taskId,
    phase,
    docksDone: readCount(data.current),
    docksTotal: readCount(data.total),
    dockId: readName(data.dock_id),
    dockName: readName(scan.dock_name),
    dockIndex: readOptionalCount(scan.dock_index),
    filesScanned: readCount(scan.files_scanned),
    bytesScanned: readCount(scan.bytes_scanned),
    totalBytesExpected: readOptionalCount(scan.total_bytes_expected),
    currentPath: readName(scan.current_path),
    errors: readCount(scan.errors),
    lastError: readName(scan.last_error),
    elapsedSecs: readCount(scan.elapsed_secs),
  };
}

function sampleFromRecord(record: DiskScanStatusRecord, phase: DiskScanRunningState, taskId: string): DiskScanSample {
  const docksDone = readCount(record.docks_done);
  const docksTotal = readCount(record.docks_total);
  const dockId = readName(record.current_dock_id);
  return {
    taskId,
    phase,
    docksDone,
    docksTotal,
    dockId,
    dockName: readName(record.current_dock_name),
    // The record carries no dock index: a dock is active only before the last one is done.
    dockIndex: dockId !== null && docksDone < docksTotal ? docksDone + 1 : null,
    filesScanned: readCount(record.files_scanned),
    bytesScanned: readCount(record.bytes_scanned),
    totalBytesExpected: readOptionalCount(record.total_bytes_expected),
    currentPath: readName(record.current_path),
    errors: readCount(record.errors),
    lastError: readName(record.last_error),
    elapsedSecs: readCount(record.elapsed_secs),
  };
}

/**
 * The server names a dock only while it walks one, so a reading without an
 * active dock (the finalizing phase) keeps the dock the scan was last seen
 * on and the heading above the numbers stays readable.
 */
function mergeSample(state: DiskScanState, incoming: DiskScanSample): DiskScanSample {
  const previous = state.taskId === incoming.taskId ? state.sample : null;
  if (previous === null || incoming.dockName !== null || incoming.dockIndex !== null) return incoming;
  return { ...incoming, dockId: previous.dockId, dockName: previous.dockName, dockIndex: previous.dockIndex };
}

function readOutcome(success: boolean, summary: unknown): DiskScanOutcomeView {
  const source = isRecord(summary) ? summary : {};
  return {
    success,
    errors: readCount(source.errors),
    lastError: readName(source.last_error),
    errorCode: readName(source.error_code),
    error: readName(source.error),
  };
}

/**
 * Message key naming why a scan failed. The completion a background panic
 * emits carries no error code, so a missing one reads as the internal error.
 * An aborted scan is not a failure with a reason: it gets its own notice.
 */
export function diskScanFailureReasonKey(errorCode: string | null): TranslationKey {
  switch (errorCode) {
    case 'list_docks_failed':
      return 'storageScanErrorCodeListDocks';
    case 'walk_failed':
      return 'storageScanErrorCodeWalk';
    default:
      return 'storageScanErrorCodePanicked';
  }
}

/**
 * The notice of a scan the service aborted before it had a result. It is an
 * error (the scan can be started again), with the service's own text as the
 * second line.
 */
function abortedNotice(outcome: DiskScanOutcomeView): DiskScanNotice {
  return {
    kind: 'error',
    key: 'storageScanAborted',
    count: null,
    reasonKey: null,
    detail: outcome.error,
  };
}

function failureNotice(outcome: DiskScanOutcomeView): DiskScanNotice {
  // The scan was stopped before it could finish; that is not a failure of
  // what it scanned, so it is not reported as one.
  if (outcome.errorCode === 'aborted') return abortedNotice(outcome);
  return {
    kind: 'error',
    key: 'storageScanFailed',
    count: null,
    reasonKey: diskScanFailureReasonKey(outcome.errorCode),
    detail: outcome.error,
  };
}

function noticeFromOutcome(outcome: DiskScanOutcomeView): DiskScanNotice | null {
  if (!outcome.success) return failureNotice(outcome);
  if (outcome.errors > 0) {
    return {
      kind: 'warning',
      key: 'storageScanCompletedWithErrors',
      count: outcome.errors,
      reasonKey: null,
      detail: outcome.lastError,
    };
  }
  return null;
}

function noticeFromRecord(record: DiskScanStatusRecord): DiskScanNotice | null {
  if (record.state === 'failed') return failureNotice(readOutcome(false, record.outcome));
  return noticeFromOutcome(readOutcome(true, record.outcome));
}

/**
 * Extracts the disk scan event of one SSE envelope. The stream wraps every
 * event as `{ id, type, data, timestamp }`, so a payload without that envelope
 * (a flat task event, keep-alive text, a malformed message) is not a scan event.
 */
export function parseDiskScanMessage(message: unknown): DiskScanMessage | null {
  if (!isRecord(message) || typeof message.type !== 'string' || !isRecord(message.data)) return null;
  const data = message.data;
  if (message.type === 'operation_progress') {
    const sample = sampleFromEvent(data);
    return sample === null ? null : { kind: 'progress', taskId: sample.taskId, sample };
  }
  if (message.type === 'operation_completed') {
    const taskId = readName(data.task_id);
    if (taskId === null || typeof data.success !== 'boolean') return null;
    return { kind: 'outcome', taskId, outcome: readOutcome(data.success, data.summary) };
  }
  if (message.type === 'sync_completed' && data.item_id === SNAPSHOT_ITEM_ID) {
    return { kind: 'legacy_completed' };
  }
  if (message.type === 'sync_failed' && data.item_id === SNAPSHOT_ITEM_ID) {
    return { kind: 'legacy_failed', error: readName(data.error) };
  }
  return null;
}

export function initialDiskScanState(): DiskScanState {
  return {
    status: 'idle',
    taskId: null,
    sample: null,
    notice: null,
    lastSettlement: null,
    settledByLegacy: false,
  };
}

/** True for the three phases of a running scan; `idle` and `requesting` are not running. */
export function isDiskScanRunning(status: DiskScanStatusValue): status is DiskScanRunningState {
  return status !== 'idle' && status !== 'requesting';
}

/** True while `state` follows no task in particular, or exactly `taskId`. */
function follows(state: DiskScanState, taskId: string): boolean {
  return state.taskId === null || state.taskId === taskId;
}

/** True for a scan that ended on this page already: a reading of it that arrives later is not a scan that runs. */
function isSettled(state: DiskScanState, taskId: string): boolean {
  return state.lastSettlement?.taskId === taskId;
}

/** Ends the followed scan: back to idle, with the notice its result deserves. */
function settle(state: DiskScanState, taskId: string | null, notice: DiskScanNotice | null, byLegacy: boolean): DiskScanState {
  return {
    ...state,
    status: 'idle',
    taskId: null,
    sample: null,
    notice,
    lastSettlement: { taskId },
    settledByLegacy: byLegacy,
  };
}

function acceptScan(state: DiskScanState, taskId: string | null): DiskScanState {
  if (isDiskScanRunning(state.status)) {
    if (taskId !== null && state.taskId !== taskId) {
      // The 202 is authoritative: a scan joined through its events in the
      // meantime has ended, so the requested one is the scan to follow.
      return { ...state, status: 'waiting', taskId, sample: null, notice: null };
    }
    // The scan's own events already put the page on it; only the notice goes.
    return state.notice === null ? state : { ...state, notice: null };
  }
  return { ...state, status: 'waiting', taskId, sample: null, notice: null };
}

function rejectScan(state: DiskScanState, conflict: boolean): DiskScanState {
  if (conflict) {
    // Another scan holds the slot. The hook follows up with one status query
    // to join it, or to return to idle once that scan has just ended.
    return { ...state, notice: { kind: 'info', key: 'storageScanAlreadyInProgress', count: null, reasonKey: null, detail: null } };
  }
  const notice: DiskScanNotice = { kind: 'error', key: 'storageSnapshotFailed', count: null, reasonKey: null, detail: null };
  // A scan joined through its events in the meantime keeps running; only the request for this one failed.
  return state.status === 'requesting'
    ? { ...state, status: 'idle', taskId: null, sample: null, notice }
    : { ...state, notice };
}

function applyMessage(state: DiskScanState, message: DiskScanMessage | null): DiskScanState {
  if (message === null) return state;
  if (message.kind === 'progress') {
    // While a scan is followed, only its own events count: other operations
    // report through `operation_progress` as well. From any other state the
    // event is adopted, since a scheduled or elsewhere started scan is running.
    if (isDiskScanRunning(state.status) && !follows(state, message.taskId)) return state;
    // A reading of a scan that ended already can still arrive after its outcome
    // (the stream delivers it late, the status endpoint repeats it): putting
    // the page back on that scan would disable the button until a reload, as
    // the scan's end was handled and will not be reported again.
    if (isSettled(state, message.taskId)) return state;
    return { ...state, status: message.sample.phase, taskId: message.taskId, sample: mergeSample(state, message.sample) };
  }
  if (message.kind === 'outcome') {
    if (isDiskScanRunning(state.status)) {
      return follows(state, message.taskId)
        ? settle(state, message.taskId, noticeFromOutcome(message.outcome), false)
        : state;
    }
    if (state.status === 'idle' && state.settledByLegacy && state.lastSettlement?.taskId === message.taskId) {
      // The legacy event already ended this scan; its outcome only completes the notice.
      return { ...state, notice: noticeFromOutcome(message.outcome), settledByLegacy: false };
    }
    return state;
  }
  if (message.kind === 'legacy_completed') {
    return isDiskScanRunning(state.status) ? settle(state, state.taskId, null, true) : state;
  }
  // A scan aborted without an outcome event: the page is released and told
  // that the scan was aborted, with the service's text as the second line.
  // The legacy event names no error code; the settlement is marked as legacy
  // all the same, letting the outcome event or the status record of the same
  // task name the precise reason without settling the scan a second time.
  return isDiskScanRunning(state.status)
    ? settle(
        state,
        state.taskId,
        abortedNotice({ success: false, errors: 0, lastError: null, errorCode: 'aborted', error: message.error }),
        true,
      )
    : state;
}

function applyStatus(state: DiskScanState, status: DiskScanStatus): DiskScanState {
  if (!isRecord(status)) return state;
  if (status.state === 'idle') {
    // The service keeps no record: it never kept one, or it restarted and
    // the scan ended with it.
    return state.status === 'idle' ? state : { ...state, status: 'idle', taskId: null, sample: null };
  }
  const taskId = readName(status.task_id);
  if (taskId === null) return state;
  const phase = readPhase(status.state);
  if (phase !== null) {
    // The same guard as for a late event: a running record of a scan that
    // ended on this page already is not adopted.
    if (isSettled(state, taskId)) return state;
    return { ...state, status: phase, taskId, sample: mergeSample(state, sampleFromRecord(status, phase, taskId)) };
  }
  if (status.state === 'completed' || status.state === 'failed') {
    if (state.lastSettlement?.taskId === taskId) {
      // Settled already. A legacy settle left the notice incomplete, and this record holds the outcome.
      if (state.settledByLegacy && state.status === 'idle') {
        return { ...state, notice: noticeFromRecord(status), settledByLegacy: false };
      }
      return state;
    }
    return settle(state, taskId, noticeFromRecord(status), false);
  }
  return state;
}

/**
 * Moves the scan state by one input and returns the next state. An input that
 * changes nothing returns `state` itself, so callers can skip the re-render.
 */
export function reduceDiskScan(state: DiskScanState, input: DiskScanInput): DiskScanState {
  switch (input.kind) {
    case 'start':
      // A new scan clears the notice of the previous one.
      return { ...state, status: 'requesting', taskId: null, sample: null, notice: null };
    case 'accepted':
      return acceptScan(state, input.taskId);
    case 'rejected':
      return rejectScan(state, input.conflict);
    case 'message':
      return applyMessage(state, parseDiskScanMessage(input.message));
    case 'status':
      return applyStatus(state, input.status);
    case 'status_failed':
      // Only a page waiting for this answer to learn what a refused trigger
      // left running has to fall back; it returns to idle so the button works again.
      return state.status === 'requesting' ? { ...state, status: 'idle', taskId: null, sample: null } : state;
    case 'dismiss':
      return state.notice === null ? state : { ...state, notice: null };
  }
}

/**
 * Share of the expected bytes scanned, floored and capped at 99: the block
 * disappears when the scan ends, so 100 is never shown. Null when the total
 * cannot be estimated (a first scan), which renders an indeterminate bar.
 */
export function diskScanPercent(sample: DiskScanSample | null): number | null {
  const total = sample?.totalBytesExpected ?? null;
  if (sample === null || total === null || total <= 0) return null;
  return Math.min(DISK_SCAN_MAX_PERCENT, Math.floor((Math.max(0, sample.bytesScanned) / total) * 100));
}

/**
 * Seconds the rest of the scan is expected to take, rounded up to a multiple
 * of `DISK_SCAN_ETA_STEP_SECS`. Null unless the total can be estimated,
 * something was scanned, the walk has run for `DISK_SCAN_ETA_MIN_ELAPSED_SECS`
 * and something is still left.
 */
export function diskScanEtaSeconds(sample: DiskScanSample | null): number | null {
  const total = sample?.totalBytesExpected ?? null;
  if (sample === null || total === null || total <= 0) return null;
  if (sample.bytesScanned <= 0 || sample.elapsedSecs < DISK_SCAN_ETA_MIN_ELAPSED_SECS) return null;
  const remaining = total - sample.bytesScanned;
  if (remaining <= 0) return null;
  // Rounded to the millisecond first, so an exact multiple of the step is not pushed past it by float noise.
  const millis = Math.round(((remaining * sample.elapsedSecs) / sample.bytesScanned) * 1000);
  if (millis <= 0) return null;
  return Math.ceil(millis / (DISK_SCAN_ETA_STEP_SECS * 1000)) * DISK_SCAN_ETA_STEP_SECS;
}

/** An estimate as `m:ss`, or as `h:mm:ss` from one hour up. */
export function formatDiskScanEta(seconds: number): string {
  const total = Math.max(0, Math.round(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secondsOfMinute = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(secondsOfMinute).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${minutes}:${ss}`;
}

/**
 * Shortens a current path from the front, the way the server does, so the end
 * of the path (the entry being read) stays visible.
 */
export function truncateDiskScanPath(
  path: string | null,
  maxLength: number = DISK_SCAN_PATH_MAX_LENGTH,
): string | null {
  if (path === null || path.length <= maxLength) return path;
  return `…${path.slice(path.length - maxLength + 1)}`;
}

/** A file count with the digit grouping the dock list uses. */
export function formatDiskScanFileCount(count: number): string {
  return count.toLocaleString('en-US');
}

/** The scanned bytes in the unit ladder the rest of the storage page uses. */
export function formatDiskScanSize(bytes: number): string {
  return formatSize(bytes);
}
