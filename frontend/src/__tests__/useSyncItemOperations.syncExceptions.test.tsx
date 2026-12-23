import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import { createSyncBatchEntry } from '../hooks/useBatchOperations';
import type { SyncTerminalOutcome } from '../hooks/useSyncItemOperations';
import type { SyncItem, TaskPreview, ReleaseSyncPreview } from '../domain';
import type { TranslationKey } from '../i18n';

/**
 * U4a regression harness: the real useSyncItemOperations hook (with its
 * real useTaskSubscription + ProgressContext wiring) against a mocked api
 * transport, mirroring useSyncItemOperations.releaseBatch.test.tsx. The
 * preview task completes with detected exceptions, and these tests pin the
 * new contract:
 *  - single-row manual syncs route exceptions into the IN-08 confirm dialog
 *    (attribution + counts) and settle deferred, no longer discarding the
 *    preview behind an anonymous error toast;
 *  - the confirmed execution of an exception-flagged preview rides the
 *    execute request's force flag (U4), while a normal confirm does not;
 *  - autoExecute batch flows (DockCenterView sync-all, createSyncBatchEntry)
 *    keep settle failed with the item attribution and counts baked into the
 *    reason.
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

async function driveTaskEvent(taskId: string, data: Record<string, unknown>) {
  const es = streamFor(taskId);
  await act(async () => {
    es.mockOpen();
    es.mockMessage(data);
  });
}

/** Real replacement semantics so reason assertions see the actual counts. */
const templates: Record<string, string> = {
  syncExceptionsDetected: 'This sync was aborted: {count} exception(s) detected',
  sourceSyncExceptionToast: 'Detected {count} exception(s) — review them in the confirmation dialog',
  exceptionMassDeletion: 'Mass Deletion Warning',
  exceptionMassDeletionDetail: 'deleted {deleted}/{total} ({percent})',
  // F4: the attributed failure prefix mirrors the success-side template.
  syncFailedItem: '{name}: Sync failed',
  // F4: the anonymous-degradation case renders the real unknown-category
  // copy and detail suffix (the failure-side twin of T3's anonymous key).
  errorCategoryUnknown: 'Request failed.',
  errorDetailSuffix: ' ({detail})',
};
const t = (key: TranslationKey) => templates[key] ?? key;

const massDeletion: TaskPreview = {
  changes: [
    { path: 'src/old-a.rs', kind: 'Delete' },
    { path: 'src/old-b.rs', kind: 'Delete' },
    { path: 'src/old-c.rs', kind: 'Delete' },
    { path: 'src/new.rs', kind: 'Add' },
  ],
  total_changes: 4,
  exceptions: [
    { kind: 'MassDeletion', deleted_count: 3, total_count: 4, ratio: 0.75 },
  ],
};

/**
 * U4b backend reality: preview-detected exceptions park the task as
 * `awaiting_confirmation` and the parked reason rides the terminal event on
 * `error`/`category` (task_manager.rs mass_deletion_message output for
 * deleted=3/total=4). The U4a mocks below spread these fields so they mirror
 * a real parked TaskCompleted instead of a bare preview payload.
 */
const parkedReason = {
  status: 'awaiting_confirmation',
  error: 'mass deletion warning: 3 of 4 pending changes (75%) are deletions, sync paused awaiting confirmation',
  category: 'mass_deletion',
};

/** Release preview payload for the checksum/partial release-flow cases. */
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

function makeItem(id: string, item_type: 'source' | 'release', sourcePath = ''): SyncItem {
  return {
    id, repo_id: `repo-${id}`, dock_id: 'dock-1', item_type,
    branch: 'main', source_path: sourcePath, mirror: false,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: null, sync_timeout_seconds: null,
    last_status: null, last_synced_at: null, last_commit: null,
    current_state: 'idle', dirty: false, paused: false, priority: 0,
    storage_size: 100, created_at: '', updated_at: '',
    last_commit_date: null, latest_release_date: null,
  };
}

type OpsParams = Parameters<typeof useSyncItemOperations>[0];

function makeParams(overrides: Partial<OpsParams> = {}): OpsParams {
  return {
    refreshFn: vi.fn().mockResolvedValue(undefined),
    onToast: vi.fn(),
    updateSyncItemState: vi.fn(),
    t,
    docks: [],
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    onOperationProgress: () => () => {},
    onOperationCompleted: () => () => {},
    acquirePollSlot: () => true,
    releasePollSlot: vi.fn(),
    ...overrides,
  };
}

