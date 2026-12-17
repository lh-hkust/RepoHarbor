import { describe, expect, it } from 'vitest';
import type { DiskScanOutcome, DiskScanStatusRecord } from '../domain';
import { translations } from '../i18n';
import {
  DISK_SCAN_ETA_MIN_ELAPSED_SECS,
  diskScanEtaSeconds,
  diskScanPercent,
  formatDiskScanEta,
  formatDiskScanFileCount,
  initialDiskScanState,
  reduceDiskScan,
  truncateDiskScanPath,
  type DiskScanSample,
  type DiskScanState,
} from '../utils/diskScanProgress';

/**
 * SP-F1 F-T1a-i: the disk scan state machine in `utils/diskScanProgress.ts`,
 * driven with the event and record shapes of design 06b sections 3.4 and 3.8.
 */

let eventSeq = 0;

/** The envelope the event stream sends: every scan field lives inside `data`. */
function envelope(type: string, data: Record<string, unknown>) {
  eventSeq += 1;
  return { id: `evt-${eventSeq}`, type, data, timestamp: '2026-12-16T06:00:00.123456+00:00' };
}

/** The `scan` object of design 3.4, with the numbers of its example. */
const SCAN = {
  dock_name: 'RepoHarbor',
  dock_index: 1,
  files_scanned: 20480,
  bytes_scanned: 3145728000,
  total_bytes_expected: 9857300143,
  current_path: 'github.com/octocat/hello-world/.git/objects',
  errors: 0,
  last_error: null,
  elapsed_secs: 12.5,
};

const CLEAN_OUTCOME: DiskScanOutcome = {
  success: true,
  docks_total: 1,
  docks_done: 1,
  docks_failed: [],
  files_count: 54603,
  total_size: 9857300143,
  errors: 0,
  last_error: null,
  duration_secs: 14.2,
  error_code: null,
  error: null,
};

/** An `operation_progress` event of a disk scan; `outer` and `scan` override the shared and the nested fields. */
function progressEvent(taskId: string, outer: Record<string, unknown> = {}, scan: Record<string, unknown> = {}) {
  return envelope('operation_progress', {
    task_id: taskId,
    dock_id: '3814108c-6695-403e-83ae-b5ea6af8772d',
    phase: 'scanning',
    current: 0,
    total: 1,
    message: null,
    ...outer,
    scan: { ...SCAN, ...scan },
  });
}

/** An `operation_completed` event whose summary is a clean outcome with `overrides` applied. */
function completedEvent(taskId: string, overrides: Partial<DiskScanOutcome> = {}, success = true) {
  const summary: DiskScanOutcome = { ...CLEAN_OUTCOME, ...overrides };
  return envelope('operation_completed', { task_id: taskId, dock_id: '', success, summary });
}

/** The completion a background panic emits: `success` false and a summary that holds only `error`. */
function panickedEvent(taskId: string, error: string) {
  return envelope('operation_completed', { task_id: taskId, dock_id: '', success: false, summary: { error } });
}

/** A record of the status endpoint (design 3.8). */
function statusRecord(
  state: DiskScanStatusRecord['state'],
  taskId: string,
  outcome: DiskScanOutcome | null = null,
  overrides: Partial<DiskScanStatusRecord> = {},
): DiskScanStatusRecord {
  return {
    state,
    task_id: taskId,
    started_at: '2026-12-16T06:00:00.123456+00:00',
    docks_total: 1,
    docks_done: 0,
    current_dock_id: '3814108c-6695-403e-83ae-b5ea6af8772d',
    current_dock_name: 'RepoHarbor',
    files_scanned: 20480,
    bytes_scanned: 3145728000,
    total_bytes_expected: 9857300143,
    current_path: 'github.com/octocat/hello-world/.git/objects',
    errors: 0,
    last_error: null,
    elapsed_secs: 12.5,
    outcome,
    ...overrides,
  };
}

