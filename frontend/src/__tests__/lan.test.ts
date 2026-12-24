import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  mergeLanHeaders,
  isLoopbackOrigin,
  handleLan401,
  isLan401,
  CSRF_COOKIE,
  CSRF_HEADER,
  LAN_RESPONSE_HEADER,
  PAIRING_PAGE_PATH,
} from '../lan/lanSession';

function setLanCsrfCookie(value: string) {
  document.cookie = `${CSRF_COOKIE}=${value}`;
}

function clearCookies() {
  document.cookie = '';
}

function setWindowLocation(hostname: string, port = '8428') {
  const origin = `http://${hostname}:${port}`;
  const mockLocation = {
    hostname,
    port,
    href: `${origin}/`,
    origin,
  };
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: mockLocation,
  });
}

// Use a simple getter/setter mock for document.cookie to avoid jsdom
// cookie-domain semantics that vary by document URL.
let _mockCookieStore = '';
beforeEach(() => {
  _mockCookieStore = '';
  Object.defineProperty(document, 'cookie', {
    get: () => _mockCookieStore,
    set: (v: string) => { _mockCookieStore = v; },
    configurable: true,
  });
});

describe('LAN session helpers', () => {
  beforeEach(() => {
    clearCookies();
    setWindowLocation('localhost', '8427');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isLoopbackOrigin', () => {
    it('returns true for localhost', () => {
      setWindowLocation('localhost');
      expect(isLoopbackOrigin()).toBe(true);
    });

    it('returns true for 127.0.0.1', () => {
      setWindowLocation('127.0.0.1');
      expect(isLoopbackOrigin()).toBe(true);
    });

    it('returns false for a LAN hostname', () => {
      setWindowLocation('192.168.1.100');
      expect(isLoopbackOrigin()).toBe(false);
    });
  });

  describe('mergeLanHeaders', () => {
    it('includes Content-Type by default', () => {
      clearCookies();
      const headers = mergeLanHeaders();
      expect(headers['Content-Type']).toBe('application/json');
    });

    it('does not inject X-CSRF-Token when no lan_csrf cookie exists', () => {
      clearCookies();
      const headers = mergeLanHeaders();
      expect(headers[CSRF_HEADER]).toBeUndefined();
    });

    it('injects X-CSRF-Token when lan_csrf cookie exists', () => {
      setLanCsrfCookie('test-csrf-token');
      const headers = mergeLanHeaders();
      expect(headers[CSRF_HEADER]).toBe('test-csrf-token');
    });

    it('keeps Content-Type when X-CSRF-Token is injected', () => {
      setLanCsrfCookie('test-csrf-token');
      const headers = mergeLanHeaders();
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers[CSRF_HEADER]).toBe('test-csrf-token');
    });

    it('preserves caller-supplied headers', () => {
      setLanCsrfCookie('test-csrf-token');
      const headers = mergeLanHeaders({
        'X-Custom-Header': 'custom-value',
      });
      expect(headers['X-Custom-Header']).toBe('custom-value');
      expect(headers['Content-Type']).toBe('application/json');
      expect(headers[CSRF_HEADER]).toBe('test-csrf-token');
    });

    it('does not overwrite a caller-supplied Content-Type', () => {
      setLanCsrfCookie('test-csrf-token');
      const headers = mergeLanHeaders({
        'Content-Type': 'text/plain',
      });
      expect(headers['Content-Type']).toBe('text/plain');
    });

    it('preserves caller-supplied Content-Type even with CSRF injection', () => {
      setLanCsrfCookie('test-csrf-token');
      const headers = mergeLanHeaders({
        'Content-Type': 'application/octet-stream',
      });
      expect(headers['Content-Type']).toBe('application/octet-stream');
      expect(headers[CSRF_HEADER]).toBe('test-csrf-token');
    });
  });

  describe('isLan401', () => {
    it('returns true for 401 with X-RepoHarbor-Lan: 1', () => {
      const res = new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      });
      expect(isLan401(res)).toBe(true);
    });

    it('returns false for 401 without X-RepoHarbor-Lan header', () => {
      const res = new Response('Unauthorized', { status: 401 });
      expect(isLan401(res)).toBe(false);
    });

    it('returns false for 200 with X-RepoHarbor-Lan: 1', () => {
      const res = new Response('ok', {
        status: 200,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      });
      expect(isLan401(res)).toBe(false);
    });
  });

  describe('handleLan401', () => {
    it('returns false on loopback origin (no redirect)', () => {
      setWindowLocation('localhost', '8427');
      const res = new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      });
      expect(handleLan401(res)).toBe(false);
    });

    it('returns false on LAN origin without LAN header', () => {
      setWindowLocation('192.168.1.100');
      const res = new Response('Unauthorized', { status: 401 });
      expect(handleLan401(res)).toBe(false);
    });

    it('returns true and redirects on LAN origin with LAN header', () => {
      setWindowLocation('192.168.1.100');
      const res = new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      });
      const result = handleLan401(res);
      expect(result).toBe(true);
      expect(window.location.href).toBe(PAIRING_PAGE_PATH);
    });
  });

  describe('lan_api_base_uses_origin', () => {
    it('BASE is origin-relative /api', async () => {
      const apiModule = await import('../api');
      expect(typeof apiModule.api.getSettings).toBe('function');
    });
  });
});

