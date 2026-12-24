import { isLoopbackOrigin, handleLan401, isLan401 } from '../lan/lanSession';

const BACKOFF_INTERVALS = [1000, 2000, 4000, 8000, 16000, 30000];
const MAX_ATTEMPTS = 60;
const JITTER_RATIO = 0.2;
const STABLE_RESET_MS = 5000;
const SERVICE_PAUSING_INTERVAL = 10000;
const PAUSE_COOLDOWN_MS = 5000;
const PORT_SCAN_THRESHOLD = 3;
const DEFAULT_PORTS = Array.from({ length: 100 }, (_, i) => 8427 + i);

export type ReconnectingEventType =
  | 'message' | 'open' | 'error' | 'reconnecting' | 'lost' | 'service_pausing' | 'paused';

type Handler = (data?: unknown) => void;

interface ReconnectingEventSourceOptions {
  maxAttempts?: number;
  backoffIntervals?: number[];
  jitterRatio?: number;
  eventTypes?: string[];
}

export class ReconnectingEventSource {
  private url: string;
  private es: EventSource | null = null;
  private attemptCount = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private stableTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Map<ReconnectingEventType, Set<Handler>>();
  private cleaned = false;
  private isServicePausing = false;
  private lastPauseTime = 0;
  private portScanTriggered = false;
  private maxAttempts: number;
  private backoffIntervals: number[];
  private jitterRatio: number;
  private eventTypes: string[];

  constructor(url: string, options?: ReconnectingEventSourceOptions) {
    this.url = url;
    this.maxAttempts = options?.maxAttempts ?? MAX_ATTEMPTS;
    this.backoffIntervals = options?.backoffIntervals ?? BACKOFF_INTERVALS;
    this.jitterRatio = options?.jitterRatio ?? JITTER_RATIO;
    this.eventTypes = options?.eventTypes ?? [];
    this.connect();
  }

