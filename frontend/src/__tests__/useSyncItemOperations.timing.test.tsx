import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import type { SyncTerminalOutcome } from '../hooks/useSyncItemOperations';
import { setupFakeTimers, advanceTimersByMs } from './helpers/timerHelpers';
import type { DockListItem, ReleaseSyncPreview, SyncItem, TaskStatusResponse, TaskSubmitResponse } from '../domain';
import type { TranslationKey } from '../i18n';

/**
 * T1 regression harness: the real useSyncItemOperations hook (with its real
 * useTaskSubscription + ProgressContext wiring) against a mocked api
 * transport, mirroring useSyncItemOperations.releaseBatch.test.tsx. These
 * cases pin the immediate-feedback contract:
 *  - the optimistic "syncing" write and the "preview" phase land while the
 *    preview POST is still in flight (click-time feedback, not post-round-trip);
 *  - a rejected POST or a POST without a task id rolls the item back to its
 *    click-time state and clears the phase;
 *  - the phase lifecycle closes on every terminal path (release modal cancel,
 *    REST-polling fallback, release confirm execution).
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      previewReleaseSync: vi.fn(),
      syncReleases: vi.fn(),
      execute: vi.fn(),
      preview: vi.fn(),
      updateSyncItem: vi.fn(),
      listTasksFiltered: vi.fn(),
      moveSyncItem: vi.fn(),
      getTaskStatus: vi.fn(),
    },
  };
});

class CapturingEventSource extends MockEventSource {
  static instances: CapturingEventSource[] = [];
  constructor(url: string) {
    super(url);
    CapturingEventSource.instances.push(this);
  }
}

/** The SSE stream captured for one task id (the newest one if several). */
function streamFor(taskId: string): CapturingEventSource {
  const url = `/api/tasks/${taskId}/events`;
  const matches = CapturingEventSource.instances.filter(i => i.url === url);
  const es = matches[matches.length - 1];
  if (!es) {
    const captured = CapturingEventSource.instances.map(i => i.url).join(', ') || 'none';
    throw new Error(`no captured EventSource for task ${taskId}; captured: ${captured}`);
  }
  return es;
}

/** Delivers one SSE payload to the task's stream and flushes the async chain. */
async function driveTaskEvent(taskId: string, data: Record<string, unknown>) {
  const es = streamFor(taskId);
  await act(async () => {
    es.mockOpen();
    es.mockMessage(data);
  });
}

const t = (key: TranslationKey) => key;

const releasePreview: ReleaseSyncPreview = {
  to_download: [{ path: 'v1.0.0/app.zip', size: 10, status: 'ToDownload' }],
  to_delete: [],
  unchanged: [],
  total_download_count: 1,
  total_delete_count: 0,
  total_unchanged_count: 0,
  total_download_size: 10,
  total_delete_size: 0,
  requires_secondary_confirmation: false,
  checksum_protection_enabled: false,
};

function makeItem(id: string, item_type: 'source' | 'release'): SyncItem {
  return {
    id, repo_id: `repo-${id}`, dock_id: 'dock-1', item_type,
    branch: 'main', source_path: '', mirror: false,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: null, sync_timeout_seconds: null,
    last_status: null, last_synced_at: null, last_commit: null,
    current_state: 'idle', dirty: false, paused: false, priority: 0,
    storage_size: 100, created_at: '', updated_at: '',
    last_commit_date: null, latest_release_date: null,
  };
}

type OpsParams = Parameters<typeof useSyncItemOperations>[0];

function makeParams(docks: DockListItem[] = []): OpsParams {
  return {
    refreshFn: vi.fn().mockResolvedValue(undefined),
    onToast: vi.fn(),
    updateSyncItemState: vi.fn(),
    t,
    docks,
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    onOperationProgress: () => () => {},
    onOperationCompleted: () => () => {},
    acquirePollSlot: () => true,
    releasePollSlot: vi.fn(),
  };
}

function mountHook() {
  const params = makeParams();
  const rendered = renderHook(() => useSyncItemOperations(params), { wrapper: ProgressProvider });
  return { params, ...rendered };
}

/** All calls of updateSyncItemState that wrote the given state. */
function stateCalls(params: OpsParams, state: string) {
  return vi.mocked(params.updateSyncItemState).mock.calls.filter(c => c[1] === state);
}

