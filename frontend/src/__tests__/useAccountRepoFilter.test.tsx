import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import type { ReactNode } from 'react';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRequestError, api } from '../api';
import type {
  AccountListKind,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoPage,
} from '../domain';
import { ACCOUNT_FILTER_PARAMS, useAccountRepoFilter } from '../hooks/useAccountRepoFilter';
import type { UseAccountRepoFilterOptions } from '../hooks/useAccountRepoFilter';
import { getTranslator, translations } from '../i18n';
import { logger } from '../utils/logger';

/**
 * T5 `useAccountRepoFilter` against the account endpoints of the api module
 * (contract §4.2 and §8): the three calls the hook makes are replaced, and
 * the hook runs under a real router, so what it writes into the URL is read
 * back the way the page reads it. No request leaves the test.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      listPlatformAccounts: vi.fn(),
      listPlatformAccountRepos: vi.fn(),
      syncPlatformAccountList: vi.fn(),
    },
  };
});

const listAccounts = () => vi.mocked(api.listPlatformAccounts);
const listRepos = () => vi.mocked(api.listPlatformAccountRepos);
const syncList = () => vi.mocked(api.syncPlatformAccountList);

/** A platform account in the shape the API returns. */
function account(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: 'The Octocat',
    avatar_url: null,
    profile_url: 'https://github.com/octocat',
    account_type: 'user',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_verified_at: null,
    lists: [],
    ...overrides,
  };
}

function listStatus(listKind: AccountListKind, syncedAt = '2026-02-03T04:05:06Z'): PlatformAccountListStatus {
  return { list_kind: listKind, synced_at: syncedAt, item_count: 2, truncated: false };
}

/** One repository of a list. `repoId` is null for a listed repository the library does not hold. */
function entry(repoId: string | null, remoteId: number): PlatformAccountRepo {
  return {
    remote_id: remoteId,
    owner: 'octocat',
    repo: `repo-${remoteId}`,
    full_name: `octocat/repo-${remoteId}`,
    html_url: `https://github.com/octocat/repo-${remoteId}`,
    description: null,
    is_private: false,
    is_archived: false,
    is_fork: false,
    default_branch: 'main',
    listed_at: null,
    repo_id: repoId,
    in_dock: null,
    state: 'in_library',
  };
}

function page(items: PlatformAccountRepo[], total = items.length, extra: Partial<PlatformAccountRepoPage> = {}): PlatformAccountRepoPage {
  return { items, total, offset: 0, limit: 500, counts: null, synced_at: null, truncated: false, ...extra };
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

/** What a read of one page of a list is called with, apart from the request's signal. */
function pageCall(accountId: string, listKind: AccountListKind, offset: number) {
  return [accountId, listKind, { offset, limit: 500 }, expect.any(AbortSignal)];
}

/** Reads the source of a file next to this test's folder. */
function sourceOf(...segments: string[]): string {
  const here = dirname(fileURLToPath(import.meta.url));
  return readFileSync(join(here, ...segments), 'utf-8');
}

interface Probed {
  filter: ReturnType<typeof useAccountRepoFilter>;
  /** The query string of the page. */
  search: string;
  /** The path of the page, to see where Back leads. */
  pathname: string;
  /** How the router arrived at the current entry. */
  navigation: ReturnType<typeof useNavigationType>;
}

let navigate: ReturnType<typeof useNavigate> | null = null;

/** The hook on a page of a real router, next to what that router says about the page. */
function useProbed(options: UseAccountRepoFilterOptions): Probed {
  const filter = useAccountRepoFilter(options);
  const location = useLocation();
  navigate = useNavigate();
  return { filter, search: location.search, pathname: location.pathname, navigation: useNavigationType() };
}

/**
 * Renders the hook on `/repositories` with the given query string, one entry
 * after another page, so that Back has somewhere to go.
 */
function renderFilter(query = '') {
  const onToast = vi.fn();
  const view = renderHook((props: UseAccountRepoFilterOptions) => useProbed(props), {
    initialProps: { t: getTranslator('en'), onToast },
    wrapper: ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/start', `/repositories${query}`]} initialIndex={1}>
        {children}
      </MemoryRouter>
    ),
  });
  return { ...view, onToast };
}

