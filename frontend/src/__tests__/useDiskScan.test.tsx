import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { api } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { DISK_SCAN_SSE_EVENT_TYPES, useDiskScan } from '../hooks/useDiskScan';
import { logger } from '../utils/logger';
import type { DiskScanOutcome, DiskScanStatusRecord } from '../domain';

/**
 * SP-F1 F-T2a-b: `useDiskScan` against the real `useSseReconnect` over a
 * captured `MockEventSource`, so the events go through the production stream
 * path; the two api calls the hook makes are replaced.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getStorageSnapshotStatus: vi.fn(),
      triggerStorageSnapshot: vi.fn(),
    },
  };
});

class CapturingEventSource extends MockEventSource {
  static instances: CapturingEventSource[] = [];
  /** Event names this stream subscribed to, in the order they were registered. */
  readonly subscribed: string[] = [];

  constructor(url: string) {
    super(url);
    CapturingEventSource.instances.push(this);
  }

  addEventListener(type: string, handler: (event: MessageEvent) => void): void {
    this.subscribed.push(type);
    super.addEventListener(type, handler);
  }
}

const getStatus = () => vi.mocked(api.getStorageSnapshotStatus);
const trigger = () => vi.mocked(api.triggerStorageSnapshot);

function stream(index = 0): CapturingEventSource {
  const es = CapturingEventSource.instances[index];
  if (!es) throw new Error(`no captured EventSource #${index}`);
  return es;
}

/** Lets the promises of a status query or a trigger request settle. */
async function flushed(): Promise<void> {
  await act(async () => {});
}

let eventSeq = 0;

/** Sends one named event with the service's envelope: `{ id, type, data, timestamp }`. */
function send(type: string, data: Record<string, unknown>, index = 0): void {
  eventSeq += 1;
  stream(index).mockNamedEvent(type, { id: `evt-${eventSeq}`, type, data, timestamp: '2026-12-16T06:00:00Z' });
}

/** An `operation_progress` payload: half of a 9.86 GB dock, 40 seconds into the walk. */
function progress(taskId: string, scan: Record<string, unknown> = {}, outer: Record<string, unknown> = {}) {
  return {
    task_id: taskId,
    dock_id: '3814108c-6695-403e-83ae-b5ea6af8772d',
    phase: 'scanning',
    current: 0,
    total: 1,
    message: null,
    ...outer,
    scan: {
      dock_name: 'RepoHarbor',
      dock_index: 1,
      files_scanned: 54603,
      bytes_scanned: 4928650072,
      total_bytes_expected: 9857300143,
      current_path: 'github.com/octocat/hello-world/.git/objects',
      errors: 0,
      last_error: null,
      elapsed_secs: 40,
      ...scan,
    },
  };
}

function outcome(success: boolean, summary: object) {
  return { task_id: 'task-1', dock_id: '', success, summary };
}

const CLEAN_OUTCOME: DiskScanOutcome = {
  success: true,
  docks_total: 1,
  docks_done: 1,
  docks_failed: [],
  files_count: 54603,
  total_size: 9857300143,
  errors: 0,
  last_error: null,
  duration_secs: 41.0,
  error_code: null,
  error: null,
};

/** A record of the status endpoint (design 3.8). */
function record(state: DiskScanStatusRecord['state'], overrides: Partial<DiskScanStatusRecord> = {}): DiskScanStatusRecord {
  return {
    state,
    task_id: 'task-1',
    started_at: '2026-12-16T06:00:00.123456+00:00',
    docks_total: 1,
    docks_done: 0,
    current_dock_id: '3814108c-6695-403e-83ae-b5ea6af8772d',
    current_dock_name: 'RepoHarbor',
    files_scanned: 20480,
    bytes_scanned: 3145728000,
    total_bytes_expected: 9857300143,
    current_path: 'github.com/octocat/hello-world',
    errors: 0,
    last_error: null,
    elapsed_secs: 12.5,
    outcome: null,
    ...overrides,
  };
}

beforeEach(() => {
  CapturingEventSource.instances = [];
  vi.stubGlobal('EventSource', CapturingEventSource);
  getStatus().mockResolvedValue({ state: 'idle' });
  trigger().mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
});

