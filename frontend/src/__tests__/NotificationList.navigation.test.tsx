import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { renderWithTheme } from '../test-utils';
import { NotificationDrawer } from '../components/NotificationDrawer';
import { NotificationPage } from '../components/NotificationPage';
import type { Notification } from '../context/NotificationContext';

/**
 * T17 (FB-24) review: the notification action button used to do nothing (page
 * host) or only close the drawer (drawer host). It must navigate to the
 * notification's target route in both hosts; the drawer additionally closes
 * itself through `onNavigate`.
 */

const NOTIFICATION: Notification = {
  id: 'n1',
  type: 'sync_failed',
  severity: 'error',
  title: 'owner/repo (main)',
  message: 'clone failed',
  timestamp: new Date().toISOString(),
  read: false,
  actionLabel: 'View Details',
  actionRoute: '/tasks?task_id=task-abc',
};

const markAsRead = vi.fn();

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({ t: (key: string) => key }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    notifications: [NOTIFICATION],
    unreadCount: 1,
    markAsRead,
    markAllAsRead: vi.fn(),
    clearAll: vi.fn(),
    hasMore: false,
    loadingMore: false,
    loadMoreError: null,
    loadMore: vi.fn(),
    dismissNotification: vi.fn(),
  }),
}));

/** Prints the router location so a navigation is observable in the DOM. */
function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname}{location.search}</div>;
}

function locationText() {
  return screen.getByTestId('location');
}

async function clickAction() {
  await userEvent.click(screen.getByRole('button', { name: 'View Details' }));
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('NotificationList action navigation (T17/FB-24)', () => {
  it('navigates to the action route in the page host', async () => {
    renderWithTheme(
      <MemoryRouter initialEntries={['/notifications']}>
        <NotificationPage />
        <LocationProbe />
      </MemoryRouter>,
    );
    expect(locationText()).toHaveTextContent('/notifications');

    await clickAction();

    expect(locationText()).toHaveTextContent('/tasks?task_id=task-abc');
    expect(markAsRead).toHaveBeenCalledWith('n1');
  });

  it('navigates to the action route and closes the drawer in the drawer host', async () => {
    const onClose = vi.fn();
    renderWithTheme(
      <MemoryRouter initialEntries={['/dashboard']}>
        <NotificationDrawer open onClose={onClose} />
        <LocationProbe />
      </MemoryRouter>,
    );
    expect(locationText()).toHaveTextContent('/dashboard');

    await clickAction();

    expect(locationText()).toHaveTextContent('/tasks?task_id=task-abc');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(markAsRead).toHaveBeenCalledWith('n1');
  });
});