beforeEach(() => {
  // The hook reports failed requests on the logger; the assertions below read the calls.
  vi.spyOn(logger, 'warn').mockImplementation(() => {});
  // Every test sets the answers it needs: one left behind by an earlier test must not leak in.
  listAccounts().mockReset();
  listRepos().mockReset();
  syncList().mockReset();
  listAccounts().mockResolvedValue([account()]);
  listRepos().mockResolvedValue(page([]));
  syncList().mockResolvedValue(listStatus('starred'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('useAccountRepoFilter: the filter in the URL (T5-A3)', () => {
  it('has no filter on a page whose URL names no account, and reads no list', async () => {
    const { result } = renderFilter('?filter=failed&search=hello');

    expect(result.current.filter.selection).toBeNull();
    await flushed();
    expect(result.current.filter.selection).toBeNull();
    expect(result.current.filter.repoIds).toBeNull();
    expect(result.current.filter.repoIdsStatus).toBe('idle');
    expect(listRepos()).not.toHaveBeenCalled();
    expect(syncList()).not.toHaveBeenCalled();
  });

  it('reads the account and its list from the URL, and takes the starred list when the URL names none', async () => {
    const { result } = renderFilter(`?${ACCOUNT_FILTER_PARAMS.account}=account-1`);
    expect(result.current.filter.selection).toEqual({ accountId: 'account-1', listKind: 'starred' });

    await act(async () => {
      navigate?.(`/repositories?${ACCOUNT_FILTER_PARAMS.account}=account-1&${ACCOUNT_FILTER_PARAMS.list}=watched`);
    });
    expect(result.current.filter.selection).toEqual({ accountId: 'account-1', listKind: 'watched' });

    // A value that is no list kind is no reason to filter by an unknown list.
    await act(async () => {
      navigate?.(`/repositories?${ACCOUNT_FILTER_PARAMS.account}=account-1&${ACCOUNT_FILTER_PARAMS.list}=bogus`);
    });
    expect(result.current.filter.selection).toEqual({ accountId: 'account-1', listKind: 'starred' });
  });

  it('writes a selection into the URL next to the other parameters of the page, replacing its entry', async () => {
    const { result } = renderFilter('?filter=failed&search=hello');
    await flushed();

    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'watched' });
    });

    expect(result.current.search).toBe('?filter=failed&search=hello&account=account-1&accountList=watched');
    expect(result.current.filter.selection).toEqual({ accountId: 'account-1', listKind: 'watched' });
    expect(result.current.navigation).toBe('REPLACE');
  });

  it('changes only the list in the URL when another list of the account is chosen', async () => {
    const { result } = renderFilter('?account=account-1&accountList=starred&filter=synced');
    await flushed();

    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'watched' });
    });

    expect(result.current.search).toBe('?account=account-1&accountList=watched&filter=synced');
    expect(result.current.navigation).toBe('REPLACE');
  });

  it('takes both parameters out of the URL when the filter is cleared', async () => {
    const { result } = renderFilter('?account=account-1&accountList=watched&filter=failed');
    await flushed();

    await act(async () => {
      result.current.filter.setSelection(null);
    });

    expect(result.current.search).toBe('?filter=failed');
    expect(result.current.filter.selection).toBeNull();
    expect(result.current.navigation).toBe('REPLACE');
  });

  it('treats a selection without an account as clearing the filter', async () => {
    const { result } = renderFilter('?account=account-1');
    await flushed();

    await act(async () => {
      result.current.filter.setSelection({ accountId: '', listKind: 'starred' });
    });

    expect(result.current.search).toBe('');
  });

  it('lets Back leave the page instead of stepping through every choice', async () => {
    const { result } = renderFilter('');
    await flushed();

    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'starred' });
    });
    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'watched' });
    });
    expect(result.current.pathname).toBe('/repositories');

    await act(async () => {
      navigate?.(-1);
    });

    // Both choices replaced the entry of the page, so one step back is the page before it.
    expect(result.current.pathname).toBe('/start');
  });

  it('uses parameter names that no other page of the application reads', () => {
    const readElsewhere = new Set<string>();
    for (const file of ['RepositoryView.tsx', 'RepoToolbar.tsx', 'DockListView.tsx', 'TaskHistoryView.tsx']) {
      const source = sourceOf('..', 'components', file);
      for (const match of source.matchAll(/searchParams\.get\('([^']+)'\)/g)) readElsewhere.add(match[1]);
    }
    expect([...readElsewhere]).toEqual(expect.arrayContaining(['filter', 'search', 'open', 'group', 'task_id']));
    for (const name of Object.values(ACCOUNT_FILTER_PARAMS)) {
      expect(readElsewhere.has(name), name).toBe(false);
    }
  });
});