beforeEach(() => {
  CapturingEventSource.instances = [];
  vi.stubGlobal('EventSource', CapturingEventSource);
  vi.mocked(api.previewReleaseSync).mockImplementation(async (itemId: string) => ({
    task_id: `preview-task-${itemId}`, status: 'submitted',
  }));
  vi.mocked(api.syncReleases).mockImplementation(async (itemId: string) => ({
    task_id: `exec-task-${itemId}`, status: 'submitted',
  }));
  vi.mocked(api.execute).mockImplementation(async (previewId: string) => ({
    task_id: `exec-task-${previewId}`, status: 'submitted',
  }));
  vi.mocked(api.preview).mockImplementation(async (itemIds: string[]) =>
    itemIds.map(id => ({ task_id: `preview-task-${id}`, status: 'submitted' })),
  );
  vi.mocked(api.updateSyncItem).mockResolvedValue(makeItem('any', 'source'));
  vi.mocked(api.listTasksFiltered).mockResolvedValue({ tasks: [], total: 0, limit: 20, offset: 0 });
  // Non-terminal by default: only the polling test overrides this.
  vi.mocked(api.getTaskStatus).mockImplementation(async (taskId: string) => ({
    task_id: taskId, state: 'running', phase: null, current: 0, total: 10,
    error_message: null, error_category: null,
  } as TaskStatusResponse));
});

describe('useSyncItemOperations optimistic busy feedback (T1)', () => {
  it('sets syncing optimistically before the preview POST resolves source rows', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source');

    let resolvePreview!: (value: TaskSubmitResponse[]) => void;
    vi.mocked(api.preview).mockImplementation(() => new Promise<TaskSubmitResponse[]>((resolve) => {
      resolvePreview = resolve;
    }));

    let invocation!: Promise<void>;
    act(() => {
      invocation = result.current.handleSync(item);
    });

    // The optimistic write landed before the POST resolved — the row shows
    // "syncing" for the whole click-to-response window.
    expect(params.updateSyncItemState).toHaveBeenCalledWith(item.id, 'syncing');
    expect(result.current.syncPhases.get(item.id)).toBe('preview');

    await act(async () => {
      resolvePreview([{ task_id: 'preview-task-item-s1', status: 'submitted' }]);
      await invocation;
    });

    // The move (not a copy): resolving the POST writes "syncing" exactly once.
    expect(stateCalls(params, 'syncing')).toEqual([[item.id, 'syncing']]);
  });

  it('sets syncing optimistically before the preview POST resolves release rows', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-r1', 'release');

    let resolvePreview!: (value: TaskSubmitResponse) => void;
    vi.mocked(api.previewReleaseSync).mockImplementation(() => new Promise<TaskSubmitResponse>((resolve) => {
      resolvePreview = resolve;
    }));

    let invocation!: Promise<void>;
    act(() => {
      invocation = result.current.handleSync(item);
    });

    expect(params.updateSyncItemState).toHaveBeenCalledWith(item.id, 'syncing');
    expect(result.current.syncPhases.get(item.id)).toBe('preview');

    await act(async () => {
      resolvePreview({ task_id: 'preview-task-item-r1', status: 'submitted' });
      await invocation;
    });

    expect(stateCalls(params, 'syncing')).toEqual([[item.id, 'syncing']]);
  });

  it('sets the preview phase at click time before the POST resolves', async () => {
    const { result } = mountHook();
    const item = makeItem('item-s1', 'source');

    let resolvePreview!: (value: TaskSubmitResponse[]) => void;
    vi.mocked(api.preview).mockImplementation(() => new Promise<TaskSubmitResponse[]>((resolve) => {
      resolvePreview = resolve;
    }));

    let invocation!: Promise<void>;
    act(() => {
      invocation = result.current.handleSync(item);
    });

    // The phase signal (the only busy source covering the click-to-POST
    // window on the dock center page) is live before any response arrives.
    expect(result.current.syncPhases.get(item.id)).toBe('preview');

    await act(async () => {
      resolvePreview([{ task_id: 'preview-task-item-s1', status: 'submitted' }]);
      await invocation;
    });
    // Still preview while the preview task runs — only terminals clear it.
    expect(result.current.syncPhases.get(item.id)).toBe('preview');
  });

  it('rolls the optimistic state back when the preview POST rejects', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source');
    vi.mocked(api.preview).mockRejectedValue(new Error('network down'));
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    // Rollback to the click-time snapshot state ("idle" here), phase gone,
    // honest terminal outcome.
    expect(params.updateSyncItemState).toHaveBeenLastCalledWith(item.id, 'idle');
    expect(result.current.syncPhases.get(item.id)).toBeUndefined();
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'network down' });
  });

  it('rolls the optimistic state back when the preview POST returns no task id', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source');
    vi.mocked(api.preview).mockResolvedValue([]);
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    expect(params.updateSyncItemState).toHaveBeenLastCalledWith(item.id, 'idle');
    expect(result.current.syncPhases.get(item.id)).toBeUndefined();
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'syncFailed' });
  });
});

