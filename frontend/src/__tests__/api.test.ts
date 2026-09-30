import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';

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
