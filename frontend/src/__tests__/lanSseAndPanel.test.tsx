import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MockEventSource } from '../__mocks__/MockEventSource';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';
import {
  LAN_RESPONSE_HEADER,
  PAIRING_PAGE_PATH,
  CONTROL_HEADER,
  CSRF_HEADER,
  CSRF_COOKIE,
} from '../lan/lanSession';

// Hoisted mock for ConfigContext — used by all owner-panel tests
vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({ t: (k: string) => k }),
}));

function internals(rts: ReconnectingEventSource) {
  return rts as unknown as {
    es: MockEventSource | null;
    attemptCount: number;
    isServicePausing: boolean;
    portScanTriggered: boolean;
  };
}

function setWindowLocation(hostname: string, port = '8427') {
  const origin = `http://${hostname}:${port}`;
  Object.defineProperty(window, 'location', {
    writable: true,
    configurable: true,
    value: {
      hostname,
      port,
      href: `${origin}/`,
      origin,
    },
  });
}

let _cookieStore = '';
function setLanCsrfCookie(value: string) {
  _cookieStore = `${CSRF_COOKIE}=${value}`;
}
function clearCookies() {
  _cookieStore = '';
}

// ---------- SSE tests ----------

describe('LAN SSE behavior', () => {
  beforeEach(() => {
    vi.stubGlobal('EventSource', MockEventSource);
    clearCookies();
    _cookieStore = '';
    Object.defineProperty(document, 'cookie', {
      get: () => _cookieStore,
      set: (v: string) => { _cookieStore = v; },
      configurable: true,
    });
    setWindowLocation('localhost', '8427');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('lan_scan_ports_disabled_off_loopback: scanPorts is a no-op on LAN origin', async () => {
    setWindowLocation('192.168.1.100', '8428');
    const fetchSpy = vi.fn().mockRejectedValue(new Error('no server'));
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://192.168.1.100:8428/api/events/stream');

    await (rts as unknown as { scanPorts: () => Promise<void> }).scanPorts.call(internals(rts));

    const healthCalls = fetchSpy.mock.calls.filter(
      (args) => typeof args[0] === 'string' && (args[0] as string).includes('localhost'),
    );
    expect(healthCalls.length).toBe(0);

    rts.cleanup();
  });

  it('lan_sse_probes_health_before_open: EventSource not created on LAN 401', async () => {
    setWindowLocation('192.168.1.100', '8428');
    setLanCsrfCookie('test-token');

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response('{"error":"unauthenticated"}', {
        status: 401,
        headers: { [LAN_RESPONSE_HEADER]: '1' },
      }),
    );
    vi.stubGlobal('fetch', fetchSpy);

    const esSpy = vi.fn();
    vi.stubGlobal('EventSource', esSpy);

    const rts = new ReconnectingEventSource('http://192.168.1.100:8428/api/events/stream');

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalledWith('/api/health', expect.anything());
    });

    expect(esSpy).not.toHaveBeenCalled();
    expect(window.location.href).toBe(PAIRING_PAGE_PATH);

    rts.cleanup();
  });

  it('lan_sse_error_probes_health_and_redirects_on_401: SSE error triggers health probe', async () => {
    setWindowLocation('192.168.1.100', '8428');
    setLanCsrfCookie('test-token');

    let probeCount = 0;
    const fetchSpy = vi.fn().mockImplementation(() => {
      probeCount++;
      if (probeCount === 1) {
        return Promise.resolve(new Response('{"status":"ok"}', { status: 200 }));
      }
      return Promise.resolve(
        new Response('{"error":"unauthenticated"}', {
          status: 401,
          headers: { [LAN_RESPONSE_HEADER]: '1' },
        }),
      );
    });
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('EventSource', MockEventSource);

    const rts = new ReconnectingEventSource('http://192.168.1.100:8428/api/events/stream');

    await vi.waitFor(() => {
      expect(internals(rts).es).not.toBeNull();
    });

    internals(rts).es?.mockError();

    await vi.waitFor(() => {
      expect(window.location.href).toBe(PAIRING_PAGE_PATH);
    });

    rts.cleanup();
  });

  it('lan_sse_probes_health_before_open: loopback origin does not probe health', async () => {
    setWindowLocation('localhost', '8427');
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(internals(rts).es).not.toBeNull();

    rts.cleanup();
  });
});

// ---------- InteractivePath / fs/open test ----------

