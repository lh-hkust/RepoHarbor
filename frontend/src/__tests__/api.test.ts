import { describe, it, expect, expectTypeOf, vi, afterEach, beforeEach } from 'vitest';
import { createMockApi } from '../__mocks__/api';
import type {
  AccountListKind,
  AccountRepoCounts,
  AccountRepoState,
  AccountType,
  OAuthDeviceFallback,
  OAuthDeviceStart,
  OAuthLoginStatus,
  OAuthMethod,
  OAuthPollAnswer,
  OAuthStartAnswer,
  OAuthWebStart,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoPage,
  PlatformAccountRepoQuery,
} from '../domain';

/** The real client, for typing the call fixtures below. */
type Api = typeof import('../api').api;

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('req() core function (via api methods)', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });

  it('returns parsed JSON data on successful response', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ default_proxy: 'http://proxy', cache_ttl_days: 7 }),
    } as unknown as Response);

    const { api } = await import('../api');
    const result = await api.getSettings();
    expect(result).toEqual({ default_proxy: 'http://proxy', cache_ttl_days: 7 });
  });

  it('throws on HTTP error response with error message', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      statusText: 'Internal Server Error',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: () => Promise.resolve({ error: 'Database locked' }),
    } as unknown as Response);

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow('Database locked');
  });

  it('falls back to statusText when error JSON has no error field', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      statusText: 'Not Found',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow('Not Found');
  });

  it('falls back to statusText when json() rejects', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: false,
      statusText: 'Bad Gateway',
      headers: new Headers({ 'content-type': 'application/json' }),
      json: () => Promise.reject(new Error('parse error')),
    } as unknown as Response);

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow('Bad Gateway');
  });

  it('throws on network error (fetch rejects)', async () => {
    vi.mocked(fetch).mockRejectedValue(new Error('Failed to fetch'));

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow('Failed to fetch');
  });

  it('constructs correct URL with /api prefix', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const { api } = await import('../api');
    await api.getSettings();
    expect(fetch).toHaveBeenCalledWith(
      '/api/settings',
      expect.objectContaining({ headers: expect.objectContaining({ 'Content-Type': 'application/json' }) }),
    );
  });

  it('sends body as JSON for POST method', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ id: 'dock-1' }),
    } as unknown as Response);

    const { api } = await import('../api');
    await api.createDock('MyDock', '/path/to/dock');
    expect(fetch).toHaveBeenCalledWith(
      '/api/docks',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ name: 'MyDock', root_path: '/path/to/dock', naming_strategy: undefined, default_proxy: null, default_sync_frequency: null }),
      }),
    );
  });

  it('sends body as JSON for PUT method', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const { api } = await import('../api');
    await api.updateSettings({ theme: 'dark' });
    expect(fetch).toHaveBeenCalledWith(
      '/api/settings',
      expect.objectContaining({
        method: 'PUT',
        body: JSON.stringify({ theme: 'dark' }),
      }),
    );
  });

  it('always sets Content-Type header to application/json', async () => {
    vi.mocked(fetch).mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    } as unknown as Response);

    const { api } = await import('../api');
    await api.getSettings();
    const callArgs = vi.mocked(fetch).mock.calls[0];
    expect((callArgs[1]!.headers as Record<string, string>)['Content-Type']).toBe('application/json');
  });
});

describe('getStorageTopRepos with_growth query parameter', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: () => Promise.resolve([]),
      } as unknown as Response),
    );
  });

  // Returns the single request URL, failing if no request or more than one was made.
  const requestUrl = (): string => {
    expect(fetch).toHaveBeenCalledTimes(1);
    return String(vi.mocked(fetch).mock.calls[0][0]);
  };

  it('appends with_growth=true when withGrowth is true', async () => {
    const { api } = await import('../api');
    await api.getStorageTopRepos(1000, undefined, true);
    expect(requestUrl()).toBe('/api/stats/storage-top-repos?limit=1000&with_growth=true');
  });

  it('places with_growth after limit and dock_id', async () => {
    const { api } = await import('../api');
    await api.getStorageTopRepos(1000, 'dock-1', true);
    expect(requestUrl()).toBe(
      '/api/stats/storage-top-repos?limit=1000&dock_id=dock-1&with_growth=true',
    );
  });

  it('omits with_growth when withGrowth is not set', async () => {
    const { api } = await import('../api');
    await api.getStorageTopRepos(1000, 'dock-1');
    const url = requestUrl();
    expect(url).toBe('/api/stats/storage-top-repos?limit=1000&dock_id=dock-1');
    expect(url).not.toContain('with_growth');
  });

  it('omits with_growth when withGrowth is false', async () => {
    const { api } = await import('../api');
    await api.getStorageTopRepos(1000, 'dock-1', false);
    expect(requestUrl()).not.toContain('with_growth');
  });
});