function mountHook(overrides: Partial<OpsParams> = {}) {
  const params = makeParams(overrides);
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

describe('useSyncItemOperations sync exceptions (U4a)', () => {
  it('U4a-1: a single manual sync with exceptions parks them in the confirm dialog and settles deferred', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      ...parkedReason,
      preview_id: 'pv-exc',
      preview: massDeletion,
    });

    // The preview (with its preview_id and exceptions) is handed to the user.
    expect(result.current.sourceConfirm).toMatchObject({
      itemId: 'item-s1',
      previewId: 'pv-exc',
      exceptions: [{ kind: 'MassDeletion', deleted_count: 3, total_count: 4, ratio: 0.75 }],
      itemName: 'harbor-core (main)',
    });
    expect(result.current.sourceConfirm?.changes).toHaveLength(4);
    // The busy state drops while the user decides, like the normal preview.
    expect(params.updateSyncItemState).toHaveBeenCalledWith('item-s1', 'idle');

    // The invocation reports the hand-over, not a failure.
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: true, deferred: true });

    // A light info toast points at the dialog — no error-level toast.
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'info',
      message: 'Detected 1 exception(s) — review them in the confirmation dialog',
    }));
    expect(params.onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));

    // Nothing executes until the user confirms.
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();
  });

  it('U4a-1b: confirming the exception preview executes the parked preview id through the force channel', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');

    await act(async () => {
      await result.current.handleSync(item);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      ...parkedReason,
      preview_id: 'pv-exc',
      preview: massDeletion,
    });

    await act(async () => {
      await result.current.handleSourceConfirmExecute();
    });

    expect(vi.mocked(api.execute)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.execute)).toHaveBeenCalledWith('pv-exc', true);
    expect(result.current.sourceConfirm).toBeNull();

    await driveTaskEvent('exec-task-pv-exc', {
      type: 'task_completed',
      task_id: 'exec-task-pv-exc',
      dock_id: 'dock-1',
      item_id: 'item-s1',
    });
    await waitFor(() => expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' })));
  });

  it('U4a-1c: a single preview with exceptions but no preview id still settles failed with attribution', async () => {
    const { result } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      ...parkedReason,
      preview: massDeletion,
    });

    expect(result.current.sourceConfirm).toBeNull();
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({
      ok: false,
      error: 'harbor-core (main): Mass Deletion Warning: deleted 3/4 (75%)',
    });
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();
  });

  it('U4a-2: an autoExecute batch exception settles failed with item attribution and counts', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal, { autoExecute: true });
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      ...parkedReason,
      preview_id: 'pv-exc',
      preview: massDeletion,
    });

    // IN-08: the batch entry fails into the progress dialog — never deferred,
    // never silently executed.
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({
      ok: false,
      error: 'harbor-core (main): Mass Deletion Warning: deleted 3/4 (75%)',
    });
    expect(result.current.sourceConfirm).toBeNull();
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();

    // The toast names the item and the counts, and no longer claims a pause.
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: 'This sync was aborted: 1 exception(s) detected — harbor-core (main): Mass Deletion Warning: deleted 3/4 (75%)',
    }));
  });

  it('U4a-3: a createSyncBatchEntry batch still rejects (never defers) on preview exceptions', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-b1', 'source', 'repos/harbor-core');
    const entry = createSyncBatchEntry(item, result.current.handleSync, 'harbor-core (main)', 'sync failed fallback');

    let caught: unknown;
    let runPromise: Promise<void> | undefined;
    // entry.run never resolves before the terminal outcome, so start it and
    // flush the preview submission (which updates hook/context state) inside
    // act, then wait for its subscription before driving the task event.
    await act(async () => {
      runPromise = entry.run().catch((e: unknown) => { caught = e; });
      await vi.waitFor(() => {
        if (!CapturingEventSource.instances.some(i => i.url === '/api/tasks/preview-task-item-b1/events')) {
          throw new Error('preview subscription not ready');
        }
      });
    });
    await driveTaskEvent('preview-task-item-b1', {
      type: 'task_completed',
      task_id: 'preview-task-item-b1',
      dock_id: 'dock-1',
      item_id: 'item-b1',
      preview_id: 'pv-exc',
      preview: massDeletion,
    });
    await runPromise;

    // The batch entry lands in the retry list with the attributed reason.
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('harbor-core (main): Mass Deletion Warning: deleted 3/4 (75%)');
    // The batch path never executes a preview the user did not confirm.
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();
    // The sync-all surface (no onTerminal sink) still sees the error toast.
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });

  it('U4a-4: a normal single preview without exceptions still defers and executes on confirm without force', async () => {
    const { result } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-ok',
      preview: { changes: [{ path: 'src/new.rs', kind: 'Add' }], total_changes: 1 },
    });

    expect(result.current.sourceConfirm).toMatchObject({
      itemId: 'item-s1',
      previewId: 'pv-ok',
      changes: [{ path: 'src/new.rs', kind: 'Add' }],
      itemName: 'harbor-core (main)',
    });
    expect(result.current.sourceConfirm?.exceptions).toBeUndefined();
    expect(onTerminal).toHaveBeenCalledWith({ ok: true, deferred: true });

    await act(async () => {
      await result.current.handleSourceConfirmExecute();
    });
    // U4: the normal confirm flow must not ride the force channel.
    expect(vi.mocked(api.execute)).toHaveBeenCalledWith('pv-ok', undefined);
    expect(vi.mocked(api.execute).mock.calls[0]?.[1]).not.toBe(true);
  });
});