/** The page after the trigger request was accepted for `taskId`. */
function waitingFor(taskId = 'task-1'): DiskScanState {
  return reduceDiskScan(reduceDiskScan(initialDiskScanState(), { kind: 'start' }), { kind: 'accepted', taskId });
}

const sample: DiskScanSample = {
  taskId: 'task-1',
  phase: 'scanning',
  docksDone: 0,
  docksTotal: 1,
  dockId: '3814108c-6695-403e-83ae-b5ea6af8772d',
  dockName: 'RepoHarbor',
  dockIndex: 1,
  filesScanned: 20480,
  bytesScanned: 800,
  totalBytesExpected: 1000,
  currentPath: 'github.com/octocat/hello-world/.git/objects',
  errors: 0,
  lastError: null,
  elapsedSecs: 40,
};

describe('diskScanProgress state machine', () => {
  it('goes from idle through requesting to waiting and back to idle', () => {
    const idle = initialDiskScanState();
    expect(idle.status).toBe('idle');

    const requesting = reduceDiskScan(idle, { kind: 'start' });
    expect(requesting.status).toBe('requesting');

    const waiting = reduceDiskScan(requesting, { kind: 'accepted', taskId: 'task-1' });
    expect(waiting.status).toBe('waiting');
    expect(waiting.taskId).toBe('task-1');

    const ended = reduceDiskScan(waiting, { kind: 'message', message: completedEvent('task-1') });
    expect(ended.status).toBe('idle');
    expect(ended.taskId).toBeNull();
    expect(ended.notice).toBeNull();
    expect(ended.lastSettlement).toEqual({ taskId: 'task-1' });
  });

  it('ignores progress events that belong to another task', () => {
    const waiting = waitingFor();

    // Another operation reports through operation_progress with its own task id.
    expect(reduceDiskScan(waiting, { kind: 'message', message: progressEvent('task-2') })).toBe(waiting);
    expect(
      reduceDiskScan(waiting, {
        kind: 'message',
        message: completedEvent('task-2', { success: false, error_code: 'walk_failed' }, false),
      }),
    ).toBe(waiting);

    // The legacy completion of another pseudo item is not the scan either.
    const foreignLegacy = envelope('sync_completed', { dock_id: 'dock-9', item_id: 'item-9', duration_secs: 1 });
    expect(reduceDiskScan(waiting, { kind: 'message', message: foreignLegacy })).toBe(waiting);

    // Once the followed task reports, its event counts.
    expect(reduceDiskScan(waiting, { kind: 'message', message: progressEvent('task-1') }).status).toBe('scanning');
  });

  it('computes the percent from the expected bytes and caps it at 99', () => {
    expect(diskScanPercent({ ...sample, bytesScanned: 500 })).toBe(50);
    expect(diskScanPercent({ ...sample, bytesScanned: 1200 })).toBe(99);
    expect(diskScanPercent({ ...sample, bytesScanned: 999 })).toBe(99);
    expect(diskScanPercent({ ...sample, bytesScanned: 0 })).toBe(0);
    // The total is unknown on a first scan: there is nothing to show.
    expect(diskScanPercent({ ...sample, totalBytesExpected: null })).toBeNull();
    expect(diskScanPercent({ ...sample, totalBytesExpected: 0 })).toBeNull();
    expect(diskScanPercent(null)).toBeNull();
  });

  it('estimates the remaining time from the scan rate', () => {
    // 80% in 40 s leaves 20%, a quarter of the time spent: 10 s.
    expect(diskScanEtaSeconds(sample)).toBe(10);
    // Too little time has passed for the rate to mean anything.
    expect(diskScanEtaSeconds({ ...sample, elapsedSecs: 2.9 })).toBeNull();
    // From three seconds on an estimate appears: a fifth of the rate at 3 s, rounded up to the step.
    expect(diskScanEtaSeconds({ ...sample, elapsedSecs: DISK_SCAN_ETA_MIN_ELAPSED_SECS })).toBe(5);
    // Without a total there is no estimate.
    expect(diskScanEtaSeconds({ ...sample, totalBytesExpected: null })).toBeNull();
    expect(diskScanEtaSeconds({ ...sample, bytesScanned: 0 })).toBeNull();
    // Nothing is left to scan.
    expect(diskScanEtaSeconds({ ...sample, bytesScanned: 1000 })).toBeNull();
    // Rounded up to whole five seconds: 10.25 s reads as 15.
    expect(diskScanEtaSeconds({ ...sample, elapsedSecs: 41 })).toBe(15);
    // An exact multiple of the step survives floating point noise.
    expect(diskScanEtaSeconds({ ...sample, totalBytesExpected: 3, bytesScanned: 2.4 })).toBe(10);
    expect(diskScanEtaSeconds(null)).toBeNull();
  });

  it('a scan finished with read errors raises a warning notice', () => {
    const lastError = 'github.com/octocat/hello-world/.git/objects/ab: permission denied';
    const ended = reduceDiskScan(waitingFor(), {
      kind: 'message',
      message: completedEvent('task-1', { errors: 2, last_error: lastError }),
    });
    expect(ended.status).toBe('idle');
    expect(ended.notice).toMatchObject({ kind: 'warning', key: 'storageScanCompletedWithErrors', count: 2 });
    expect(ended.notice?.detail).toBe(lastError);

    // The same scan learned about from the status endpoint raises the same notice.
    const fromRecord = reduceDiskScan(initialDiskScanState(), {
      kind: 'status',
      status: statusRecord('completed', 'task-1', { ...CLEAN_OUTCOME, errors: 2, last_error: lastError }),
    });
    expect(fromRecord.notice).toEqual(ended.notice);
  });

  it('a failed scan raises an error notice with its error code', () => {
    const PANIC = 'internal task panic: called `Option::unwrap()` on a `None` value';
    const cases: Array<{ event: unknown; reasonKey: string; detail: string | null }> = [
      {
        event: completedEvent('task-1', { success: false, error_code: 'list_docks_failed', error: 'dock list unreadable' }, false),
        reasonKey: 'storageScanErrorCodeListDocks',
        detail: 'dock list unreadable',
      },
      {
        event: completedEvent('task-1', { success: false, error_code: 'walk_failed', error: 'join error' }, false),
        reasonKey: 'storageScanErrorCodeWalk',
        detail: 'join error',
      },
      // A completion without an error code is the one a background panic emits: the internal error text names it.
      { event: panickedEvent('task-1', PANIC), reasonKey: 'storageScanErrorCodePanicked', detail: PANIC },
      { event: completedEvent('task-1', { success: false, error_code: 'panicked' }, false), reasonKey: 'storageScanErrorCodePanicked', detail: null },
    ];

    for (const { event, reasonKey, detail } of cases) {
      const ended = reduceDiskScan(waitingFor(), { kind: 'message', message: event });
      expect(ended.status).toBe('idle');
      expect(ended.notice).toMatchObject({ kind: 'error', key: 'storageScanFailed', reasonKey });
      expect(ended.notice?.detail).toBe(detail);
    }

    // A record the endpoint reports as failed names its reason the same way.
    const failed = reduceDiskScan(initialDiskScanState(), {
      kind: 'status',
      status: statusRecord('failed', 'task-1', { ...CLEAN_OUTCOME, success: false, error_code: 'walk_failed', error: 'join error' }),
    });
    expect(failed.notice).toMatchObject({ kind: 'error', key: 'storageScanFailed', reasonKey: 'storageScanErrorCodeWalk', detail: 'join error' });
  });

  it('an aborted scan raises the scan aborted notice instead of a failure', () => {
    const abortedOutcome: DiskScanOutcome = { ...CLEAN_OUTCOME, success: false, error_code: 'aborted', error: 'service shutting down' };
    // The outcome event of the scan.
    const ended = reduceDiskScan(waitingFor(), { kind: 'message', message: completedEvent('task-1', abortedOutcome, false) });
    expect(ended.status).toBe('idle');
    // Not a failure with a reason: the scan was stopped, which its own message says.
    expect(ended.notice).toEqual({ kind: 'error', key: 'storageScanAborted', count: null, reasonKey: null, detail: 'service shutting down' });

    // A record the endpoint reports as failed with the aborted code names the same notice.
    const fromRecord = reduceDiskScan(initialDiskScanState(), {
      kind: 'status',
      status: statusRecord('failed', 'task-1', abortedOutcome),
    });
    expect(fromRecord.status).toBe('idle');
    expect(fromRecord.notice).toEqual(ended.notice);

    // Without an error text the notice stands alone.
    const bare = reduceDiskScan(waitingFor(), { kind: 'message', message: completedEvent('task-1', { success: false, error_code: 'aborted' }, false) });
    expect(bare.notice).toEqual({ kind: 'error', key: 'storageScanAborted', count: null, reasonKey: null, detail: null });
  });

  it('the legacy sync_completed event finishes the scan', () => {
    const legacy = envelope('sync_completed', { dock_id: '', item_id: 'snapshot', item_name: 'snapshot', duration_secs: 3.1 });
    const ended = reduceDiskScan(waitingFor(), { kind: 'message', message: legacy });
    expect(ended.status).toBe('idle');
    expect(ended.sample).toBeNull();
    expect(ended.lastSettlement).toEqual({ taskId: 'task-1' });

    // The legacy event carries no outcome: the outcome event of the same task
    // completes the notice without settling the scan a second time.
    const completed = reduceDiskScan(ended, {
      kind: 'message',
      message: completedEvent('task-1', { errors: 1, last_error: 'a/b: permission denied' }),
    });
    expect(completed.status).toBe('idle');
    expect(completed.lastSettlement).toBe(ended.lastSettlement);
    expect(completed.notice).toMatchObject({ key: 'storageScanCompletedWithErrors', count: 1 });
    // The outcome of another task is not applied to it.
    expect(reduceDiskScan(ended, { kind: 'message', message: completedEvent('task-2', { errors: 5 }) })).toBe(ended);
  });

  it('the legacy sync_failed event of the snapshot item ends the scan as aborted', () => {
    // The abort a service announces without an outcome event (crates/server/src/snapshot.rs).
    const abortReason = 'storage snapshot aborted: the size of dock 3814108c could not be measured';
    const aborted = envelope('sync_failed', {
      dock_id: '', item_id: 'snapshot', item_name: 'snapshot', error: abortReason, message: `Sync failed for snapshot: ${abortReason}`,
    });
    const ended = reduceDiskScan(waitingFor(), { kind: 'message', message: aborted });
    expect(ended.status).toBe('idle');
    expect(ended.sample).toBeNull();
    expect(ended.notice).toMatchObject({
      kind: 'error', key: 'storageScanAborted', reasonKey: null, detail: abortReason,
    });
    expect(ended.lastSettlement).toEqual({ taskId: 'task-1' });
    expect(ended.settledByLegacy).toBe(true);

    // An abort without an error text still says that the scan was aborted.
    const bare = reduceDiskScan(waitingFor(), { kind: 'message', message: envelope('sync_failed', { item_id: 'snapshot' }) });
    expect(bare.notice).toMatchObject({ kind: 'error', key: 'storageScanAborted', reasonKey: null, detail: null });

    // The legacy event carries no error code: the outcome event of the same
    // task, which a service reporting outcomes sends as well, completes the
    // notice as a failure with the precise reason, without settling the scan
    // a second time.
    const refined = reduceDiskScan(ended, {
      kind: 'message',
      message: completedEvent('task-1', { success: false, error_code: 'walk_failed', error: 'join error' }, false),
    });
    expect(refined.status).toBe('idle');
    expect(refined.lastSettlement).toBe(ended.lastSettlement);
    expect(refined.settledByLegacy).toBe(false);
    expect(refined.notice).toMatchObject({ key: 'storageScanFailed', reasonKey: 'storageScanErrorCodeWalk', detail: 'join error' });
    // So does the status record of the same task, read after a reconnect.
    const fromRecord = reduceDiskScan(ended, {
      kind: 'status',
      status: statusRecord('failed', 'task-1', { ...CLEAN_OUTCOME, success: false, error_code: 'list_docks_failed', error: 'dock list unreadable' }),
    });
    expect(fromRecord.status).toBe('idle');
    expect(fromRecord.notice).toMatchObject({ reasonKey: 'storageScanErrorCodeListDocks', detail: 'dock list unreadable' });
    // An outcome that reports the abort itself keeps the aborted notice.
    const stillAborted = reduceDiskScan(ended, {
      kind: 'message',
      message: completedEvent('task-1', { success: false, error_code: 'aborted', error: 'service shutting down' }, false),
    });
    expect(stillAborted.notice).toEqual({ kind: 'error', key: 'storageScanAborted', count: null, reasonKey: null, detail: 'service shutting down' });

    // The failure of another item is not the scan's, and an idle page has no scan to end.
    const waiting = waitingFor();
    const foreign = envelope('sync_failed', { dock_id: 'dock-1', item_id: 'item-1', item_name: 'repo', error: 'network unreachable' });
    expect(reduceDiskScan(waiting, { kind: 'message', message: foreign })).toBe(waiting);
    const idle = initialDiskScanState();
    expect(reduceDiskScan(idle, { kind: 'message', message: aborted })).toBe(idle);
    // A flat payload without the envelope is not an event.
    expect(reduceDiskScan(waiting, { kind: 'message', message: { type: 'sync_failed', item_id: 'snapshot', error: abortReason } })).toBe(waiting);
  });

  it('a progress event received while idle joins the running scan', () => {
    // A scheduled collection runs while the page is open: its event is adopted without a click.
    const joined = reduceDiskScan(initialDiskScanState(), { kind: 'message', message: progressEvent('task-9') });
    expect(joined.status).toBe('scanning');
    expect(joined.taskId).toBe('task-9');
    expect(joined.sample).toMatchObject({
      phase: 'scanning',
      docksDone: 0,
      docksTotal: 1,
      dockName: 'RepoHarbor',
      dockIndex: 1,
      filesScanned: 20480,
      bytesScanned: 3145728000,
      totalBytesExpected: 9857300143,
      currentPath: 'github.com/octocat/hello-world/.git/objects',
      errors: 0,
      elapsedSecs: 12.5,
    });
    expect(diskScanPercent(joined.sample)).toBe(31);
  });

  it('a finished scan reported by the status endpoint is handled once', () => {
    const record = statusRecord('completed', 'task-7', { ...CLEAN_OUTCOME, errors: 1 });
    const first = reduceDiskScan(initialDiskScanState(), { kind: 'status', status: record });
    expect(first.status).toBe('idle');
    expect(first.notice).toMatchObject({ key: 'storageScanCompletedWithErrors', count: 1 });
    expect(first.lastSettlement).toEqual({ taskId: 'task-7' });

    // A later query, after a reconnect, reports the same finished scan again: nothing is handled twice.
    expect(reduceDiskScan(first, { kind: 'status', status: record })).toBe(first);
    // Nor by its completion event, should the stream deliver it late.
    expect(reduceDiskScan(first, { kind: 'message', message: completedEvent('task-7', { errors: 1 }) })).toBe(first);

    // The next scan that ends is a new settlement.
    const next = reduceDiskScan(first, { kind: 'message', message: progressEvent('task-8') });
    const settled = reduceDiskScan(next, { kind: 'message', message: completedEvent('task-8') });
    expect(settled.status).toBe('idle');
    expect(settled.lastSettlement).toEqual({ taskId: 'task-8' });
    expect(settled.lastSettlement).not.toBe(first.lastSettlement);
  });

  it('ignores the late readings of a scan that already ended', () => {
    const endedScans = [
      // A clean completion, a failed scan and a completion with read errors alike.
      reduceDiskScan(waitingFor(), { kind: 'message', message: completedEvent('task-1') }),
      reduceDiskScan(waitingFor(), { kind: 'message', message: completedEvent('task-1', { success: false, error_code: 'walk_failed' }, false) }),
      reduceDiskScan(waitingFor(), { kind: 'message', message: completedEvent('task-1', { errors: 2 }) }),
      // One that ended while the page was closed and was reported by the status endpoint.
      reduceDiskScan(initialDiskScanState(), { kind: 'status', status: statusRecord('completed', 'task-1', CLEAN_OUTCOME) }),
      // One that the legacy completion event ended.
      reduceDiskScan(waitingFor(), { kind: 'message', message: envelope('sync_completed', { item_id: 'snapshot', duration_secs: 3 }) }),
    ];
    for (const ended of endedScans) {
      expect(ended.status).toBe('idle');
      // A reading of the ended scan that arrives after its end, over the
      // stream or from the status endpoint, is no scan that runs: the page
      // stays released instead of waiting for an end it already handled.
      expect(reduceDiskScan(ended, { kind: 'message', message: progressEvent('task-1') })).toBe(ended);
      expect(reduceDiskScan(ended, { kind: 'status', status: statusRecord('scanning', 'task-1') })).toBe(ended);
      expect(reduceDiskScan(ended, { kind: 'status', status: statusRecord('finalizing', 'task-1') })).toBe(ended);
      expect(reduceDiskScan(ended, { kind: 'status', status: statusRecord('waiting', 'task-1') })).toBe(ended);
    }

    // The reading of another scan, one that runs, is still adopted ...
    expect(reduceDiskScan(endedScans[0], { kind: 'message', message: progressEvent('task-2') }).status).toBe('scanning');
    // ... also while a new scan is requested, whose own events may precede its answer.
    const requesting = reduceDiskScan(endedScans[0], { kind: 'start' });
    expect(reduceDiskScan(requesting, { kind: 'message', message: progressEvent('task-1') })).toBe(requesting);
    expect(reduceDiskScan(requesting, { kind: 'message', message: progressEvent('task-3') }).status).toBe('scanning');
  });
});

