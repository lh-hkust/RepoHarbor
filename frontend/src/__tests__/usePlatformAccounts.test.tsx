import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { ApiRequestError, api } from '../api';
import type { PlatformAccount } from '../domain';
import { usePlatformAccounts } from '../hooks/usePlatformAccounts';
import type { AccountRequestResult } from '../hooks/usePlatformAccounts';
import { logger } from '../utils/logger';

/**
 * T3 `usePlatformAccounts` against the account endpoints of the api module
 * (contract §4.2); the five calls the hook makes are replaced. No request
 * leaves the test: the module under test is the real one.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listAccountProviders: vi.fn(),
      listPlatformAccounts: vi.fn(),
      addPlatformAccount: vi.fn(),
      verifyPlatformAccount: vi.fn(),
      deletePlatformAccount: vi.fn(),
    },
  };
});

const listProviders = () => vi.mocked(api.listAccountProviders);
const listAccounts = () => vi.mocked(api.listPlatformAccounts);
const add = () => vi.mocked(api.addPlatformAccount);
const verify = () => vi.mocked(api.verifyPlatformAccount);
const remove = () => vi.mocked(api.deletePlatformAccount);

/** A platform account in the shape the API returns. */
function account(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: 'The Octocat',
    avatar_url: 'https://avatars.githubusercontent.com/u/583231',
    profile_url: 'https://github.com/octocat',
    account_type: 'user',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_verified_at: '2026-01-02T03:04:05Z',
    lists: [],
    ...overrides,
  };
}

/** A request that stays open until the test settles it. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every request that already answered apply to the hook's state. */
async function flushed(): Promise<void> {
  await act(async () => {});
}

const TOKEN = 'ghp_a_token_that_must_stay_private';

