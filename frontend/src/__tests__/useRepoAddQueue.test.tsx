import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { ApiRequestError } from '../api';
import {
  CANCEL_GRACE_MS,
  MAX_CONCURRENT_REPO_ADDS,
  RATE_LIMIT_PAUSE_MS,
  useRepoAddQueue,
  type RepoAddQueueEntry,
  type RepoAddRunSummary,
} from '../hooks/useRepoAddQueue';

/** A run that settles only when its release function is called, or rejects when its signal is aborted. */
interface ControlledRun {
  run: ReturnType<typeof vi.fn<(signal: AbortSignal) => Promise<void>>>;
  /** One release function per request sent, in the order they were sent. */
  releases: ((() => void) | undefined)[];
  /** The signal of every request sent, in the same order. */
  signals: AbortSignal[];
}

function controlledRun(): ControlledRun {
  const state: ControlledRun = { run: vi.fn(), releases: [], signals: [] };
  state.run.mockImplementation((signal: AbortSignal) => new Promise<void>((resolve, reject) => {
    state.releases.push(resolve);
    state.signals.push(signal);
    signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }));
  return state;
}

/** A request that ignores its signal and never settles on its own. */
function stuckRun() {
  return vi.fn((_signal: AbortSignal) => new Promise<void>(() => undefined));
}

function immediate(): (signal: AbortSignal) => Promise<void> {
  return () => Promise.resolve();
}

function entries(count: number, run: (signal: AbortSignal) => Promise<void>): RepoAddQueueEntry[] {
  return Array.from({ length: count }, (_, index) => ({ id: `row-${index + 1}`, run }));
}

/** The limit of RepoHarbor itself: a plain-text 429 that carries no error code. */
function serviceRateLimit(message = 'Rate limit exceeded. Retry later'): ApiRequestError {
  return new ApiRequestError(message, undefined, 429);
}

function fireBeforeUnload(): Event {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

afterEach(() => {
  vi.useRealTimers();
});

describe('useRepoAddQueue - results', () => {
  it('sends every row and reports a run in which all of them succeeded', async () => {
    const { result } = renderHook(() => useRepoAddQueue());

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      summary = await result.current.run(entries(5, immediate()));
    });

    expect(summary).toEqual({ outcome: 'succeeded', total: 5, succeeded: 5, failed: 0 });
    expect(result.current.running).toBe(false);
    expect(result.current.summary).toEqual(summary);
    expect([...result.current.statuses.keys()]).toEqual(['row-1', 'row-2', 'row-3', 'row-4', 'row-5']);
    expect([...result.current.statuses.values()]).toEqual(['success', 'success', 'success', 'success', 'success']);
    expect(result.current.errors.size).toBe(0);
  });

  it('keeps the error of a failed row and reports the run as failed', async () => {
    const boom = new Error('boom');
    const rows = [
      { id: 'ok-1', run: immediate() },
      { id: 'bad', run: () => Promise.reject(boom) },
      { id: 'ok-2', run: immediate() },
    ];
    const { result } = renderHook(() => useRepoAddQueue());

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      summary = await result.current.run(rows);
    });

    expect(summary).toEqual({ outcome: 'failed', total: 3, succeeded: 2, failed: 1 });
    expect(result.current.statuses.get('bad')).toBe('failed');
    expect(result.current.errors.get('bad')).toBe(boom);
    expect(result.current.statuses.get('ok-1')).toBe('success');
    expect(result.current.errors.has('ok-1')).toBe(false);
    expect(result.current.running).toBe(false);
  });

  it('treats a row whose request throws as failed, not as a crash', async () => {
    const rows = [{ id: 'throws', run: () => { throw new Error('synchronous failure'); } }];
    const { result } = renderHook(() => useRepoAddQueue());

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      summary = await result.current.run(rows);
    });

    expect(summary).toEqual({ outcome: 'failed', total: 1, succeeded: 0, failed: 1 });
    expect(result.current.statuses.get('throws')).toBe('failed');
    expect((result.current.errors.get('throws') as Error).message).toBe('synchronous failure');
  });

  it('clears the error of a row once it is sent again', async () => {
    const flaky = vi.fn()
      .mockRejectedValueOnce(new Error('first attempt fails'))
      .mockResolvedValue(undefined);
    const { result } = renderHook(() => useRepoAddQueue());

    await act(async () => { await result.current.run([{ id: 'flaky', run: flaky }]); });
    expect(result.current.errors.size).toBe(1);

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      summary = await result.current.run([{ id: 'flaky', run: flaky }]);
    });

    expect(summary).toEqual({ outcome: 'succeeded', total: 1, succeeded: 1, failed: 0 });
    expect(result.current.errors.size).toBe(0);
    expect(result.current.statuses.get('flaky')).toBe('success');
  });

  it('does nothing for an empty run', async () => {
    const { result } = renderHook(() => useRepoAddQueue());

    let summary: RepoAddRunSummary | null | undefined;
    await act(async () => {
      summary = await result.current.run([]);
    });

    expect(summary).toBeNull();
    expect(result.current.running).toBe(false);
    expect(result.current.statuses.size).toBe(0);
  });
});

