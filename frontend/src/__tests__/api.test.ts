import { describe, it, expect, expectTypeOf, vi, afterEach, beforeEach } from 'vitest';
import { createMockApi } from '../__mocks__/api';
import type {
  AccountListKind,
  AccountRepoCounts,
  AccountRepoState,
  AccountType,
  Collection,
  CollectionStats,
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
  RepositoryDetail,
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

// ---------------------------------------------------------------------------
// Collections (fleets) CT0 contract: types, endpoints, query params, mocks
// ---------------------------------------------------------------------------

describe('collection types (contract §4.2/§3.3)', () => {
  it('shapes Collection exactly as contracted', () => {
    expectTypeOf<Collection>().toEqualTypeOf<{
      id: string;
      parent_id: string | null;
      name: string;
      position: number;
      created_at: string;
      updated_at: string;
      repo_count: number;
      repo_count_recursive: number;
    }>();
  });

  it('shapes CollectionStats with the five status buckets and a nullable last_sync_at', () => {
    expectTypeOf<CollectionStats>().toEqualTypeOf<{
      id: string;
      repo_count: number;
      repo_count_recursive: number;
      total_size: number;
      item_count: number;
      status_breakdown: { success: number; failed: number; paused: number; in_progress: number; other: number };
      last_sync_at: string | null;
    }>();
  });

  it('widens the updateCollection patch parent to the double_option tri-state (R5)', () => {
    // The three states are all expressible: omitted (keep), explicit null
    // (move to root) and a string (re-parent) — the endpoint cases above
    // exercise each of them at runtime.
    expectTypeOf<Parameters<Api['updateCollection']>[1]>().toEqualTypeOf<{
      name?: string;
      parent_id?: string | null;
      position?: number;
    }>();
  });

  it('adds the flattened collections refs to the repository detail (R5)', () => {
    expectTypeOf<RepositoryDetail['collections']>().toEqualTypeOf<{ id: string; name: string }[]>();
  });
});

describe('collection endpoints (contract §4.1)', () => {
  beforeEach(stubJsonResponse);

  const endpoints: Array<{ name: string; call: (api: Api) => Promise<unknown>; url: string; method?: string; body?: string }> = [
    { name: 'listCollections', call: (api) => api.listCollections(), url: '/api/collections' },
    { name: 'listCollectionStats', call: (api) => api.listCollectionStats(), url: '/api/collections/stats' },
    {
      name: 'createCollection',
      call: (api) => api.createCollection({ name: 'Firmware', parent_id: 'c-parent', position: 2 }),
      url: '/api/collections',
      method: 'POST',
      body: JSON.stringify({ name: 'Firmware', parent_id: 'c-parent', position: 2 }),
    },
    {
      name: 'createCollection (name only)',
      call: (api) => api.createCollection({ name: 'Firmware' }),
      url: '/api/collections',
      method: 'POST',
      body: JSON.stringify({ name: 'Firmware' }),
    },
    {
      name: 'updateCollection',
      call: (api) => api.updateCollection('c-1', { name: 'Firmware 2', position: 3 }),
      url: '/api/collections/c-1',
      method: 'PATCH',
      body: JSON.stringify({ name: 'Firmware 2', position: 3 }),
    },
    // R5: the patch parent is tri-state (double_option) — an explicit null
    // serializes as null (move to root) while an omitted key keeps the
    // current parent.
    {
      name: 'updateCollection (explicit null parent = move to root)',
      call: (api) => api.updateCollection('c-1', { parent_id: null }),
      url: '/api/collections/c-1',
      method: 'PATCH',
      body: JSON.stringify({ parent_id: null }),
    },
    {
      name: 'updateCollection (string parent = re-parent)',
      call: (api) => api.updateCollection('c-1', { parent_id: 'c-parent' }),
      url: '/api/collections/c-1',
      method: 'PATCH',
      body: JSON.stringify({ parent_id: 'c-parent' }),
    },
    {
      name: 'updateCollection (omitted parent keeps the current one)',
      call: (api) => api.updateCollection('c-1', { position: 2 }),
      url: '/api/collections/c-1',
      method: 'PATCH',
      body: JSON.stringify({ position: 2 }),
    },
    {
      name: 'addReposToCollection',
      call: (api) => api.addReposToCollection('c-1', ['repo-1', 'repo-2']),
      url: '/api/collections/c-1/repos',
      method: 'POST',
      body: JSON.stringify({ repo_ids: ['repo-1', 'repo-2'] }),
    },
    {
      name: 'removeReposFromCollection',
      call: (api) => api.removeReposFromCollection('c-1', ['repo-1', 'repo-2']),
      url: '/api/collections/c-1/repos',
      method: 'DELETE',
      body: JSON.stringify({ repo_ids: ['repo-1', 'repo-2'] }),
    },
  ];

  it.each(endpoints)('$name requests $url with the contracted method and body', async ({ call, url, method, body }) => {
    const { api } = await import('../api');
    // The response body is echoed back to the caller.
    await expect(call(api)).resolves.toEqual({});
    const request = singleRequest();
    expect(request.url).toBe(url);
    expect(request.init.method).toBe(method);
    // `undefined` means a GET; the DELETE-member endpoint is the one that
    // sends a body.
    expect(request.init.body).toBe(body);
  });
});

describe('deleteCollection 204 response (contract §4.1)', () => {
  it('resolves undefined on the empty 204 the delete endpoint answers', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, status: 204 } as unknown as Response),
    );
    const { api } = await import('../api');
    await expect(api.deleteCollection('c-1')).resolves.toBeUndefined();
    const request = singleRequest();
    expect(request.url).toBe('/api/collections/c-1');
    expect(request.init.method).toBe('DELETE');
    expect(request.init.body).toBeUndefined();
  });
});

