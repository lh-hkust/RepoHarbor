import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { ConfigProvider, useConfig } from '../context/ConfigContext';
import { NotificationProvider } from '../context/NotificationContext';
import type { SyncItem } from '../domain';
import { api } from '../api';

/**
 * T17 review: the terminal-state refresh bus refreshes the global sync-item
 * list after every settled sync. With data already on screen that refresh
 * must run in the background — it used to toggle `allSyncItemsLoading`, so
 * the sync-items page swapped the populated list for a spinner (flicker and
 * a lost scroll position) after each settled sync.
 */

vi.mock('../api', () => ({
  api: {
    // ConfigProvider startup refresh
    listDocks: vi.fn().mockResolvedValue([]),
    getSettings: vi.fn().mockResolvedValue({}),
    listRepositories: vi.fn().mockResolvedValue([]),
    getSchedulerStatus: vi.fn().mockResolvedValue(null),
    // sync-item list
    listSyncItems: vi.fn().mockResolvedValue([]),
    // NotificationProvider mount + settings debounce
    listNotifications: vi.fn().mockResolvedValue([]),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    markNotificationRead: vi.fn().mockResolvedValue(undefined),
    markAllNotificationsRead: vi.fn().mockResolvedValue(undefined),
    deleteNotification: vi.fn().mockResolvedValue(undefined),
    deleteAllNotifications: vi.fn().mockResolvedValue(undefined),
    listSyncTasks: vi.fn().mockResolvedValue([]),
    getTaskStatus: vi.fn(),
    cancelTask: vi.fn(),
  },
}));

let sseMessageHandler: ((data: unknown) => void) | undefined;
vi.mock('../hooks/useSseReconnect', () => ({
  useSseReconnect: (_url: string, onMessage: (data: unknown) => void) => {
    sseMessageHandler = onMessage;
    return { connectionState: 'connected' };
  },
}));

vi.mock('../context/ProgressContext', () => ({
  useProgress: () => ({
    updateTaskProgress: vi.fn(),
    hasEventSource: vi.fn().mockReturnValue(false),
    isItemActive: vi.fn().mockReturnValue(false),
  }),
}));

function makeItem(id: string): SyncItem {
  return {
    id, repo_id: 'r1', dock_id: 'dock1', item_type: 'source',
    branch: 'main', source_path: '', mirror: true,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: 'daily:09:00',
    last_status: 'success', last_synced_at: '2026-12-10T01:00:00Z',
    last_commit: null, current_state: 'idle', dirty: false, storage_size: 0,
    paused: false, priority: 0, created_at: '', updated_at: '',
  };
}

const EXISTING_ITEMS = [makeItem('item-1'), makeItem('item-2')];
const REFRESHED_ITEMS = [makeItem('item-1'), makeItem('item-2'), makeItem('item-3')];

/** Every rendered value of the list state, for "never entered" assertions. */
const rendered: { loading: boolean[]; error: (string | null)[] } = { loading: [], error: [] };
const latest: {
  items: SyncItem[];
  refreshAllSyncItems?: ReturnType<typeof useConfig>['refreshAllSyncItems'];
} = { items: [] };

function ConfigProbe() {
  const { allSyncItems, allSyncItemsLoading, allSyncItemsError, refreshAllSyncItems } = useConfig();
  rendered.loading.push(allSyncItemsLoading);
  rendered.error.push(allSyncItemsError);
  latest.items = allSyncItems;
  latest.refreshAllSyncItems = refreshAllSyncItems;
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

function resetRecorded() {
  rendered.loading.length = 0;
  rendered.error.length = 0;
}

async function renderConfig(withRefreshBus: boolean) {
  const config = <ConfigProbe />;
  render(
    <ConfigProvider>
      {withRefreshBus ? <NotificationProvider>{config}</NotificationProvider> : config}
    </ConfigProvider>,
  );
  await flush();
}

/** Loads EXISTING_ITEMS through a foreground refresh, then forgets what was rendered. */
async function seedExistingItems() {
  vi.mocked(api.listSyncItems).mockResolvedValueOnce(EXISTING_ITEMS);
  await act(async () => { await latest.refreshAllSyncItems?.(); });
  expect(latest.items.map(item => item.id)).toEqual(['item-1', 'item-2']);
  resetRecorded();
}

beforeEach(() => {
  sseMessageHandler = undefined;
  resetRecorded();
  vi.mocked(api.listSyncItems).mockReset();
  vi.mocked(api.listSyncItems).mockResolvedValue([]);
});

describe('ConfigContext sync-item refresh loading state', () => {
  it('does not enter the loading state when the terminal refresh bus refreshes existing sync items', async () => {
    await renderConfig(true);
    await seedExistingItems();

    // The refresh the bus triggers stays in flight across a render, the way
    // a real request does, so a loading state would be observable.
    let resolveRefresh!: (items: SyncItem[]) => void;
    vi.mocked(api.listSyncItems).mockReturnValueOnce(new Promise<SyncItem[]>(resolve => { resolveRefresh = resolve; }));
    const listRequestsBefore = vi.mocked(api.listSyncItems).mock.calls.length;
    vi.useFakeTimers();
    try {
      act(() => {
        sseMessageHandler?.({ type: 'sync_completed', data: { event_id: 'b1', item_name: 'a' } });
      });
      // The throttle window elapses and the bus asks for the refresh ...
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(api.listSyncItems).toHaveBeenCalledTimes(listRequestsBefore + 1);
      // ... while it is in flight the existing list stays on screen and no
      // render shows a loading state or an error.
      expect(latest.items.map(item => item.id)).toEqual(['item-1', 'item-2']);
      expect(rendered.loading).not.toContain(true);
      expect(rendered.error.every(value => value === null)).toBe(true);

      // The response then lands behind the scenes: the list is updated, and
      // the renders it causes carry no loading state and no error either.
      await act(async () => { resolveRefresh(REFRESHED_ITEMS); });
      expect(latest.items.map(item => item.id)).toEqual(['item-1', 'item-2', 'item-3']);
      expect(rendered.loading.length).toBeGreaterThan(0);
      expect(rendered.loading).not.toContain(true);
      expect(rendered.error.every(value => value === null)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still reports the loading state for a foreground refresh', async () => {
    await renderConfig(false);
    let resolvePending!: (items: SyncItem[]) => void;
    vi.mocked(api.listSyncItems).mockReturnValueOnce(new Promise<SyncItem[]>(resolve => { resolvePending = resolve; }));

    let refresh: Promise<void> | undefined;
    await act(async () => { refresh = latest.refreshAllSyncItems?.(); });
    expect(rendered.loading).toContain(true);

    await act(async () => {
      resolvePending(EXISTING_ITEMS);
      await refresh;
    });
    expect(rendered.loading[rendered.loading.length - 1]).toBe(false);
    expect(latest.items).toHaveLength(2);
  });

  it('keeps the existing sync items when a background refresh fails', async () => {
    await renderConfig(false);
    await seedExistingItems();

    vi.mocked(api.listSyncItems).mockRejectedValueOnce(new Error('network down'));
    await act(async () => { await latest.refreshAllSyncItems?.({ background: true }); });
    // A refresh triggered by a settled sync elsewhere failed: the list the
    // user is looking at stays, and the error state is not raised.
    expect(latest.items.map(item => item.id)).toEqual(['item-1', 'item-2']);
    expect(rendered.loading).not.toContain(true);
    expect(rendered.error.every(value => value === null)).toBe(true);
  });
});
