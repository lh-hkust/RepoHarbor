import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useState } from 'react';
import { act, fireEvent, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { DndContext } from '@dnd-kit/core';
import type { DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import type { AsyncOperationAccepted, DockListItem, RepositoryListItem, SyncItem } from '../domain';
import { translations } from '../i18n';
import type { DockDropState } from '../hooks/useDockDrop';
import { DOCK_BAR_GRACE_MS, DOCK_DROP_LANDING_MS, useDockDrop, useDragSession } from '../hooks/useDockDrop';
import { DockBar, isDockBarVisible } from '../components/DockBar';
import { DropModeDialog } from '../App';
import { renderWithTheme, renderWithProviders } from '../test-utils';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listSyncItems: vi.fn(),
      moveSyncItem: vi.fn(),
    },
  };
});

import { api, ApiRequestError } from '../api';

// Failure paths log the error by design; keep the test output focused.
vi.mock('../utils/logger', () => ({
  logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const mockedApi = vi.mocked(api);

type ToastDetail = { message: string; type: string; action?: { label: string; route?: string } };

function makeDock(overrides: Partial<DockListItem> = {}): DockListItem {
  return {
    id: 'dock-1',
    name: 'Alpha',
    root_path: '/data/alpha',
    naming_strategy: 'mirror',
    default_proxy: null,
    default_sync_frequency: null,
    scheduler_enabled: true,
    created_at: '2026-01-01T00:00:00Z',
    total_size: 1024,
    ...overrides,
  };
}

const DOCKS: DockListItem[] = [
  makeDock(),
  makeDock({ id: 'dock-2', name: 'Beta', root_path: '/data/beta', scheduler_enabled: false }),
];

function makeItem(id: string, dockId: string): SyncItem {
  return {
    id,
    repo_id: 'repo-1',
    dock_id: dockId,
    item_type: 'source',
    branch: 'main',
    source_path: '',
    mirror: false,
    proxy: null,
    exclude_patterns: [],
    release_filter: null,
    local_path_override: null,
    sync_frequency: null,
    last_status: null,
    last_synced_at: null,
    last_commit: null,
    current_state: 'idle',
    dirty: false,
    storage_size: 0,
    paused: false,
    priority: 0,
    created_at: '',
    updated_at: '',
  };
}

/** Two items live on another dock; the one already on the target is not moved. */
const ITEMS: SyncItem[] = [makeItem('i-1', 'dock-2'), makeItem('i-2', 'dock-2'), makeItem('i-3', 'dock-1')];

function dropOn(dockId?: string): DragEndEvent {
  return {
    active: { id: 'repo-repo-1', data: { current: { type: 'repo', repoId: 'repo-1' } } },
    over: { id: 'target', data: { current: { type: 'dock', dockId } } },
  } as unknown as DragEndEvent;
}

function releaseOutsideBar(): DragEndEvent {
  return {
    active: { id: 'repo-repo-1', data: { current: { type: 'repo', repoId: 'repo-1' } } },
    over: null,
  } as unknown as DragEndEvent;
}

/** A repository row's drag handle is picked up. */
function startRepoDrag(): DragStartEvent {
  return {
    active: { id: 'repo-repo-1', data: { current: { type: 'repo', repoId: 'repo-1' } } },
  } as unknown as DragStartEvent;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function collectToasts() {
  const toasts: ToastDetail[] = [];
  const handler = (e: Event) => toasts.push((e as CustomEvent<ToastDetail>).detail);
  window.addEventListener('repoharbor-toast', handler);
  return { toasts, stop: () => window.removeEventListener('repoharbor-toast', handler) };
}

function setup(docks: DockListItem[] = DOCKS) {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const t = (key: keyof typeof translations.en) => translations.en[key];
  const hook = renderHook(() => useDockDrop({ docks, refresh, t }));
  return { ...hook, refresh };
}

const barVisible = (dockDrop: DockDropState) =>
  isDockBarVisible({ useDockBar: false, activeDragItem: null, dockDrop });

/**
 * A drop is held for its landing time even when its request settled first;
 * lets that time pass. Requires fake timers.
 */
async function finishLanding() {
  await act(async () => { vi.advanceTimersByTime(DOCK_DROP_LANDING_MS); });
}

/** The dock bar is desktop-only: answer the breakpoint query like a wide screen. */
function stubDesktopViewport() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: query.includes('min-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

type DockDropApi = ReturnType<typeof useDockDrop>;

/**
 * Renders the dock bar the way App does — gated by `isDockBarVisible` and fed
 * the hook's drop state — so the hint the user would see can be asserted.
 */
function renderDockBarWithDrop() {
  const refresh = vi.fn().mockResolvedValue(undefined);
  const t = (key: keyof typeof translations.en) => translations.en[key];
  let latest!: DockDropApi;
  const Harness = () => {
    const drop = useDockDrop({ docks: DOCKS, refresh, t });
    latest = drop;
    return isDockBarVisible({ useDockBar: false, activeDragItem: null, dockDrop: drop.dockDrop })
      ? <DockBar docks={DOCKS} t={t} dockDrop={drop.dockDrop} />
      : null;
  };
  renderWithTheme(
    <MemoryRouter>
      <DndContext>
        <Harness />
      </DndContext>
    </MemoryRouter>,
  );
  return { drop: () => latest };
}

beforeEach(() => {
  mockedApi.listSyncItems.mockReset();
  mockedApi.moveSyncItem.mockReset();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useDockDrop: landing on a dock icon', () => {
  it('keeps the bar settling on the target dock until the migration resolves', async () => {
    vi.useFakeTimers();
    const list = deferred<SyncItem[]>();
    mockedApi.listSyncItems.mockReturnValue(list.promise);
    const { result } = setup();

    let pending!: Promise<void>;
    act(() => { pending = result.current.handleDragEnd(dropOn('dock-1')); });

    // Released, request in flight: the target is still marked and the bar is up.
    expect(result.current.dockDrop).toEqual({ status: 'settling', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    // The request outlasts the landing confirmation: the bar keeps waiting.
    await act(async () => { vi.advanceTimersByTime(DOCK_DROP_LANDING_MS + 1000); });
    expect(result.current.dockDrop).toEqual({ status: 'settling', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    await act(async () => { list.resolve(ITEMS); await pending; });

    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
  });

  it('plays the landing confirmation in full when the request settles first', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    // The result is already up, but the bar cannot leave before the landing
    // confirmation has shown where the repository went.
    expect(toasts).toHaveLength(1);
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    await act(async () => { vi.advanceTimersByTime(DOCK_DROP_LANDING_MS - 1); });
    expect(result.current.dockDrop.status).toBe('landing');
    expect(barVisible(result.current.dockDrop)).toBe(true);

    await act(async () => { vi.advanceTimersByTime(1); });
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
    stop();
  });

  it('shows the result toast before releasing the dock bar', async () => {
    vi.useFakeTimers();
    const list = deferred<SyncItem[]>();
    mockedApi.listSyncItems.mockReturnValue(list.promise);
    const { toasts, stop } = collectToasts();
    const order: string[] = [];
    const refresh = vi.fn().mockResolvedValue(undefined);
    const t = (key: keyof typeof translations.en) => translations.en[key];
    const toastListener = () => order.push('toast');
    window.addEventListener('repoharbor-toast', toastListener);
    try {
      const { result } = renderHook(() => {
        const drop = useDockDrop({ docks: DOCKS, refresh, t });
        order.push(`bar:${drop.dockDrop.status}`);
        return drop;
      });
      let pending!: Promise<void>;
      act(() => { pending = result.current.handleDragEnd(dropOn('dock-1')); });
      order.length = 0;

      await act(async () => { list.resolve(ITEMS); await pending; });

      // The toast is dispatched while the target still shows its landing
      // confirmation; the result is on screen well before the bar leaves.
      expect(order).toEqual(['toast', 'bar:landing']);
      expect(toasts).toHaveLength(1);

      await finishLanding();

      expect(order).toEqual(['toast', 'bar:landing', 'bar:idle']);
    } finally {
      window.removeEventListener('repoharbor-toast', toastListener);
      stop();
    }
  });

  it('moves only the items on other docks and refreshes before the success toast', async () => {
    const list = deferred<SyncItem[]>();
    const moved = deferred<AsyncOperationAccepted>();
    mockedApi.listSyncItems.mockReturnValue(list.promise);
    mockedApi.moveSyncItem.mockReturnValue(moved.promise);
    const { toasts, stop } = collectToasts();
    const { result, refresh } = setup();

    let pending!: Promise<void>;
    act(() => { pending = result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { list.resolve(ITEMS); await Promise.resolve(); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledTimes(2);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', false);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', false);
    // Still in flight: no result toast yet and the bar has not been released.
    expect(toasts).toEqual([]);
    expect(result.current.dockDrop.status).toBe('settling');

    await act(async () => { moved.resolve({ status: 'accepted', task_id: 'task-1' }); await pending; });

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(toasts).toEqual([{
      message: 'Moved 2 item(s) to Alpha',
      type: 'success',
      action: { label: 'View sync items', route: '/sync-items?dock_id=dock-1' },
    }]);
    stop();
  });

  it('offers the sync items of the target dock after a successful move', async () => {
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockResolvedValue({} as never);
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-2')); });

    expect(toasts[0]?.action).toEqual({ label: 'View sync items', route: '/sync-items?dock_id=dock-2' });
    stop();
  });

  it('reports an honest no-op when the repository has nothing on other docks', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue([makeItem('i-3', 'dock-1')]);
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(mockedApi.moveSyncItem).not.toHaveBeenCalled();
    expect(toasts).toEqual([{ message: translations.en.dragMovedNoneToast, type: 'info' }]);
    // Nothing moved, but the release still shows where it landed first.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('idle');
    stop();
  });
});

describe('useDockDrop: missed and cancelled drops', () => {
  it('reports a release on the bar background instead of staying silent', async () => {
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn(undefined)); });

    expect(toasts).toEqual([{ message: 'No dock was targeted. Drop the repository on a dock icon.', type: 'warning' }]);
    expect(mockedApi.listSyncItems).not.toHaveBeenCalled();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
    stop();
  });

  it('keeps the bar after a release outside the dock bar without a message', async () => {
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(releaseOutsideBar()); });

    expect(toasts).toEqual([]);
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
    stop();
  });

  it('keeps the bar for a retry when dnd-kit cancels the drag', () => {
    const { result } = setup();

    act(() => { result.current.handleDragCancel(); });

    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
  });

  it('keeps the grace window at two seconds', () => {
    // The lingering after a drop that moved nothing must not outlast two
    // seconds; every grace timing in this file advances by this value.
    expect(DOCK_BAR_GRACE_MS).toBe(2000);
  });
});

describe('useDockDrop: failed moves', () => {
  it('keeps the bar for the whole grace window and attaches the next step', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(new Error('network down'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(toasts).toEqual([{
      message: 'Failed to move items: Request failed. (network down)',
      type: 'error',
      action: { label: 'Go to dock', route: '/docks/dock-1' },
    }]);
    // The failure is reported at once; the landing confirmation still shows
    // which dock was targeted before the grace window starts.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');

    act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS - 1); });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
    stop();
  });

  it('leaves the drag alone when it is not a repository drag', async () => {
    const { toasts, stop } = collectToasts();
    const { result } = setup();
    const dockSort = {
      active: { id: 'dock-2', data: { current: { type: 'dock', dockId: 'dock-2' } } },
      over: { id: 'target', data: { current: { type: 'dock', dockId: 'dock-1' } } },
    } as unknown as DragEndEvent;

    await act(async () => { await result.current.handleDragEnd(dockSort); });

    expect(toasts).toEqual([]);
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    stop();
  });
});

describe('useDockDrop: dock locked by a failed migration', () => {
  it('triages before any request and links straight to recovery', async () => {
    vi.useFakeTimers();
    const { toasts, stop } = collectToasts();
    const { result } = setup([makeDock({ migration_state: 'migration_failed' }), DOCKS[1]]);

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(mockedApi.listSyncItems).not.toHaveBeenCalled();
    expect(mockedApi.moveSyncItem).not.toHaveBeenCalled();
    expect(result.current.conflictMoveData).toBeNull();
    expect(toasts).toEqual([{
      message: 'Alpha is locked by a failed migration. Recover it before moving sync items there.',
      type: 'error',
      action: { label: 'Go to recovery', route: '/docks/dock-1' },
    }]);
    // The locked dock still shows the landing first; the bar then stays for
    // the grace window.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
    stop();
  });

  it('still moves to a healthy dock next to a locked one', async () => {
    vi.useFakeTimers();
    const { result } = setup([makeDock({ migration_state: 'migration_failed' }), DOCKS[1]]);
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-2')); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledTimes(1);
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('idle');
  });
});

describe('useDockDrop: file-conflict follow-up', () => {
  const conflictError = () => new ApiRequestError('path conflict', 'conflict', 409);

  it('opens the conflict dialog and holds the bar on the target without a request in flight', async () => {
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(conflictError());
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.conflictMoveData?.items.map(i => i.itemId)).toEqual(['i-1', 'i-2']);
    expect(result.current.conflictMoveData?.sourceDockName).toBe('Beta');
    // The request is over: the bar is held in the landing state, which keeps
    // it up on the target without announcing a migration in progress.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);
  });

  it('keeps the dock bar visible without the in-progress hint while the conflict dialog is open', async () => {
    vi.useFakeTimers();
    stubDesktopViewport();
    const move = deferred<AsyncOperationAccepted>();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockReturnValue(move.promise);
    const { drop } = renderDockBarWithDrop();

    let pending!: Promise<void>;
    act(() => { pending = drop().handleDragEnd(dropOn('dock-1')); });
    // While the migration request runs, the bar announces it.
    expect(screen.getByText('Moving sync items to Alpha...')).toBeInTheDocument();

    await act(async () => { move.reject(conflictError()); await pending; });

    // The dialog is open and nothing is in flight: the bar stays up on the
    // target, but no longer says a migration is running.
    expect(drop().conflictMoveData?.items.map(i => i.itemId)).toEqual(['i-1', 'i-2']);
    expect(screen.queryByText(/^Moving sync items to/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
    expect(drop().dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(drop().dockDrop)).toBe(true);

    // However long the user takes to answer, the hold does not run out.
    await act(async () => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS * 2); });
    expect(drop().conflictMoveData).not.toBeNull();
    expect(screen.queryByText(/^Moving sync items to/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
  });

  it.each([
    {
      how: 'the chosen move succeeds',
      answer: async (drop: () => DockDropApi) => {
        act(() => { drop().setConflictApplyAll(true); });
        act(() => { drop().setConflictMoveMode('config-only'); });
        mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
        await act(async () => { await drop().handleConfirmConflictMove(); });
      },
      // Success: the bar leaves once the landing confirmation has played.
      afterLanding: 'idle',
    },
    {
      how: 'the dialog is dismissed',
      answer: async (drop: () => DockDropApi) => {
        act(() => { drop().handleConflictCancel(); });
      },
      // Cancelled: the bar stays for the grace window so the drop can be retried.
      afterLanding: 'grace',
    },
    {
      how: 'the chosen move fails',
      answer: async (drop: () => DockDropApi) => {
        act(() => { drop().setConflictApplyAll(true); });
        act(() => { drop().setConflictMoveMode('config-only'); });
        mockedApi.moveSyncItem.mockRejectedValue(new Error('disk full'));
        await act(async () => { await drop().handleConfirmConflictMove(); });
      },
      // Failed: like a cancelled drop, the bar stays for the grace window.
      afterLanding: 'grace',
    },
  ])('concludes the drop by its result once the conflict dialog closes: $how', async ({ answer, afterLanding }) => {
    vi.useFakeTimers();
    stubDesktopViewport();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(conflictError());
    const { drop } = renderDockBarWithDrop();
    await act(async () => { await drop().handleDragEnd(dropOn('dock-1')); });
    expect(drop().conflictMoveData).not.toBeNull();

    await answer(drop);

    // The dialog is gone and the drop follows its answer; the target still
    // finishes its landing confirmation first.
    expect(drop().conflictMoveData).toBeNull();
    expect(drop().dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();

    await finishLanding();
    expect(drop().dockDrop.status).toBe(afterLanding);

    if (afterLanding === 'grace') {
      // Cancelled or failed: the bar waits out the whole grace window.
      expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS - 1); });
      expect(screen.getByRole('button', { name: 'Alpha' })).toBeInTheDocument();
      act(() => { vi.advanceTimersByTime(1); });
    }
    expect(drop().dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(screen.queryByRole('button', { name: 'Alpha' })).not.toBeInTheDocument();
  });

  it('keeps the bar for a retry when the conflict dialog is dismissed', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(conflictError());
    const { result } = setup();
    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    // The user takes a while to answer: the hold outlasts the landing time.
    await finishLanding();
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    act(() => { result.current.handleConflictCancel(); });

    expect(result.current.conflictMoveData).toBeNull();
    // The landing confirmation already played in full, so the grace window
    // starts at once.
    expect(result.current.dockDrop).toEqual({ status: 'grace', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS); });
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
  });

  it('releases the bar after the last conflicting item is resolved', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValueOnce(conflictError());
    const { toasts, stop } = collectToasts();
    const { result } = setup();
    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    // First item: the dialog stays open for the second one.
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    act(() => { result.current.setConflictMoveMode('config-only'); });
    await act(async () => { await result.current.handleConfirmConflictMove(); });
    expect(result.current.conflictMoveData?.items.map(i => i.itemId)).toEqual(['i-2']);
    // Still waiting for the user, with nothing in flight.
    expect(result.current.dockDrop.status).toBe('landing');

    // Second item: the dialog closes and the drop is over.
    await act(async () => { await result.current.handleConfirmConflictMove(); });
    expect(result.current.conflictMoveData).toBeNull();
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('idle');
    expect(barVisible(result.current.dockDrop)).toBe(false);
    const last = toasts[toasts.length - 1];
    expect(last?.type).toBe('success');
    expect(last?.action).toEqual({ label: 'View sync items', route: '/sync-items?dock_id=dock-1' });
    stop();
  });

  it('keeps the bar when items still fail after the conflict choice', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(conflictError());
    const { toasts, stop } = collectToasts();
    const { result } = setup();
    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    act(() => { result.current.setConflictApplyAll(true); });
    act(() => { result.current.setConflictMoveMode('config-only'); });
    mockedApi.moveSyncItem.mockRejectedValue(new Error('disk full'));
    await act(async () => { await result.current.handleConfirmConflictMove(); });

    expect(result.current.conflictMoveData).toBeNull();
    const last = toasts[toasts.length - 1];
    expect(last?.type).toBe('warning');
    expect(last?.action).toEqual({ label: 'Go to dock', route: '/docks/dock-1' });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);

    // The bar leaves once the grace window is over.
    act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS); });
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
    stop();
  });
});