describe('useSyncItemOperations phase closure (T1 1.3A)', () => {
  it('release preview cancel clears the phase after the modal handover', async () => {
    const { result } = mountHook();
    const item = makeItem('item-r1', 'release');

    await act(async () => {
      await result.current.handleSync(item);
    });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-1',
      preview: releasePreview,
    });

    // The preview handed control to the user through the modal slot.
    expect(result.current.releasePreview).toEqual(releasePreview);
    expect(result.current.releasePreviewId).toBe('pv-1');

    act(() => {
      result.current.handleReleasePreviewCancel();
    });

    // The modal decision ends the flow — no phase may survive the cancel
    // (the deferred settle already cleared it; the explicit clear is the
    // guard that keeps this true on every path).
    expect(result.current.syncPhases.get('item-r1')).toBeUndefined();
  });
});

describe('useSyncItemOperations rest polling phase closure (T1 1.3A)', () => {
  setupFakeTimers();

  it('rest polling terminal clears the phase after SSE degradation', async () => {
    const { result } = mountHook();
    const item = makeItem('item-s1', 'source');

    await act(async () => {
      await result.current.handleSync(item);
    });
    expect(result.current.syncPhases.get(item.id)).toBe('preview');

    // Degrade the SSE stream: the subscription falls back to REST polling.
    const es = streamFor('preview-task-item-s1');
    vi.mocked(api.getTaskStatus).mockImplementation(async (taskId: string) => ({
      task_id: taskId, state: 'success', phase: null, current: null, total: null,
      error_message: null, error_category: null,
    } as TaskStatusResponse));
    await act(async () => {
      es.mockError();
    });

    // The poll interval fires once and reads a terminal state; the polling
    // terminal only reaches the flow through onTerminal -> settle, which is
    // the phase-closure choke point.
    await act(async () => {
      await advanceTimersByMs(3100);
    });

    expect(result.current.syncPhases.get(item.id)).toBeUndefined();
  });

  it('rest polling terminal clears the execute phase for a source confirm', async () => {
    const { result } = mountHook();
    const item = makeItem('item-s1', 'source');

    // Manual (non-batch) source sync: the preview completes and parks the
    // IN-08 confirm dialog.
    await act(async () => {
      await result.current.handleSync(item);
    });
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-src',
      preview: { changes: [], total_changes: 0 },
    });
    expect(result.current.sourceConfirm).not.toBeNull();
    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');

    // The user confirms: the apply run re-busies the row with the execute
    // phase and subscribes to the execution task's stream.
    await act(async () => {
      await result.current.handleSourceConfirmExecute();
    });
    expect(result.current.syncPhases.get('item-s1')).toBe('execute');

    // Degrade the execution stream to REST polling and land a terminal
    // state — the polled terminal must clear the phase (review round 1:
    // this subscription previously had no terminal sink, so a polled
    // terminal left the row busy forever).
    const es = streamFor('exec-task-pv-src');
    vi.mocked(api.getTaskStatus).mockImplementation(async (taskId: string) => ({
      task_id: taskId, state: 'success', phase: null, current: null, total: null,
      error_message: null, error_category: null,
    } as TaskStatusResponse));
    await act(async () => {
      es.mockError();
    });
    await act(async () => {
      await advanceTimersByMs(3100);
    });

    expect(result.current.syncPhases.get('item-s1')).toBeUndefined();
  });

  it('release confirm writes the execute phase for the apply run', async () => {
    const { result } = mountHook();
    const item = makeItem('item-r1', 'release');

    await act(async () => {
      await result.current.handleSync(item);
    });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-1',
      preview: releasePreview,
    });
    expect(result.current.releasePreviewId).toBe('pv-1');

    await act(async () => {
      await result.current.handleReleasePreviewConfirm('pv-1');
    });

    // The confirmed execution re-busies the row with the execute phase, so
    // phase-driven rows say "syncing" (not "previewing") for the apply.
    expect(result.current.syncPhases.get('item-r1')).toBe('execute');

    // The execution terminal clears it again.
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
    });
    expect(result.current.syncPhases.get('item-r1')).toBeUndefined();
  });
});
