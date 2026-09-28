type EventHandler = (event: MessageEvent) => void;

export class MockEventSource {
  url: string;
  onopen: (() => void) | null = null;
  onmessage: EventHandler | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  private listeners = new Map<string, Set<EventHandler>>();

  constructor(url: string) {
    this.url = url;
  }

  addEventListener(type: string, handler: EventHandler): void {
    if (!this.listeners.has(type)) this.listeners.set(type, new Set());
    this.listeners.get(type)!.add(handler);
  }

  removeEventListener(type: string, handler: EventHandler): void {
    this.listeners.get(type)?.delete(handler);
  }

  close(): void {
    this.closed = true;
  }

  // Test control methods
  mockOpen(): void {
    this.onopen?.();
  }

  mockMessage(data: unknown): void {
    const event = new MessageEvent('message', { data: JSON.stringify(data) });
    this.onmessage?.(event);
  }

  mockError(): void {
    this.onerror?.(new Event('error'));
  }

  mockNamedEvent(type: string, data: unknown): void {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    this.listeners.get(type)?.forEach(h => h(event));
  }
}
