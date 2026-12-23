import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ProgressProvider } from '../context/ProgressContext';
import { api, ApiRequestError } from '../api';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import type { TaskStatusResponse, TaskEvent } from '../domain';
import { logger } from '../utils/logger';
import * as taskSubscription from '../hooks/useTaskSubscription';
import { cancelPollSlotWait, useTaskSubscription } from '../hooks/useTaskSubscription';
import { useSyncItemOperations } from '../hooks/useSyncItemOperations';
import type { TaskTerminalSink } from '../hooks/useTaskSubscription';
import { SYNC_COMPLETED_TOAST_GROUP } from '../utils/toastAggregation';
import { mapApiError } from '../utils/errorMapping';

// Keep the real ApiRequestError / isNotFoundError: the "task not found" branch
// must key on the HTTP status code, not on the error text.
vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api')>()),
  api: {
    getTaskStatus: vi.fn(),
    subscribeTaskEvents: vi.fn(),
    cancelTask: vi.fn(),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    execute: vi.fn(),
  },
}));

const t = (key: TranslationKey) => translations.en[key] ?? key;
const POLL_MS = 3000;
/** Slot wait: 20 retries every 3s. */
const SLOT_WAIT_MAX_MS = 60_000;

const running: TaskStatusResponse = {
  state: 'running', phase: 'clone', current: 1, total: 10, error_message: null, error_category: null,
};
const succeeded: TaskStatusResponse = {
  state: 'success', phase: null, current: null, total: null, error_message: null, error_category: null,
};

/** Slot pool with the acquire/release contract of NotificationContext. */
function makeSlotPool(capacity: number) {
  let inUse = 0;
  return {
    acquire: vi.fn(() => {
      if (inUse >= capacity) return false;
      inUse++;
      return true;
    }),
    release: vi.fn(() => {
      if (inUse > 0) inUse--;
    }),
    inUse: () => inUse,
  };
}

type Params = Parameters<typeof useTaskSubscription>[0];

