import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { Sidebar } from '../components/Sidebar';
import { RUNNING_BADGE_REFRESH_EVENT } from '../domain';
import type { DockListItem } from '../domain';
import { api } from '../api';

/**
 * T17 (FB-33/H13): the sidebar running-task badge used to be refreshed by a
 * 30s poll only. The global terminal-state refresh bus now dispatches
 * RUNNING_BADGE_REFRESH_EVENT after a settled sync, and the badge must
 * refetch on it (and stop listening once the sidebar unmounts).
 */

const testTheme = createAppTheme('light', 'base');

const DOCKS: DockListItem[] = [];

vi.mock('../api', () => ({
  api: {
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: true }),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    lang: 'en',
    setLang: vi.fn(),
    docks: DOCKS,
    repositories: [],
    refresh: vi.fn(),
    schedulerStatus: { enabled: true },
    refreshScheduler: vi.fn(),
  }),
}));

vi.mock('../context/ColorModeContext', () => ({
  useColorMode: () => ({ toggleColorMode: vi.fn(), colorMode: 'light' }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
}));

function mockMatchMedia() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

function renderSidebar() {
  return render(
    <ThemeProvider theme={testTheme}>
      <MemoryRouter initialEntries={['/dashboard']}>
        <Sidebar />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockMatchMedia();
  vi.mocked(api.listTasksFiltered).mockClear();
});

describe('Sidebar running-task badge (T17/FB-33)', () => {
  it('refetches the running-task count when the terminal refresh bus fires', async () => {
    // Two tasks are running when the page loads; the bus flush lands after
    // they settled, so the next count is zero and the badge disappears.
    vi.mocked(api.listTasksFiltered).mockResolvedValueOnce({ tasks: [], total: 2, limit: 20, offset: 0 });
    renderSidebar();
    expect(await screen.findByText('2')).toBeInTheDocument();
    expect(api.listTasksFiltered).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(RUNNING_BADGE_REFRESH_EVENT));
    });
    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledTimes(2);
    });
    await waitFor(() => {
      expect(screen.queryByText('2')).not.toBeInTheDocument();
    });
  });

  it('stops listening to the bus when the sidebar unmounts', async () => {
    const { unmount } = renderSidebar();
    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledTimes(1);
    });
    unmount();
    act(() => {
      window.dispatchEvent(new CustomEvent(RUNNING_BADGE_REFRESH_EVENT));
    });
    expect(api.listTasksFiltered).toHaveBeenCalledTimes(1);
  });
});