// ---------------------------------------------------------------------------
// Platform accounts (T0 contract): types, endpoints, mocks
// ---------------------------------------------------------------------------

/** Stubs `fetch` with a successful response whose JSON body is an empty object. */
function stubJsonResponse(): void {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({}),
    } as unknown as Response),
  );
}

/**
 * The one request made so far, as its URL and fetch init. Fails when no
 * request was made, or when several were.
 */
function singleRequest(): { url: string; init: RequestInit } {
  expect(fetch).toHaveBeenCalledTimes(1);
  const [url, init] = vi.mocked(fetch).mock.calls[0];
  return { url: String(url), init: init ?? {} };
}

describe('platform account types (contract §4.1)', () => {
  it('shapes the account and its list status exactly as contracted', () => {
    expectTypeOf<AccountListKind>().toEqualTypeOf<'starred' | 'watched'>();
    expectTypeOf<PlatformAccountListStatus>().toEqualTypeOf<{
      list_kind: AccountListKind;
      synced_at: string;
      item_count: number;
      truncated: boolean;
    }>();
    expectTypeOf<PlatformAccount>().toEqualTypeOf<{
      id: string;
      platform: string;
      login: string;
      display_name: string | null;
      avatar_url: string | null;
      profile_url: string | null;
      account_type: AccountType;
      created_at: string;
      updated_at: string;
      last_verified_at: string | null;
      lists: PlatformAccountListStatus[];
    }>();
  });

  it('shapes the repository states, counts and rows exactly as contracted', () => {
    expectTypeOf<AccountRepoState>().toEqualTypeOf<'new' | 'in_dock' | 'in_other_dock' | 'not_in_dock' | 'in_library'>();
    expectTypeOf<AccountRepoCounts>().toEqualTypeOf<{
      new: number;
      in_dock: number;
      in_other_dock: number;
      not_in_dock: number;
    }>();
    expectTypeOf<PlatformAccountRepo>().toEqualTypeOf<{
      remote_id: number;
      owner: string;
      repo: string;
      full_name: string;
      html_url: string;
      description: string | null;
      is_private: boolean;
      is_archived: boolean;
      is_fork: boolean;
      default_branch: string | null;
      listed_at: string | null;
      repo_id: string | null;
      in_dock: boolean | null;
      state: AccountRepoState;
    }>();
  });

  it('shapes the repository page and its query exactly as contracted', () => {
    expectTypeOf<PlatformAccountRepoPage>().toEqualTypeOf<{
      items: PlatformAccountRepo[];
      total: number;
      offset: number;
      limit: number;
      counts: AccountRepoCounts | null;
      synced_at: string | null;
      truncated: boolean;
    }>();
    expectTypeOf<PlatformAccountRepoQuery>().toEqualTypeOf<{
      dock_id?: string;
      q?: string;
      only_actionable?: boolean;
      offset?: number;
      limit?: number;
    }>();
  });

  it('shapes the OAuth start and poll answers exactly as contracted', () => {
    expectTypeOf<OAuthMethod>().toEqualTypeOf<'web' | 'device'>();
    expectTypeOf<OAuthWebStart>().toEqualTypeOf<{
      session_id: string;
      authorize_url: string;
    }>();
    expectTypeOf<OAuthDeviceFallback>().toEqualTypeOf<{
      fallback_to_device: true;
    }>();
    expectTypeOf<OAuthDeviceStart>().toEqualTypeOf<{
      session_id: string;
      user_code: string;
      verification_uri: string;
      expires_in: number;
      interval: number;
    }>();
    expectTypeOf<OAuthStartAnswer>().toEqualTypeOf<OAuthWebStart | OAuthDeviceFallback | OAuthDeviceStart>();
    expectTypeOf<OAuthLoginStatus>().toEqualTypeOf<'pending' | 'success' | 'expired' | 'denied' | 'error'>();
    expectTypeOf<OAuthPollAnswer>().toEqualTypeOf<{
      status: OAuthLoginStatus;
      account?: PlatformAccount;
      message?: string;
      interval?: number;
    }>();
  });
});

