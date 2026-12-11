import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { NotificationProvider, useNotifications } from '../context/NotificationContext';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { createMockConfig } from '../__mocks__/config';
import { ApiRequestError } from '../api';
import type { TaskStatusResponse } from '../domain';
import { api } from '../api';

// The real ApiRequestError / isNotFoundError stay in place: the restored
// poller must tell a missing task (HTTP 404) from a failed request by status.
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: {
    listNotifications: vi.fn().mockResolvedValue([]),
    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue(undefined),
    markNotificationRead: vi.fn().mockResolvedValue(undefined),
    markAllNotificationsRead: vi.fn().mockResolvedValue(undefined),
    deleteNotification: vi.fn().mockResolvedValue(undefined),
    deleteAllNotifications: vi.fn().mockResolvedValue(undefined),
    getTaskStatus: vi.fn(),
  },
}));

vi.mock('../hooks/useSseReconnect', () => ({
  useSseReconnect: () => ({ connectionState: 'connected' }),
}));

vi.mock('../context/ProgressContext', () => ({
  useProgress: () => ({
    updateTaskProgress: vi.fn(),
    hasEventSource: vi.fn().mockReturnValue(false),
    isItemActive: vi.fn().mockReturnValue(false),
  }),
}));

const ACTIVE_TASKS_KEY = 'repoharbor:active-task-ids';
const POLL_MS = 3000;

const running: TaskStatusResponse = {
  state: 'running', phase: 'clone', current: 1, total: 10, error_message: null, error_category: null,
};

const captured: {
  pollingFailed: boolean;
  registerActiveTask?: (itemId: string, taskId: string) => void;
} = { pollingFailed: false };

function Probe() {
  const { pollingFailed, registerActiveTask } = useNotifications();
  captured.pollingFailed = pollingFailed;
  captured.registerActiveTask = registerActiveTask;
  return null;
}

/** Mounts the provider with the task ids a previous page load left behind. */
async function mountWithRestoredTasks(taskIds: string[]) {
  sessionStorage.setItem(ACTIVE_TASKS_KEY, JSON.stringify(taskIds));
  const value = { ...createMockConfig() } as unknown as ConfigState;
  await act(async () => {
    render(
      <ConfigContext.Provider value={value}>
        <NotificationProvider>
          <Probe />
        </NotificationProvider>
      </ConfigContext.Provider>,
    );
    await Promise.resolve();
  });
}

async function advancePolls(count: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(POLL_MS * count); });
}

const statusApi = () => vi.mocked(api.getTaskStatus);
const networkError = () => new TypeError('Failed to fetch');

describe('NotificationContext restored task polling (T19b / ER-22)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', {
      getItem: vi.fn().mockReturnValue(null),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
    });
    sessionStorage.clear();
    captured.pollingFailed = false;
    captured.registerActiveTask = undefined;
    statusApi().mockReset();
    statusApi().mockResolvedValue(running);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  });

  it('keeps following the task through a network error and keeps polling (V4)', async () => {
    statusApi().mockRejectedValueOnce(networkError());
    await mountWithRestoredTasks(['task-1']);

    await advancePolls(4);
    // One failed read, then polling simply carries on.
    expect(statusApi()).toHaveBeenCalledTimes(4);
    expect(captured.pollingFailed).toBe(false);
  });

  it('drops the task only after three consecutive failed reads (V4)', async () => {
    statusApi().mockRejectedValue(networkError());
    await mountWithRestoredTasks(['task-1']);

    await advancePolls(2);
    expect(statusApi()).toHaveBeenCalledTimes(2);
    expect(captured.pollingFailed).toBe(false);

    // Third consecutive failure: tracking is given up and said so.
    await advancePolls(1);
    expect(statusApi()).toHaveBeenCalledTimes(3);
    expect(captured.pollingFailed).toBe(true);

    // No further reads: the restored poll is really over.
    await advancePolls(3);
    expect(statusApi()).toHaveBeenCalledTimes(3);
  });

  it('resets the failure count when a read succeeds', async () => {
    statusApi()
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockResolvedValueOnce(running)
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(networkError());
    await mountWithRestoredTasks(['task-1']);

    // Two failures, a success (counter reset), two more failures: still polling.
    await advancePolls(5);
    expect(statusApi()).toHaveBeenCalledTimes(5);
    expect(captured.pollingFailed).toBe(false);

    // The third failure in a row after the success is what gives up.
    await advancePolls(2);
    expect(statusApi()).toHaveBeenCalledTimes(6);
    expect(captured.pollingFailed).toBe(true);
  });

  it('stops at once when the task no longer exists — HTTP 404 (V4)', async () => {
    statusApi().mockRejectedValue(new ApiRequestError('Task not found', undefined, 404));
    await mountWithRestoredTasks(['task-1']);
    // Until the task is gone it is tracked, and persisted for a later reload.
    act(() => { captured.registerActiveTask?.('item-1', 'task-1'); });
    expect(sessionStorage.getItem(ACTIVE_TASKS_KEY)).toBe(JSON.stringify(['task-1']));

    await advancePolls(3);
    expect(statusApi()).toHaveBeenCalledTimes(1);
    // The task is removed from tracking: polling stopped and the persisted
    // entry is gone instead of being restored on the next page load.
    expect(sessionStorage.getItem(ACTIVE_TASKS_KEY)).toBeNull();
    // Polling itself is healthy, so the "polling failed" banner is not raised.
    expect(captured.pollingFailed).toBe(false);
  });

  it('retries a 500 instead of reading it as a missing task (V3)', async () => {
    statusApi()
      .mockRejectedValueOnce(new ApiRequestError('internal error', undefined, 500))
      .mockRejectedValueOnce(new ApiRequestError('upstream answered 404', undefined, 502))
      .mockResolvedValue(running);
    await mountWithRestoredTasks(['task-1']);

    await advancePolls(4);
    expect(statusApi()).toHaveBeenCalledTimes(4);
    expect(captured.pollingFailed).toBe(false);
  });

  it('retries each restored task on its own', async () => {
    statusApi().mockImplementation(async (taskId) => {
      if (taskId === 'task-flaky') throw networkError();
      return running;
    });
    await mountWithRestoredTasks(['task-flaky', 'task-steady']);

    await advancePolls(3);
    expect(statusApi().mock.calls.filter(([taskId]) => taskId === 'task-flaky')).toHaveLength(3);
    await advancePolls(2);
    // The flaky task was dropped after three failures; the steady one is still followed.
    expect(statusApi().mock.calls.filter(([taskId]) => taskId === 'task-flaky')).toHaveLength(3);
    expect(statusApi().mock.calls.filter(([taskId]) => taskId === 'task-steady')).toHaveLength(5);
  });
});