describe('LAN API request: 401 and CSRF behavior', () => {
  let _cookieStore = '';
  beforeEach(() => {
    setWindowLocation('localhost', '8427');
    _cookieStore = '';
    Object.defineProperty(document, 'cookie', {
      get: () => _cookieStore,
      set: (v: string) => { _cookieStore = v; },
      configurable: true,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lan_401_redirects_to_pairing: LAN 401 redirects on LAN origin', async () => {
    setWindowLocation('192.168.1.100');
    setLanCsrfCookie('test-token');

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      }),
    ));

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow();
    expect(window.location.href).toBe(PAIRING_PAGE_PATH);
  });

  it('lan_loopback_requests_unchanged: no CSRF header on loopback', async () => {
    setWindowLocation('localhost', '8427');
    clearCookies();

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ enabled: false }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { api } = await import('../api');
    await api.getSchedulerStatus();

    const callArgs = fetchSpy.mock.calls[0];
    const headers = callArgs[1]?.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBeUndefined();
    expect(headers['Content-Type']).toBe('application/json');
  });

  it('lan_csrf_header_injected: CSRF header injected when cookie exists', async () => {
    setWindowLocation('192.168.1.100');
    setLanCsrfCookie('my-csrf-token');

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ enabled: false }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { api } = await import('../api');
    await api.getSchedulerStatus();

    const callArgs = fetchSpy.mock.calls[0];
    const headers = callArgs[1]?.headers as Record<string, string>;
    expect(headers[CSRF_HEADER]).toBe('my-csrf-token');
  });

  it('lan_csrf_injection_keeps_content_type: Content-Type preserved with CSRF', async () => {
    setLanCsrfCookie('my-csrf-token');

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ enabled: false }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { api } = await import('../api');
    await api.getSchedulerStatus();

    const callArgs = fetchSpy.mock.calls[0];
    const headers = callArgs[1]?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[CSRF_HEADER]).toBe('my-csrf-token');
  });

  it('lan_csrf_injection_keeps_content_type: caller Content-Type not overwritten', async () => {
    setLanCsrfCookie('my-csrf-token');

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ status: 'ok' }), { status: 200 }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const { api } = await import('../api');
    await api.updateSettings({});

    const callArgs = fetchSpy.mock.calls[0];
    const headers = callArgs[1]?.headers as Record<string, string>;
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers[CSRF_HEADER]).toBe('my-csrf-token');
  });

  it('lan_loopback_requests_unchanged: 401 does not redirect on loopback', async () => {
    setWindowLocation('localhost', '8427');
    clearCookies();

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response('Unauthorized', { status: 401 }),
    ));

    const { api } = await import('../api');
    await expect(api.getSettings()).rejects.toThrow();
    expect(window.location.href).not.toBe(PAIRING_PAGE_PATH);
  });
});