describe('diskScanProgress recovery and inputs', () => {
  it('reads scan events from the sse envelope only', () => {
    const waiting = waitingFor();
    // A flat payload, the shape of the per-task stream, has no `data` envelope: it is not a scan event.
    const flat = { type: 'operation_progress', task_id: 'task-1', phase: 'scanning', scan: SCAN };
    expect(reduceDiskScan(waiting, { kind: 'message', message: flat })).toBe(waiting);
    expect(reduceDiskScan(waiting, { kind: 'message', message: { task_id: 'task-1', phase: 'scanning' } })).toBe(waiting);
    expect(reduceDiskScan(waiting, { kind: 'message', message: 'ping' })).toBe(waiting);
    expect(reduceDiskScan(waiting, { kind: 'message', message: null })).toBe(waiting);
    // operation_progress without the `scan` object belongs to another operation.
    const other = envelope('operation_progress', { task_id: 'task-1', dock_id: '', phase: 'clone', current: 1, total: 2 });
    expect(reduceDiskScan(waiting, { kind: 'message', message: other })).toBe(waiting);
    // An envelope whose phase is not one of the scan's is dropped as well.
    expect(reduceDiskScan(waiting, { kind: 'message', message: progressEvent('task-1', { phase: 'paused' }) })).toBe(waiting);

    const enveloped = reduceDiskScan(waiting, { kind: 'message', message: progressEvent('task-1') });
    expect(enveloped.status).toBe('scanning');
    expect(enveloped.sample?.phase).toBe('scanning');
  });

  it('joins a running scan reported by the status endpoint and restores its numbers', () => {
    const joined = reduceDiskScan(initialDiskScanState(), {
      kind: 'status',
      status: statusRecord('scanning', 'task-4', null, { docks_total: 3, docks_done: 1 }),
    });
    expect(joined.status).toBe('scanning');
    expect(joined.taskId).toBe('task-4');
    // The record carries no dock index: the active dock is the one after those done.
    expect(joined.sample).toMatchObject({ docksDone: 1, docksTotal: 3, dockName: 'RepoHarbor', dockIndex: 2, filesScanned: 20480 });

    // A record of a scan that moved on replaces the one followed before.
    const next = reduceDiskScan(joined, {
      kind: 'status',
      status: statusRecord('finalizing', 'task-5', null, { docks_total: 3, docks_done: 3 }),
    });
    expect(next.status).toBe('finalizing');
    expect(next.taskId).toBe('task-5');

    // An idle answer ends whatever the page believed was running: the service restarted.
    expect(reduceDiskScan(next, { kind: 'status', status: { state: 'idle' } }).status).toBe('idle');
    // An idle page is left untouched by it.
    const idle = initialDiskScanState();
    expect(reduceDiskScan(idle, { kind: 'status', status: { state: 'idle' } })).toBe(idle);
  });

  it('keeps the dock of the last reading while the scan finalizes', () => {
    const scanning = reduceDiskScan(waitingFor(), { kind: 'message', message: progressEvent('task-1') });
    const finalizing = reduceDiskScan(scanning, {
      kind: 'message',
      message: progressEvent('task-1', { phase: 'finalizing', current: 1, dock_id: '' }, { dock_name: null, dock_index: null, current_path: null }),
    });
    expect(finalizing.status).toBe('finalizing');
    expect(finalizing.sample).toMatchObject({ docksDone: 1, dockName: 'RepoHarbor', dockIndex: 1, currentPath: null });
    // A dock named by a later event replaces the remembered one.
    const secondDock = reduceDiskScan(finalizing, {
      kind: 'message',
      message: progressEvent('task-1', { current: 1, total: 2 }, { dock_name: 'Mirrors', dock_index: 2 }),
    });
    expect(secondDock.sample).toMatchObject({ dockName: 'Mirrors', dockIndex: 2, docksTotal: 2 });
  });

  it('raises the already in progress notice on a conflict and follows the status answer', () => {
    const requesting = reduceDiskScan(initialDiskScanState(), { kind: 'start' });
    const refused = reduceDiskScan(requesting, { kind: 'rejected', conflict: true });
    expect(refused.status).toBe('requesting');
    expect(refused.notice).toMatchObject({ kind: 'info', key: 'storageScanAlreadyInProgress' });

    // The scan that held the slot is joined from the status endpoint.
    const joined = reduceDiskScan(refused, {
      kind: 'status',
      status: statusRecord('waiting', 'task-3', null, {
        docks_total: 0, current_dock_id: null, current_dock_name: null,
        files_scanned: 0, bytes_scanned: 0, total_bytes_expected: null, current_path: null, elapsed_secs: 0,
      }),
    });
    expect(joined.status).toBe('waiting');
    expect(joined.taskId).toBe('task-3');

    // It had just ended instead: the page returns to idle, so the button works again.
    expect(reduceDiskScan(refused, { kind: 'status', status: { state: 'idle' } }).status).toBe('idle');
    // So it does when the status query itself fails.
    expect(reduceDiskScan(refused, { kind: 'status_failed' }).status).toBe('idle');
  });

  it('returns to idle with the trigger failed notice when the request fails', () => {
    const requesting = reduceDiskScan(initialDiskScanState(), { kind: 'start' });
    const failed = reduceDiskScan(requesting, { kind: 'rejected', conflict: false });
    expect(failed.status).toBe('idle');
    expect(failed.notice).toMatchObject({ kind: 'error', key: 'storageSnapshotFailed' });

    // Closing the notice clears it, and so does starting another scan.
    const dismissed = reduceDiskScan(failed, { kind: 'dismiss' });
    expect(dismissed.notice).toBeNull();
    expect(reduceDiskScan(dismissed, { kind: 'dismiss' })).toBe(dismissed);
    expect(reduceDiskScan(failed, { kind: 'start' }).notice).toBeNull();
  });

  it('follows the accepted task over a scan joined while the request was in flight', () => {
    const requesting = reduceDiskScan(initialDiskScanState(), { kind: 'start' });
    // A scheduled scan reports while the trigger request is in flight.
    const joined = reduceDiskScan(requesting, { kind: 'message', message: progressEvent('task-5') });
    expect(joined.status).toBe('scanning');

    // The 202 names the requested scan: it is the one to follow.
    const accepted = reduceDiskScan(joined, { kind: 'accepted', taskId: 'task-6' });
    expect(accepted.status).toBe('waiting');
    expect(accepted.taskId).toBe('task-6');
    expect(reduceDiskScan(accepted, { kind: 'message', message: progressEvent('task-5') })).toBe(accepted);
    expect(reduceDiskScan(accepted, { kind: 'message', message: progressEvent('task-6') }).status).toBe('scanning');

    // An answer without a task id keeps whatever scan the events already joined.
    const withoutId = reduceDiskScan(joined, { kind: 'accepted', taskId: null });
    expect(withoutId.status).toBe('scanning');
    expect(withoutId.taskId).toBe('task-5');
  });
});

