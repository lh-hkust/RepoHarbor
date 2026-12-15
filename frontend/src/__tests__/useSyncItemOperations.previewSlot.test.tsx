import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import type { SyncTerminalOutcome } from '../hooks/useSyncItemOperations';
import type { DockListItem, ReleaseSyncPreview, SyncItem } from '../domain';
import type { TranslationKey } from '../i18n';

/**
 * T2 regression harness: the single preview-modal slot gets a ref-mirrored
 * occupancy guard. Same harness shape as the release-batch suite — the real
 * hook with its real SSE wiring against a mocked api transport, with task
 * events driven through the captured EventSource instances, so the guards
 * are exercised through the production parsing path exactly like at
 * runtime. The identity translator keeps toast and terminal assertions on
 * stable keys.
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

const sourcePreview = { changes: [{ path: 'src/main.rs', kind: 'Add' }], total_changes: 1 };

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

/** Drives one in-flight manual source preview to the confirm-modal handover. */
async function driveSourceHandover(itemId: string, previewId: string) {
  await driveTaskEvent(`preview-task-${itemId}`, {
    type: 'task_completed',
    task_id: `preview-task-${itemId}`,
    dock_id: 'dock-1',
    item_id: itemId,
    preview_id: previewId,
    preview: sourcePreview,
  });
}

/** Drives one in-flight manual release preview to the preview-modal handover. */
async function driveReleaseHandover(itemId: string, previewId: string) {
  await driveTaskEvent(`preview-task-${itemId}`, {
    type: 'task_completed',
    task_id: `preview-task-${itemId}`,
    dock_id: 'dock-1',
    item_id: itemId,
    preview_id: previewId,
    preview: releasePreview,
  });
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
});

describe('useSyncItemOperations single preview slot guards (T2)', () => {
  it('entry guard blocks a new manual sync while the source confirm slot is occupied', async () => {
    const { result, params } = mountHook();
    const itemA = makeItem('item-s1', 'source');
    const itemB = makeItem('item-s2', 'source');

    // Manual flow A runs to the confirm-modal handover: the slot is taken.
    await act(async () => { await result.current.handleSync(itemA); });
    await driveSourceHandover('item-s1', 'pv-a');
    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');

    const onTerminalB = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    await act(async () => { await result.current.handleSync(itemB, onTerminalB); });

    // No API call for the second item — only the honest guard toast and a
    // failed terminal outcome (the preview stays in the backend cache).
    expect(vi.mocked(api.preview)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.preview).mock.calls[0]?.[0]).toEqual(['item-s1']);
    expect(params.onToast).toHaveBeenCalledWith({ message: 'previewAlreadyPendingToast', type: 'info' });
    expect(onTerminalB).toHaveBeenCalledTimes(1);
    expect(onTerminalB).toHaveBeenCalledWith({ ok: false, error: 'previewAlreadyPendingToast' });
  });

  it('entry guard blocks a new manual sync while the release preview slot is occupied', async () => {
    const { result, params } = mountHook();
    const itemA = makeItem('item-r1', 'release');
    const itemB = makeItem('item-r2', 'release');

    await act(async () => { await result.current.handleSync(itemA); });
    await driveReleaseHandover('item-r1', 'pv-a');
    expect(result.current.releasePreviewItemId).toBe('item-r1');

    const onTerminalB = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    await act(async () => { await result.current.handleSync(itemB, onTerminalB); });

    expect(vi.mocked(api.previewReleaseSync)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.previewReleaseSync).mock.calls[0]?.[0]).toBe('item-r1');
    expect(params.onToast).toHaveBeenCalledWith({ message: 'previewAlreadyPendingToast', type: 'info' });
    expect(onTerminalB).toHaveBeenCalledTimes(1);
    expect(onTerminalB).toHaveBeenCalledWith({ ok: false, error: 'previewAlreadyPendingToast' });
  });

  it('autoExecute bypasses the guard while a slot is occupied', async () => {
    const { result } = mountHook();
    const itemA = makeItem('item-s1', 'source');
    const itemB = makeItem('item-s2', 'source');

    await act(async () => { await result.current.handleSync(itemA); });
    await driveSourceHandover('item-s1', 'pv-a');
    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');

    // Batch flows never touch the modal slot (FB-29), so they keep running
    // even while a single-row preview dialog is pending.
    await act(async () => { await result.current.handleSync(itemB, undefined, { autoExecute: true }); });
    expect(vi.mocked(api.preview)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.preview).mock.calls[1]?.[0]).toEqual(['item-s2']);
  });

  it('a later source preview does not overwrite the occupied slot', async () => {
    const { result, params } = mountHook();
    const itemA = makeItem('item-s1', 'source');
    const itemB = makeItem('item-s2', 'source');
    const terminalA = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    const terminalB = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    // Both manual flows start before either hands over — the entry-guard
    // race window (previews in flight, no slot occupied yet).
    await act(async () => {
      await Promise.all([
        result.current.handleSync(itemA, terminalA),
        result.current.handleSync(itemB, terminalB),
      ]);
    });

    // A hands over first and takes the slot; B's later completion is
    // rejected instead of silently overwriting A's preview.
    await driveSourceHandover('item-s1', 'pv-a');
    await driveSourceHandover('item-s2', 'pv-b');

    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');
    expect(result.current.sourceConfirm?.previewId).toBe('pv-a');
    expect(terminalA).toHaveBeenCalledTimes(1);
    expect(terminalA).toHaveBeenCalledWith({ ok: true, deferred: true });
    expect(terminalB).toHaveBeenCalledTimes(1);
    expect(terminalB).toHaveBeenCalledWith({ ok: false, error: 'previewAlreadyPendingToast' });
    expect(params.onToast).toHaveBeenCalledWith({ message: 'previewAlreadyPendingToast', type: 'info' });
    // B's preview did finish, so its row is released — the rejected flow
    // must not leave a fake busy row behind.
    expect(params.updateSyncItemState).toHaveBeenCalledWith('item-s2', 'idle');
  });

  it('a later release preview does not overwrite the occupied slot', async () => {
    const { result, params } = mountHook();
    const itemA = makeItem('item-r1', 'release');
    const itemB = makeItem('item-r2', 'release');
    const terminalA = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    const terminalB = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await Promise.all([
        result.current.handleSync(itemA, terminalA),
        result.current.handleSync(itemB, terminalB),
      ]);
    });

    await driveReleaseHandover('item-r1', 'pv-a');
    await driveReleaseHandover('item-r2', 'pv-b');

    expect(result.current.releasePreviewItemId).toBe('item-r1');
    expect(result.current.releasePreviewId).toBe('pv-a');
    expect(result.current.releasePreview).toEqual(releasePreview);
    expect(terminalA).toHaveBeenCalledTimes(1);
    expect(terminalA).toHaveBeenCalledWith({ ok: true, deferred: true });
    expect(terminalB).toHaveBeenCalledTimes(1);
    expect(terminalB).toHaveBeenCalledWith({ ok: false, error: 'previewAlreadyPendingToast' });
    expect(params.onToast).toHaveBeenCalledWith({ message: 'previewAlreadyPendingToast', type: 'info' });
    expect(params.updateSyncItemState).toHaveBeenCalledWith('item-r2', 'idle');
  });
});