describe('platform account endpoints (contract §4.2)', () => {
  beforeEach(stubJsonResponse);

  const endpoints: Array<{ name: string; call: (api: Api) => Promise<unknown>; url: string; method?: string; body?: string }> = [
    { name: 'listAccountProviders', call: (api) => api.listAccountProviders(), url: '/api/platform-accounts/providers' },
    { name: 'listPlatformAccounts', call: (api) => api.listPlatformAccounts(), url: '/api/platform-accounts' },
    {
      name: 'addPlatformAccount',
      call: (api) => api.addPlatformAccount('github', 'ghp_token'),
      url: '/api/platform-accounts',
      method: 'POST',
      body: JSON.stringify({ platform: 'github', token: 'ghp_token' }),
    },
    {
      name: 'verifyPlatformAccount',
      call: (api) => api.verifyPlatformAccount('acc-1'),
      url: '/api/platform-accounts/acc-1/verify',
      method: 'POST',
    },
    {
      name: 'deletePlatformAccount',
      call: (api) => api.deletePlatformAccount('acc-1'),
      url: '/api/platform-accounts/acc-1',
      method: 'DELETE',
    },
    {
      name: 'syncPlatformAccountList (starred)',
      call: (api) => api.syncPlatformAccountList('acc-1', 'starred'),
      url: '/api/platform-accounts/acc-1/lists/starred/sync',
      method: 'POST',
    },
    {
      name: 'syncPlatformAccountList (watched)',
      call: (api) => api.syncPlatformAccountList('acc-1', 'watched'),
      url: '/api/platform-accounts/acc-1/lists/watched/sync',
      method: 'POST',
    },
    {
      name: 'listPlatformAccountRepos (starred)',
      call: (api) => api.listPlatformAccountRepos('acc-1', 'starred'),
      url: '/api/platform-accounts/acc-1/repos?list=starred',
    },
    {
      name: 'listPlatformAccountRepos (watched)',
      call: (api) => api.listPlatformAccountRepos('acc-1', 'watched'),
      url: '/api/platform-accounts/acc-1/repos?list=watched',
    },
    {
      name: 'oauthStart (web)',
      call: (api) => api.oauthStart('web'),
      url: '/api/platform-accounts/oauth/start',
      method: 'POST',
      body: JSON.stringify({ method: 'web' }),
    },
    {
      name: 'oauthStart (device)',
      call: (api) => api.oauthStart('device'),
      url: '/api/platform-accounts/oauth/start',
      method: 'POST',
      body: JSON.stringify({ method: 'device' }),
    },
    {
      name: 'oauthPoll',
      call: (api) => api.oauthPoll('sess-1'),
      url: '/api/platform-accounts/oauth/poll',
      method: 'POST',
      body: JSON.stringify({ session_id: 'sess-1' }),
    },
  ];

  it.each(endpoints)('$name requests $url with the contracted method and body', async ({ call, url, method, body }) => {
    const { api } = await import('../api');
    // The response body is echoed back to the caller.
    await expect(call(api)).resolves.toEqual({});
    const request = singleRequest();
    expect(request.url).toBe(url);
    expect(request.init.method).toBe(method);
    // `undefined` means a GET, and for the POST endpoints without a body it means no body is sent.
    expect(request.init.body).toBe(body);
  });
});

