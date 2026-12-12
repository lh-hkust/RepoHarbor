import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api, ApiRequestError } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import type { SyncTerminalOutcome } from '../hooks/useSyncItemOperations';
import type { DockListItem, ReleaseSyncPreview, SyncItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { translations } from '../i18n';

/**
 * FB-29 regression harness: the real useSyncItemOperations hook (with its
 * real useTaskSubscription + ProgressContext wiring) against a mocked api
 * transport. The api mock keeps the real `subscribeTaskEvents` — the SSE
 * streams are stubbed at the EventSource level, so task events flow through
 * the production parsing/filtering path exactly like at runtime.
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

describe('useSyncItemOperations release batch execution (FB-29)', () => {
  it('V1: a concurrent autoExecute batch executes every release item for real', async () => {
    const { result } = mountHook();
    const items = [
      makeItem('item-r1', 'release'),
      makeItem('item-r2', 'release'),
      makeItem('item-r3', 'release'),
    ];
    const terminals = items.map(() => vi.fn<(outcome: SyncTerminalOutcome) => void>());

    // One batch: all three submissions race like useBatchOperations' Promise.allSettled.
    await act(async () => {
      await Promise.all(items.map((item, i) =>
        result.current.handleSync(item, terminals[i], { autoExecute: true }),
      ));
    });

    // Each finished preview is executed directly with its own preview id —
    // previously all of them funneled into the single modal slot and only the
    // last one survived.
    for (const item of items) {
      await driveTaskEvent(`preview-task-${item.id}`, {
        type: 'task_completed',
        task_id: `preview-task-${item.id}`,
        dock_id: 'dock-1',
        item_id: item.id,
        preview_id: `pv-${item.id.slice(-1)}`,
        preview: releasePreview,
      });
    }
    await waitFor(() => expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(3));
    expect(vi.mocked(api.syncReleases).mock.calls).toEqual([
      ['item-r1', undefined, 'pv-1'],
      ['item-r2', undefined, 'pv-2'],
      ['item-r3', undefined, 'pv-3'],
    ]);

    // Nothing is settled while the real executions are still running.
    terminals.forEach(onTerminal => expect(onTerminal).not.toHaveBeenCalled());

    for (const item of items) {
      await driveTaskEvent(`exec-task-${item.id}`, {
        type: 'task_completed',
        task_id: `exec-task-${item.id}`,
        dock_id: 'dock-1',
        item_id: item.id,
      });
    }

    // Each item settles exactly once, on its own execution's terminal state.
    terminals.forEach((onTerminal, i) => {
      expect(onTerminal).toHaveBeenCalledTimes(1);
      expect(onTerminal).toHaveBeenCalledWith({ ok: true });
      expect(vi.mocked(api.syncReleases).mock.calls[i][0]).toBe(items[i].id);
    });
  });

  it('V3: a release preview failure settles as a failed entry without executing', async () => {
    const { result } = mountHook();
    const item = makeItem('item-r1', 'release');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal, { autoExecute: true });
    });

    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      error: 'preview exploded',
    });

    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'preview exploded' });
    expect(vi.mocked(api.syncReleases)).not.toHaveBeenCalled();
  });

  it('V4: an execution hitting checksum mismatches parks the conflict and settles as a retryable failure', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-r1', 'release');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal, { autoExecute: true });
    });

    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-1',
      preview: releasePreview,
    });
    await waitFor(() => expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(1));

    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      checksum_mismatches: [{ path: 'v1.0.0/app.zip', old_checksum: 'aaa', new_checksum: 'bbb' }],
    });

    // The existing conflict dialog state is filled for this item.
    await waitFor(() => expect(result.current.checksumMismatches).not.toBeNull());
    expect(result.current.checksumMismatches).toEqual([
      { path: 'v1.0.0/app.zip', old_checksum: 'aaa', new_checksum: 'bbb' },
    ]);

    // The mismatch branch reports no success (the item awaits the user's
    // decision, so it must not look completed).
    expect(params.onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));

    // pendingMismatchItemId is internal to the hook; its correctness is
    // observable through handleChecksumAction, which guards on it.
    await act(async () => {
      await result.current.handleChecksumAction('overwrite');
    });
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.syncReleases).mock.calls[1]).toEqual(['item-r1', 'overwrite']);

    // The batch entry fails with the honest reason and lands in the retry list.
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'statusAwaitingConfirmation' });
  });

  it('V5: a single manual release sync still defers to the preview confirmation modal', async () => {
    const { result } = mountHook();
    const item = makeItem('item-r1', 'release');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-1',
      preview: releasePreview,
    });

    // The preview hands control to the user through the modal slot.
    expect(result.current.releasePreview).toEqual(releasePreview);
    expect(result.current.releasePreviewId).toBe('pv-1');
    expect(result.current.releasePreviewItemId).toBe('item-r1');
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: true, deferred: true });
    expect(vi.mocked(api.syncReleases)).not.toHaveBeenCalled();
  });

  it('V2: a mixed autoExecute batch routes source through execute and release through syncReleases', async () => {
    const { result } = mountHook();
    const sourceItem = makeItem('item-s1', 'source');
    const releaseItem = makeItem('item-r1', 'release');
    const sourceTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    const releaseTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await Promise.all([
        result.current.handleSync(sourceItem, sourceTerminal, { autoExecute: true }),
        result.current.handleSync(releaseItem, releaseTerminal, { autoExecute: true }),
      ]);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-src',
      preview: { changes: [], total_changes: 0 },
    });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-rel',
      preview: releasePreview,
    });

    // Source takes the existing execute path, release the new syncReleases path.
    await waitFor(() => {
      expect(vi.mocked(api.execute)).toHaveBeenCalledTimes(1);
      expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(1);
    });
    expect(vi.mocked(api.execute)).toHaveBeenCalledWith('pv-src');
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledWith('item-r1', undefined, 'pv-rel');

    await driveTaskEvent('exec-task-pv-src', {
      type: 'task_completed',
      task_id: 'exec-task-pv-src',
      dock_id: 'dock-1',
      item_id: 'item-s1',
    });
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
    });

    expect(sourceTerminal).toHaveBeenCalledTimes(1);
    expect(sourceTerminal).toHaveBeenCalledWith({ ok: true });
    expect(releaseTerminal).toHaveBeenCalledTimes(1);
    expect(releaseTerminal).toHaveBeenCalledWith({ ok: true });
  });
});

describe('useSyncItemOperations row-menu move 409 triage (ER-24)', () => {
  /** The move is armed the way the row menu does it: a target dock is picked. */
  async function armMove(result: { current: ReturnType<typeof useSyncItemOperations> }) {
    act(() => { result.current.updateTargetDockId('dock-2'); });
  }

  it('triages a sync_running 409 to the retry-later warning', async () => {
    vi.mocked(api.moveSyncItem).mockRejectedValue(
      new ApiRequestError('conflict message', 'conflict', 409, 'sync_running'),
    );
    const { result, params } = mountHook();

    await armMove(result);
    await act(async () => { await result.current.handleMoveItem('item-s1'); });

    expect(params.onToast).toHaveBeenCalledWith({
      message: 'dockDropSyncRunningToast',
      type: 'warning',
    });
  });

  it('links a migration_failed 409 on the menu path to the dock page with the dock name', async () => {
    vi.mocked(api.moveSyncItem).mockRejectedValue(
      new ApiRequestError('conflict message', 'conflict', 409, 'migration_failed'),
    );
    // Real English copy and a named target dock, so the toast is asserted
    // with the dock name the menu path looks up from `docks`: the same
    // wording the pre-drop check and the drag TOCTOU triage use (V5).
    const params = makeParams([{
      id: 'dock-2', name: 'Gamma', root_path: '/data/gamma', naming_strategy: 'mirror',
      default_proxy: null, default_sync_frequency: null, scheduler_enabled: true,
      created_at: '2026-01-01T00:00:00Z', total_size: 0,
    }]);
    params.t = (key: TranslationKey) => translations.en[key];
    const rendered = renderHook(() => useSyncItemOperations(params), { wrapper: ProgressProvider });
    const { result } = rendered;

    await armMove(result);
    await act(async () => { await result.current.handleMoveItem('item-s1'); });

    expect(params.onToast).toHaveBeenCalledWith({
      message: translations.en.dockDropBlockedToast.replace('{dockName}', 'Gamma'),
      type: 'error',
      action: { label: translations.en.dockDropRecoverAction, route: '/docks/dock-2' },
    });
  });

  it('keeps the generic move failure toast for a plain error', async () => {
    vi.mocked(api.moveSyncItem).mockRejectedValue(new Error('network down'));
    const { result, params } = mountHook();

    await armMove(result);
    await act(async () => { await result.current.handleMoveItem('item-s1'); });

    const calls = vi.mocked(params.onToast).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0].type).toBe('error');
    expect(calls[0]?.[0].message).not.toBe('dockDropSyncRunningToast');
  });
});