describe('LAN fs/open CSRF token', () => {
  beforeEach(() => {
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

  it('lan_fs_open_call_carries_csrf_token: /api/fs/open includes CSRF header', async () => {
    setLanCsrfCookie('my-csrf-token');

    const { mergeLanHeaders } = await import('../lan/lanSession');
    const headers = mergeLanHeaders();

    expect(headers[CSRF_HEADER]).toBe('my-csrf-token');
    expect(headers['Content-Type']).toBe('application/json');
  });
});

// ---------- Restart flow test ----------

describe('LAN restart flow', () => {
  beforeEach(() => {
    setWindowLocation('localhost', '8427');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('lan_restart_flow_does_not_jump_to_localhost: non-loopback uses origin', async () => {
    setWindowLocation('192.168.1.100', '8428');

    const { isLoopbackOrigin } = await import('../lan/lanSession');
    expect(isLoopbackOrigin()).toBe(false);

    const newPort = 9999;
    const expectedUrl = isLoopbackOrigin()
      ? `http://localhost:${newPort}`
      : window.location.origin;
    expect(expectedUrl).toBe('http://192.168.1.100:8428');
    expect(expectedUrl).not.toContain('localhost');
  });

  it('lan_restart_flow_does_not_jump_to_localhost: loopback still uses localhost', async () => {
    setWindowLocation('localhost', '8427');

    const { isLoopbackOrigin } = await import('../lan/lanSession');
    expect(isLoopbackOrigin()).toBe(true);

    const newPort = 9999;
    const expectedUrl = isLoopbackOrigin()
      ? `http://localhost:${newPort}`
      : window.location.origin;
    expect(expectedUrl).toBe('http://localhost:9999');
  });
});

// ---------- Owner panel tests ----------

describe('LAN owner panel', () => {
  beforeEach(() => {
    _cookieStore = '';
    Object.defineProperty(document, 'cookie', {
      get: () => _cookieStore,
      set: (v: string) => { _cookieStore = v; },
      configurable: true,
    });
    setWindowLocation('localhost', '8427');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('lan_owner_panel_sends_control_header: every /api/lan/ call carries X-RepoHarbor-Control', async () => {
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/lan/status')) {
        return Promise.resolve(new Response(JSON.stringify({
          enabled: true,
          listening: true,
          bind_address: null,
          bind_all_interfaces: false,
          port: 8428,
          stopped_by: null,
          last_error: null,
          last_error_at: null,
          san: [],
          cert_fingerprint_sha256: null,
          sessions_count: 0,
          pending_count: 0,
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/interfaces')) {
        return Promise.resolve(new Response(JSON.stringify({ interfaces: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { LanOwnerPanel } = await import('../lan/LanOwnerPanel');
    const { render } = await import('@testing-library/react');
    render(<LanOwnerPanel onToast={() => {}} />);

    await vi.waitFor(() => {
      expect(fetchSpy).toHaveBeenCalled();
    });

    const lanCalls = fetchSpy.mock.calls.filter(
      (args) => typeof args[0] === 'string' && (args[0] as string).includes('/api/lan/'),
    );
    expect(lanCalls.length).toBeGreaterThan(0);
    for (const call of lanCalls) {
      const headers = call[1]?.headers as Record<string, string>;
      expect(headers[CONTROL_HEADER]).toBe('1');
    }
  });

  it('lan_owner_panel_bind_all_requires_confirmation: bind-all dialog appears', async () => {
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/lan/status')) {
        return Promise.resolve(new Response(JSON.stringify({
          enabled: true,
          listening: true,
          bind_address: null,
          bind_all_interfaces: false,
          port: 8428,
          stopped_by: null,
          last_error: null,
          last_error_at: null,
          san: [],
          cert_fingerprint_sha256: 'abc123',
          sessions_count: 0,
          pending_count: 0,
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/interfaces')) {
        return Promise.resolve(new Response(JSON.stringify({ interfaces: [] }), { status: 200 }));
      }
      if (url.includes('/api/lan/pending')) {
        return Promise.resolve(new Response(JSON.stringify({ pending: [] }), { status: 200 }));
      }
      if (url.includes('/api/lan/sessions')) {
        return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { LanOwnerPanel } = await import('../lan/LanOwnerPanel');
    const { render, screen, fireEvent } = await import('@testing-library/react');
    render(<LanOwnerPanel onToast={() => {}} />);

    await vi.waitFor(() => {
      expect(screen.getByText('lanAdvancedSettings')).toBeInTheDocument();
    });

    // Open the advanced settings section to reveal the bind-all switch.
    fireEvent.click(screen.getByText('lanAdvancedSettings'));

    await vi.waitFor(() => {
      expect(screen.getByText('lanBindAllInterfaces')).toBeInTheDocument();
    });

    const switchEl = screen.getByRole('checkbox');
    fireEvent.click(switchEl);

    await vi.waitFor(() => {
      expect(screen.getByText('lanBindAllConfirmTitle')).toBeInTheDocument();
    });
  });

  it('lan_device_name_rendered_as_text: device name is rendered as text', async () => {
    const deviceName = '<script>alert("xss")</script>';
    const fetchSpy = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/lan/status')) {
        return Promise.resolve(new Response(JSON.stringify({
          enabled: true,
          listening: true,
          bind_address: null,
          bind_all_interfaces: false,
          port: 8428,
          stopped_by: null,
          last_error: null,
          last_error_at: null,
          san: [],
          cert_fingerprint_sha256: 'abc123',
          sessions_count: 0,
          pending_count: 1,
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/interfaces')) {
        return Promise.resolve(new Response(JSON.stringify({ interfaces: [] }), { status: 200 }));
      }
      if (url.includes('/api/lan/pending')) {
        return Promise.resolve(new Response(JSON.stringify({
          pending: [{
            id: 'req-1',
            device_name: deviceName,
            peer_ip: '192.168.1.50',
            requested_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-01T01:00:00Z',
            invite_seq: 1,
            state: 'pending',
            decided_at: null,
          }],
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/sessions')) {
        return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { LanOwnerPanel } = await import('../lan/LanOwnerPanel');
    const { render, screen, fireEvent } = await import('@testing-library/react');
    const { container } = render(<LanOwnerPanel onToast={() => {}} />);

    // The pending list lives in the advanced settings now: open them.
    await vi.waitFor(() => {
      expect(screen.getByText('lanAdvancedSettings')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('lanAdvancedSettings'));

    await vi.waitFor(() => {
      const nameEl = screen.getByText(deviceName);
      expect(nameEl).toBeInTheDocument();
    });

    expect(container.querySelectorAll('script').length).toBe(0);
  });

  it('lan_owner_panel_share_link: create invite renders the share link and its hint', async () => {
    const shareUrl =
      'https://192.168.1.5:8428/lan/pairing?invite=ABCDE-FGHIJ-KLMNO-PQRST-UVWXY';
    const fetchSpy = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/lan/status')) {
        return Promise.resolve(new Response(JSON.stringify({
          enabled: true,
          listening: true,
          bind_address: '192.168.1.5',
          bind_all_interfaces: false,
          port: 8428,
          stopped_by: null,
          last_error: null,
          last_error_at: null,
          san: [],
          cert_fingerprint_sha256: null,
          sessions_count: 0,
          pending_count: 0,
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/interfaces')) {
        return Promise.resolve(new Response(JSON.stringify({ interfaces: [] }), { status: 200 }));
      }
      if (url.includes('/api/lan/invites') && init?.method === 'POST') {
        return Promise.resolve(new Response(JSON.stringify({
          id: 'invite-1',
          seq: 1,
          code: 'ABCDE-FGHIJ-KLMNO-PQRST-UVWXY',
          share_url: shareUrl,
          expires_at: new Date(Date.now() + 300_000).toISOString(),
        }), { status: 200 }));
      }
      if (url.includes('/api/lan/pending')) {
        return Promise.resolve(new Response(JSON.stringify({ pending: [] }), { status: 200 }));
      }
      if (url.includes('/api/lan/sessions')) {
        return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }));
      }
      return Promise.resolve(new Response('{}', { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchSpy);

    const { LanOwnerPanel } = await import('../lan/LanOwnerPanel');
    const { render, screen, fireEvent } = await import('@testing-library/react');
    render(<LanOwnerPanel onToast={() => {}} />);

    await vi.waitFor(() => {
      expect(screen.getByText('lanCreateShareLink')).toBeInTheDocument();
    });
    fireEvent.click(screen.getByText('lanCreateShareLink'));

    await vi.waitFor(() => {
      expect(screen.getByText(shareUrl)).toBeInTheDocument();
    });
    expect(screen.getByText('lanShareLinkHint')).toBeInTheDocument();
  });
});
