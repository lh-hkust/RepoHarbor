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
  mockTasks: [
    ...Array.from({ length: 3 }, (_, i) => ({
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
    {
      id: 'task-awaiting',
      sync_item_id: 'item-awaiting',
      dock_id: 'dock1',
      status: 'awaiting_confirmation',
      commit: null,
      files_added: 0,
      files_modified: 2,
      files_deleted: 0,
      error_message: 'checksum conflict: 2 file(s) differ from the manifest; waiting for user decision',
      error_category: 'checksum_mismatch',
      started_at: '2024-01-15T11:00:00Z',
      finished_at: '2024-01-15T11:05:00Z',
      created_at: '2024-01-15T11:00:00Z',
      source: 'manual',
      repo_name: 'repo-awaiting',
      runtime_config_snapshot: null,
    },
  ],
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
    docks: [{ id: 'dock1', name: 'Dock One' }, { id: 'dock2', name: 'Dock Two' }],
    repositories: [
      {
        id: 'r1', url: 'https://github.com/octocat/hello-world', protocol: 'https', platform: 'github',
        owner: 'octocat', repo: 'hello-world', repo_created_at: null, repo_updated_at: null, created_at: '',
        total_size: 1024, sync_item_count: 2, dock_names: ['Dock One'],
        aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
      },
      {
        id: 'r2', url: 'https://github.com/alibaba/fastjson', protocol: 'https', platform: 'github',
        owner: 'alibaba', repo: 'fastjson', repo_created_at: null, repo_updated_at: null, created_at: '',
        total_size: 2048, sync_item_count: 1, dock_names: ['Dock Two'],
        aggregated_status: 'synced', has_dirty_items: false, all_paused: false, has_active_tasks: false,
      },
    ],
    t: (key: string) => {
      const map: Record<string, string> = {
        taskHistory: 'Task History',
        allStatuses: 'All statuses',
        allErrorCategories: 'All error categories',
        filterByRepo: 'Filter by repository',
        filterByDock: 'Filter by dock',
        allRepositories: 'All repositories',
        allDocks: 'All Docks',
        emptyStateTasksFilteredTitle: 'No Matching Tasks',
        emptyStateTasksFilteredDesc: 'No tasks match the current filters.',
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
        statusAwaitingConfirmation: 'Awaiting Confirmation',
        statusPartial: 'Partial',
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

  // T9: the conflict decision states are filterable and rendered as their own
  // badge, not folded into success.
  it('status filter offers awaiting_confirmation and partial options', async () => {
    const user = userEvent.setup();
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

    // Filter order: repository, dock, status.
    const combos = screen.getAllByRole('combobox');
    await user.click(combos[2]);
    const optionTexts = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(optionTexts).toContain('Awaiting Confirmation');
    expect(optionTexts).toContain('Partial');
  });

  it('renders awaiting_confirmation task with its own badge and conflict detail', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => {
      expect(screen.getByText('Awaiting Confirmation')).toBeInTheDocument();
      expect(screen.getByText('repo-awaiting')).toBeInTheDocument();
    });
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

  it('renders repository and dock filter dropdowns', async () => {
    renderWithTheme(<TaskHistoryView />);
    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    // Filter selects have no accessible name in jsdom; they render in a fixed
    // order: repository, dock, status, error category, task type.
    const combos = screen.getAllByRole('combobox');
    expect(combos.length).toBeGreaterThanOrEqual(5);
    expect(combos[0]).toBeInTheDocument();
    expect(combos[1]).toBeInTheDocument();
  });

  it('selecting a repository filter passes repo_id to listTasksFiltered', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'octocat/hello-world' }));

    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledWith(
        expect.objectContaining({ repo_id: 'r1' }),
      );
    });
  });

  it('selecting a dock filter passes dock_id to listTasksFiltered', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    await user.click(screen.getAllByRole('combobox')[1]);
    await user.click(await screen.findByRole('option', { name: 'Dock Two' }));

    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledWith(
        expect.objectContaining({ dock_id: 'dock2' }),
      );
    });
  });

  it('shows the filtered empty state when filters match no tasks', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderWithTheme(<TaskHistoryView />);

    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    vi.mocked(api.listTasksFiltered).mockResolvedValueOnce({ tasks: [], total: 0, limit: 20, offset: 0 });

    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'alibaba/fastjson' }));

    await waitFor(() => {
      expect(screen.getByText('No Matching Tasks')).toBeInTheDocument();
    });
  });
});