describe('verifyPlatformToken endpoint', () => {
  beforeEach(stubJsonResponse);

  it('POSTs the token in the body when a token is given', async () => {
    const { api } = await import('../api');
    await api.verifyPlatformToken('github', 'ghp_verify_token');
    const request = singleRequest();
    expect(request.url).toBe('/api/platforms/github/verify');
    expect(request.init.method).toBe('POST');
    expect(request.init.body).toBe(JSON.stringify({ token: 'ghp_verify_token' }));
  });

  it('POSTs an empty body when no token is given, so the server verifies the stored token', async () => {
    const { api } = await import('../api');
    await api.verifyPlatformToken('github');
    const request = singleRequest();
    expect(request.url).toBe('/api/platforms/github/verify');
    expect(request.init.method).toBe('POST');
    expect(request.init.body).toBe(JSON.stringify({}));
  });
});

describe('listPlatformAccountRepos query string (contract §4.2)', () => {
  beforeEach(stubJsonResponse);

  /** Requests the starred list of `acc-1` and returns the request URL. */
  const requestUrlWith = async (params?: PlatformAccountRepoQuery): Promise<string> => {
    const { api } = await import('../api');
    await api.listPlatformAccountRepos('acc-1', 'starred', params);
    return singleRequest().url;
  };

  it('keeps the list kind alone when no params are given', async () => {
    expect(await requestUrlWith()).toBe('/api/platform-accounts/acc-1/repos?list=starred');
  });

  it('appends every valued param, in contract order', async () => {
    const url = await requestUrlWith({ dock_id: 'dock-1', q: 'repo name', only_actionable: true, offset: 0, limit: 50 });
    expect(url).toBe('/api/platform-accounts/acc-1/repos?list=starred&dock_id=dock-1&q=repo+name&only_actionable=true&offset=0&limit=50');
  });

  it('leaves out an empty string and false', async () => {
    const url = await requestUrlWith({ dock_id: '', q: '', only_actionable: false });
    expect(url).toBe('/api/platform-accounts/acc-1/repos?list=starred');
  });

  it('still sends zero, which is a value', async () => {
    const url = await requestUrlWith({ offset: 0, limit: 0 });
    expect(url).toBe('/api/platform-accounts/acc-1/repos?list=starred&offset=0&limit=0');
  });

  it('encodes the search text', async () => {
    const url = await requestUrlWith({ q: 'a&b=c d/e' });
    expect(url).toBe('/api/platform-accounts/acc-1/repos?list=starred&q=a%26b%3Dc+d%2Fe');
  });
});

describe('platform account abort signals (contract §4.2)', () => {
  beforeEach(stubJsonResponse);

  it.each([
    ['listPlatformAccounts', (api: Api, signal: AbortSignal) => api.listPlatformAccounts(signal)],
    [
      'listPlatformAccountRepos',
      (api: Api, signal: AbortSignal) => api.listPlatformAccountRepos('acc-1', 'watched', undefined, signal),
    ],
  ])('%s forwards its abort signal to fetch', async (_name, call) => {
    const { api } = await import('../api');
    const controller = new AbortController();
    const pending = call(api, controller.signal);
    const { init } = singleRequest();
    expect(init.signal?.aborted).toBe(false);
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
    await pending;
  });

  it('treats an already aborted signal as aborted', async () => {
    const { api } = await import('../api');
    const controller = new AbortController();
    controller.abort();
    await api.listPlatformAccounts(controller.signal);
    expect(singleRequest().init.signal?.aborted).toBe(true);
  });
});

describe('platform account request budgets (contract §4.2)', () => {
  /**
   * Replaces `fetch` with a request that never answers and rejects once its
   * signal aborts, on a fake clock so the budgets pass instantly.
   */
  function stubHangingResponse(): void {
    vi.useFakeTimers();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(
        (_input: RequestInfo | URL, init?: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new DOMException('The operation was aborted', 'AbortError')));
          }),
      ),
    );
  }

  it.each([
    { name: 'addPlatformAccount', budgetMs: 90_000, call: (api: Api) => api.addPlatformAccount('github', 'token') },
    { name: 'verifyPlatformAccount', budgetMs: 90_000, call: (api: Api) => api.verifyPlatformAccount('acc-1') },
    { name: 'deletePlatformAccount', budgetMs: 90_000, call: (api: Api) => api.deletePlatformAccount('acc-1') },
    { name: 'syncPlatformAccountList', budgetMs: 120_000, call: (api: Api) => api.syncPlatformAccountList('acc-1', 'starred') },
  ])('$name gives up after $budgetMs ms and not before', async ({ budgetMs, call }) => {
    stubHangingResponse();
    const { api } = await import('../api');
    const settled = call(api).then(
      () => 'resolved',
      (error: unknown) => error,
    );
    const signal = singleRequest().init.signal;
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(budgetMs - 1);
    expect(signal?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signal?.aborted).toBe(true);
    await expect(settled).resolves.toMatchObject({ name: 'AbortError' });
  });
});