describe('useRepoAddQueue - concurrency', () => {
  it('never has more than three rows in flight and sends the rest as slots free up', async () => {
    const { run, releases } = controlledRun();
    const rows = entries(7, run);
    const { result } = renderHook(() => useRepoAddQueue());

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(rows); });

    // Three rows are sent at once; the other four wait.
    expect(run).toHaveBeenCalledTimes(MAX_CONCURRENT_REPO_ADDS);
    expect(result.current.statuses.get('row-1')).toBe('running');
    expect(result.current.statuses.get('row-3')).toBe('running');
    expect(result.current.statuses.get('row-4')).toBe('queued');
    expect(result.current.running).toBe(true);

    // Each request that settles frees its slot to exactly one waiting row.
    for (let settled = 0; settled < rows.length; settled += 1) {
      await act(async () => { releases[settled]?.(); });
      const sent = Math.min(rows.length, settled + 1 + MAX_CONCURRENT_REPO_ADDS);
      expect(run).toHaveBeenCalledTimes(sent);
      const inFlight = new Set([...result.current.statuses].filter(([, status]) => status === 'running'));
      expect(inFlight.size).toBeLessThanOrEqual(MAX_CONCURRENT_REPO_ADDS);
    }

    await expect(done).resolves.toEqual({ outcome: 'succeeded', total: 7, succeeded: 7, failed: 0 });
    expect(result.current.running).toBe(false);
  });

  it('ignores a second run while one is in progress', async () => {
    const first = controlledRun();
    const second = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(entries(2, first.run)); });

    let refused: RepoAddRunSummary | null = { outcome: 'cancelled', total: 0, succeeded: 0, failed: 0 };
    await act(async () => { refused = await result.current.run(entries(1, second.run)); });

    expect(refused).toBeNull();
    expect(second.run).not.toHaveBeenCalled();
    expect(result.current.statuses.size).toBe(2);

    await act(async () => { first.releases.forEach((release) => release?.()); });
    await expect(done).resolves.toEqual({ outcome: 'succeeded', total: 2, succeeded: 2, failed: 0 });
  });
});

