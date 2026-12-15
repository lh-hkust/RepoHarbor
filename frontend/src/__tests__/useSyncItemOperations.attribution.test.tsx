import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api } from '../api';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import type { SyncTerminalOutcome } from '../hooks/useSyncItemOperations';
import type { DockListItem, ReleaseSyncPreview, SyncItem, TaskPreview } from '../domain';
import type { TranslationKey } from '../i18n';

/**
 * T3 attribution harness: the real useSyncItemOperations hook (with its real
 * useTaskSubscription + ProgressContext wiring) against a mocked api
 * transport, same shape as the release-batch and preview-slot suites. Task
 * events are driven through the captured EventSource instances so the toast
 * call sites are exercised through the production SSE parsing path. The
 * templates translator keeps replacement semantics real; the optional
 * resolveItemName mock stands in for the views' T2 resolver.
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

/** Real replacement semantics so the attributed message assertions are exact. */
const templates: Record<string, string> = {
  syncCompletedItem: '{name}: Sync completed',
};
const t = (key: TranslationKey) => templates[key] ?? key;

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
    docks: [] as DockListItem[],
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

describe('useSyncItemOperations success toast attribution (T3)', () => {
  it('attributes the source execution completion toast with the resolved name and group', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('octocat/hello-world (main)');
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-s1', 'source');

    // autoExecute: preview completes → execution runs → SSE task_completed.
    await act(async () => { await result.current.handleSync(item, undefined, { autoExecute: true }); });
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-a',
      preview: sourcePreview,
    });
    await driveTaskEvent('exec-task-pv-a', {
      type: 'task_completed',
      task_id: 'exec-task-pv-a',
      dock_id: 'dock-1',
      item_id: 'item-s1',
    });

    expect(resolveItemName).toHaveBeenCalledWith('item-s1');
    expect(params.onToast).toHaveBeenCalledWith({
      message: 'octocat/hello-world (main): Sync completed',
      type: 'success',
      group: 'sync-completed',
    });
  });

  it('attributes the release execution completion toast with the resolved name and group', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('octocat/hello-world');
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-r1', 'release');

    await act(async () => { await result.current.handleSync(item, undefined, { autoExecute: true }); });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-r',
      preview: releasePreview,
    });
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
    });

    expect(resolveItemName).toHaveBeenCalledWith('item-r1');
    expect(params.onToast).toHaveBeenCalledWith({
      message: 'octocat/hello-world: Sync completed',
      type: 'success',
      group: 'sync-completed',
    });
  });

  it('attributes the confirmed execution completion toast with the resolver name', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('octocat/hello-world (main)');
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-s1', 'source');

    // Manual flow: preview → confirm dialog → user confirms → execution.
    await act(async () => { await result.current.handleSync(item); });
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-c',
      preview: sourcePreview,
    });
    await act(async () => { await result.current.handleSourceConfirmExecute(); });
    await driveTaskEvent('exec-task-pv-c', {
      type: 'task_completed',
      task_id: 'exec-task-pv-c',
      dock_id: 'dock-1',
      item_id: 'item-s1',
    });

    expect(params.onToast).toHaveBeenCalledWith({
      message: 'octocat/hello-world (main): Sync completed',
      type: 'success',
      group: 'sync-completed',
    });
  });

  it('falls back to the item fallback name when no resolver is provided', async () => {
    const { result, params } = mountHook();
    const item = makeItem('item-s1', 'source', 'repos/hello-world');

    await act(async () => { await result.current.handleSync(item, undefined, { autoExecute: true }); });
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-f',
      preview: sourcePreview,
    });
    await driveTaskEvent('exec-task-pv-f', {
      type: 'task_completed',
      task_id: 'exec-task-pv-f',
      dock_id: 'dock-1',
      item_id: 'item-s1',
    });

    // getSyncItemFallbackName: source_path tail + branch.
    expect(params.onToast).toHaveBeenCalledWith({
      message: 'hello-world (main): Sync completed',
      type: 'success',
      group: 'sync-completed',
    });
  });

  it('falls back to the anonymous completion key when the item name resolves to nothing', async () => {
    const resolveItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue(undefined);
    const { result, params } = mountHook({ resolveItemName });
    const item = makeItem('item-r1', 'release');

    // Release preview confirm path: only the item id is in scope there, so a
    // resolver miss degrades to the anonymous key instead of inventing one.
    await act(async () => { await result.current.handleSync(item); });
    await driveTaskEvent('preview-task-item-r1', {
      type: 'task_completed',
      task_id: 'preview-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
      preview_id: 'pv-r',
      preview: releasePreview,
    });
    await act(async () => { await result.current.handleReleasePreviewConfirm('pv-r'); });
    await driveTaskEvent('exec-task-item-r1', {
      type: 'task_completed',
      task_id: 'exec-task-item-r1',
      dock_id: 'dock-1',
      item_id: 'item-r1',
    });

    expect(params.onToast).toHaveBeenCalledWith({
      message: 'syncCompleted',
      type: 'success',
      group: 'sync-completed',
    });
  });

  it('keeps the first exception handover and rejects a later one for the same source confirm slot', async () => {
    const { result, params } = mountHook();
    const itemA = makeItem('item-s1', 'source', 'repos/hello-world');
    const itemB = makeItem('item-s2', 'source', 'repos/other-repo');
    const terminalA = vi.fn<(outcome: SyncTerminalOutcome) => void>();
    const terminalB = vi.fn<(outcome: SyncTerminalOutcome) => void>();

    // Both manual flows start in flight (entry-guard race window: neither
    // slot is occupied yet).
    await act(async () => {
      await Promise.all([
        result.current.handleSync(itemA, terminalA),
        result.current.handleSync(itemB, terminalB),
      ]);
    });

    // A completes with exceptions and parks them in the confirm dialog.
    await driveTaskEvent('preview-task-item-s1', {
      type: 'task_completed',
      task_id: 'preview-task-item-s1',
      dock_id: 'dock-1',
      item_id: 'item-s1',
      preview_id: 'pv-a',
      preview: massDeletion,
    });
    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');
    expect(terminalA).toHaveBeenCalledTimes(1);
    expect(terminalA).toHaveBeenCalledWith({ ok: true, deferred: true });

    // B's exception handover hits the exception-branch guard: the first
    // preview keeps the slot, B settles as an honest failure with its row
    // released to idle.
    await driveTaskEvent('preview-task-item-s2', {
      type: 'task_completed',
      task_id: 'preview-task-item-s2',
      dock_id: 'dock-1',
      item_id: 'item-s2',
      preview_id: 'pv-b',
      preview: massDeletion,
    });
    expect(result.current.sourceConfirm?.itemId).toBe('item-s1');
    expect(result.current.sourceConfirm?.previewId).toBe('pv-a');
    expect(terminalB).toHaveBeenCalledTimes(1);
    expect(terminalB).toHaveBeenCalledWith({ ok: false, error: 'previewAlreadyPendingToast' });
    expect(params.onToast).toHaveBeenCalledWith({ message: 'previewAlreadyPendingToast', type: 'info' });
    expect(params.updateSyncItemState).toHaveBeenCalledWith('item-s2', 'idle');
    await waitFor(() => expect(vi.mocked(api.preview)).toHaveBeenCalledTimes(2));
  });
});
