const BACKOFF_INTERVALS = [1000, 2000, 4000, 8000, 16000, 30000];
const MAX_ATTEMPTS = 60;
const JITTER_RATIO = 0.2;
const STABLE_RESET_MS = 5000;
const SERVICE_PAUSING_INTERVAL = 10000;
const PAUSE_COOLDOWN_MS = 5000;

export type ReconnectingEventType =
  | 'message' | 'open' | 'error' | 'reconnecting' | 'lost' | 'service_pausing';

type Handler = (data?: any) => void;

interface ReconnectingEventSourceOptions {
  maxAttempts?: number;
  backoffIntervals?: number[];
  jitterRatio?: number;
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
  private maxAttempts: number;
  private backoffIntervals: number[];
  private jitterRatio: number;

  constructor(url: string, options?: ReconnectingEventSourceOptions) {
    this.url = url;
    this.maxAttempts = options?.maxAttempts ?? MAX_ATTEMPTS;
    this.backoffIntervals = options?.backoffIntervals ?? BACKOFF_INTERVALS;
    this.jitterRatio = options?.jitterRatio ?? JITTER_RATIO;
    this.connect();
  }

  on(event: ReconnectingEventType, handler: Handler): void {
    if (!this.listeners.has(event)) this.listeners.set(event, new Set());
    this.listeners.get(event)!.add(handler);
  }

  off(event: ReconnectingEventType, handler: Handler): void {
    this.listeners.get(event)?.delete(handler);
  }

  private emit(event: ReconnectingEventType, data?: any): void {
    this.listeners.get(event)?.forEach(h => h(data));
  }

  private connect(): void {
    if (this.cleaned) return;
    this.es = new EventSource(this.url);

    this.es.onopen = () => {
      this.emit('open');
      if (this.stableTimer) clearTimeout(this.stableTimer);
      this.stableTimer = setTimeout(() => {
        this.attemptCount = 0;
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

    this.es.onerror = () => {
      this.es?.close();
      this.emit('error');
      this.scheduleReconnect();
    };
  }

  private handleServicePausing(data: any): void {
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

  cleanup(): void {
    this.cleaned = true;
    this.es?.close();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.stableTimer) clearTimeout(this.stableTimer);
    this.listeners.clear();
  }
}