beforeEach(() => {
  // The hook reports every failed request on the logger; the assertions below read the calls.
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  // Every test sets the answers it needs: an answer left behind by an earlier test must not leak in.
  listProviders().mockReset();
  listAccounts().mockReset();
  add().mockReset();
  verify().mockReset();
  remove().mockReset();
  listProviders().mockResolvedValue({ platforms: ['github'] });
  listAccounts().mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('usePlatformAccounts: loading', () => {
  it('loads the providers and the accounts once on mount', async () => {
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());

    expect(result.current.loading).toBe(true);
    expect(result.current.accounts).toEqual([]);
    expect(result.current.providers).toEqual([]);

    await flushed();

    expect(result.current.loading).toBe(false);
    expect(result.current.loadFailure).toBeNull();
    expect(listProviders()).toHaveBeenCalledTimes(1);
    expect(listAccounts()).toHaveBeenCalledTimes(1);
    expect(result.current.providers).toEqual(['github']);
    expect(result.current.accounts).toEqual([account()]);
  });

  it('cancels the account request when the page closes', () => {
    listAccounts().mockImplementation(() => new Promise(() => {}));
    const { unmount } = renderHook(() => usePlatformAccounts());

    const signal = listAccounts().mock.calls[0][0];
    expect(signal).toBeInstanceOf(AbortSignal);
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('reports a failed load with its error and recovers on reload', async () => {
    const failure = new TypeError('Failed to fetch');
    listAccounts().mockRejectedValueOnce(failure);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    expect(result.current.loading).toBe(false);
    // The error object itself is handed over: the page maps it to its copy.
    expect(result.current.loadFailure).toEqual({ error: failure });
    await act(async () => {});

    listAccounts().mockResolvedValue([account()]);
    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.loadFailure).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(listAccounts()).toHaveBeenCalledTimes(2);
    expect(listProviders()).toHaveBeenCalledTimes(2);
    expect(result.current.accounts).toEqual([account()]);
  });

  it('drops the answer of a load that a newer load replaced', async () => {
    const slow = deferred<PlatformAccount[]>();
    const quick = deferred<PlatformAccount[]>();
    listAccounts().mockReturnValueOnce(slow.promise).mockReturnValueOnce(quick.promise);
    const { result } = renderHook(() => usePlatformAccounts());

    // A second load starts before the first one answered.
    act(() => {
      void result.current.reload();
    });
    expect(listAccounts()).toHaveBeenCalledTimes(2);
    // The first request is the one that gets cancelled.
    expect(listAccounts().mock.calls[0][0]?.aborted).toBe(true);
    expect(listAccounts().mock.calls[1][0]?.aborted).toBe(false);

    await act(async () => {
      // The newer load answers first.
      quick.resolve([account({ id: 'account-quick' })]);
    });
    expect(result.current.accounts.map((item) => item.id)).toEqual(['account-quick']);

    await act(async () => {
      slow.resolve([account({ id: 'account-slow' })]);
    });
    // The late answer of the replaced load changes nothing, and the page is not left loading.
    expect(result.current.accounts.map((item) => item.id)).toEqual(['account-quick']);
    expect(result.current.loading).toBe(false);
  });

  it('keeps showing the loading state until the current load answers', async () => {
    const first = deferred<PlatformAccount[]>();
    const second = deferred<PlatformAccount[]>();
    listAccounts().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => usePlatformAccounts());

    act(() => {
      void result.current.reload();
    });
    await act(async () => {
      first.resolve([]);
    });
    // The abandoned load must not end the loading state of the running one.
    expect(result.current.loading).toBe(true);

    await act(async () => {
      second.resolve([account()]);
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.accounts).toEqual([account()]);
  });

  it('leaves out the entries of an answer that are not accounts or platforms', async () => {
    listProviders().mockResolvedValue({ platforms: ['github', 7, null, 'gitlab'] } as never);
    listAccounts().mockResolvedValue([account(), { id: 'account-2' }, null, 'octocat'] as never);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    expect(result.current.providers).toEqual(['github', 'gitlab']);
    expect(result.current.accounts).toEqual([account()]);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith('accounts: ignored entries of the account list that are not accounts');
    expect(result.current.loadFailure).toBeNull();
  });

  it('reads an answer that is no list as an empty list', async () => {
    listProviders().mockResolvedValue({} as never);
    listAccounts().mockResolvedValue({ error: 'unexpected' } as never);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    expect(result.current.providers).toEqual([]);
    expect(result.current.accounts).toEqual([]);
    expect(result.current.loading).toBe(false);
    expect(vi.mocked(logger.warn)).toHaveBeenCalledWith('accounts: the account list answer is not a list');
  });

  it('keeps its request functions when the page renders again', async () => {
    const { result, rerender } = renderHook(() => usePlatformAccounts());
    const first = result.current;

    rerender();

    expect(result.current.addAccount).toBe(first.addAccount);
    expect(result.current.verifyAccount).toBe(first.verifyAccount);
    expect(result.current.removeAccount).toBe(first.removeAccount);
    expect(listAccounts()).toHaveBeenCalledTimes(1);
    // Let the load of the mount settle inside the test.
    await flushed();
  });
});

describe('usePlatformAccounts: adding an account', () => {
  it('adds the account the server answered and reports that the request is running', async () => {
    const pending = deferred<PlatformAccount>();
    add().mockReturnValue(pending.promise);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    await act(async () => {
      outcome = result.current.addAccount('github', TOKEN);
    });
    expect(add()).toHaveBeenCalledTimes(1);
    expect(add()).toHaveBeenCalledWith('github', TOKEN);
    // The token is the request body's business only: it is not kept in the hook's state.
    expect(JSON.stringify({
      adding: result.current.adding,
      accounts: result.current.accounts,
      loadFailure: result.current.loadFailure,
    })).not.toContain(TOKEN);
    expect(result.current.adding).toBe(true);

    await act(async () => {
      pending.resolve(account());
    });
    expect(await outcome).toEqual({ ok: true, value: account() });
    expect(result.current.adding).toBe(false);
    expect(result.current.accounts).toEqual([account()]);
  });

  it('sends the token only once while an add is running', async () => {
    const pending = deferred<PlatformAccount>();
    add().mockReturnValue(pending.promise);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let first: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    let second: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    act(() => {
      first = result.current.addAccount('github', TOKEN);
      second = result.current.addAccount('github', TOKEN);
    });
    // The repeated call joins the running request instead of starting another one.
    expect(add()).toHaveBeenCalledTimes(1);
    expect(result.current.adding).toBe(true);

    await act(async () => {
      pending.resolve(account());
    });
    expect(await first).toEqual({ ok: true, value: account() });
    expect(await second).toEqual(await first);
    expect(result.current.accounts).toEqual([account()]);

    // Once it has finished, the next add is a request of its own.
    add().mockResolvedValue(account({ id: 'account-2', login: 'hubot' }));
    await act(async () => {
      await result.current.addAccount('github', 'another-token');
    });
    expect(add()).toHaveBeenCalledTimes(2);
    expect(result.current.accounts.map((item) => item.id)).toEqual(['account-1', 'account-2']);
  });

  it('replaces an account that is already in the list instead of listing it twice', async () => {
    add().mockResolvedValue(account({ display_name: 'Renamed', updated_at: '2026-02-02T00:00:00Z' }));
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    await act(async () => {
      await result.current.addAccount('github', TOKEN);
    });

    expect(result.current.accounts).toHaveLength(1);
    expect(result.current.accounts[0].display_name).toBe('Renamed');
  });

  it('reports a rejected add with its error and leaves the list as it was', async () => {
    const rejected = new ApiRequestError('The platform rejected the access token', 'auth', 401, 'account_invalid_token');
    add().mockRejectedValue(rejected);
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: AccountRequestResult<PlatformAccount> | undefined;
    await act(async () => {
      outcome = await result.current.addAccount('github', TOKEN);
    });

    expect(outcome).toEqual({ ok: false, error: rejected });
    expect(result.current.adding).toBe(false);
    expect(result.current.accounts).toEqual([account()]);
    // The failure reaches the logger without the token.
    const logged = JSON.stringify(vi.mocked(logger.warn).mock.calls);
    expect(logged).toContain('accounts: failed to add an account');
    expect(logged).not.toContain(TOKEN);
  });

  it('answers an add whose answer is not an account as a failure', async () => {
    add().mockResolvedValue({ status: 'ok' } as never);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: AccountRequestResult<PlatformAccount> | undefined;
    await act(async () => {
      outcome = await result.current.addAccount('github', TOKEN);
    });

    expect(outcome?.ok).toBe(false);
    expect(result.current.accounts).toEqual([]);
    expect(result.current.adding).toBe(false);
  });
});

describe('usePlatformAccounts: verifying an account', () => {
  it('replaces the account with what the verification answered', async () => {
    const pending = deferred<PlatformAccount>();
    verify().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([account({ last_verified_at: null })]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    await act(async () => {
      outcome = result.current.verifyAccount('account-1');
    });
    expect(verify()).toHaveBeenCalledTimes(1);
    expect(verify()).toHaveBeenCalledWith('account-1');
    expect([...result.current.verifyingIds]).toEqual(['account-1']);
    expect(result.current.accounts[0].last_verified_at).toBeNull();

    await act(async () => {
      pending.resolve(account());
    });

    expect(await outcome).toEqual({ ok: true, value: account() });
    expect(result.current.verifyingIds.size).toBe(0);
    expect(result.current.accounts).toEqual([account()]);
  });

  it('keeps the account and ends the busy state when the verification fails', async () => {
    const failure = new ApiRequestError('API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)', 'rate_limit', 429);
    verify().mockRejectedValue(failure);
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: AccountRequestResult<PlatformAccount> | undefined;
    await act(async () => {
      outcome = await result.current.verifyAccount('account-1');
    });

    expect(outcome).toEqual({ ok: false, error: failure });
    expect(result.current.verifyingIds.size).toBe(0);
    expect(result.current.accounts).toEqual([account()]);
    // The log entry names the account the request was about.
    expect(logger.warn).toHaveBeenCalledWith('accounts: failed to verify an account', { accountId: 'account-1', error: failure });
  });

  it('does not list an account again when its late answer follows its removal', async () => {
    const pending = deferred<PlatformAccount>();
    verify().mockReturnValue(pending.promise);
    remove().mockResolvedValue({ status: 'ok' });
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    // The verification is still running when the removal is requested and finishes first.
    let outcome: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    act(() => {
      outcome = result.current.verifyAccount('account-1');
    });
    await act(async () => {
      await result.current.removeAccount('account-1');
    });
    expect(result.current.accounts).toEqual([]);

    await act(async () => {
      pending.resolve(account());
    });

    // The request itself did succeed, but the account it verified is gone and stays gone.
    expect(await outcome).toEqual({ ok: true, value: account() });
    expect(result.current.accounts).toEqual([]);
  });

  it('verifies an account only once while its verification is running', async () => {
    const pending = deferred<PlatformAccount>();
    verify().mockReturnValue(pending.promise);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let other: Promise<AccountRequestResult<PlatformAccount>> | undefined;
    act(() => {
      void result.current.verifyAccount('account-1');
      other = result.current.verifyAccount('account-1');
      void result.current.verifyAccount('account-2');
    });

    expect(verify()).toHaveBeenCalledTimes(2);
    expect([...result.current.verifyingIds].sort()).toEqual(['account-1', 'account-2']);

    await act(async () => {
      pending.resolve(account());
    });
    await other;
    expect(result.current.verifyingIds.size).toBe(0);
  });
});

describe('usePlatformAccounts: removing an account', () => {
  it('removes the account from the server and from the list', async () => {
    const pending = deferred<{ status: string }>();
    remove().mockReturnValue(pending.promise);
    listAccounts().mockResolvedValue([account(), account({ id: 'account-2', login: 'hubot' })]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: Promise<AccountRequestResult<string>> | undefined;
    await act(async () => {
      outcome = result.current.removeAccount('account-1');
    });
    expect(remove()).toHaveBeenCalledTimes(1);
    expect(remove()).toHaveBeenCalledWith('account-1');
    expect([...result.current.removingIds]).toEqual(['account-1']);
    // The row stays until the server confirmed.
    expect(result.current.accounts).toHaveLength(2);

    await act(async () => {
      pending.resolve({ status: 'ok' });
    });

    expect(await outcome).toEqual({ ok: true, value: 'account-1' });
    expect(result.current.removingIds.size).toBe(0);
    expect(result.current.accounts.map((item) => item.id)).toEqual(['account-2']);
  });

  it('keeps the account and ends the busy state when the removal fails', async () => {
    const failure = new ApiRequestError('Account not found', 'not_found', 404);
    remove().mockRejectedValue(failure);
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    let outcome: AccountRequestResult<string> | undefined;
    await act(async () => {
      outcome = await result.current.removeAccount('account-1');
    });

    expect(outcome).toEqual({ ok: false, error: failure });
    expect(result.current.removingIds.size).toBe(0);
    expect(result.current.accounts).toEqual([account()]);
    expect(logger.warn).toHaveBeenCalledWith('accounts: failed to remove an account', { accountId: 'account-1', error: failure });
  });

  it('does not list an account again when a load read before its removal answers after it', async () => {
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();

    // A reload reads the list, and the removal ends before that answer arrives.
    const pending = deferred<PlatformAccount[]>();
    listAccounts().mockReturnValue(pending.promise);
    act(() => {
      void result.current.reload();
    });
    await act(async () => {
      await result.current.removeAccount('account-1');
    });
    expect(listAccounts()).toHaveBeenCalledTimes(2);
    await act(async () => {
      pending.resolve([account()]);
    });

    expect(result.current.loading).toBe(false);
    expect(result.current.accounts).toEqual([]);
  });

  it('lists an account again when a load that started after its removal reports it', async () => {
    // Whatever the server lists once the removal is over is the truth, even an id seen before.
    listAccounts().mockResolvedValue([account()]);
    const { result } = renderHook(() => usePlatformAccounts());
    await flushed();
    await act(async () => {
      await result.current.removeAccount('account-1');
    });
    listAccounts().mockResolvedValue([account()]);
    await act(async () => {
      await result.current.reload();
    });

    expect(result.current.accounts).toEqual([account()]);
  });
});

describe('usePlatformAccounts: after the page closed', () => {
  it('settles a request that finishes after unmounting without touching the state', async () => {
    add().mockResolvedValue(account());
    const { result, unmount } = renderHook(() => usePlatformAccounts());
    await flushed();
    const addAccount = result.current.addAccount;

    unmount();

    let outcome: AccountRequestResult<PlatformAccount> | undefined;
    await act(async () => {
      outcome = await addAccount('github', TOKEN);
    });

    expect(outcome).toEqual({ ok: true, value: account() });
  });
});