  on(event: ReconnectingEventType, handler: Handler): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
  }

  off(event: ReconnectingEventType, handler: Handler): void {
    this.listeners.get(event)?.delete(handler);
  }

  private emit(event: ReconnectingEventType, data?: unknown): void {
    this.listeners.get(event)?.forEach(h => h(data));
  }

  private async connect(): Promise<void> {
    if (this.cleaned) return;

    // On a non-loopback origin (a LAN session), probe `GET /api/health`
    // before establishing the EventSource. A LAN 401 means the session
    // expired: redirect to the pairing page and do not connect.
    if (!isLoopbackOrigin()) {
      const redirected = await probeHealthForLanSession();
      if (redirected || this.cleaned) return;
    }

    this.es = new EventSource(this.url);

    this.es.onopen = () => {
      this.emit('open');
      if (this.stableTimer) clearTimeout(this.stableTimer);
      this.stableTimer = setTimeout(() => {
        this.attemptCount = 0;
        this.portScanTriggered = false;
      }, STABLE_RESET_MS);
    };

    this.es.onmessage = (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        this.emit('message', data);
      } catch {
        this.emit('message', e.data);
      }
    };

    this.es.addEventListener('service_pausing', (e: Event) => {
      const me = e as MessageEvent;
      try {
        const data = JSON.parse(me.data);
        this.handleServicePausing(data);
      } catch {
        this.handleServicePausing(me.data);
      }
    });

    for (const type of this.eventTypes) {
      if (type === 'service_pausing') continue;
      this.es.addEventListener(type, (e: Event) => {
        const me = e as MessageEvent;
        try {
          const data = JSON.parse(me.data);
          this.emit('message', data);
        } catch {
          this.emit('message', me.data);
        }
      });
    }

    this.es.onerror = () => {
      this.es?.close();
      this.emit('error');
      this.handleError();
    };
  }

  private async handleError(): Promise<void> {
    // On a non-loopback origin, probe `GET /api/health` before
    // reconnecting. A LAN 401 means the session expired: stop
    // reconnecting and redirect to the pairing page. On loopback,
    // the baseline reconnect logic is used directly.
    if (!isLoopbackOrigin()) {
      const redirected = await probeHealthForLanSession();
      if (redirected) return;
    }
    this.scheduleReconnect();
  }

  private handleServicePausing(data: unknown): void {
    this.emit('service_pausing', data);
    this.isServicePausing = true;
    this.lastPauseTime = Date.now();
    this.es?.close();
    this.emit('reconnecting');
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = setTimeout(() => {
      this.isServicePausing = false;
      this.connect();
    }, SERVICE_PAUSING_INTERVAL);
  }

  private scheduleReconnect(): void {
    if (this.isServicePausing) return;

    const now = Date.now();
    if (now - this.lastPauseTime < PAUSE_COOLDOWN_MS) return;

    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

    this.attemptCount++;
    this.emit('reconnecting', { attempt: this.attemptCount });

    // Port scanning: trigger once after threshold failures
    if (this.attemptCount >= PORT_SCAN_THRESHOLD && !this.portScanTriggered) {
      this.portScanTriggered = true;
      this.scanPorts();
    }

    if (this.attemptCount >= this.maxAttempts) {
      this.emit('lost');
      return;
    }

    const intervalIndex = Math.min(this.attemptCount - 1, this.backoffIntervals.length - 1);
    const baseDelay = this.backoffIntervals[intervalIndex];
    const jitter = baseDelay * this.jitterRatio * (Math.random() * 2 - 1);
    const delay = Math.max(0, baseDelay + jitter);

    this.reconnectTimer = setTimeout(() => {
      this.connect();
    }, delay);
  }

  reconnectNow(): void {
    if (this.cleaned) return;
    if (this.isServicePausing) return;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.attemptCount++;
    this.emit('reconnecting', { attempt: this.attemptCount });
    this.connect();
  }

  private async scanPorts(): Promise<void> {
    // On a non-loopback origin (a LAN session), port scanning is
    // disabled: it would probe the device's own localhost and could
    // redirect the browser away from the LAN origin (E35).
    if (!isLoopbackOrigin()) return;
    const urlObj = new URL(this.url, window.location.origin);
    const currentPort = parseInt(urlObj.port || (window.location.port || '80'));
    const candidatePorts = DEFAULT_PORTS.filter(p => p !== currentPort);

    const results = await Promise.all(
      candidatePorts.map(async (port) => {
        try {
          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 1000);
          try {
            const res = await fetch(`http://localhost:${port}/api/health`, {
              signal: controller.signal,
            });
            if (!res.ok) {
              if (res.status === 503) {
                const body = await res.text();
                if (body === 'paused') return { port, paused: true };
              }
              return null;
            }
            const json = await res.json();
            if (json.status === 'ok') return { port, paused: false };
            return null;
          } finally {
            clearTimeout(timeout);
          }
        } catch {
          return null;
        }
      })
    );

    const found = results.find((r): r is { port: number; paused: boolean } => r !== null);
    if (found) {
      urlObj.port = String(found.port);
      urlObj.pathname = '/';
      urlObj.search = '';
      urlObj.hash = '';
      if (found.paused) {
        this.emit('paused', found.port);
      }
      window.location.href = urlObj.toString();
    }
  }

  cleanup(): void {
    this.cleaned = true;
    this.es?.close();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.listeners.clear();
  }
}

/**
 * Probes `GET /api/health` to check whether the LAN session is still
 * valid. On a LAN 401 the browser is redirected to the pairing page
 * and `true` is returned. On any other outcome `false` is returned.
 * On a loopback origin this always returns `false` without making a
 * request.
 */
async function probeHealthForLanSession(): Promise<boolean> {
  if (isLoopbackOrigin()) return false;
  try {
    const res = await fetch('/api/health', { credentials: 'same-origin' });
    if (isLan401(res)) {
      handleLan401(res);
      return true;
    }
    return false;
  } catch {
    // Network error or connection refused: not a session expiry.
    // Fall through to the normal reconnect logic.
    return false;
  }
}