describe('useSyncItemOperations task failure gate (F1)', () => {
  it('F1-V5: a failed event with a real error string still lands in the failure branch', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      status: 'failed',
      error: 'boom',
    });

    // The gate is not too wide: an explicit failed status with a real error
    // string keeps the failure toast and the failed settle.
    expect(result.current.sourceConfirm).toBeNull();
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'boom' });
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    // F4-V2: the failure toast carries the item attribution prefix.
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();
  });

  it('F1-V6: a legacy event with an error and no status keeps the error-first failure semantics', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      error: 'boom',
    });

    // Old mocks and old backends emit no `status`: the legacy error-first
    // check must keep treating a bare error string as a failure.
    expect(result.current.sourceConfirm).toBeNull();
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'boom' });
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
  });

  it('F1-V9: a cancelled event (error serialized as null) keeps the success path, not a failure', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    const onTerminal = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    await act(async () => {
      await result.current.handleSync(item, onTerminal);
    });

    // task_manager.rs has no skip_serializing_if on TaskCompleted.error, so
    // the cancelled path arrives as `error: null`, not an omitted field. A
    // null must read as "no failure" — the flow keeps its current success
    // path instead of flipping into the failure toast.
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      status: 'cancelled',
      error: null,
    });

    expect(params.onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: true });
  });

  it('F1-V9: a partial release execution (error null) keeps the success path', async () => {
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
      preview_id: 'pv-r1',
      preview: releasePreview,
    });
    await waitFor(() => expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(1));

    // Park a checksum conflict so the re-execution below runs through
    // handleChecksumAction — the subscription without a checksum first-check.
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'awaiting_confirmation',
      error: null,
      checksum_mismatches: [{ path: 'v1.0.0/app.zip', old_checksum: 'aaa', new_checksum: 'bbb' }],
    });
    await waitFor(() => expect(result.current.checksumMismatches).not.toBeNull());

    await act(async () => {
      await result.current.handleChecksumAction('keep_existing');
    });
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(api.syncReleases).mock.calls[1]).toEqual(['item-r1', 'keep_existing']);

    // Backend reality: a checksum-decided release execution settles as
    // `partial` with error null — that is not a failure either.
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'partial',
      error: null,
    });

    expect(params.onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    // The partial event emits no new terminal outcome: the single settle on
    // record stays the checksum park, never a second failure settle.
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ ok: false, error: 'statusAwaitingConfirmation' });
  });
});