describe('useRepoAddQueue - cancel', () => {
  it('aborts the in-flight requests, returns their rows to "not processed" and never sends the rest', async () => {
    const { run, signals } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(entries(7, run)); });
    expect(run).toHaveBeenCalledTimes(MAX_CONCURRENT_REPO_ADDS);

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      result.current.cancel();
      summary = await done;
    });

    // Nothing was added and nothing failed: the run simply stopped.
    expect(summary).toEqual({ outcome: 'cancelled', total: 7, succeeded: 0, failed: 0 });
    expect(result.current.running).toBe(false);
    // The three requests that were sent are aborted ...
    expect(signals).toHaveLength(MAX_CONCURRENT_REPO_ADDS);
    for (const signal of signals) expect(signal.aborted).toBe(true);
    // ... and nothing was sent for the other four rows.
    expect(run).toHaveBeenCalledTimes(MAX_CONCURRENT_REPO_ADDS);
    const statuses = [...result.current.statuses.values()];
    expect(statuses).toHaveLength(7);
    expect(statuses.every((status) => status === 'queued')).toBe(true);
    expect(result.current.errors.size).toBe(0);
  });

  it('keeps the rows that were added before the stop', async () => {
    const { run, releases } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());
    const rows = [
      { id: 'added', run },
      { id: 'in-flight-1', run },
      { id: 'in-flight-2', run },
    ];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(rows); });
    // Every row was sent at once; the first one completes.
    await act(async () => { releases[0]?.(); });
    expect(result.current.statuses.get('added')).toBe('success');

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      result.current.cancel();
      summary = await done;
    });

    expect(summary).toEqual({ outcome: 'cancelled', total: 3, succeeded: 1, failed: 0 });
    expect(result.current.statuses.get('added')).toBe('success');
    expect(result.current.statuses.get('in-flight-1')).toBe('queued');
    expect(result.current.statuses.get('in-flight-2')).toBe('queued');
    expect(result.current.errors.size).toBe(0);
  });

  it('keeps a row that failed before the stop', async () => {
    const { run } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 2 }));
    const rows = [
      { id: 'failed', run: () => Promise.reject(new Error('boom')) },
      { id: 'in-flight', run },
    ];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(rows); });
    await waitFor(() => expect(result.current.statuses.get('failed')).toBe('failed'));

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      result.current.cancel();
      summary = await done;
    });

    expect(summary).toEqual({ outcome: 'cancelled', total: 2, succeeded: 0, failed: 1 });
    expect(result.current.statuses.get('failed')).toBe('failed');
    expect(result.current.statuses.get('in-flight')).toBe('queued');
  });

  it('ends the stopped run once its aborted requests have answered', async () => {
    const { run, releases } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());

    let settled: RepoAddRunSummary | null | undefined;
    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => {
      done = result.current.run(entries(1, run));
      void done.then((summary) => { settled = summary; });
    });
    act(() => { result.current.cancel(); });
    // The request was aborted but has not answered yet: the run is still open.
    expect(settled).toBeUndefined();
    expect(result.current.running).toBe(true);

    await act(async () => {
      releases[0]?.();
      await done;
    });
    expect(settled).toEqual({ outcome: 'cancelled', total: 1, succeeded: 0, failed: 0 });
    expect(result.current.running).toBe(false);
    // What the abandoned request reported changes nothing any more.
    expect(result.current.statuses.get('row-1')).toBe('queued');
  });

  it('does not keep the run open for a request that ignores its abort', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue());

    let settled: RepoAddRunSummary | null | undefined;
    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => {
      done = result.current.run(entries(3, stuckRun()));
      void done.then((summary) => { settled = summary; });
    });
    act(() => { result.current.cancel(); });
    expect(settled).toBeUndefined();

    await act(async () => { await vi.advanceTimersByTimeAsync(CANCEL_GRACE_MS); });

    expect(settled).toEqual({ outcome: 'cancelled', total: 3, succeeded: 0, failed: 0 });
    expect(result.current.running).toBe(false);
    expect(result.current.waitSeconds).toBe(0);
  });

  it('ends a run in progress when the component unmounts', async () => {
    const { result, unmount } = renderHook(() => useRepoAddQueue());

    let settled: RepoAddRunSummary | null | undefined;
    act(() => {
      void result.current.run(entries(2, stuckRun())).then((summary) => { settled = summary; });
    });
    expect(result.current.running).toBe(true);

    unmount();
    await waitFor(() => expect(settled).toEqual({ outcome: 'cancelled', total: 2, succeeded: 0, failed: 0 }));
  });
});