describe('useDockDrop: 409 triage by error code (ER-24)', () => {
  const codedError = (code: string) => new ApiRequestError('conflict message', 'conflict', 409, code);

  it('routes a path_exists 409 to the conflict dialog', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(codedError('path_exists'));
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.conflictMoveData?.items.map(i => i.itemId)).toEqual(['i-1', 'i-2']);
    expect(result.current.conflictMoveData?.sourceDockName).toBe('Beta');
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);
  });

  it('still routes a legacy codeless conflict to the dialog (backend compatibility)', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(new ApiRequestError('path conflict', 'conflict', 409));
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.conflictMoveData?.items.map(i => i.itemId)).toEqual(['i-1', 'i-2']);
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
  });

  it('triages migration_failed to a recovery toast instead of the dialog', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(codedError('migration_failed'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    // The three-way file choice cannot fix a dock that needs recovery: no
    // dialog, an honest error and a direct link to the dock page. The toast
    // is the pre-drop check's copy with the target dock's name (V5): one
    // wording for migration_failed across the whole drag flow.
    expect(result.current.conflictMoveData).toBeNull();
    expect(toasts).toEqual([{
      message: translations.en.dockDropBlockedToast.replace('{dockName}', 'Alpha'),
      type: 'error',
      action: { label: translations.en.dockDropRecoverAction, route: '/docks/dock-1' },
    }]);
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
    stop();
  });

  it('triages sync_running to a retry-later warning instead of the dialog', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(codedError('sync_running'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.conflictMoveData).toBeNull();
    expect(toasts).toEqual([{
      message: translations.en.dockDropSyncRunningToast,
      type: 'warning',
    }]);
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    stop();
  });

  it('triages cross_dock to an honest overlap warning without an overwrite escape', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValue(codedError('cross_dock'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.conflictMoveData).toBeNull();
    expect(toasts).toEqual([{
      message: translations.en.dockDropCrossDockToast,
      type: 'warning',
    }]);
    // No overwrite is offered either: a layout overlap is not a file conflict.
    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', false);
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    stop();
  });

  it('triages a coded 409 after the move-mode choice the same way', async () => {
    vi.useFakeTimers();
    const itemsWithPaths: SyncItem[] = [
      { ...makeItem('i-1', 'dock-2'), source_path: '/data/beta/octocat/hello-world' },
      makeItem('i-3', 'dock-1'),
    ];
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    mockedApi.moveSyncItem.mockRejectedValue(codedError('sync_running'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { await result.current.handleConfirmDropMode('with-files'); });

    // The mode dialog is gone, the coded 409 never opens the conflict
    // dialog and the user gets the retry-later warning.
    expect(result.current.dropModeData).toBeNull();
    expect(result.current.conflictMoveData).toBeNull();
    expect(toasts).toEqual([{
      message: translations.en.dockDropSyncRunningToast,
      type: 'warning',
    }]);
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    stop();
  });

  it('sends overwrite=true when the conflict dialog confirms the overwrite mode', async () => {
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValueOnce(codedError('path_exists'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    expect(result.current.conflictMoveData).not.toBeNull();

    // The retry must tell the backend to replace the target, otherwise the
    // same path_exists 409 would reject it again (the fixed dead loop).
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-2' });
    act(() => { result.current.setConflictApplyAll(true); });
    act(() => { result.current.setConflictMoveMode('overwrite'); });
    await act(async () => { await result.current.handleConfirmConflictMove(); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', true, true);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', true, true);
    expect(result.current.conflictMoveData).toBeNull();
    const last = toasts[toasts.length - 1];
    expect(last?.type).toBe('success');
    stop();
  });

  it('keeps sending overwrite=false for the config-only conflict mode', async () => {
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockRejectedValueOnce(codedError('path_exists'));
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-3' });
    act(() => { result.current.setConflictApplyAll(true); });
    act(() => { result.current.setConflictMoveMode('config-only'); });
    await act(async () => { await result.current.handleConfirmConflictMove(); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', false, false);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', false, false);
  });
});

describe('useDockDrop: move-mode choice for drags with local files (T13)', () => {
  /** Two items on dock-2 carry local paths; the one on the target does not move. */
  const itemsWithPaths: SyncItem[] = [
    { ...makeItem('i-1', 'dock-2'), source_path: '/data/beta/octocat/hello-world' },
    { ...makeItem('i-2', 'dock-2'), source_path: '/data/beta/octocat/hello-world-docs' },
    makeItem('i-3', 'dock-1'),
  ];

  it('opens the mode dialog instead of moving and holds the bar on the target', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    // The dialog data is up and no move has been requested.
    expect(result.current.dropModeData?.items.map(item => item.id)).toEqual(['i-1', 'i-2']);
    expect(result.current.dropModeData?.repoId).toBe('repo-1');
    expect(result.current.dropModeData?.dockId).toBe('dock-1');
    expect(result.current.dropModeData?.dockName).toBe('Alpha');
    expect(mockedApi.moveSyncItem).not.toHaveBeenCalled();
    expect(toasts).toEqual([]);
    // Nothing is in flight: the bar stays up on the target without the
    // in-progress hint, exactly like the conflict-dialog hold.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);
    // However long the user takes to answer, the hold does not run out.
    await act(async () => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS * 2); });
    expect(result.current.dropModeData).not.toBeNull();
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    stop();
  });

  it('moves the local files along when the with-files mode is confirmed', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    const { toasts, stop } = collectToasts();
    const { result, refresh } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { await result.current.handleConfirmDropMode('with-files'); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledTimes(2);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', true);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', true);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(result.current.dropModeData).toBeNull();
    expect(toasts).toEqual([{
      message: 'Moved 2 item(s) to Alpha',
      type: 'success',
      action: { label: 'View sync items', route: '/sync-items?dock_id=dock-1' },
    }]);
    // The result is up; the bar leaves once the landing confirmation has played.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    await finishLanding();
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
    stop();
  });

  it('moves config-only when the item-only mode is confirmed (the previous behavior)', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { await result.current.handleConfirmDropMode('item-only'); });

    expect(mockedApi.moveSyncItem).toHaveBeenCalledTimes(2);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', false);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', false);
    await finishLanding();
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
  });

  it('cancels without sending any move and sinks the bar', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    act(() => { result.current.handleCancelDropMode(); });

    expect(mockedApi.moveSyncItem).not.toHaveBeenCalled();
    expect(result.current.dropModeData).toBeNull();
    expect(toasts).toEqual([{ message: translations.en.dropMoveCancelled, type: 'info' }]);
    // Cancelled by choice, not by failure: no retry window, the bar sinks.
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    await finishLanding();
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barVisible(result.current.dockDrop)).toBe(false);
    stop();
  });

  it('moves a repository without local files directly, without the mode dialog', async () => {
    mockedApi.listSyncItems.mockResolvedValue(ITEMS);
    mockedApi.moveSyncItem.mockResolvedValue({ status: 'accepted', task_id: 'task-1' });
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });

    expect(result.current.dropModeData).toBeNull();
    expect(mockedApi.moveSyncItem).toHaveBeenCalledTimes(2);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-1', 'dock-1', false);
    expect(mockedApi.moveSyncItem).toHaveBeenCalledWith('i-2', 'dock-1', false);
  });

  it('hands a conflict from the confirmed move to the conflict dialog', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    mockedApi.moveSyncItem.mockRejectedValue(new ApiRequestError('path conflict', 'conflict', 409));
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { await result.current.handleConfirmDropMode('with-files'); });

    // The mode dialog is gone and the established conflict chain took over.
    expect(result.current.dropModeData).toBeNull();
    expect(result.current.conflictMoveData?.items.map(item => item.itemId)).toEqual(['i-1', 'i-2']);
    expect(result.current.conflictMoveData?.sourceDockName).toBe('Beta');
    expect(result.current.dockDrop).toEqual({ status: 'landing', dockId: 'dock-1' });
    expect(barVisible(result.current.dockDrop)).toBe(true);
  });

  it('keeps the bar for a retry when the confirmed move fails otherwise', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockResolvedValue(itemsWithPaths);
    mockedApi.moveSyncItem.mockRejectedValue(new Error('network down'));
    const { toasts, stop } = collectToasts();
    const { result } = setup();

    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await act(async () => { await result.current.handleConfirmDropMode('with-files'); });

    expect(result.current.dropModeData).toBeNull();
    expect(result.current.conflictMoveData).toBeNull();
    const last = toasts[toasts.length - 1];
    expect(last?.type).toBe('error');
    expect(last?.action).toEqual({ label: 'Go to dock', route: '/docks/dock-1' });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barVisible(result.current.dockDrop)).toBe(true);
    stop();
  });
});

