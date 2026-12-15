import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor, act, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import type { SyncTask, SyncItem, TaskEvent } from '../domain';
import { ProgressProvider } from '../context/ProgressContext';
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

const { mockTasks, routerState, taskSubscribers } = vi.hoisted(() => ({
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
      id: 'task-running',
      sync_item_id: 'item-running',
      dock_id: 'dock1',
      status: 'running',
      commit: null,
      files_added: 0,
      files_modified: 0,
      files_deleted: 0,
      error_message: null,
      error_category: null,
      started_at: '2024-01-15T12:00:00Z',
      finished_at: null,
      created_at: '2024-01-15T12:00:00Z',
      source: 'scheduled',
      repo_name: 'repo-running',
      runtime_config_snapshot: null,
    },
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
  ] as SyncTask[],
  // H17a: mutable router state so tests can mount /tasks?task_id=… and
  // observe the setSearchParams call the locate chip makes.
  // H22: rerender replays an applied URL change onto the mounted view so
  // URL-derived filter state flows in (back/forward, applied updates).
  routerState: {
    searchParams: new URLSearchParams(),
    setSearchParams: vi.fn(),
    rerender: null as (() => void) | null,
  },
  // H17b: the real useSyncItemOperations chain subscribes to task events
  // through the mocked api.subscribeTaskEvents — capture the handlers so
  // tests can drive terminal events through the production wiring.
  taskSubscribers: [] as { taskId: string; onEvent: (event: TaskEvent) => void }[],
}));

// Keep the real ApiRequestError/isNotFoundError, mock only the api surface.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      getSettings: vi.fn().mockResolvedValue({}),
      listTasksFiltered: vi.fn().mockResolvedValue({ tasks: mockTasks, total: 25, limit: 20, offset: 0 }),
      cancelTask: vi.fn().mockResolvedValue({ status: 'cancel_requested' }),
      // H17b: retry flow surface. subscribeTaskEvents is a capturing stub so
      // the real hook's subscription wiring runs without SSE.
      getSyncItem: vi.fn(),
      preview: vi.fn(),
      previewReleaseSync: vi.fn(),
      execute: vi.fn(),
      syncReleases: vi.fn(),
      subscribeTaskEvents: vi.fn((taskId: string, onEvent: (event: TaskEvent) => void) => {
        taskSubscribers.push({ taskId, onEvent });
        return () => {};
      }),
    },
  };
});

// H17b: the view reads the notification context for the retry hook's
// active-task registry and poll-slot wiring; a plain mock keeps it available
// outside the real NotificationProvider tree.
vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    onOperationProgress: vi.fn(),
    onOperationCompleted: vi.fn(),
    acquirePollSlot: vi.fn().mockReturnValue(true),
    releasePollSlot: vi.fn(),
  }),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [routerState.searchParams, routerState.setSearchParams],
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
        cancel: 'Cancel',
        taskExportCsv: 'Export CSV',
        taskLocateChip: 'Task {taskId}',
        taskShowAll: 'Show all tasks',
        taskCancelRequestedToast: 'Cancel requested',
        taskCancelEndedToast: 'Task is no longer running',
        taskCancelFailedToast: 'Failed to cancel the task',
        taskExportCompleteToast: 'Exported {count} task(s) to CSV',
        taskExportTruncatedToast: 'CSV export stopped at {count} rows (5000-row safety limit)',
        taskExportFailedToast: 'Failed to export the full task list',
        taskItemDeletedHint: 'Sync item deleted',
        loadFailed: 'Load failed',
      };
      return map[key] || key;
    },
  }),
}));

import { TaskHistoryView } from '../components/TaskHistoryView';
import { api, ApiRequestError } from '../api';

const listTasksMock = vi.mocked(api.listTasksFiltered);

/**
 * H17b: the view mounts the real useSyncItemOperations hook for the row
 * retry, so every render needs the ProgressProvider the hook reads.
 */
