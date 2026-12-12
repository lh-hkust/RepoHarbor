import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, render, act, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { renderWithTheme } from '../test-utils';
import { UnreadFailureBanner } from '../components/UnreadFailureBanner';
import type { Notification } from '../context/NotificationContext';

/**
 * FB-38: scheduler and manual sync failures land silently in the
 * notification center. The unread-failure banner must appear whenever
 * unread error-severity notifications exist, jump to the notification
 * center, hide per dismissed batch, re-open on a fresh failure id, and
 * clear once everything is read. The context-derived unreadErrorCount is
 * verified against the real NotificationProvider.
 */

vi.mock('../context/ConfigContext', () => ({
  // `t` translates only the banner text key so the {count} replacement is
  // observable; every other key renders as itself (button labels,
  // dismiss aria-label). The refresh functions feed the real provider's
  // terminal refresh bus (T17) when the derived-value suite drives SSE.
  useConfig: () => ({
    t: (key: string) =>
      key === 'unreadFailureBannerText' ? 'You have {count} unread failure notification(s)' : key,
    refreshRepositories: async () => undefined,
    refreshAllSyncItems: async () => undefined,
  }),
}));

const notificationState: { notifications: Notification[]; unreadErrorCount: number } = {
  notifications: [],
  unreadErrorCount: 0,
};

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => notificationState,
}));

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
  isNotFoundError: vi.fn(() => false),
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

vi.mock('../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

// Node's built-in localStorage lacks getItem without a storage file; stub it
// so detectLang / settings persistence work inside jsdom.
vi.stubGlobal('localStorage', {
  getItem: vi.fn().mockReturnValue(null),
  setItem: vi.fn(),
  removeItem: vi.fn(),
  clear: vi.fn(),
});

function makeNotification(overrides: Partial<Notification> = {}): Notification {
  return {
    id: 'n1',
    type: 'sync_failed',
    severity: 'error',
    title: 'owner/repo (main)',
    message: 'clone failed',
    timestamp: '2026-12-12T00:00:00.000Z',
    read: false,
    ...overrides,
  };
}

/** Seeds the mocked context with the same derivation the real one performs. */
function seedNotifications(list: Notification[]) {
  notificationState.notifications = list;
  notificationState.unreadErrorCount = list.filter(n => n.severity === 'error' && !n.read).length;
}

/** Prints the router location so a navigation is observable in the DOM. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}</div>;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('UnreadFailureBanner (FB-38)', () => {
  beforeEach(() => {
    seedNotifications([]);
    sseMessageHandler = undefined;
  });

  it('renders an error banner with the unread error count when unread error notifications exist', () => {
    seedNotifications([
      makeNotification({ id: 'a', severity: 'error', read: false }),
      makeNotification({ id: 'b', severity: 'error', read: false }),
      makeNotification({ id: 'c', severity: 'error', read: true }),
      makeNotification({ id: 'd', severity: 'warning', read: false }),
    ]);
    renderWithTheme(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
        <LocationProbe />
      </MemoryRouter>,
    );
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('You have 2 unread failure notification(s)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'unreadFailureBannerAction' })).toBeInTheDocument();
  });

  it('navigates to the notification center from the view action', () => {
    seedNotifications([makeNotification({ id: 'a' })]);
    renderWithTheme(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
        <LocationProbe />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('location')).toHaveTextContent('/dashboard');
    fireEvent.click(screen.getByRole('button', { name: 'unreadFailureBannerAction' }));
    expect(screen.getByTestId('location')).toHaveTextContent('/notifications');
  });

  it('hides on dismiss and keeps the same batch hidden across re-renders', () => {
    seedNotifications([
      makeNotification({ id: 'a' }),
      makeNotification({ id: 'b' }),
    ]);
    // A fresh element per render: rerendering the identical element object
    // makes React bail out instead of re-reading the mocked context.
    const subject = () => (
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
      </MemoryRouter>
    );
    const { rerender } = renderWithTheme(subject());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'notificationDismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    // The same batch stays dismissed on later renders.
    rerender(subject());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('re-opens when a new unread error notification id arrives after a dismissal', () => {
    seedNotifications([makeNotification({ id: 'a' })]);
    const subject = () => (
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
      </MemoryRouter>
    );
    const { rerender } = renderWithTheme(subject());
    fireEvent.click(screen.getByRole('button', { name: 'notificationDismiss' }));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    seedNotifications([makeNotification({ id: 'a' }), makeNotification({ id: 'fresh' })]);
    rerender(subject());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.getByText('You have 2 unread failure notification(s)')).toBeInTheDocument();
  });

  it('renders nothing when every error notification has been read', () => {
    seedNotifications([makeNotification({ id: 'a', read: true })]);
    renderWithTheme(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('renders nothing for unread warning or info notifications', () => {
    seedNotifications([
      makeNotification({ id: 'w', type: 'sync_partial', severity: 'warning' }),
      makeNotification({ id: 'i', type: 'release_found', severity: 'info' }),
    ]);
    renderWithTheme(
      <MemoryRouter initialEntries={['/dashboard']}>
        <UnreadFailureBanner />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});

describe('NotificationContext derived unreadErrorCount (FB-38)', () => {
  beforeEach(() => {
    sseMessageHandler = undefined;
  });

  it('counts only unread error-severity notifications and clears when they are read', async () => {
    // The component suites mock this module; load the real provider through
    // importActual so the derivation is exercised against the actual state.
    const actual = await vi.importActual<
      typeof import('../context/NotificationContext')
    >('../context/NotificationContext');

    type Snapshot = {
      unreadCount: number;
      unreadErrorCount: number;
      markAsRead: (id: string) => void;
    };
    const captured: { latest?: Snapshot } = {};

    function Probe() {
      captured.latest = actual.useNotifications();
      return null;
    }

    render(<actual.NotificationProvider><Probe /></actual.NotificationProvider>);
    // Flush the mount effects (initial list + settings fetch) before the
    // SSE events so they cannot race the event under test.
    await act(async () => {
      await Promise.resolve();
      await new Promise(r => setTimeout(r, 0));
    });

    expect(sseMessageHandler).toBeTypeOf('function');
    act(() => {
      sseMessageHandler?.({
        type: 'sync_failed',
        data: { event_id: 'err-1', item_name: 'owner/repo (main)', error: 'clone failed' },
      });
    });
    await waitFor(() => {
      expect(captured.latest?.unreadErrorCount).toBe(1);
    });
    expect(captured.latest?.unreadCount).toBe(1);

    // A warning-severity notification is unread but must not count as error.
    act(() => {
      sseMessageHandler?.({
        type: 'sync_partial',
        data: { event_id: 'warn-1', dock_name: 'main', message: '1 of 2 items synced' },
      });
    });
    await waitFor(() => {
      expect(captured.latest?.unreadCount).toBe(2);
    });
    expect(captured.latest?.unreadErrorCount).toBe(1);

    act(() => {
      captured.latest?.markAsRead('err-1');
    });
    await waitFor(() => {
      expect(captured.latest?.unreadErrorCount).toBe(0);
    });
    expect(captured.latest?.unreadCount).toBe(1);
  });
});