describe('DropModeDialog: drag migration preview and mode choice (T13)', () => {
  const mockRepos: RepositoryListItem[] = [{
    id: 'repo-1',
    url: 'https://github.com/octocat/hello-world',
    protocol: 'https',
    platform: 'github',
    owner: 'octocat',
    repo: 'hello-world',
    repo_created_at: null,
    repo_updated_at: null,
    created_at: '',
    total_size: 1024,
    sync_item_count: 2,
    dock_names: ['Beta'],
    aggregated_status: 'synced',
    has_dirty_items: false,
    all_paused: false,
    has_active_tasks: false,
  }];

  const itemsWithPaths: SyncItem[] = [
    { ...makeItem('i-1', 'dock-2'), source_path: '/data/beta/octocat/hello-world' },
    { ...makeItem('i-2', 'dock-2'), source_path: '/data/beta/octocat/hello-world-docs' },
  ];

  it('previews the items and hands the chosen mode to onConfirm', async () => {
    const onConfirm = vi.fn();
    renderWithProviders(
      <DropModeDialog
        open
        items={itemsWithPaths}
        dockName="Alpha"
        onConfirm={onConfirm}
        onCancel={vi.fn()}
      />,
      { config: { repositories: mockRepos } },
    );

    // The dialog is titled and previews the repository and its local path.
    expect(screen.getByRole('dialog', { name: 'dropModeDialogTitle' })).toBeInTheDocument();
    expect(screen.getAllByText('octocat/hello-world')).toHaveLength(2);
    expect(screen.getByText('/data/beta/octocat/hello-world')).toBeInTheDocument();
    // The row menu's two modes, with item-only preselected like the menu.
    const itemOnly = screen.getByRole('radio', { name: 'moveItemOnly' });
    const withFiles = screen.getByRole('radio', { name: 'moveWithFiles' });
    expect(itemOnly).toBeChecked();
    expect(withFiles).not.toBeChecked();

    await userEvent.click(withFiles);
    await userEvent.click(screen.getByRole('button', { name: 'confirm' }));

    expect(onConfirm).toHaveBeenCalledWith('with-files');
  });

  it('cancels through Escape and through the explicit button', async () => {
    const onConfirm = vi.fn();
    // Closing the dialog is what ends the drop, the way App wires it: the
    // harness mirrors that by unmounting the dialog on cancel.
    const Harness = ({ onCancel }: { onCancel: () => void }) => {
      const [open, setOpen] = useState(true);
      return (
        <DropModeDialog
          open={open}
          items={[]}
          dockName="Alpha"
          onConfirm={onConfirm}
          onCancel={() => { onCancel(); setOpen(false); }}
        />
      );
    };

    // Escape cancels the migration like the conflict dialog does on its
    // follow-up: the dialog closes and nothing was requested.
    const escapeCancel = vi.fn();
    const { unmount } = renderWithProviders(<Harness onCancel={escapeCancel} />, { config: { repositories: [] } });
    fireEvent.keyDown(screen.getByRole('dialog', { name: 'dropModeDialogTitle' }), { key: 'Escape', code: 'Escape' });
    expect(escapeCancel).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'dropModeDialogTitle' })).not.toBeInTheDocument());
    unmount();

    // The explicit button reports the same cancel.
    const buttonCancel = vi.fn();
    renderWithProviders(<Harness onCancel={buttonCancel} />, { config: { repositories: [] } });
    await userEvent.click(screen.getByRole('button', { name: 'cancel' }));
    expect(buttonCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });
});