function renderHistory(onToast: (t: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void = vi.fn()) {
  const view = renderWithTheme(
    <ProgressProvider>
      <TaskHistoryView onToast={onToast} />
    </ProgressProvider>,
  );
  // H22: the filters now live in the URL, so the mocked router must apply
  // updates; the replay re-renders a fresh element (same types, so state is
  // preserved and React does not bail out on an identical reference).
  routerState.rerender = () => view.rerender(
    <ProgressProvider>
      <TaskHistoryView onToast={onToast} />
    </ProgressProvider>,
  );
  return view;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  // clearAllMocks keeps implementations; restore the default list response
  // so per-test mockImplementation overrides never leak into other tests.
  listTasksMock.mockResolvedValue({ tasks: mockTasks, total: 25, limit: 20, offset: 0 });
  // H17b: drop captured task-event subscribers and one-shot retry overrides
  // (mockReset also clears any unconsumed mockResolvedValueOnce queue).
  taskSubscribers.length = 0;
  vi.mocked(api.getSyncItem).mockReset();
  vi.mocked(api.preview).mockReset();
  vi.mocked(api.previewReleaseSync).mockReset();
  vi.mocked(api.execute).mockReset();
  vi.mocked(api.syncReleases).mockReset();
});

beforeEach(() => {
  mockMatchMedia();
  routerState.searchParams = new URLSearchParams();
  routerState.rerender = null;
  // H22: act like a real router — apply both setSearchParams forms (plain
  // URLSearchParams and the updater function useUrlState uses) to the
  // mutable searchParams and re-render the mounted view.
  routerState.setSearchParams = vi.fn((init: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => {
    const next = typeof init === 'function' ? init(routerState.searchParams) : init;
    routerState.searchParams = next;
    routerState.rerender?.();
  });
});

describe('TaskHistoryView', () => {
  it('renders task history title', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Task History' })).toBeInTheDocument());
  });

  it('renders task data in table', async () => {
    renderHistory();

    await waitFor(() => {
      expect(screen.getByText('repo-0')).toBeInTheDocument();
      expect(screen.getByText('repo-1')).toBeInTheDocument();
      expect(screen.getByText('repo-2')).toBeInTheDocument();
    });
  });

  it('renders status filter dropdown', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(1));
  });

  it('renders error category filter dropdown', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getAllByRole('combobox').length).toBeGreaterThanOrEqual(2));
  });

  // T9: the conflict decision states are filterable and rendered as their own
  // badge, not folded into success.
  it('status filter offers awaiting_confirmation and partial options', async () => {
    const user = userEvent.setup();
    renderHistory();
    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

    // Filter order: repository, dock, status.
    const combos = screen.getAllByRole('combobox');
    await user.click(combos[2]);
    const optionTexts = (await screen.findAllByRole('option')).map((o) => o.textContent);
    expect(optionTexts).toContain('Awaiting Confirmation');
    expect(optionTexts).toContain('Partial');
  });

  it('renders awaiting_confirmation task with its own badge and conflict detail', async () => {
    renderHistory();
    await waitFor(() => {
      expect(screen.getByText('Awaiting Confirmation')).toBeInTheDocument();
      expect(screen.getByText('repo-awaiting')).toBeInTheDocument();
    });
  });

  it('renders pagination controls when total > limit', async () => {
    renderHistory();

    await waitFor(() => {
      expect(screen.getByText('Previous')).toBeInTheDocument();
      expect(screen.getByText('Next')).toBeInTheDocument();
    });
  });

  it('renders page info text', async () => {
    renderHistory();

    await waitFor(() => {
      expect(screen.getByText(/Page 1\/2/)).toBeInTheDocument();
    });
  });

  it('clicking Next page calls api with offset 20', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    renderHistory();

    await waitFor(() => screen.getByText('Next'));
    await user.click(screen.getByText('Next'));

    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledWith(
        expect.objectContaining({ offset: 20 }),
      );
    });
  });

  it('Previous button is disabled on first page', async () => {
    renderHistory();

    await waitFor(() => {
      expect(screen.getByText('Previous')).toBeDisabled();
    });
  });

  it('renders file changes column header', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getByText('File Changes')).toBeInTheDocument());
  });

  it('renders error column header', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getByText('Error')).toBeInTheDocument());
  });

  it('shows loading state initially', async () => {
    renderHistory();
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Task History' })).toBeInTheDocument());
  });

  it('renders repository and dock filter dropdowns', async () => {
    renderHistory();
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
    renderHistory();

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
    renderHistory();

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
    renderHistory();

    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    vi.mocked(api.listTasksFiltered).mockResolvedValueOnce({ tasks: [], total: 0, limit: 20, offset: 0 });

    await user.click(screen.getAllByRole('combobox')[0]);
    await user.click(await screen.findByRole('option', { name: 'alibaba/fastjson' }));

    await waitFor(() => {
      expect(screen.getByText('No Matching Tasks')).toBeInTheDocument();
    });
  });

  // ---- H17a (Wave E): cancel / locate / full export ----

  it('renders a cancel button only on running rows and cancels the task', async () => {
    const user = userEvent.setup();
    const onToast = vi.fn();
    renderHistory(onToast);

    await waitFor(() => expect(screen.getByText('repo-running')).toBeInTheDocument());
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(api.cancelTask).toHaveBeenCalledWith('task-running');
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'info', message: 'Cancel requested' }));
    });
    await waitFor(() => {
      expect(listTasksMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('warns and refreshes when the task already ended (404 race)', async () => {
    const user = userEvent.setup();
    vi.mocked(api.cancelTask).mockRejectedValueOnce(new ApiRequestError('task not found', undefined, 404));
    const onToast = vi.fn();
    renderHistory(onToast);

    await waitFor(() => expect(screen.getByText('repo-running')).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    await waitFor(() => {
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
      expect(listTasksMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('passes the task_id deep link to the query and offers a locate chip', async () => {
    const user = userEvent.setup();
    routerState.searchParams = new URLSearchParams('task_id=task-0');
    renderHistory();

    await waitFor(() => {
      expect(api.listTasksFiltered).toHaveBeenCalledWith(
        expect.objectContaining({ task_id: 'task-0' }),
      );
    });
    expect(screen.getByText('Task task-0')).toBeInTheDocument();

    await user.click(screen.getByTitle('Show all tasks'));
    expect(routerState.setSearchParams).toHaveBeenCalledTimes(1);
    const nextParams = routerState.setSearchParams.mock.calls[0][0] as URLSearchParams;
    expect(nextParams.get('task_id')).toBeNull();
  });

  it('does not send a task_id filter without the deep link param', async () => {
    renderHistory();

    await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());
    const firstCall = vi.mocked(api.listTasksFiltered).mock.calls[0][0];
    expect(firstCall.task_id).toBeUndefined();
  });

  describe('full CSV export', () => {
    /** Stubs the blob URL API jsdom lacks and captures the exported blob. */
    function stubObjectUrl() {
      const captured: Blob[] = [];
      const originalCreate = URL.createObjectURL;
      const originalRevoke = URL.revokeObjectURL;
      URL.createObjectURL = vi.fn((obj: Blob | MediaSource): string => {
        captured.push(obj as Blob);
        return `blob:mock-${captured.length}`;
      });
      URL.revokeObjectURL = vi.fn();
      return {
        captured,
        restore: () => {
          URL.createObjectURL = originalCreate;
          URL.revokeObjectURL = originalRevoke;
        },
      };
    }

    function readBlobText(blob: Blob): Promise<string> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(reader.error);
        reader.readAsText(blob);
      });
    }

    function makeTask(id: string) {
      return { ...mockTasks[0], id, sync_item_id: `item-${id}` };
    }

    function mockPagedSource(totalRows: number) {
      const allRows = Array.from({ length: totalRows }, (_, i) => makeTask(`export-${i}`));
      vi.mocked(api.listTasksFiltered).mockImplementation(async (params) => {
        const offset = Number(params?.offset ?? 0);
        return { tasks: allRows.slice(offset, offset + 20), total: totalRows, limit: 20, offset };
      });
      return allRows;
    }

    it('exports every filtered row across pages and reports the count', async () => {
      const user = userEvent.setup();
      mockPagedSource(320);
      const urlStub = stubObjectUrl();
      const onToast = vi.fn();
      try {
        renderHistory(onToast);
        const exportButton = await screen.findByRole('button', { name: 'Export CSV' });
        await waitFor(() => expect(exportButton).toBeEnabled());

        const callsBefore = listTasksMock.mock.calls.length;
        await user.click(exportButton);

        await waitFor(() => expect(onToast).toHaveBeenCalled());
        // 320 rows at 20 per page = 16 export requests.
        expect(listTasksMock.mock.calls.length - callsBefore).toBe(16);
        expect(urlStub.captured).toHaveLength(1);
        const csv = await readBlobText(urlStub.captured[0]);
        expect(csv.split('\n')).toHaveLength(321);
        expect(onToast).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'success', message: 'Exported 320 task(s) to CSV' }),
        );
        await waitFor(() => expect(exportButton).toBeEnabled());
      } finally {
        urlStub.restore();
      }
    });

    it('stops at the 5000-row safety cap and reports the truncation', async () => {
      const user = userEvent.setup();
      mockPagedSource(5001);
      const urlStub = stubObjectUrl();
      const onToast = vi.fn();
      try {
        renderHistory(onToast);
        await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(onToast).toHaveBeenCalled());
        expect(onToast).toHaveBeenCalledWith(
          expect.objectContaining({ type: 'warning', message: expect.stringContaining('5000') }),
        );
        expect(urlStub.captured).toHaveLength(1);
        const csv = await readBlobText(urlStub.captured[0]);
        expect(csv.split('\n')).toHaveLength(5001);
      } finally {
        urlStub.restore();
      }
    });

    it('aborts the export without writing a CSV when a page fails', async () => {
      const user = userEvent.setup();
      const allRows = Array.from({ length: 60 }, (_, i) => makeTask(`export-${i}`));
      vi.mocked(api.listTasksFiltered)
        .mockResolvedValueOnce({ tasks: allRows.slice(0, 20), total: 60, limit: 20, offset: 0 })
        .mockResolvedValueOnce({ tasks: allRows.slice(0, 20), total: 60, limit: 20, offset: 0 })
        .mockRejectedValueOnce(new Error('network down'));
      const urlStub = stubObjectUrl();
      const onToast = vi.fn();
      try {
        renderHistory(onToast);
        await user.click(await screen.findByRole('button', { name: 'Export CSV' }));

        await waitFor(() => expect(onToast).toHaveBeenCalled());
        expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
        expect(urlStub.captured).toHaveLength(0);
        await waitFor(() => expect(screen.getByRole('button', { name: 'Export CSV' })).toBeEnabled());
      } finally {
        urlStub.restore();
      }
    });
  });

  // ---- H17b (Wave E): inline retry for failed/interrupted rows ----

  describe('inline retry', () => {
    /** A row with a unique repo name so per-row queries stay unambiguous. */
    function makeRetryRow(id: string, status: SyncTask['status'], syncItemId: string): SyncTask {
      return { ...mockTasks[1], id, status, sync_item_id: syncItemId, repo_name: `repo-${id}` };
    }

    function makeSyncItem(id: string, item_type: 'source' | 'release'): SyncItem {
      return {
        id, repo_id: `repo-${id}`, dock_id: 'dock1', item_type,
        branch: 'main', source_path: '', mirror: false,
        proxy: null, exclude_patterns: [], release_filter: null,
        local_path_override: null, sync_frequency: null, sync_timeout_seconds: null,
        last_status: null, last_synced_at: null, last_commit: null,
        current_state: 'idle', dirty: false, paused: false, priority: 0,
        storage_size: 100, created_at: '', updated_at: '',
        last_commit_date: null, latest_release_date: null,
      };
    }

    /** Delivers one task event to the newest subscriber captured for it. */
    async function deliverTaskEvent(taskId: string, data: Record<string, unknown>) {
      const sub = [...taskSubscribers].reverse().find((s) => s.taskId === taskId);
      if (!sub) {
        const captured = taskSubscribers.map((s) => s.taskId).join(', ') || 'none';
        throw new Error(`no captured subscriber for task ${taskId}; captured: ${captured}`);
      }
      await act(async () => { sub.onEvent(data as unknown as TaskEvent); });
    }

    it('renders retry buttons only on failed and interrupted rows', async () => {
      const rows = [
        makeRetryRow('t-ok', 'success', 'item-ok'),
        makeRetryRow('t-failed', 'failed', 'item-failed'),
        makeRetryRow('t-interrupted', 'interrupted', 'item-interrupted'),
        makeRetryRow('t-running', 'running', 'item-running'),
      ];
      listTasksMock.mockResolvedValueOnce({ tasks: rows, total: rows.length, limit: 20, offset: 0 });
      renderHistory();

      await waitFor(() => expect(screen.getByText('repo-t-failed')).toBeInTheDocument());

      // Retry on failed + interrupted rows; the running row keeps Cancel;
      // success rows get no action button.
      expect(screen.getAllByRole('button', { name: 'Retry' })).toHaveLength(2);
      expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
    });

    it('retries a failed row by fetching the item and running the real sync flow (source item)', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      vi.mocked(api.getSyncItem).mockResolvedValueOnce(makeSyncItem('item-1', 'source'));
      vi.mocked(api.preview).mockResolvedValueOnce([{ task_id: 'preview-task-1', status: 'submitted' }]);
      vi.mocked(api.execute).mockResolvedValueOnce({ task_id: 'exec-task-1', status: 'submitted' });
      renderHistory(onToast);
      await waitFor(() => expect(screen.getByText('repo-1')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => {
        expect(api.getSyncItem).toHaveBeenCalledWith('item-1');
        expect(api.preview).toHaveBeenCalledWith(['item-1']);
      });
      expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'info', message: 'previewStarted' }));

      // The preview task settles with a preview id -> the autoExecute branch
      // submits the execution.
      await deliverTaskEvent('preview-task-1', {
        type: 'task_completed', task_id: 'preview-task-1', preview_id: 'pv-1', preview: { changes: [] },
      });
      await waitFor(() => expect(api.execute).toHaveBeenCalledWith('pv-1'));

      // The execution task settles -> terminal toast and a task list refresh
      // through the hook's refreshFn wiring.
      const callsBefore = listTasksMock.mock.calls.length;
      await deliverTaskEvent('exec-task-1', { type: 'task_completed', task_id: 'exec-task-1' });
      await waitFor(() => {
        // T3: the terminal toast is attributed through the item-scope
        // fallback (this view passes no resolver), so the identity
        // translator surfaces the attributed template key.
        expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success', message: 'syncCompletedItem' }));
        expect(listTasksMock.mock.calls.length).toBeGreaterThan(callsBefore);
      });
    });

    it('retries a release item through previewReleaseSync', async () => {
      const user = userEvent.setup();
      const rows = [makeRetryRow('t-rel', 'failed', 'item-rel')];
      listTasksMock.mockResolvedValueOnce({ tasks: rows, total: rows.length, limit: 20, offset: 0 });
      vi.mocked(api.getSyncItem).mockResolvedValueOnce(makeSyncItem('item-rel', 'release'));
      vi.mocked(api.previewReleaseSync).mockResolvedValueOnce({ task_id: 'rel-preview-1', status: 'submitted' });
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-t-rel')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => {
        expect(api.getSyncItem).toHaveBeenCalledWith('item-rel');
        expect(api.previewReleaseSync).toHaveBeenCalledWith('item-rel');
      });
      expect(api.preview).not.toHaveBeenCalled();
    });

    it('marks the row as deleted and disables retry when the sync item is gone (404)', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      vi.mocked(api.getSyncItem).mockRejectedValueOnce(new ApiRequestError('sync item not found', undefined, 404));
      renderHistory(onToast);
      await waitFor(() => expect(screen.getByText('repo-1')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => expect(screen.getByText('Sync item deleted')).toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Retry' })).toBeDisabled();
      expect(api.getSyncItem).toHaveBeenCalledTimes(1);
      // The dead end is stated inline, not toasted as an error.
      expect(onToast).not.toHaveBeenCalled();
    });

    it('shows an error toast and keeps retry available when the lookup fails otherwise', async () => {
      const user = userEvent.setup();
      const onToast = vi.fn();
      vi.mocked(api.getSyncItem).mockRejectedValueOnce(new ApiRequestError('network down', 'network', 503));
      renderHistory(onToast);
      await waitFor(() => expect(screen.getByText('repo-1')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      await waitFor(() => expect(onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', message: 'Load failed' })));
      // The row is not marked deleted and the retry button recovers.
      expect(screen.queryByText('Sync item deleted')).not.toBeInTheDocument();
      await waitFor(() => expect(screen.getByRole('button', { name: 'Retry' })).toBeEnabled());
    });

    it('ignores a double click while the retry lookup is in flight', async () => {
      const user = userEvent.setup();
      // A lookup that never settles keeps the busy guard engaged.
      vi.mocked(api.getSyncItem).mockImplementationOnce(() => new Promise<SyncItem>(() => {}));
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-1')).toBeInTheDocument());

      await user.click(screen.getByRole('button', { name: 'Retry' }));

      // The busy button is disabled (and carries pointer-events: none), so a
      // real browser would never dispatch the second click — user-event
      // refuses it for exactly that reason, and the lookup runs only once.
      await expect(user.click(screen.getByRole('button', { name: 'Retry' }))).rejects.toThrow(/pointer-events/);
      expect(api.getSyncItem).toHaveBeenCalledTimes(1);
    });
  });

  describe('repo name column deep link', () => {
    it('links the repo name to the repositories page with the drawer flag', async () => {
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

      expect(screen.getByRole('link', { name: 'repo-0' })).toHaveAttribute(
        'href',
        '/repositories?search=repo-0&open=drawer',
      );
    });

    it('renders the repo name as muted plain text once the row is a deleted-item dead end', async () => {
      const user = userEvent.setup();
      vi.mocked(api.getSyncItem).mockRejectedValueOnce(new ApiRequestError('sync item not found', undefined, 404));
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-1')).toBeInTheDocument());

      // Trigger the retry whose 404 marks the row's sync item as deleted.
      await user.click(screen.getByRole('button', { name: 'Retry' }));
      await waitFor(() => expect(screen.getByText('Sync item deleted')).toBeInTheDocument());

      // The name stays visible but is no longer a link: the deep link cannot
      // help recover an item that no longer exists.
      const row = screen.getByText('repo-1').closest('tr') as HTMLElement;
      expect(within(row).getByText('repo-1')).toBeInTheDocument();
      expect(within(row).queryByRole('link', { name: 'repo-1' })).toBeNull();
    });
  });

  // ---- H22 (Wave K): filters synced to the URL ----

  describe('URL filter sync (H22)', () => {
    it('queries with the status from the legacy filter param on entry', async () => {
      routerState.searchParams = new URLSearchParams('filter=failed');
      renderHistory();

      await waitFor(() => {
        expect(api.listTasksFiltered).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'failed' }),
        );
      });
    });

    it('queries with repo and dock params on entry', async () => {
      routerState.searchParams = new URLSearchParams('repo=r1&dock=dock2');
      renderHistory();

      await waitFor(() => {
        expect(api.listTasksFiltered).toHaveBeenCalledWith(
          expect.objectContaining({ repo_id: 'r1', dock_id: 'dock2' }),
        );
      });
    });

    it('writes the filter param and re-queries when a status is selected', async () => {
      const user = userEvent.setup();
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

      // Filter order: repository, dock, status.
      await user.click(screen.getAllByRole('combobox')[2]);
      await user.click(await screen.findByRole('option', { name: 'Failed' }));

      await waitFor(() => {
        expect(routerState.searchParams.get('filter')).toBe('failed');
        expect(api.listTasksFiltered).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'failed' }),
        );
      });
    });

    it('removes the filter param when All statuses is selected', async () => {
      const user = userEvent.setup();
      routerState.searchParams = new URLSearchParams('filter=failed');
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

      await user.click(screen.getAllByRole('combobox')[2]);
      await user.click(await screen.findByRole('option', { name: 'All statuses' }));

      await waitFor(() => {
        expect(routerState.searchParams.get('filter')).toBeNull();
      });
      const lastCall = listTasksMock.mock.calls[listTasksMock.mock.calls.length - 1][0];
      expect(lastCall.status).toBeUndefined();
    });

    it('re-queries when the URL changes from outside (back/forward)', async () => {
      renderHistory();
      await waitFor(() => expect(screen.getByText('repo-0')).toBeInTheDocument());

      // Simulate a back/forward navigation landing on a filtered URL.
      routerState.searchParams = new URLSearchParams('filter=failed');
      act(() => routerState.rerender?.());

      await waitFor(() => {
        expect(api.listTasksFiltered).toHaveBeenCalledWith(
          expect.objectContaining({ status: 'failed' }),
        );
      });
    });

    it('keeps the task_id deep link working beside URL filters', async () => {
      const user = userEvent.setup();
      routerState.searchParams = new URLSearchParams('task_id=task-0&filter=failed');
      renderHistory();

      await waitFor(() => {
        expect(api.listTasksFiltered).toHaveBeenCalledWith(
          expect.objectContaining({ task_id: 'task-0', status: 'failed' }),
        );
      });
      expect(screen.getByText('Task task-0')).toBeInTheDocument();

      await user.click(screen.getByTitle('Show all tasks'));
      expect(routerState.setSearchParams).toHaveBeenCalledTimes(1);
      const nextParams = routerState.setSearchParams.mock.calls[0][0] as URLSearchParams;
      expect(nextParams.get('task_id')).toBeNull();
      // Clearing the locate chip preserves the URL-synced status filter.
      expect(nextParams.get('filter')).toBe('failed');
    });
  });
});