describe('listRepositories collection filter (contract §4.1/§4.3)', () => {
  beforeEach(stubJsonResponse);

  /** Calls `listRepositories` with the given args and returns the request URL. */
  const requestUrlWith = async (
    dockId?: string,
    params?: Parameters<Api['listRepositories']>[1],
  ): Promise<string> => {
    const { api } = await import('../api');
    await api.listRepositories(dockId, params);
    return singleRequest().url;
  };

  it('keeps the bare URL unchanged', async () => {
    expect(await requestUrlWith()).toBe('/api/repositories');
  });

  it('keeps the established dock-only URL unchanged', async () => {
    expect(await requestUrlWith('dock-1')).toBe('/api/repositories?dock_id=dock-1');
  });

  it('appends collection_id when set', async () => {
    expect(await requestUrlWith(undefined, { collection_id: 'c-1' })).toBe('/api/repositories?collection_id=c-1');
  });

  it('omits an empty collection_id', async () => {
    expect(await requestUrlWith(undefined, { collection_id: '' })).toBe('/api/repositories');
  });

  it('appends include_descendants=true when true', async () => {
    expect(await requestUrlWith(undefined, { collection_id: 'c-1', include_descendants: true })).toBe(
      '/api/repositories?collection_id=c-1&include_descendants=true',
    );
  });

  it('sends include_descendants=false explicitly when false', async () => {
    expect(await requestUrlWith(undefined, { collection_id: 'c-1', include_descendants: false })).toBe(
      '/api/repositories?collection_id=c-1&include_descendants=false',
    );
  });

  it('omits include_descendants when not given', async () => {
    expect(await requestUrlWith(undefined, { collection_id: 'c-1' })).toBe('/api/repositories?collection_id=c-1');
  });

  it('combines the collection filter with the established params', async () => {
    const url = await requestUrlWith('dock-1', {
      collection_id: 'c-1',
      include_descendants: true,
      sort_by: 'size',
      sort_order: 'desc',
    });
    expect(url).toBe('/api/repositories?dock_id=dock-1&sort_by=size&sort_order=desc&collection_id=c-1&include_descendants=true');
  });
});

describe('createMockApi() collection methods (contract §4.1)', () => {
  const COLLECTION_METHODS = [
    'listCollections',
    'listCollectionStats',
    'createCollection',
    'updateCollection',
    'deleteCollection',
    'addReposToCollection',
    'removeReposFromCollection',
  ] as const;

  it('defines every collection method of the real api as a mock', async () => {
    const mock = createMockApi() as unknown as Record<string, unknown>;
    const real = await import('../api').then((module) => Object.keys(module.api));
    for (const method of COLLECTION_METHODS) {
      expect(real, method).toContain(method);
      expect(vi.isMockFunction(mock[method]), method).toBe(true);
    }
  });

  it('gives the list endpoints empty arrays and the operations no-op defaults', async () => {
    const mock = createMockApi();
    await expect(mock.listCollections()).resolves.toEqual([]);
    await expect(mock.listCollectionStats()).resolves.toEqual([]);
    await expect(mock.createCollection({ name: 'Firmware' })).resolves.toEqual({});
    await expect(mock.updateCollection('c-1', { name: 'Firmware' })).resolves.toEqual({});
    await expect(mock.deleteCollection('c-1')).resolves.toBeUndefined();
    await expect(mock.addReposToCollection('c-1', ['repo-1'])).resolves.toEqual({ added: 0, skipped: 0 });
    await expect(mock.removeReposFromCollection('c-1', ['repo-1'])).resolves.toEqual({ removed: 0 });
  });

  it('keeps the established mock defaults untouched', async () => {
    const mock = createMockApi();
    await expect(mock.listRepositories()).resolves.toEqual([]);
    await expect(mock.listDocks()).resolves.toEqual([]);
  });
});