describe('useDockDrop: overlapping drops', () => {
  it('does not let an older request release the bar of a newer drop', async () => {
    vi.useFakeTimers();
    const first = deferred<SyncItem[]>();
    const second = deferred<SyncItem[]>();
    mockedApi.listSyncItems.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = setup();

    let firstDrop!: Promise<void>;
    act(() => { firstDrop = result.current.handleDragEnd(dropOn('dock-1')); });
    let secondDrop!: Promise<void>;
    act(() => { secondDrop = result.current.handleDragEnd(dropOn('dock-2')); });

    await act(async () => { first.resolve([makeItem('i-9', 'dock-2')]); await firstDrop; });

    // The first drop finished, but the second is still in flight.
    expect(result.current.dockDrop).toEqual({ status: 'settling', dockId: 'dock-2' });
    expect(barVisible(result.current.dockDrop)).toBe(true);

    await act(async () => { second.resolve([]); await secondDrop; });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('idle');
  });

  it('clears the grace timer of a failed drop when the next drop lands', async () => {
    vi.useFakeTimers();
    mockedApi.listSyncItems.mockRejectedValue(new Error('network down'));
    const { result } = setup();
    await act(async () => { await result.current.handleDragEnd(dropOn('dock-1')); });
    await finishLanding();
    expect(result.current.dockDrop.status).toBe('grace');

    const list = deferred<SyncItem[]>();
    mockedApi.listSyncItems.mockReturnValue(list.promise);
    let secondDrop!: Promise<void>;
    act(() => { secondDrop = result.current.handleDragEnd(dropOn('dock-2')); });

    act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS + 1); });
    expect(result.current.dockDrop).toEqual({ status: 'settling', dockId: 'dock-2' });

    await act(async () => { list.resolve([]); await secondDrop; });
    expect(result.current.dockDrop.status).toBe('idle');
  });
});