describe('useRepoAddQueue - rate limit of RepoHarbor', () => {
  it('pauses for 60 seconds after a plain 429 and then continues with the same rows', async () => {
    vi.useFakeTimers();
    // One row after another, so the order of events is unambiguous.
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn()
      .mockRejectedValueOnce(serviceRateLimit())
      .mockResolvedValue(undefined);
    const rows = [
      { id: 'limited', run: limited },
      { id: 'second', run: immediate() },
      { id: 'third', run: immediate() },
    ];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });

    // The limited row is neither failed nor dropped: it waits, and nothing else is sent meanwhile.
    expect(limited).toHaveBeenCalledTimes(1);
    expect(result.current.running).toBe(true);
    expect(result.current.waitSeconds).toBe(RATE_LIMIT_PAUSE_MS / 1000);
    expect(result.current.statuses.get('limited')).toBe('queued');
    expect(result.current.statuses.get('second')).toBe('queued');
    expect(result.current.errors.size).toBe(0);

    await act(async () => { await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS - 1000); });
    expect(result.current.waitSeconds).toBe(1);
    expect(limited).toHaveBeenCalledTimes(1);
    expect(result.current.statuses.get('second')).toBe('queued');

    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(result.current.waitSeconds).toBe(0);
    // The row that met the limit is the first to be sent again.
    const summary = await done;
    expect(summary).toEqual({ outcome: 'succeeded', total: 3, succeeded: 3, failed: 0 });
    expect(limited).toHaveBeenCalledTimes(2);
    expect(result.current.statuses.get('limited')).toBe('success');
    expect(result.current.errors.size).toBe(0);
  });

  it('starts the wait over when a request that was already in flight meets the limit later', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 2 }));
    const late = vi.fn(() => new Promise<void>((_resolve, reject) => {
      setTimeout(() => reject(serviceRateLimit()), 30_000);
    }));
    const rows = [
      { id: 'first', run: () => Promise.reject(serviceRateLimit()) },
      { id: 'late', run: late },
    ];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });
    expect(result.current.waitSeconds).toBe(RATE_LIMIT_PAUSE_MS / 1000);

    // Thirty seconds in, the request that was already in flight meets the
    // limit as well: the wait starts over instead of ending thirty seconds later.
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(result.current.waitSeconds).toBe(RATE_LIMIT_PAUSE_MS / 1000);

    await act(async () => { await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS - 1000); });
    expect(result.current.waitSeconds).toBe(1);
    expect(result.current.running).toBe(true);
    expect(result.current.errors.size).toBe(0);

    // Stop the run, so the test does not depend on the rows being sent again.
    await act(async () => {
      result.current.cancel();
      await done;
    });
    expect(result.current.running).toBe(false);
  });

  it('stops waiting when the run is cancelled', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn().mockRejectedValue(serviceRateLimit());
    const rows = [{ id: 'limited', run: limited }, { id: 'next', run: immediate() }];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });
    expect(result.current.waitSeconds).toBe(RATE_LIMIT_PAUSE_MS / 1000);

    let summary: RepoAddRunSummary | null = null;
    await act(async () => {
      result.current.cancel();
      summary = await done;
    });
    expect(summary).toEqual({ outcome: 'cancelled', total: 2, succeeded: 0, failed: 0 });
    expect(result.current.waitSeconds).toBe(0);

    await act(async () => { await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS * 2); });
    // Nothing is sent after the wait any more.
    expect(limited).toHaveBeenCalledTimes(1);
    expect(result.current.running).toBe(false);
  });

  it('counts down the wait by whole seconds', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const rows = [
      { id: 'limited', run: vi.fn().mockRejectedValueOnce(serviceRateLimit()).mockResolvedValue(undefined) },
    ];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });
    expect(result.current.waitSeconds).toBe(60);

    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(result.current.waitSeconds).toBe(58);
    await act(async () => { await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS); });
    await expect(done).resolves.toEqual({ outcome: 'succeeded', total: 1, succeeded: 1, failed: 0 });
    expect(result.current.waitSeconds).toBe(0);
  });

  it('waits the Retry-After seconds from a plain-text 429 instead of the default 60', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn()
      .mockRejectedValueOnce(serviceRateLimit('Rate limit exceeded. Retry-After: 15'))
      .mockResolvedValue(undefined);
    const rows = [{ id: 'limited', run: limited }];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });

    // The wait is 15 seconds, not 60.
    expect(result.current.waitSeconds).toBe(15);
    expect(result.current.running).toBe(true);

    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(result.current.waitSeconds).toBe(5);

    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(result.current.waitSeconds).toBe(0);
    const summary = await done;
    expect(summary).toEqual({ outcome: 'succeeded', total: 1, succeeded: 1, failed: 0 });
    expect(limited).toHaveBeenCalledTimes(2);
  });

  it('clamps a Retry-After above 300 down to 300 seconds', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn().mockRejectedValueOnce(serviceRateLimit('Retry-After: 9999'));
    const rows = [{ id: 'limited', run: limited }, { id: 'next', run: immediate() }];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });

    expect(result.current.waitSeconds).toBe(300);

    await act(async () => {
      result.current.cancel();
      await done;
    });
  });

  it('clamps a Retry-After below 1 up to 1 second', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn()
      .mockRejectedValueOnce(serviceRateLimit('Retry-After: 0'))
      .mockResolvedValue(undefined);
    const rows = [{ id: 'limited', run: limited }];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });

    expect(result.current.waitSeconds).toBe(1);

    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    await expect(done).resolves.toEqual({ outcome: 'succeeded', total: 1, succeeded: 1, failed: 0 });
  });

  it('falls back to 60 seconds when the 429 carries no Retry-After hint', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn()
      .mockRejectedValueOnce(serviceRateLimit('Rate limit exceeded. Retry later'))
      .mockResolvedValue(undefined);
    const rows = [{ id: 'limited', run: limited }];

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run(rows); });

    expect(result.current.waitSeconds).toBe(60);

    await act(async () => { await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS); });
    await expect(done).resolves.toEqual({ outcome: 'succeeded', total: 1, succeeded: 1, failed: 0 });
  });

  it('fails the row, without waiting, when the 429 carries an error code', async () => {
    const { result } = renderHook(() => useRepoAddQueue());
    // A 429 with an error code reports the limit of the platform, not of RepoHarbor.
    const coded = new ApiRequestError(
      'API rate limit exceeded, resets at 2026-12-23T08:00:00Z (in 30 seconds)',
      'rate_limit',
      429,
      'account_rate_limited',
    );
    const rows = [
      { id: 'coded', run: () => Promise.reject(coded) },
      { id: 'other', run: immediate() },
    ];

    let summary: RepoAddRunSummary | null = null;
    await act(async () => { summary = await result.current.run(rows); });

    expect(summary).toEqual({ outcome: 'failed', total: 2, succeeded: 1, failed: 1 });
    expect(result.current.statuses.get('coded')).toBe('failed');
    expect(result.current.errors.get('coded')).toBe(coded);
    expect(result.current.waitSeconds).toBe(0);
  });
});