describe('useSyncItemOperations failure toast attribution (F4)', () => {
  /** U4a-1b shape: park a source preview with exceptions, then confirm it. */
  async function parkSourcePreviewAndConfirm(result: { current: ReturnType<typeof useSyncItemOperations> }) {
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    await act(async () => { await result.current.handleSync(item); });
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      ...parkedReason,
      preview_id: 'pv-exc',
      preview: massDeletion,
    });
    expect(result.current.sourceConfirm).toMatchObject({ itemId: 'item-s1', itemName: 'harbor-core (main)' });
    return item;
  }

  /** F1-V9 shape: park a release checksum conflict, ready for a decision. */
  async function parkReleaseChecksumConflict(result: { current: ReturnType<typeof useSyncItemOperations> }) {
    const item = makeItem('item-r1', 'release');
    await act(async () => { await result.current.handleSync(item, undefined, { autoExecute: true }); });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-r1',
      preview: releasePreview,
    });
    await waitFor(() => expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(1));
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'awaiting_confirmation',
      error: null,
      checksum_mismatches: [{ path: 'v1.0.0/app.zip', old_checksum: 'aaa', new_checksum: 'bbb' }],
    });
    await waitFor(() => expect(result.current.checksumMismatches).not.toBeNull());
    return item;
  }

  it('F4-V6: the source-confirm execution failure toast carries the confirm dialog item name', async () => {
    const { result, params } = mountHook();
    await parkSourcePreviewAndConfirm(result);
    await act(async () => { await result.current.handleSourceConfirmExecute(); });

    await driveTaskEvent('exec-task-pv-exc', {
      type: 'task_completed',
      task_id: 'exec-task-pv-exc',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      status: 'failed',
      error: 'boom',
    });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4-V6: the source-confirm execution catch toast carries the confirm dialog item name', async () => {
    const { result, params } = mountHook();
    await parkSourcePreviewAndConfirm(result);
    vi.mocked(api.execute).mockRejectedValueOnce(new Error('boom'));

    await act(async () => { await result.current.handleSourceConfirmExecute(); });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4-V6: the checksum action failure toast carries the resolved item name', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('harbor-core (main)');
    const { result, params } = mountHook({ resolveItemName });
    await parkReleaseChecksumConflict(result);

    await act(async () => { await result.current.handleChecksumAction('keep_existing'); });
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(2);

    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'failed',
      error: 'boom',
    });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4-V6: the checksum action catch toast carries the resolved item name', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('harbor-core (main)');
    const { result, params } = mountHook({ resolveItemName });
    await parkReleaseChecksumConflict(result);
    vi.mocked(api.syncReleases).mockRejectedValueOnce(new Error('boom'));

    await act(async () => { await result.current.handleChecksumAction('keep_existing'); });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4-V6: the release preview confirm failure toast carries the resolved item name', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('harbor-core (main)');
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-r1', 'release');
    await act(async () => { await result.current.handleSync(item); });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-r1',
      preview: releasePreview,
    });
    await act(async () => { await result.current.handleReleasePreviewConfirm('pv-r1'); });
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(1);

    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'failed',
      error: 'boom',
    });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4-V6: the release preview confirm catch toast carries the resolved item name', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('harbor-core (main)');
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-r1', 'release');
    await act(async () => { await result.current.handleSync(item); });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-r1',
      preview: releasePreview,
    });
    vi.mocked(api.syncReleases).mockRejectedValueOnce(new Error('boom'));

    await act(async () => { await result.current.handleReleasePreviewConfirm('pv-r1'); });

    expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
      type: 'error',
      message: expect.stringContaining('harbor-core (main): Sync failed'),
    }));
  });

  it('F4: an unresolvable name degrades to the anonymous toastError form (pre-F4 behavior verbatim)', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue(undefined);
    const { result, params } = mountHook({ resolveItemName });
    await parkReleaseChecksumConflict(result);

    await act(async () => { await result.current.handleChecksumAction('keep_existing'); });
    expect(vi.mocked(api.syncReleases)).toHaveBeenCalledTimes(2);

    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      status: 'failed',
      error: 'boom',
    });

    // The checksum callback has no fallback name, so a resolver miss leaves
    // the name entirely unresolvable: the toast degrades to the anonymous
    // toastError('syncFailed') form — the exact shape the pre-F4 call site
    // produced, with no '{name}' attribution prefix.
    expect(resolveItemName).toHaveBeenCalledWith('item-r1');
    expect(params.onToast).toHaveBeenCalledWith({
      message: 'syncFailed: Request failed. (boom)',
      type: 'error',
    });
  });

  it('F4: the no-task-id preview submission failure toast carries the item fallback name', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/harbor-core');
    vi.mocked(api.preview).mockResolvedValueOnce([]);

    await act(async () => { await result.current.handleSync(item); });

    expect(params.onToast).toHaveBeenCalledWith({
      message: 'harbor-core (main): Sync failed',
      type: 'error',
    });
  });
});