describe('useDragSession: handing the dock bar from the drag to the drop', () => {
  type DragData = { type: 'repo' | 'dock'; repoId?: string };

  /** Renders the session and records what kept the bar up on every render. */
  function setupSession() {
    const refresh = vi.fn().mockResolvedValue(undefined);
    const t = (key: keyof typeof translations.en) => translations.en[key];
    const log: string[] = [];
    const { result } = renderHook(() => {
      const session = useDragSession<DragData>({ docks: DOCKS, refresh, t });
      log.push(session.activeDragItem ? 'dragging' : session.dockDrop.status);
      return session;
    });
    const barUp = () => isDockBarVisible({
      useDockBar: false,
      activeDragItem: result.current.activeDragItem,
      dockDrop: result.current.dockDrop,
    });
    return { result, log, barUp };
  }

  it('hands the bar to the drop in the same update and lets it sink afterwards', async () => {
    vi.useFakeTimers();
    const list = deferred<SyncItem[]>();
    mockedApi.listSyncItems.mockReturnValue(list.promise);
    const { result, log, barUp } = setupSession();

    act(() => { result.current.handleDragStart(startRepoDrag()); });
    expect(result.current.activeDragItem).toEqual({ type: 'repo', repoId: 'repo-1' });
    expect(barUp()).toBe(true);
    log.length = 0;

    let pending!: Promise<void>;
    act(() => { pending = result.current.handleDragEnd(dropOn('dock-1')); });

    // The drag is over and the drop has taken the bar over in the same
    // update: no render shows the bar without a reason to be up.
    expect(result.current.activeDragItem).toBeNull();
    expect(result.current.dockDrop).toEqual({ status: 'settling', dockId: 'dock-1' });
    expect(log).not.toContain('idle');
    expect(barUp()).toBe(true);

    await act(async () => { list.resolve(ITEMS); await pending; });
    await finishLanding();

    // A finished drop leaves no stale "dragging" item behind to hold the bar.
    expect(result.current.activeDragItem).toBeNull();
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barUp()).toBe(false);
  });

  it('clears the dragged item on cancel while the bar stays for a retry', () => {
    vi.useFakeTimers();
    const { result, barUp } = setupSession();
    act(() => { result.current.handleDragStart(startRepoDrag()); });

    act(() => { result.current.handleDragCancel(); });

    expect(result.current.activeDragItem).toBeNull();
    expect(result.current.dockDrop.status).toBe('grace');
    expect(barUp()).toBe(true);

    act(() => { vi.advanceTimersByTime(DOCK_BAR_GRACE_MS); });
    expect(barUp()).toBe(false);
  });

  it('lets the bar sink after a drag that is not a repository drop', async () => {
    const { result, barUp } = setupSession();
    const dockDrag = {
      active: { id: 'dock-1', data: { current: { type: 'dock', dockId: 'dock-1' } } },
      over: { id: 'target', data: { current: { type: 'dock', dockId: 'dock-2' } } },
    };

    act(() => { result.current.handleDragStart(dockDrag as unknown as DragStartEvent); });
    expect(result.current.activeDragItem).toEqual({ type: 'dock', dockId: 'dock-1' });

    await act(async () => { await result.current.handleDragEnd(dockDrag as unknown as DragEndEvent); });

    expect(result.current.activeDragItem).toBeNull();
    expect(result.current.dockDrop).toEqual({ status: 'idle', dockId: null });
    expect(barUp()).toBe(false);
  });
});