describe('useAccountRepoFilter: the accounts (T5-A1)', () => {
  it('reads the accounts once on mount, and aborts the request when the page closes', () => {
    listAccounts().mockReturnValue(new Promise(() => {}));
    const { result, unmount } = renderFilter();

    expect(result.current.filter.accountsLoading).toBe(true);
    expect(listAccounts()).toHaveBeenCalledTimes(1);
    const signal = listAccounts().mock.calls[0][0];
    expect(signal?.aborted).toBe(false);

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('lists the accounts the server answered', async () => {
    listAccounts().mockResolvedValue([account(), account({ id: 'account-2', login: 'hubot' })]);
    const { result } = renderFilter();
    await flushed();

    expect(result.current.filter.accountsLoading).toBe(false);
    expect(result.current.filter.accountsLoadFailure).toBeNull();
    expect(result.current.filter.accounts.map((item) => item.id)).toEqual(['account-1', 'account-2']);
  });

  it('leaves out the entries of an answer that are not accounts', async () => {
    listAccounts().mockResolvedValue([account(), { id: 'x' }, null, 'account-2'] as unknown as PlatformAccount[]);
    const { result } = renderFilter();
    await flushed();

    expect(result.current.filter.accounts).toEqual([account()]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('reads an answer that is no list as no account, and not as a failure', async () => {
    listAccounts().mockResolvedValue({} as unknown as PlatformAccount[]);
    const { result } = renderFilter();
    await flushed();

    expect(result.current.filter.accounts).toEqual([]);
    expect(result.current.filter.accountsLoadFailure).toBeNull();
  });

  it('keeps the accounts it has when a reload fails, reports the error, and recovers on the next reload', async () => {
    const { result } = renderFilter();
    await flushed();
    const failure = new TypeError('Failed to fetch');
    listAccounts().mockRejectedValueOnce(failure);

    await act(async () => {
      await result.current.filter.reloadAccounts();
    });

    expect(result.current.filter.accounts).toEqual([account()]);
    expect(result.current.filter.accountsLoadFailure).toEqual({ error: failure });
    expect(result.current.filter.accountsLoading).toBe(false);

    listAccounts().mockResolvedValue([account(), account({ id: 'account-2', login: 'hubot' })]);
    await act(async () => {
      await result.current.filter.reloadAccounts();
    });

    expect(result.current.filter.accountsLoadFailure).toBeNull();
    expect(result.current.filter.accounts.map((item) => item.id)).toEqual(['account-1', 'account-2']);
  });

  it('does not report a failed request that a newer one has replaced', async () => {
    const pending = deferred<PlatformAccount[]>();
    const { result } = renderFilter();
    await flushed();
    listAccounts().mockReturnValueOnce(pending.promise);

    await act(async () => {
      void result.current.filter.reloadAccounts();
    });
    // A newer reload replaces the pending one before it settles.
    await act(async () => {
      await result.current.filter.reloadAccounts();
    });
    await act(async () => {
      pending.reject(new TypeError('Failed to fetch'));
    });

    // The request was abandoned when the newer one started; its failure is not the page's.
    expect(result.current.filter.accountsLoadFailure).toBeNull();
    expect(result.current.filter.accountsLoading).toBe(false);
  });
});

describe('useAccountRepoFilter: the repositories of the selected list (T5-A2, T5-A7)', () => {
  it('reads the list page by page and keeps the ids of the repositories on it that the library holds', async () => {
    listRepos()
      .mockResolvedValueOnce(page([entry('repo-1', 1), entry(null, 2)], 5))
      .mockResolvedValueOnce(page([entry('repo-3', 3), entry('repo-4', 4)], 5))
      .mockResolvedValueOnce(page([entry('repo-5', 5)], 5));
    const { result } = renderFilter('?account=account-1&accountList=watched');
    await flushed();

    expect(result.current.filter.repoIds).toEqual(new Set(['repo-1', 'repo-3', 'repo-4', 'repo-5']));
    expect(result.current.filter.repoIdsStatus).toBe('ready');
    expect(result.current.filter.repoIdsFailure).toBeNull();
    // The offset moves by what the page listed, not by what could be kept:
    // the entry without an id counts for the offset all the same.
    expect(listRepos().mock.calls).toEqual([
      pageCall('account-1', 'watched', 0),
      pageCall('account-1', 'watched', 2),
      pageCall('account-1', 'watched', 4),
    ]);
    // Reading the list never asks the platform for it.
    expect(syncList()).not.toHaveBeenCalled();
  });

  it('ends the list at a page that lists nothing, whatever the total says', async () => {
    listRepos()
      .mockResolvedValueOnce(page([entry('repo-1', 1)], 100))
      .mockResolvedValueOnce(page([], 100));
    const { result } = renderFilter('?account=account-1');
    await flushed();

    expect(listRepos()).toHaveBeenCalledTimes(2);
    expect(result.current.filter.repoIds).toEqual(new Set(['repo-1']));
    expect(result.current.filter.repoIdsStatus).toBe('ready');
  });

  it('reports a list that is longer than the part of it the server keeps', async () => {
    listRepos().mockResolvedValue(page([entry('repo-1', 1)], 1, { truncated: true }));
    const { result } = renderFilter('?account=account-1');
    await flushed();

    expect(result.current.filter.listTruncated).toBe(true);
  });

  it('has unknown ids while the first read runs and after it failed', async () => {
    const pending = deferred<PlatformAccountRepoPage>();
    listRepos().mockReturnValueOnce(pending.promise);
    const { result } = renderFilter('?account=account-1');

    expect(result.current.filter.repoIds).toBeNull();
    expect(result.current.filter.repoIdsStatus).toBe('loading');

    const failure = new TypeError('Failed to fetch');
    await act(async () => {
      pending.reject(failure);
    });

    expect(result.current.filter.repoIds).toBeNull();
    expect(result.current.filter.repoIdsStatus).toBe('failed');
    expect(result.current.filter.repoIdsFailure).toEqual({ error: failure });
  });

  it('fails a read whose answer is not a page', async () => {
    listRepos().mockResolvedValue(null as unknown as PlatformAccountRepoPage);
    const { result } = renderFilter('?account=account-1');
    await flushed();

    expect(result.current.filter.repoIds).toBeNull();
    expect(result.current.filter.repoIdsStatus).toBe('failed');
  });

  it('keeps the result of the last read when a later read fails, and lets a retry read again', async () => {
    listRepos().mockResolvedValueOnce(page([entry('repo-1', 1), entry('repo-2', 2)]));
    const { result } = renderFilter('?account=account-1');
    await flushed();
    const lastResult = result.current.filter.repoIds;
    const failure = new ApiRequestError('boom', 'server', 500);
    listRepos().mockRejectedValueOnce(failure);

    act(() => {
      result.current.filter.retryRepoIds();
    });
    await flushed();

    // The page keeps what the last successful read returned.
    expect(result.current.filter.repoIds).toBe(lastResult);
    expect(result.current.filter.repoIdsStatus).toBe('failed');
    expect(result.current.filter.repoIdsFailure).toEqual({ error: failure });

    listRepos().mockResolvedValueOnce(page([entry('repo-9', 9)]));
    act(() => {
      result.current.filter.retryRepoIds();
    });
    await flushed();

    expect(result.current.filter.repoIds).toEqual(new Set(['repo-9']));
    expect(result.current.filter.repoIdsStatus).toBe('ready');
    expect(result.current.filter.repoIdsFailure).toBeNull();
    expect(listRepos()).toHaveBeenCalledTimes(3);
  });

  it('drops the answer of a read that belongs to a selection the page has left', async () => {
    const pending = deferred<PlatformAccountRepoPage>();
    listRepos()
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(page([entry('repo-7', 7)]));
    const { result } = renderFilter('?account=account-1&accountList=starred');

    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'watched' });
    });
    await flushed();
    expect(result.current.filter.repoIds).toEqual(new Set(['repo-7']));

    await act(async () => {
      pending.resolve(page([entry('repo-1', 1)]));
    });

    expect(result.current.filter.repoIds).toEqual(new Set(['repo-7']));
    expect(result.current.filter.repoIdsStatus).toBe('ready');
  });

  it('forgets the ids of a selection that was cleared', async () => {
    listRepos().mockResolvedValue(page([entry('repo-1', 1)]));
    const { result } = renderFilter('?account=account-1');
    await flushed();
    expect(result.current.filter.repoIds).toEqual(new Set(['repo-1']));

    await act(async () => {
      result.current.filter.setSelection(null);
    });

    expect(result.current.filter.repoIds).toBeNull();
    expect(result.current.filter.repoIdsStatus).toBe('idle');
  });

  it('reads the accounts again when the list answers that the account does not exist', async () => {
    listRepos().mockRejectedValue(new ApiRequestError('account not found', 'not_found', 404));
    const { result, onToast } = renderFilter('?account=gone');
    await flushed();
    await flushed();

    expect(listAccounts()).toHaveBeenCalledTimes(2);
    // The accounts read again do not list the account: the filter is cleared and the page is told.
    expect(result.current.filter.selection).toBeNull();
    expect(result.current.search).toBe('');
    expect(onToast).toHaveBeenCalledTimes(1);
  });
});

describe('useAccountRepoFilter: an account that no longer exists (T5-A5)', () => {
  it('clears a filter whose account the server does not list and tells the page once', async () => {
    const { result, onToast } = renderFilter('?account=gone&accountList=watched&filter=failed');
    await flushed();
    await flushed();

    expect(result.current.filter.selection).toBeNull();
    expect(result.current.search).toBe('?filter=failed');
    expect(result.current.filter.repoIdsStatus).toBe('idle');
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith({
      message: translations.en.repoAccountFilterAccountRemoved,
      type: 'warning',
    });
  });

  it('keeps a filter whose account the server lists', async () => {
    const { result, onToast } = renderFilter('?account=account-1');
    await flushed();

    expect(result.current.filter.selection).toEqual({ accountId: 'account-1', listKind: 'starred' });
    expect(result.current.search).toBe('?account=account-1');
    expect(onToast).not.toHaveBeenCalled();
  });

  it('judges the account only once the accounts were read', async () => {
    const pending = deferred<PlatformAccount[]>();
    listAccounts().mockReturnValueOnce(pending.promise);
    const { result, onToast } = renderFilter('?account=gone');

    expect(result.current.filter.selection).toEqual({ accountId: 'gone', listKind: 'starred' });

    // A read that failed says nothing about the accounts.
    await act(async () => {
      pending.reject(new TypeError('Failed to fetch'));
    });
    expect(result.current.filter.selection).toEqual({ accountId: 'gone', listKind: 'starred' });
    expect(onToast).not.toHaveBeenCalled();

    listAccounts().mockResolvedValue([account()]);
    await act(async () => {
      await result.current.filter.reloadAccounts();
    });

    expect(result.current.filter.selection).toBeNull();
    expect(onToast).toHaveBeenCalledTimes(1);
  });
});

describe('useAccountRepoFilter: fetching the selected list (T5-A4)', () => {
  it('reports whether the selected list was ever fetched', async () => {
    listAccounts().mockResolvedValue([account({ lists: [listStatus('starred')] })]);
    const { result } = renderFilter('?account=account-1&accountList=watched');
    await flushed();

    // The watched list was never fetched, although the starred list of the account was.
    expect(result.current.filter.selectedAccount).toEqual(account({ lists: [listStatus('starred')] }));
    expect(result.current.filter.selectedList).toBeNull();
  });

  it('fetches the list only when asked to, then keeps what the server answered and reads the repositories again', async () => {
    listRepos().mockResolvedValue(page([entry('repo-1', 1)]));
    const { result } = renderFilter('?account=account-1&accountList=watched');
    await flushed();
    const readsBefore = listRepos().mock.calls.length;
    expect(syncList()).not.toHaveBeenCalled();

    const pending = deferred<PlatformAccountListStatus>();
    syncList().mockReturnValueOnce(pending.promise);
    let request!: Promise<void>;
    await act(async () => {
      request = result.current.filter.syncSelectedList();
    });
    expect(result.current.filter.syncing).toBe(true);
    expect(syncList()).toHaveBeenCalledWith('account-1', 'watched');

    const status = { ...listStatus('watched', '2026-05-06T07:08:09Z'), item_count: 4 };
    await act(async () => {
      pending.resolve(status);
      await request;
    });

    expect(result.current.filter.syncing).toBe(false);
    expect(result.current.filter.syncFailure).toBeNull();
    expect(result.current.filter.selectedList).toEqual(status);
    expect(result.current.filter.accounts[0].lists).toEqual([status]);
    // The fetch saved a new copy of the list: its repositories are read again.
    expect(listRepos().mock.calls.length).toBe(readsBefore + 1);
  });

  it('lets a second fetch join the one that is running', async () => {
    const pending = deferred<PlatformAccountListStatus>();
    syncList().mockReturnValueOnce(pending.promise);
    const { result } = renderFilter('?account=account-1');
    await flushed();

    let first!: Promise<void>;
    let second!: Promise<void>;
    await act(async () => {
      first = result.current.filter.syncSelectedList();
    });
    await act(async () => {
      second = result.current.filter.syncSelectedList();
    });
    expect(syncList()).toHaveBeenCalledTimes(1);
    expect(result.current.filter.syncing).toBe(true);

    await act(async () => {
      pending.resolve(listStatus('starred'));
      await Promise.all([first, second]);
    });

    expect(result.current.filter.syncing).toBe(false);
    expect(result.current.filter.accounts[0].lists).toEqual([listStatus('starred')]);
  });

  it('reports a failed fetch with the error itself, for the page to name its cause', async () => {
    const { result } = renderFilter('?account=account-1');
    await flushed();
    const failure = new ApiRequestError(
      'API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)',
      'rate_limit',
      429,
      'account_rate_limited',
    );
    syncList().mockRejectedValueOnce(failure);

    await act(async () => {
      await result.current.filter.syncSelectedList();
    });

    expect(result.current.filter.syncing).toBe(false);
    expect(result.current.filter.syncFailure).toEqual({ error: failure });
    // Nothing was saved on the server: the account keeps what it had.
    expect(result.current.filter.accounts[0].lists).toEqual([]);
  });

  it('leaves the answer of a fetch to the selection it was started for', async () => {
    const pending = deferred<PlatformAccountListStatus>();
    syncList().mockReturnValueOnce(pending.promise);
    listRepos().mockResolvedValue(page([entry('repo-1', 1)]));
    const { result } = renderFilter('?account=account-1&accountList=starred');
    await flushed();

    let request!: Promise<void>;
    await act(async () => {
      request = result.current.filter.syncSelectedList();
    });
    await act(async () => {
      result.current.filter.setSelection({ accountId: 'account-1', listKind: 'watched' });
    });
    await flushed();
    const readsOfTheNewSelection = listRepos().mock.calls.length;

    await act(async () => {
      pending.resolve(listStatus('starred'));
      await request;
    });

    // The other list is neither shown as fetching nor read again, and the failure of one list is never shown for another.
    expect(result.current.filter.syncing).toBe(false);
    expect(result.current.filter.syncFailure).toBeNull();
    expect(result.current.filter.selectedList).toBeNull();
    expect(listRepos().mock.calls.length).toBe(readsOfTheNewSelection);
  });

  it('reads the accounts again when the fetch answers that the account does not exist', async () => {
    const { result, onToast } = renderFilter('?account=account-1');
    await flushed();
    syncList().mockRejectedValueOnce(new ApiRequestError('account not found', 'not_found', 404));
    // The account is gone by the time the accounts are read again.
    listAccounts().mockResolvedValue([]);

    await act(async () => {
      await result.current.filter.syncSelectedList();
    });
    await flushed();

    expect(listAccounts()).toHaveBeenCalledTimes(2);
    expect(result.current.filter.selection).toBeNull();
    expect(onToast).toHaveBeenCalledTimes(1);
  });
});

describe('useAccountRepoFilter: what it is made of', () => {
  const hookSource = sourceOf('..', 'hooks', 'useAccountRepoFilter.ts');

  it('logs through the logger instead of the browser console', () => {
    // Assembled at runtime so that this file does not contain the call it forbids.
    const browserConsoleCall = new RegExp(`\\bconsole\\s*\\.`);
    expect(hookSource).not.toMatch(browserConsoleCall);
  });

  it('takes its one message from the translator, with a key that exists', () => {
    const keys = [...hookSource.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]);
    expect(keys).toEqual(['repoAccountFilterAccountRemoved']);
    expect(Object.prototype.hasOwnProperty.call(translations.en, keys[0])).toBe(true);
  });

  it('matches repositories by the id the server reported and never by a name', () => {
    expect(hookSource).not.toMatch(/full_name|html_url|toLowerCase/);
  });

  it('never touches browser storage', () => {
    expect(hookSource).not.toMatch(/localStorage|sessionStorage/);
  });
});
