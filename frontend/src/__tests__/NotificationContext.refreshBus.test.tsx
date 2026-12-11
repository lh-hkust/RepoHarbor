import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import type { ReactNode } from 'react';
import { NotificationProvider, useNotifications } from '../context/NotificationContext';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { createMockConfig } from '../__mocks__/config';
import { RUNNING_BADGE_REFRESH_EVENT } from '../domain';
import type { SyncTask } from '../domain';
import { api } from '../api';

vi.mock('../api', () => ({
  api: {
    listNotifications: vi.fn().mockResolvedValue([]),
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    markNotificationRead: vi.fn().mockResolvedValue(undefined),
    markAllNotificationsRead: vi.fn().mockResolvedValue(undefined),
    deleteNotification: vi.fn().mockResolvedValue(undefined),
    deleteAllNotifications: vi.fn().mockResolvedValue(undefined),
    listRepositories: vi.fn().mockResolvedValue([]),
    listSyncItems: vi.fn().mockResolvedValue([]),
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

/**
 * Node's built-in localStorage lacks getItem without a storage file, and the
 * global afterEach (test-setup.ts) runs vi.unstubAllGlobals(), so the stub is
 * re-installed before every test instead of only once at module load.
 */
function stubLocalStorage() {
  vi.stubGlobal('localStorage', {
    getItem: vi.fn().mockReturnValue(null),
    setItem: vi.fn(),
    removeItem: vi.fn(),
    clear: vi.fn(),
  });
}

/** Wraps NotificationProvider with a ConfigContext carrying spy refreshes. */
function BusHarness({
  children,
  refreshRepositories,
  refreshAllSyncItems,
}: {
  children: ReactNode;
  refreshRepositories: () => Promise<void>;
  refreshAllSyncItems: () => Promise<void>;
}) {
  const value = {
    ...createMockConfig(),
    refreshRepositories,
    refreshAllSyncItems,
  } as unknown as ConfigState;
  return (
    <ConfigContext.Provider value={value}>
      <NotificationProvider>{children}</NotificationProvider>
    </ConfigContext.Provider>
  );
}

/** Reads provider notifications through a child consumer. */
function NotificationsProbe() {
  useNotifications();
  return null;
}

/** Latest provider state exposed through a child consumer. */
const captured: { notifications: unknown[]; unreadCount: number } = { notifications: [], unreadCount: 0 };

function StateProbe() {
  const { notifications, unreadCount } = useNotifications();
  captured.notifications = notifications;
  captured.unreadCount = unreadCount;
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

async function renderHarness(
  refreshRepositories: () => Promise<void>,
  refreshAllSyncItems: () => Promise<void>,
  probe: ReactNode = <NotificationsProbe />,
) {
  render(<BusHarness refreshRepositories={refreshRepositories} refreshAllSyncItems={refreshAllSyncItems}>{probe}</BusHarness>);
  await flush();
}

const noRefresh = () => vi.fn().mockResolvedValue(undefined);

describe('NotificationContext terminal refresh bus (T17/H13)', () => {
  beforeEach(() => {
    stubLocalStorage();
    sseMessageHandler = undefined;
    captured.notifications = [];
    captured.unreadCount = 0;
  });

  it('refreshes repositories + sync items + badge once per throttle window on terminal events', async () => {
    const refreshRepositories = vi.fn().mockResolvedValue(undefined);
    const refreshAllSyncItems = vi.fn().mockResolvedValue(undefined);
    const badgeEvents: string[] = [];
    const badgeListener = () => badgeEvents.push('fired');
    window.addEventListener(RUNNING_BADGE_REFRESH_EVENT, badgeListener);

    await renderHarness(refreshRepositories, refreshAllSyncItems);
    expect(sseMessageHandler).toBeTypeOf('function');
    vi.useFakeTimers();

    // Burst of three terminal events in one window -> one coalesced flush.
    act(() => {
      sseMessageHandler?.({ type: 'sync_completed', data: { event_id: 'e1', item_name: 'a' } });
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 'e2', item_name: 'b', error: 'boom', task_id: 't2' } });
      sseMessageHandler?.({ type: 'sync_partial', data: { event_id: 'e3', item_name: 'c' } });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2999); });
    expect(refreshRepositories).not.toHaveBeenCalled();
    expect(refreshAllSyncItems).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(refreshRepositories).toHaveBeenCalledTimes(1);
    expect(refreshAllSyncItems).toHaveBeenCalledTimes(1);
    // Background mode: a populated sync-items list must not be swapped for
    // a loading spinner by the terminal refresh.
    expect(refreshAllSyncItems).toHaveBeenCalledWith({ background: true });
    expect(badgeEvents).toHaveLength(1);

    // Non-terminal sync events do not schedule a refresh.
    act(() => {
      sseMessageHandler?.({ type: 'sync_started', data: { event_id: 'e4', item_name: 'a' } });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
    expect(refreshRepositories).toHaveBeenCalledTimes(1);

    window.removeEventListener(RUNNING_BADGE_REFRESH_EVENT, badgeListener);
    vi.useRealTimers();
  });

  it('keeps the refresh bus running when sync notifications are muted', async () => {
    const refreshRepositories = noRefresh();
    const refreshAllSyncItems = noRefresh();
    const storage = localStorage as unknown as { getItem: ReturnType<typeof vi.fn> };
    storage.getItem.mockImplementation((key: string) =>
      key === 'repoharbor:notification-settings' ? JSON.stringify({ showSyncEvents: false }) : null);
    try {
      await renderHarness(refreshRepositories, refreshAllSyncItems, <StateProbe />);
      vi.useFakeTimers();
      act(() => {
        sseMessageHandler?.({ type: 'sync_completed', data: { event_id: 'm1', item_name: 'a' } });
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      // Muted: no notification entry is created ...
      expect(captured.notifications).toHaveLength(0);
      // ... but the data refresh of the bus is not tied to that preference.
      expect(refreshRepositories).toHaveBeenCalledTimes(1);
      expect(refreshAllSyncItems).toHaveBeenCalledTimes(1);
    } finally {
      storage.getItem.mockReturnValue(null);
      vi.useRealTimers();
    }
  });

  it('cancels the pending flush and stops listening to sync events when the provider unmounts', async () => {
    const refreshRepositories = noRefresh();
    const refreshAllSyncItems = noRefresh();
    const view = render(
      <BusHarness refreshRepositories={refreshRepositories} refreshAllSyncItems={refreshAllSyncItems}>
        <NotificationsProbe />
      </BusHarness>,
    );
    await flush();
    vi.useFakeTimers();
    try {
      act(() => {
        sseMessageHandler?.({ type: 'sync_completed', data: { event_id: 'u1', item_name: 'a' } });
      });
      view.unmount();

      // The trailing flush that was pending at unmount is dropped ...
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(refreshRepositories).not.toHaveBeenCalled();
      expect(refreshAllSyncItems).not.toHaveBeenCalled();

      // ... and a sync event arriving afterwards no longer reaches the bus.
      act(() => {
        sseMessageHandler?.({ type: 'sync_completed', data: { event_id: 'u2', item_name: 'a' } });
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(refreshRepositories).not.toHaveBeenCalled();
      expect(refreshAllSyncItems).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops the restored poll after one terminal observation for awaiting_confirmation (V7/ER-35)', async () => {
    sessionStorage.setItem('repoharbor:active-task-ids', JSON.stringify(['task-awaiting']));
    vi.mocked(api.getTaskStatus).mockClear();
    vi.mocked(api.getTaskStatus).mockResolvedValue({
      state: 'awaiting_confirmation', phase: null, current: null, total: null, error_message: null, error_category: null,
    });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await renderHarness(noRefresh(), noRefresh());
      expect(api.getTaskStatus).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
      expect(api.getTaskStatus).toHaveBeenCalledTimes(1);
      // The interval is cleared once the task is seen as terminal: waiting
      // through ten more poll periods issues no further request.
      await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
      expect(api.getTaskStatus).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      sessionStorage.removeItem('repoharbor:active-task-ids');
    }
  });

  it('keeps the restored poll running while the task is not terminal', async () => {
    sessionStorage.setItem('repoharbor:active-task-ids', JSON.stringify(['task-running']));
    vi.mocked(api.getTaskStatus).mockClear();
    vi.mocked(api.getTaskStatus).mockResolvedValue({
      state: 'running', phase: 'clone', current: 1, total: 10, error_message: null, error_category: null,
    });
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      await renderHarness(noRefresh(), noRefresh());
      await act(async () => { await vi.advanceTimersByTimeAsync(6000); });
      expect(api.getTaskStatus).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      sessionStorage.removeItem('repoharbor:active-task-ids');
    }
  });

  it('downgrades cancelled sync_failed notices to info with a "Cancelled" message (FB-28)', async () => {
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);

    act(() => {
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 'c1', item_name: 'item-x', error: 'cancelled' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(1); });
    const n = captured.notifications[0] as { severity: string; message: string };
    expect(n.severity).toBe('info');
    expect(n.message).toBe('Cancelled');

    // A genuine failure stays an error.
    act(() => {
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 'f1', item_name: 'item-y', error: 'network unreachable' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(2); });
    const n2 = captured.notifications[0] as { severity: string; message: string };
    expect(n2.severity).toBe('error');
    expect(n2.message).toBe('network unreachable');
  });

  it('does not raise the unread bell count for a cancelled or interrupted sync (FB-28)', async () => {
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);
    for (const [eventId, error] of [['c1', 'cancelled'], ['i1', 'interrupted']] as const) {
      act(() => {
        sseMessageHandler?.({ type: 'sync_failed', data: { event_id: eventId, item_name: 'item-x', error } });
      });
    }
    await waitFor(() => { expect(captured.notifications).toHaveLength(2); });
    expect(captured.unreadCount).toBe(0);
    expect(captured.notifications.every(n => (n as { severity: string }).severity === 'info')).toBe(true);
  });

  it('downgrades a cancellation that was persisted as a failure when the list is reloaded (FB-28)', async () => {
    vi.mocked(api.listNotifications).mockResolvedValueOnce([
      {
        id: 'p1', event_type: 'sync_failed', severity: 'error', title: 'owner/repo (main)',
        message: 'Sync failed for owner/repo (main): cancelled', timestamp: '2026-12-10T01:00:00Z',
        read: false, action_label: null, action_route: null,
      },
      {
        id: 'p2', event_type: 'sync_failed', severity: 'error', title: 'owner/repo (main)',
        message: 'Sync failed for owner/repo (main): network unreachable', timestamp: '2026-12-10T01:05:00Z',
        read: false, action_label: null, action_route: null,
      },
    ]);
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);
    await waitFor(() => { expect(captured.notifications).toHaveLength(2); });

    const cancelled = captured.notifications.find(n => (n as { id: string }).id === 'p1') as { severity: string; message: string; read: boolean };
    expect(cancelled.severity).toBe('info');
    expect(cancelled.message).toBe('Cancelled');
    expect(cancelled.read).toBe(true);

    const failure = captured.notifications.find(n => (n as { id: string }).id === 'p2') as { severity: string; message: string; read: boolean };
    expect(failure.severity).toBe('error');
    expect(failure.read).toBe(false);
    // Only the genuine failure counts towards the red unread badge.
    expect(captured.unreadCount).toBe(1);
  });

  it('scopes the /tasks action route to the notification task_id (FB-25)', async () => {
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);

    act(() => {
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 't1', item_name: 'item-z', error: 'clone failed', task_id: 'task-abc' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(1); });
    const n = captured.notifications[0] as { actionRoute?: string };
    expect(n.actionRoute).toBe('/tasks?task_id=task-abc');

    act(() => {
      sseMessageHandler?.({ type: 'sync_partial', data: { event_id: 't2', item_name: 'item-w', task_id: 'task-def' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(2); });
    const n2 = captured.notifications[0] as { actionRoute?: string };
    expect(n2.actionRoute).toBe('/tasks?task_id=task-def');
  });

  it('resolves the task_id from the item latest task when the event payload omits it (FB-25)', async () => {
    vi.mocked(api.listSyncTasks).mockClear();
    vi.mocked(api.listSyncTasks).mockResolvedValueOnce([
      { id: 'task-resolved', sync_item_id: 'item-1' } as unknown as SyncTask,
    ]);
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);

    act(() => {
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 't3', item_id: 'item-1', item_name: 'item-z', error: 'clone failed' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(1); });
    expect(api.listSyncTasks).toHaveBeenCalledWith('item-1', 1);
    const n = captured.notifications[0] as { actionRoute?: string };
    expect(n.actionRoute).toBe('/tasks?task_id=task-resolved');
  });

  it('falls back to the bare /tasks route when no task can be resolved (FB-25)', async () => {
    vi.mocked(api.listSyncTasks).mockClear();
    vi.mocked(api.listSyncTasks).mockRejectedValueOnce(new Error('lookup down'));
    await renderHarness(noRefresh(), noRefresh(), <StateProbe />);

    act(() => {
      sseMessageHandler?.({ type: 'sync_failed', data: { event_id: 't4', item_id: 'item-1', item_name: 'item-z', error: 'clone failed' } });
    });
    await waitFor(() => { expect(captured.notifications).toHaveLength(1); });
    const n = captured.notifications[0] as { actionRoute?: string; message: string };
    expect(n.actionRoute).toBe('/tasks');
    expect(n.message).toBe('clone failed');
  });
});