describe('useDiskScan', () => {
  it('keeps one event source across re-renders', () => {
    const { rerender } = renderHook(() => useDiskScan());
    rerender();
    rerender();
    rerender();

    expect(CapturingEventSource.instances).toHaveLength(1);
    expect(stream().url).toBe('/api/events/stream');
    // The subscription is the scan's: both operation events, the legacy completion and the legacy abort.
    expect(DISK_SCAN_SSE_EVENT_TYPES).toEqual(['operation_progress', 'operation_completed', 'sync_completed', 'sync_failed']);
    expect(stream().subscribed).toEqual(expect.arrayContaining(DISK_SCAN_SSE_EVENT_TYPES));
  });

  it('asks the status endpoint on mount and when the connection returns', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    expect(getStatus()).toHaveBeenCalledTimes(1);

    // The stream comes up: what runs at that moment is read once more.
    act(() => stream().mockOpen());
    await flushed();
    expect(result.current.connectionState).toBe('connected');
    expect(getStatus()).toHaveBeenCalledTimes(2);

    // The stream drops and comes back: what was emitted meanwhile is read back.
    act(() => stream().mockError());
    expect(result.current.connectionState).toBe('reconnecting');
    expect(getStatus()).toHaveBeenCalledTimes(2);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(CapturingEventSource.instances).toHaveLength(2);
    act(() => stream(1).mockOpen());
    await flushed();
    expect(result.current.connectionState).toBe('connected');
    expect(getStatus()).toHaveBeenCalledTimes(3);
  });

  it('recovers the end of a scan that happened while the stream was down', async () => {
    vi.useFakeTimers();
    const onFinished = vi.fn();
    const { result } = renderHook(() => useDiskScan({ onFinished }));
    await flushed();
    act(() => stream().mockOpen());
    await flushed();

    act(() => send('operation_progress', progress('task-1')));
    expect(result.current.status).toBe('scanning');

    // The scan ends unseen while the stream is down: the last numbers stay on screen.
    getStatus().mockResolvedValue(record('completed', { outcome: CLEAN_OUTCOME }));
    act(() => stream().mockError());
    expect(result.current.connectionState).toBe('reconnecting');
    expect(result.current.status).toBe('scanning');
    expect(result.current.filesLabel).toBe('54,603');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    act(() => stream(1).mockOpen());
    await flushed();
    expect(result.current.status).toBe('idle');
    expect(result.current.sample).toBeNull();
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('follows the scan from the click to its end and refreshes the page once', async () => {
    const onFinished = vi.fn();
    const { result } = renderHook(() => useDiskScan({ onFinished }));
    await flushed();
    expect(result.current.status).toBe('idle');
    expect(result.current.busy).toBe(false);

    await act(async () => {
      await result.current.startScan();
    });
    expect(trigger()).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('waiting');
    expect(result.current.busy).toBe(true);

    act(() => send('operation_progress', progress('task-1')));
    expect(result.current.status).toBe('scanning');
    expect(result.current.sample?.currentPath).toBe('github.com/octocat/hello-world/.git/objects');
    expect(result.current.filesLabel).toBe('54,603');
    expect(result.current.sizeLabel).toBe('4.6 GB');
    expect(result.current.percent).toBe(50);
    expect(result.current.etaSeconds).toBe(40);
    expect(result.current.etaLabel).toBe('0:40');
    expect(onFinished).not.toHaveBeenCalled();

    // The progress of another operation is not the scan's.
    const seen = result.current.sample;
    act(() => send('operation_progress', progress('task-2', { files_scanned: 1 })));
    expect(result.current.sample).toBe(seen);

    // The outcome ends the scan and the page refreshes.
    act(() => send('operation_completed', outcome(true, CLEAN_OUTCOME)));
    expect(result.current.status).toBe('idle');
    expect(result.current.busy).toBe(false);
    expect(result.current.notice).toBeNull();
    expect(onFinished).toHaveBeenCalledTimes(1);

    // The legacy completion of the same scan repeats it: nothing refreshes twice.
    act(() => send('sync_completed', { dock_id: '', item_id: 'snapshot', item_name: 'snapshot', duration_secs: 41.0 }));
    expect(result.current.status).toBe('idle');
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('ends an aborted scan from the legacy sync_failed event', async () => {
    const onFinished = vi.fn();
    const { result } = renderHook(() => useDiskScan({ onFinished }));
    await flushed();
    await act(async () => {
      await result.current.startScan();
    });
    expect(result.current.status).toBe('waiting');

    // The failure of another item says nothing about the scan.
    act(() => send('sync_failed', { dock_id: 'dock-1', item_id: 'item-1', item_name: 'repo', error: 'network unreachable' }));
    expect(result.current.status).toBe('waiting');
    expect(onFinished).not.toHaveBeenCalled();

    // The abort of the scan is received over the stream: released, reported as
    // aborted (not as a failed trigger nor a failed scan), and refreshed once,
    // like any other ended scan.
    act(() => send('sync_failed', {
      dock_id: '', item_id: 'snapshot', item_name: 'snapshot', error: 'storage snapshot aborted: dock size unknown',
    }));
    expect(result.current.status).toBe('idle');
    expect(result.current.busy).toBe(false);
    expect(result.current.notice).toMatchObject({
      kind: 'error', key: 'storageScanAborted', reasonKey: null, detail: 'storage snapshot aborted: dock size unknown',
    });
    expect(onFinished).toHaveBeenCalledTimes(1);

    // The outcome event of the same task names the precise reason without a second refresh.
    act(() => send('operation_completed', outcome(false, { success: false, error_code: 'walk_failed', error: 'join error' })));
    expect(result.current.notice).toMatchObject({ key: 'storageScanFailed', reasonKey: 'storageScanErrorCodeWalk', detail: 'join error' });
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('ends a scan the service aborted with the scan aborted notice', async () => {
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    await act(async () => {
      await result.current.startScan();
    });

    act(() => send('operation_completed', outcome(false, { success: false, error_code: 'aborted', error: 'service shutting down' })));
    expect(result.current.status).toBe('idle');
    // Neither a failed trigger nor a failed scan: the scan was stopped.
    expect(result.current.notice).toEqual({
      kind: 'error', key: 'storageScanAborted', count: null, reasonKey: null, detail: 'service shutting down',
    });
  });

  it('joins a running scan on mount without a click', async () => {
    getStatus().mockResolvedValue(record('scanning'));
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    expect(result.current.status).toBe('scanning');
    expect(result.current.busy).toBe(true);
    expect(result.current.filesLabel).toBe('20,480');
    expect(result.current.sizeLabel).toBe('2.9 GB');
    expect(trigger()).not.toHaveBeenCalled();
  });

  it('shows the notice of a scan that ended while the page was closed', async () => {
    getStatus().mockResolvedValue(record('completed', { outcome: { ...CLEAN_OUTCOME, errors: 2 } }));
    const onFinished = vi.fn();
    const { result } = renderHook(() => useDiskScan({ onFinished }));
    await flushed();
    expect(result.current.status).toBe('idle');
    expect(result.current.notice).toMatchObject({ kind: 'warning', key: 'storageScanCompletedWithErrors', count: 2 });
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it('joins the running scan after the trigger is refused', async () => {
    trigger().mockRejectedValue(Object.assign(new Error('scan already in progress'), { status: 409 }));
    getStatus().mockResolvedValue(record('scanning'));
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    expect(getStatus()).toHaveBeenCalledTimes(1);

    await act(async () => {
      await result.current.startScan();
    });
    // The refusal is followed by exactly one status query, which joins the scan.
    expect(getStatus()).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('scanning');
    expect(result.current.busy).toBe(true);
    expect(result.current.notice).toMatchObject({ kind: 'info', key: 'storageScanAlreadyInProgress' });
  });

  it('returns to idle when the refused trigger is followed by an idle status', async () => {
    trigger().mockRejectedValue(Object.assign(new Error('scan already in progress'), { status: 409 }));
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    await act(async () => {
      await result.current.startScan();
    });
    expect(getStatus()).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('idle');
    expect(result.current.busy).toBe(false);
  });

  it('returns to idle with the failed notice when the trigger request fails', async () => {
    const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {});
    trigger().mockRejectedValue(new Error('connection refused'));
    const { result } = renderHook(() => useDiskScan());
    await flushed();

    await act(async () => {
      await result.current.startScan();
    });
    expect(result.current.status).toBe('idle');
    expect(result.current.notice).toMatchObject({ kind: 'error', key: 'storageSnapshotFailed' });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();

    act(() => result.current.dismissNotice());
    expect(result.current.notice).toBeNull();
  });

  it('keeps the page usable when the status endpoint cannot be reached', async () => {
    const warnSpy = vi.spyOn(logger, 'warn').mockImplementation(() => {});
    getStatus().mockRejectedValue(new Error('connection refused'));
    const { result } = renderHook(() => useDiskScan());
    await flushed();
    expect(result.current.status).toBe('idle');
    expect(result.current.notice).toBeNull();

    // A refused trigger whose follow-up query fails as well must not leave the button disabled.
    trigger().mockRejectedValue(Object.assign(new Error('scan already in progress'), { status: 409 }));
    await act(async () => {
      await result.current.startScan();
    });
    expect(result.current.status).toBe('idle');
    expect(warnSpy).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });
});