describe('diskScanProgress display helpers and copy', () => {
  it('formats the estimate, the file count and the current path', () => {
    expect(formatDiskScanEta(10)).toBe('0:10');
    expect(formatDiskScanEta(65)).toBe('1:05');
    expect(formatDiskScanEta(3600)).toBe('1:00:00');
    expect(formatDiskScanEta(3661)).toBe('1:01:01');
    expect(formatDiskScanFileCount(54603)).toBe('54,603');

    expect(truncateDiskScanPath('a/b/c', 5)).toBe('a/b/c');
    // Shortened from the front, so the end of the path stays visible.
    expect(truncateDiskScanPath('github.com/octocat/hello-world', 12)).toBe('…hello-world');
    expect(truncateDiskScanPath('abcdef', 3)).toBe('…ef');
    expect(truncateDiskScanPath(null)).toBeNull();
  });

  it('ships the disk scan copy in both languages', () => {
    const keys = [
      'storageScanWaiting',
      'storageScanCurrentDock',
      'storageScanFilesScanned',
      'storageScanEta',
      'storageScanCompletedWithErrors',
      'storageScanFailed',
      'storageScanErrorCodeListDocks',
      'storageScanErrorCodeWalk',
      'storageScanErrorCodePanicked',
      'storageScanAborted',
    ] as const;
    for (const key of keys) {
      expect(translations.en[key], key).toBeTruthy();
      expect(translations.zh[key], key).toBeTruthy();
      expect(translations.zh[key], key).not.toBe(translations.en[key]);
    }
    expect(translations.en.storageScanCompletedWithErrors).toContain('{count}');
    expect(translations.zh.storageScanCompletedWithErrors).toContain('{count}');
    expect(translations.en.storageScanFailed).toContain('{reason}');
    expect(translations.zh.storageScanFailed).toContain('{reason}');
    // The aborted notice is a sentence of its own, with no placeholder.
    expect(translations.en.storageScanAborted).toBe('Scan aborted');
    expect(translations.zh.storageScanAborted).toBe('扫描已中止');
  });
});