describe('useRepoAddQueue - leaving the page', () => {
  it('asks the browser to confirm leaving while rows are being added, and only then', async () => {
    const { run, releases } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(entries(1, run)); });
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => {
      releases[0]?.();
      await done;
    });
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('keeps asking while the queue waits after a rate limit', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useRepoAddQueue({ concurrency: 1 }));
    const limited = vi.fn().mockRejectedValueOnce(serviceRateLimit()).mockResolvedValue(undefined);

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    await act(async () => { done = result.current.run([{ id: 'limited', run: limited }]); });
    expect(result.current.waitSeconds).toBe(RATE_LIMIT_PAUSE_MS / 1000);
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(RATE_LIMIT_PAUSE_MS);
      await done;
    });
    expect(result.current.running).toBe(false);
    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });

  it('stops asking once the run is cancelled', async () => {
    const { run } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(entries(1, run)); });
    await act(async () => {
      result.current.cancel();
      await done;
    });

    expect(fireBeforeUnload().defaultPrevented).toBe(false);
  });
});

describe('useRepoAddQueue - reset', () => {
  it('forgets the statuses, errors and result of earlier runs', async () => {
    const rows = [
      { id: 'ok', run: immediate() },
      { id: 'bad', run: () => Promise.reject(new Error('boom')) },
    ];
    const { result } = renderHook(() => useRepoAddQueue());

    await act(async () => { await result.current.run(rows); });
    expect(result.current.statuses.size).toBe(2);
    expect(result.current.errors.size).toBe(1);
    expect(result.current.summary).not.toBeNull();

    act(() => { result.current.reset(); });

    expect(result.current.statuses.size).toBe(0);
    expect(result.current.errors.size).toBe(0);
    expect(result.current.summary).toBeNull();
    expect(result.current.running).toBe(false);
  });

  it('stops a run in progress', async () => {
    const { run, signals } = controlledRun();
    const { result } = renderHook(() => useRepoAddQueue());

    let done: Promise<RepoAddRunSummary | null> = Promise.resolve(null);
    act(() => { done = result.current.run(entries(2, run)); });
    await act(async () => {
      result.current.reset();
      await done;
    });

    expect(signals.every((signal) => signal.aborted)).toBe(true);
    expect(result.current.statuses.size).toBe(0);
    expect(result.current.running).toBe(false);
  });
});
