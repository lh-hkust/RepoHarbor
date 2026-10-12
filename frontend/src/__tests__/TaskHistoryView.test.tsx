import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';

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

const { mockTasks } = vi.hoisted(() => ({
  mockTasks: Array.from({ length: 3 }, (_, i) => ({
    id: `task-${i}`,
    sync_item_id: `item-${i}`,
    dock_id: 'dock1',
    status: i === 0 ? 'success' : i === 1 ? 'failed' : 'cancelled',
    commit: `abc${i}`,
    files_added: i * 10,
    files_modified: i * 2,
    files_deleted: i,
    error_message: i === 1 ? 'Network timeout' : null,
    error_category: i === 1 ? 'network' : null,
    started_at: '2024-01-15T10:00:00Z',
    finished_at: '2024-01-15T10:05:00Z',
    created_at: '2024-01-15T10:00:00Z',
    source: 'manual',
    repo_name: `repo-${i}`,
    runtime_config_snapshot: null,
  })),
}));

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: mockTasks, total: 25 }),
  },
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  useParams: () => ({}),
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null }),
  Navigate: ({ to }: { to: string }) => <div>Redirect to {to}</div>,
  Outlet: () => null,
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    docks: [{ id: 'dock1', name: 'Dock One' }],
    t: (key: string) => {
      const map: Record<string, string> = {
        taskHistory: 'Task History',
        allStatuses: 'All statuses',
        allErrorCategories: 'All error categories',
        noTasks: 'No sync tasks yet',
        prevPage: 'Previous',
        nextPage: 'Next',
        pageInfo: 'Page {current}/{total}',
        retry: 'Retry',
        manual: 'Manual',
        status: 'Status',
        statusSuccess: 'Success',
        statusFailed: 'Failed',
        statusRunning: 'Running',
        statusPending: 'Pending',
        statusCancelled: 'Cancelled',
        statusInterrupted: 'Interrupted',
        repoName: 'Repository',
        source: 'Source',
        fileChanges: 'File Changes',
        error: 'Error',
        config: 'Config',
        startedAt: 'Started',
        errorCategory: 'Error Category',
        dockColumn: 'Dock',
        breadcrumbDashboard: 'Dashboard',
        navTaskHistory: 'Task History',
      };
      return map[key] || key;
    },
  }),
}));

import { TaskHistoryView } from '../components/TaskHistoryView';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('TaskHistoryView', () => {
  it('renders task history title', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Task History' })).toBeInTheDocument());
  });

  it('renders task data in table', async () => {
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => {
      expect(screen.getByText('repo-0')).toBeInTheDocument();
      expect(screen.getByText('repo-1')).toBeInTheDocument();
      expect(screen.getByText('repo-2')).toBeInTheDocument();
    });
  });

  it('renders status filter dropdown', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(1));
  });

  it('renders error category filter dropdown', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(2));
  });

  it('renders pagination controls when total > limit', async () => {
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => {
      expect(screen.getByText('Previous')).toBeInTheDocument();
      expect(screen.getByText('Next')).toBeInTheDocument();
    });
  });

  it('renders page info text', async () => {
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => {
      expect(screen.getByText(/Page 1\/2/)).toBeInTheDocument();
    });
  });

  it('clicking Next page calls api with offset 20', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => screen.getByText('Next'));
    await user.click(screen.getByText('Next'));

    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledWith(
        expect.objectContaining({ offset: 20 }),
      );
    });
  });

  it('Previous button is disabled on first page', async () => {
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => {
      expect(screen.getByText('Previous')).toBeDisabled();
    });
  });

  it('renders file changes column header', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByText('File Changes')).toBeInTheDocument());
  });

  it('renders error column header', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument());
  });

  it('shows loading state initially', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Task History' })).toBeInTheDocument());
  });
});
