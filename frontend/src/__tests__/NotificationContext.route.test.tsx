import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor, act } from '@testing-library/react';
import { NotificationProvider, useNotifications } from '../context/NotificationContext';
import { MockConfigProvider } from '../__mocks__/config';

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

// Node's built-in localStorage lacks getItem without a storage file; stub it
// so detectLang / settings persistence work inside jsdom.
vi.stubGlobal('localStorage', {
  getItem: vi.fn().mockReturnValue(null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
});

/** Reads the provider's notifications through a child consumer. */
function NotificationsProbe({ onNotifications }: { onNotifications: (n: unknown[]) => void }) {
  const { notifications } = useNotifications();
  onNotifications(notifications);
  return null;
}

async function renderProvider(onNotifications: (n: unknown[]) => void) {
  // T17: NotificationProvider's terminal refresh bus reads ConfigContext
  // (refreshRepositories/refreshAllSyncItems), so it is wrapped with the
  // mock config provider — mirroring the app's provider nesting.
  render(
    <MockConfigProvider>
      <NotificationProvider>
        <NotificationsProbe onNotifications={onNotifications} />
      </NotificationProvider>
    </MockConfigProvider>,
  );
  // Flush the mount effects (initial notification list + settings fetch)
  // before driving SSE events, so they cannot race the event under test.
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

describe('NotificationContext action routes (ER-13)', () => {
  beforeEach(() => {
    sseMessageHandler = undefined;
  });

  it('disk_warning notifications navigate to /storage-stats, not the missing /storage route', async () => {
    let latest: unknown[] = [];
    await renderProvider((n) => { latest = n; });

    expect(sseMessageHandler).toBeTypeOf('function');
    act(() => {
      sseMessageHandler?.({
        type: 'disk_warning',
        data: { event_id: 'disk-1', path: '/d/mirror', message: 'insufficient space' },
      });
    });

    await waitFor(() => {
      expect(latest).toHaveLength(1);
    });
    const notification = latest[0] as { type: string; actionRoute?: string; actionLabel?: string };
    expect(notification.type).toBe('disk_warning');
    expect(notification.actionRoute).toBe('/storage-stats');
    expect(notification.actionLabel).toBeTruthy();
  });

  it('quota_exceeded notifications navigate to /storage-stats', async () => {
    let latest: unknown[] = [];
    await renderProvider((n) => { latest = n; });

    act(() => {
      sseMessageHandler?.({
        type: 'quota_exceeded',
        data: { event_id: 'quota-1', message: 'quota exceeded' },
      });
    });

    await waitFor(() => {
      expect(latest).toHaveLength(1);
    });
    const notification = latest[0] as { type: string; actionRoute?: string };
    expect(notification.type).toBe('quota_exceeded');
    expect(notification.actionRoute).toBe('/storage-stats');
  });
});