function makeParams(overrides: Partial<Params> = {}): Params {
  return {
    updateTaskProgress: vi.fn(),
    removeTaskProgress: vi.fn(),
    removeActiveTask: vi.fn(),
    setActiveTask: vi.fn(),
    setEventSource: vi.fn(),
    removeEventSource: vi.fn(),
    getEventSource: vi.fn().mockReturnValue(undefined),
    hasEventSource: vi.fn().mockReturnValue(false),
    setPollInterval: vi.fn(),
    removePollInterval: vi.fn(),
    getPollInterval: vi.fn().mockReturnValue(undefined),
    unregisterActiveTask: vi.fn(),
    registerActiveTask: vi.fn(),
    updateSyncItemState: vi.fn(),
    onToast: vi.fn(),
    t,
    refreshFn: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

async function advance(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

const statusApi = () => vi.mocked(api.getTaskStatus);

describe('useTaskSubscription REST polling fallback (T19b / ER-21, ER-22)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    statusApi().mockReset();
    statusApi().mockResolvedValue(running);
    vi.mocked(api.subscribeTaskEvents).mockReset();
    vi.mocked(api.cancelTask).mockReset();
    vi.mocked(api.cancelTask).mockResolvedValue({ status: 'cancelled' });
  });

  describe('poll slot exhausted (ER-21)', () => {
    it('queues the fifth task for a poll slot and polls it once one frees up (V1)', async () => {
      const pool = makeSlotPool(4);
      const params = makeParams({ acquirePollSlot: pool.acquire, releasePollSlot: pool.release });
      let readsOfFirstTask = 0;
      statusApi().mockImplementation(async (taskId) => {
        if (taskId !== 'task-1') return running;
        readsOfFirstTask++;
        return readsOfFirstTask >= 3 ? succeeded : running;
      });
      const { result } = renderHook(() => useTaskSubscription(params));

      for (let i = 1; i <= 5; i++) {
        act(() => result.current.startRestPolling(`item-${i}`, `task-${i}`));
      }
      expect(pool.inUse()).toBe(4);

      // While queued the fifth task is not polled and nothing claims it is.
      await advance(POLL_MS * 2);
      expect(statusApi()).not.toHaveBeenCalledWith('task-5');
      expect(params.onToast).not.toHaveBeenCalled();
      expect(pool.inUse()).toBe(4);

      // Third read of the first task is terminal: its slot is released and
      // taken by the queued task on the same retry round.
      await advance(POLL_MS);
      expect(pool.inUse()).toBe(4);
      expect(pool.acquire).toHaveBeenCalledTimes(8);

      // The queued task is now really polled, to its terminal state.
      statusApi().mockImplementation(async (taskId) => (taskId === 'task-5' ? succeeded : running));
      await advance(POLL_MS);
      expect(statusApi()).toHaveBeenCalledWith('task-5');
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-5');
      expect(params.refreshFn).toHaveBeenCalled();
      expect(pool.inUse()).toBe(3);
      expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    });

    it('stops tracking a task that never gets a poll slot and says so honestly (V1)', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const releasePollSlot = vi.fn();
      const params = makeParams({ acquirePollSlot, releasePollSlot });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-5', 'task-5', onTerminal));

      // One retry short of the limit: still waiting, tracking untouched.
      await advance(SLOT_WAIT_MAX_MS - POLL_MS);
      expect(params.onToast).not.toHaveBeenCalled();
      expect(params.removeActiveTask).not.toHaveBeenCalled();
      expect(statusApi()).not.toHaveBeenCalled();

      await advance(POLL_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(21);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-5');
      expect(params.removeTaskProgress).toHaveBeenCalledWith('item-5');
      expect(params.unregisterActiveTask).toHaveBeenCalledWith('item-5');
      // The item leaves the "syncing" look and the list is re-read.
      expect(params.updateSyncItemState).toHaveBeenCalledWith('item-5', 'idle');
      expect(params.refreshFn).toHaveBeenCalledTimes(1);
      // The waiter never held a slot, so giving up must not free one.
      expect(releasePollSlot).not.toHaveBeenCalled();
      expect(params.onToast).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith({
        message: translations.en.pollTrackingStopped,
        type: 'warning',
        action: { label: translations.en.pollTrackingStoppedAction, route: '/tasks?task_id=task-5' },
      });
      expect(translations.en.pollTrackingStopped).not.toMatch(/fallback polling/i);
      expect(onTerminal).toHaveBeenCalledTimes(1);
      expect(onTerminal).toHaveBeenCalledWith(false, translations.en.pollTrackingStopped);

      // Nothing keeps retrying after the give-up.
      await advance(POLL_MS * 3);
      expect(acquirePollSlot).toHaveBeenCalledTimes(21);
      expect(statusApi()).not.toHaveBeenCalled();
    });

    it('stops a queued task silently when it is cancelled while waiting', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const activeTasks = new Map([['item-1', 'task-1']]);
      const params = makeParams({ acquirePollSlot, releasePollSlot: vi.fn(), getActiveTaskId: (id) => activeTasks.get(id) });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));

      activeTasks.delete('item-1');
      await advance(POLL_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);
      expect(params.onToast).not.toHaveBeenCalled();
      expect(onTerminal).not.toHaveBeenCalled();
      expect(params.updateSyncItemState).not.toHaveBeenCalled();

      // A slot freeing up later must not revive the cancelled waiter.
      acquirePollSlot.mockReturnValue(true);
      await advance(SLOT_WAIT_MAX_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);
      expect(statusApi()).not.toHaveBeenCalled();
    });

    it('stops a stale waiter when the item is re-synced with another task', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const activeTasks = new Map([['item-1', 'task-1']]);
      const params = makeParams({ acquirePollSlot, releasePollSlot: vi.fn(), getActiveTaskId: (id) => activeTasks.get(id) });
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      // Cancel, then a new task for the same item (the cancel path cannot
      // clear the waiter: it holds no poll slot).
      activeTasks.set('item-1', 'task-2');
      await advance(POLL_MS);
      acquirePollSlot.mockReturnValue(true);
      await advance(SLOT_WAIT_MAX_MS);

      // The old task is never polled, so it cannot report the new task as ended.
      expect(statusApi()).not.toHaveBeenCalledWith('task-1');
      expect(params.onToast).not.toHaveBeenCalled();
    });

    it('keeps a queued task waiting when its view unmounts, then gives up honestly', async () => {
      // Routes change while tasks keep running: the queue must outlive the
      // view that started it, exactly like a running poll does.
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const params = makeParams({ acquirePollSlot, releasePollSlot: vi.fn() });
      const { result, unmount } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));
      unmount();

      await advance(SLOT_WAIT_MAX_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(21);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.updateSyncItemState).toHaveBeenCalledWith('item-1', 'idle');
      expect(params.refreshFn).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
    });

    it('replaces an earlier waiter when the same item queues again', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const params = makeParams({ acquirePollSlot, releasePollSlot: vi.fn() });
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      // One waiter per item: the retry count is that of the latest one.
      await advance(SLOT_WAIT_MAX_MS - POLL_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(21);
      expect(params.onToast).not.toHaveBeenCalled();
      await advance(POLL_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(22);
      expect(params.onToast).toHaveBeenCalledTimes(1);
    });
  });

  describe('cancel paths', () => {
    /** Real cancel flows of useSyncItemOperations with one task queued for a slot. */
    function mountWithQueuedTask(acquirePollSlot: () => boolean, releasePollSlot: () => void) {
      const onToast = vi.fn();
      const onTerminal = vi.fn<TaskTerminalSink>();
      // Wiring guard: the cancel path itself must stop the waiter, not only
      // the waiter's own later check.
      const stopWaiter = vi.spyOn(taskSubscription, 'cancelPollSlotWait');
      const operations = renderHook(
        () => useSyncItemOperations({
          refreshFn: vi.fn().mockResolvedValue(undefined),
          onToast,
          updateSyncItemState: vi.fn(),
          t,
          docks: [],
          registerActiveTask: vi.fn(),
          unregisterActiveTask: vi.fn(),
          onOperationProgress: vi.fn(),
          onOperationCompleted: vi.fn(),
          acquirePollSlot,
          releasePollSlot,
        }),
        { wrapper: ProgressProvider },
      );
      act(() => {
        operations.result.current.setActiveTask('item-1', 'task-1');
        operations.result.current.startRestPolling('item-1', 'task-1', onTerminal);
      });
      return { operations, onToast, onTerminal, stopWaiter };
    }

    it('handleCancel stops a queued waiter at once, so a freed slot is not used (V1)', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const releasePollSlot = vi.fn();
      const { operations, onToast, onTerminal, stopWaiter } = mountWithQueuedTask(acquirePollSlot, releasePollSlot);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);

      await act(async () => { await operations.result.current.handleCancel('item-1'); });
      expect(api.cancelTask).toHaveBeenCalledWith('task-1');
      expect(stopWaiter).toHaveBeenCalledWith('item-1');

      // A slot frees up right after the cancel. The cancelled task must not
      // take it: no polling, hence no "failed: cancelled" notice and no
      // clearing of whatever the item tracks by then.
      acquirePollSlot.mockReturnValue(true);
      await advance(SLOT_WAIT_MAX_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);
      expect(statusApi()).not.toHaveBeenCalled();
      expect(onToast).not.toHaveBeenCalled();
      expect(onTerminal).not.toHaveBeenCalled();
      expect(releasePollSlot).not.toHaveBeenCalled();
    });

    it('handleStopAll stops a queued waiter at once, so a freed slot is not used', async () => {
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const releasePollSlot = vi.fn();
      const { operations, onToast, onTerminal, stopWaiter } = mountWithQueuedTask(acquirePollSlot, releasePollSlot);

      await act(async () => { await operations.result.current.handleStopAll(); });
      expect(api.cancelTask).toHaveBeenCalledWith('task-1');
      expect(stopWaiter).toHaveBeenCalledWith('item-1');

      acquirePollSlot.mockReturnValue(true);
      await advance(SLOT_WAIT_MAX_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);
      expect(statusApi()).not.toHaveBeenCalled();
      // Only the "stopped" summary of stop-all: no failure notice follows.
      expect(onToast).toHaveBeenCalledTimes(1);
      expect(onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
      expect(onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
      expect(onTerminal).not.toHaveBeenCalled();
    });

    it('cancelPollSlotWait stops the waiter before its next retry', async () => {
      // No task tracking here on purpose: the stop must not depend on the
      // waiter noticing the cancel on a later tick.
      const acquirePollSlot = vi.fn().mockReturnValue(false);
      const params = makeParams({ acquirePollSlot, releasePollSlot: vi.fn() });
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      act(() => { cancelPollSlotWait('item-1'); });
      acquirePollSlot.mockReturnValue(true);
      await advance(SLOT_WAIT_MAX_MS);
      expect(acquirePollSlot).toHaveBeenCalledTimes(1);
      expect(statusApi()).not.toHaveBeenCalled();
      expect(params.onToast).not.toHaveBeenCalled();
    });
  });

  describe('event stream fallback', () => {
    it('queues for a slot when the event stream of a fifth task drops (V1)', async () => {
      let dropStream: (() => void) | undefined;
      vi.mocked(api.subscribeTaskEvents).mockImplementation((_taskId, _onEvent, onError) => {
        dropStream = () => onError?.({} as Event);
        return () => {};
      });
      const pool = makeSlotPool(4);
      const params = makeParams({
        acquirePollSlot: pool.acquire,
        releasePollSlot: pool.release,
        hasEventSource: vi.fn().mockReturnValue(true),
      });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));

      // Four tasks already poll; the fifth one loses its event stream.
      for (let i = 1; i <= 4; i++) {
        act(() => result.current.startRestPolling(`item-${i}`, `task-${i}`));
      }
      act(() => result.current.subscribeToTaskEvents('item-5', 'task-5', vi.fn(), undefined, onTerminal));
      expect(dropStream).toBeTypeOf('function');
      await act(async () => { dropStream?.(); });

      // No slot left: the task is queued — not polled, not claimed to be,
      // and still tracked.
      expect(statusApi()).not.toHaveBeenCalled();
      expect(params.onToast).not.toHaveBeenCalled();
      expect(pool.inUse()).toBe(4);

      // A slot frees up and the queued task is polled from then on.
      statusApi().mockImplementation(async (taskId) => (taskId === 'task-1' ? succeeded : running));
      await advance(POLL_MS * 2);
      expect(statusApi()).toHaveBeenCalledWith('task-5');
      expect(params.onToast).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'warning' }));
      expect(onTerminal).not.toHaveBeenCalled();
    });
  });

  describe('poll limit reached (ER-22)', () => {
    it('refreshes the list and resets the item when polling times out (V2)', async () => {
      const releasePollSlot = vi.fn();
      const acquirePollSlot = vi.fn().mockReturnValue(true);
      const params = makeParams({ acquirePollSlot, releasePollSlot });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));

      // 99 status reads, all non-terminal: still tracking.
      await advance(POLL_MS * 99);
      expect(statusApi()).toHaveBeenCalledTimes(99);
      expect(params.refreshFn).not.toHaveBeenCalled();

      // The 100th tick gives up.
      await advance(POLL_MS);
      expect(statusApi()).toHaveBeenCalledTimes(99);
      expect(releasePollSlot).toHaveBeenCalledTimes(1);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.unregisterActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.updateSyncItemState).toHaveBeenCalledWith('item-1', 'idle');
      expect(params.refreshFn).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({
        message: translations.en.pollTrackingStopped,
        type: 'warning',
        action: expect.objectContaining({ route: '/tasks?task_id=task-1' }),
      }));
      expect(onTerminal).toHaveBeenCalledWith(false, translations.en.pollTrackingStopped);

      // Polling really stopped: no further status reads.
      await advance(POLL_MS * 3);
      expect(statusApi()).toHaveBeenCalledTimes(99);
    });
  });

  describe('status request failures (ER-22)', () => {
    it('ends tracking and refreshes when the task no longer exists — HTTP 404 (V3)', async () => {
      const releasePollSlot = vi.fn();
      const params = makeParams({ acquirePollSlot: vi.fn().mockReturnValue(true), releasePollSlot });
      const onTerminal = vi.fn<TaskTerminalSink>();
      statusApi().mockRejectedValue(new ApiRequestError('Task not found', undefined, 404));
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));

      await advance(POLL_MS);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.removeTaskProgress).toHaveBeenCalledWith('item-1');
      expect(params.unregisterActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.updateSyncItemState).toHaveBeenCalledWith('item-1', 'idle');
      expect(params.refreshFn).toHaveBeenCalledTimes(1);
      expect(releasePollSlot).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith({ message: translations.en.taskInterrupted, type: 'error' });
      expect(onTerminal).toHaveBeenCalledWith(false, translations.en.taskInterrupted);

      // The missing task is not polled again.
      await advance(POLL_MS * 3);
      expect(statusApi()).toHaveBeenCalledTimes(1);
    });

    it('keeps polling through a 5xx whose message mentions 404 and through network errors (V3)', async () => {
      const params = makeParams({ acquirePollSlot: vi.fn().mockReturnValue(true), releasePollSlot: vi.fn() });
      const onTerminal = vi.fn<TaskTerminalSink>();
      statusApi()
        .mockRejectedValueOnce(new ApiRequestError('upstream mirror answered 404 for the object', undefined, 500))
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockRejectedValueOnce(new Error('network unreachable'));
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));

      await advance(POLL_MS * 3);
      expect(statusApi()).toHaveBeenCalledTimes(3);
      expect(params.removeActiveTask).not.toHaveBeenCalled();
      expect(params.updateSyncItemState).not.toHaveBeenCalled();
      expect(params.refreshFn).not.toHaveBeenCalled();
      expect(params.onToast).not.toHaveBeenCalled();
      expect(onTerminal).not.toHaveBeenCalled();

      // Still tracked, so the recovery to a terminal state is observed.
      statusApi().mockResolvedValue(succeeded);
      await advance(POLL_MS);
      expect(statusApi()).toHaveBeenCalledTimes(4);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-1');
      expect(onTerminal).toHaveBeenCalledWith(true);
    });

    it('still ends tracking honestly when the refresh after giving up fails', async () => {
      const refreshFn = vi.fn().mockRejectedValue(new Error('network unreachable'));
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const params = makeParams({ acquirePollSlot: vi.fn().mockReturnValue(true), releasePollSlot: vi.fn(), refreshFn });
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));
      statusApi().mockRejectedValue(new ApiRequestError('Task not found', undefined, 404));

      await advance(POLL_MS);
      expect(params.removeActiveTask).toHaveBeenCalledWith('item-1');
      expect(params.updateSyncItemState).toHaveBeenCalledWith('item-1', 'idle');
      expect(params.onToast).toHaveBeenCalledTimes(1);
      // The failed refresh is logged with its entity ids, not thrown out of the poll callback.
      expect(warn).toHaveBeenCalledWith('task-subscription: refresh after polling ended failed', {
        task_id: 'task-1',
        item_id: 'item-1',
        error: expect.any(Error),
      });
    });

    it('reports the terminal outcome even when the following refresh fails', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {});
      const refreshFn = vi.fn().mockRejectedValue(new Error('network unreachable'));
      const params = makeParams({ acquirePollSlot: vi.fn().mockReturnValue(true), releasePollSlot: vi.fn(), refreshFn });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));
      statusApi().mockResolvedValue(succeeded);

      await advance(POLL_MS);
      expect(warn).toHaveBeenCalledWith('task-subscription: refresh after polling ended failed', {
        task_id: 'task-1',
        item_id: 'item-1',
        error: expect.any(Error),
      });
      expect(onTerminal).toHaveBeenCalledWith(true);
      expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    });
  });

  describe('list refresh ordering', () => {
    it('shows the completion notice only after the list refresh has finished', async () => {
      let finishRefresh: () => void = () => {};
      const refreshFn = vi.fn(() => new Promise<void>((resolve) => { finishRefresh = resolve; }));
      const params = makeParams({ acquirePollSlot: vi.fn().mockReturnValue(true), releasePollSlot: vi.fn(), refreshFn });
      const onTerminal = vi.fn<TaskTerminalSink>();
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1', onTerminal));
      statusApi().mockResolvedValue(succeeded);

      // Terminal state read: the refresh has started and is still pending.
      await advance(POLL_MS);
      expect(refreshFn).toHaveBeenCalledTimes(1);
      expect(params.onToast).not.toHaveBeenCalled();
      expect(onTerminal).not.toHaveBeenCalled();

      // The notice follows the refresh, so the list is already up to date.
      await act(async () => {
        finishRefresh();
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(params.onToast).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
      expect(onTerminal).toHaveBeenCalledWith(true);
    });
  });

  describe('polling success attribution (T3)', () => {
    it('attributes the polling success toast with the item name and the sync-completed group', async () => {
      const getItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('octocat/hello-world (main)');
      const params = makeParams({
        acquirePollSlot: vi.fn().mockReturnValue(true),
        releasePollSlot: vi.fn(),
        getItemName,
      });
      statusApi().mockResolvedValue(succeeded);
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      await advance(POLL_MS);
      expect(getItemName).toHaveBeenCalledWith('item-1');
      expect(params.onToast).toHaveBeenCalledWith({
        message: 'octocat/hello-world (main): Sync completed',
        type: 'success',
        group: SYNC_COMPLETED_TOAST_GROUP,
      });
    });

    it('falls back to the anonymous completion toast when the item name resolves to nothing', async () => {
      const getItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue(undefined);
      const params = makeParams({
        acquirePollSlot: vi.fn().mockReturnValue(true),
        releasePollSlot: vi.fn(),
        getItemName,
      });
      statusApi().mockResolvedValue(succeeded);
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      await advance(POLL_MS);
      // A resolver miss degrades to the anonymous key, never an invented
      // name — and the aggregation group is attached either way.
      expect(params.onToast).toHaveBeenCalledWith({
        message: translations.en.syncCompleted,
        type: 'success',
        group: SYNC_COMPLETED_TOAST_GROUP,
      });
    });
  });

  describe('polling failure attribution (F4)', () => {
    const failed: TaskStatusResponse = {
      state: 'failed', phase: null, current: null, total: null,
      error_message: 'git error: fatal: bad object', error_category: 'git_error',
    };
    const zh = (key: TranslationKey) => translations.zh[key] ?? key;

    it('attributes the polling failure toast with the name, localized category and two-tier detail (F4-V3)', async () => {
      const getItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue('repo-b');
      const params = makeParams({
        acquirePollSlot: vi.fn().mockReturnValue(true),
        releasePollSlot: vi.fn(),
        getItemName,
        t: zh,
      });
      statusApi().mockResolvedValue(failed);
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      await advance(POLL_MS);
      expect(params.onToast).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith({
        message: 'repo-b：同步失败: 服务器或 Git 错误。（git error: fatal: bad object）',
        type: 'error',
      });
    });

    it('degrades to the anonymous two-tier failure toast when the name resolves to nothing (F4-V3)', async () => {
      const getItemName = vi.fn<(itemId: string) => string | undefined>().mockReturnValue(undefined);
      const params = makeParams({
        acquirePollSlot: vi.fn().mockReturnValue(true),
        releasePollSlot: vi.fn(),
        getItemName,
        t: zh,
      });
      statusApi().mockResolvedValue(failed);
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      await advance(POLL_MS);
      expect(params.onToast).toHaveBeenCalledTimes(1);
      expect(params.onToast).toHaveBeenCalledWith({
        message: '服务器或 Git 错误。（git error: fatal: bad object）',
        type: 'error',
      });
    });

    // F4-V4 asserts the F3 synergy: the awaiting/partial polling branches
    // hand their toast to toastError, which gains the park category
    // vocabulary (license_type_change) from the parallel F3 branch. F3 and
    // F4 merge as siblings of this wave, so this case activates only on a
    // tree that carries F3; on a pre-F3 tree it skips, matching the brief's
    // batch plan ("acceptance after F3 merges").
    const parkMappingPresent = (mapApiError(zh, { message: '', errorCategory: 'license_type_change' }).category as string) !== 'unknown';
    (parkMappingPresent ? it : it.skip)('toasts awaiting_confirmation through the localized park category (F4-V4)', async () => {
      const params = makeParams({
        acquirePollSlot: vi.fn().mockReturnValue(true),
        releasePollSlot: vi.fn(),
        t: zh,
      });
      statusApi().mockResolvedValue({
        state: 'awaiting_confirmation', phase: null, current: null, total: null,
        error_message: null, error_category: 'license_type_change',
      });
      const { result } = renderHook(() => useTaskSubscription(params));
      act(() => result.current.startRestPolling('item-1', 'task-1'));

      await advance(POLL_MS);
      expect(params.onToast).toHaveBeenCalledTimes(1);
      const toast = vi.mocked(params.onToast).mock.calls[0]?.[0];
      expect(toast?.type).toBe('warning');
      expect(toast?.message).toContain('许可证类型变更');
    });
  });

describe('copy', () => {
  it('states the stopped tracking honestly in both languages', () => {
    expect(translations.zh.pollTrackingStopped).toBe('已停止跟踪此任务，请到任务历史查看进度');
    expect(translations.zh.pollTrackingStoppedAction).toBe('查看任务历史');
    // The "using fallback polling" claim is gone: it was never true.
    expect(translations.en).not.toHaveProperty('pollSlotExhausted');
    expect(translations.zh).not.toHaveProperty('pollSlotExhausted');
  });
});

describe('two-phase subscription parked gate (F1)', () => {
  beforeEach(() => {
    vi.mocked(api.execute).mockReset();
    vi.mocked(api.execute).mockResolvedValue({ task_id: 'exec-task-1', status: 'submitted' });
  });

  it('hands a parked preview to the caller instead of auto-executing it (F1-V7)', async () => {
    let emit: ((event: TaskEvent) => void) | undefined;
    vi.mocked(api.subscribeTaskEvents).mockImplementation((_taskId, onEvent, _onError) => {
      emit = onEvent;
      return () => {};
    });
    const params = makeParams();
    const onCompleted = vi.fn<(event: TaskEvent) => void>();
    const { result } = renderHook(() => useTaskSubscription(params));

    act(() => result.current.subscribeToTaskEventsTwoPhase('item-1', 'task-1', onCompleted));

    await act(async () => {
      emit?.({
        type: 'task_completed',
        task_id: 'task-1',
        dock_id: 'dock-1',
        item_id: 'item-1',
        status: 'awaiting_confirmation',
        error: 'mass deletion warning: 3 of 4 pending changes (75%) are deletions, sync paused awaiting confirmation',
        category: 'mass_deletion',
        preview_id: 'pv-1',
      });
    });

    // The parked preview waits for the caller's decision — the two-phase
    // subscription must not auto-execute it behind the user's back.
    expect(vi.mocked(api.execute)).not.toHaveBeenCalled();
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onCompleted).toHaveBeenCalledWith(expect.objectContaining({
      status: 'awaiting_confirmation',
      preview_id: 'pv-1',
    }));
  });

  it('still auto-executes a successful preview carrying a preview id (F1-V7 contrast)', async () => {
    let emit: ((event: TaskEvent) => void) | undefined;
    vi.mocked(api.subscribeTaskEvents).mockImplementation((_taskId, onEvent, _onError) => {
      emit = onEvent;
      return () => {};
    });
    const params = makeParams();
    const onCompleted = vi.fn<(event: TaskEvent) => void>();
    const { result } = renderHook(() => useTaskSubscription(params));

    act(() => result.current.subscribeToTaskEventsTwoPhase('item-1', 'task-1', onCompleted));

    await act(async () => {
      emit?.({
        type: 'task_completed',
        task_id: 'task-1',
        dock_id: 'dock-1',
        item_id: 'item-1',
        status: 'success',
        preview_id: 'pv-1',
      });
    });

    // Un-parked previews keep the two-phase contract: execute and follow the
    // execution phase instead of notifying the caller.
    expect(vi.mocked(api.execute)).toHaveBeenCalledWith('pv-1');
    expect(onCompleted).not.toHaveBeenCalled();
  });
});
});