describe('addRepoToDock default branch (contract §4.2)', () => {
  beforeEach(stubJsonResponse);

  it('keeps the request body byte-identical when no default branch is given', async () => {
    const { api } = await import('../api');
    await api.addRepoToDock('dock-1', 'repo-1', true);
    expect(singleRequest().init.body).toBe('{"repo_id":"repo-1","create_default_sync_items":true}');
  });

  it('leaves default_branch out for an empty default branch', async () => {
    const { api } = await import('../api');
    await api.addRepoToDock('dock-1', 'repo-1', true, undefined, '');
    const body = String(singleRequest().init.body);
    expect(body).not.toContain('default_branch');
    expect(body).toBe('{"repo_id":"repo-1","create_default_sync_items":true}');
  });

  it('sends default_branch for a non-empty default branch', async () => {
    const { api } = await import('../api');
    await api.addRepoToDock('dock-1', 'repo-1', true, undefined, 'develop');
    expect(singleRequest().init.body).toBe(
      '{"repo_id":"repo-1","create_default_sync_items":true,"default_branch":"develop"}',
    );
  });

  it('keeps the abort signal in the fourth position, ahead of the default branch', async () => {
    const { api } = await import('../api');
    const controller = new AbortController();
    const pending = api.addRepoToDock('dock-1', 'repo-1', true, controller.signal, 'develop');
    const { init } = singleRequest();
    expect(init.body).toBe('{"repo_id":"repo-1","create_default_sync_items":true,"default_branch":"develop"}');
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
    await pending;
  });
});

describe('createMockApi() platform account methods (contract §4.2)', () => {
  const ACCOUNT_METHODS = [
    'listAccountProviders',
    'listPlatformAccounts',
    'addPlatformAccount',
    'verifyPlatformAccount',
    'deletePlatformAccount',
    'syncPlatformAccountList',
    'listPlatformAccountRepos',
  ] as const;

  it('defines every platform account method of the real api as a resolving mock', async () => {
    const mock = createMockApi() as unknown as Record<string, () => Promise<unknown>>;
    const real = await import('../api').then((module) => Object.keys(module.api));
    for (const method of ACCOUNT_METHODS) {
      expect(real, method).toContain(method);
      expect(vi.isMockFunction(mock[method]), method).toBe(true);
      await expect(mock[method](), method).resolves.toBeDefined();
    }
  });

  it('gives the list endpoints empty defaults that match the contract shape', async () => {
    const mock = createMockApi();
    await expect(mock.listAccountProviders()).resolves.toEqual({ platforms: [] });
    await expect(mock.listPlatformAccounts()).resolves.toEqual([]);
    const page = await mock.listPlatformAccountRepos();
    expect(page).toEqual({
      items: [],
      total: 0,
      offset: 0,
      limit: 100,
      counts: null,
      synced_at: null,
      truncated: false,
    });
  });

  it('gives the account endpoints a full account and the sync endpoint a list status', async () => {
    const mock = createMockApi();
    await expect(mock.deletePlatformAccount()).resolves.toEqual({ status: 'ok' });
    await expect(mock.addPlatformAccount('github', 'token')).resolves.toMatchObject({ id: 'account-1', platform: 'github', lists: [] });
    await expect(mock.verifyPlatformAccount('account-1')).resolves.toMatchObject({ id: 'account-1', login: 'octocat' });
    await expect(mock.syncPlatformAccountList('account-1', 'starred')).resolves.toMatchObject({
      list_kind: 'starred',
      item_count: 0,
      truncated: false,
    });
  });
});
