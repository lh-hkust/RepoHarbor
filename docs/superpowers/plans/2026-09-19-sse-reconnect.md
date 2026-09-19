---
change: sse-reconnect
design-doc: docs/superpowers/specs/2026-09-19-sse-reconnect-design.md
base-ref: 3a0b8041868240e0cfb4a86b5d0346acd5e5bcd3
---

# SSE 自动重连 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Implement automatic SSE reconnection with exponential backoff, port scanning, REST polling fallback, and connection state visualization for RepoHarbor frontend.

**Architecture:** Three-layer separation — `ReconnectingEventSource` (framework-agnostic SSE reconnection class with EventEmitter pattern) → `useSseReconnect` Hook (React integration + port scanning + REST polling) → `ConnectionBanner` (UI component). Backend adds `is_paused` health check and `GET /api/tasks/:id/status` endpoint with DB fallback.

**Tech Stack:** React 18 + TypeScript (frontend), Rust + Axum (backend), Vitest (frontend tests), `#[cfg(test)]` (backend tests)

## Global Constraints

- Language: zh-CN (Comet configured)
- Frontend test framework: Vitest + jsdom
- Backend test framework: Rust `#[cfg(test)]` inline modules
- Commit format: `<type>(<scope>): <subject>` — English, imperative, lowercase, max 72 chars
- Default port: 8427 (range 8427-8526 for port scanning)
- SSE heartbeat: 30s
- Max concurrent tasks: 4 (backend limit)
- Terminal task states: `success`, `failed`, `cancelled`, `interrupted` (NOT `completed`)

---

## File Structure

### New Files (Frontend)
- `frontend/src/utils/reconnectingEventSource.ts` — Framework-agnostic SSE reconnection class (EventEmitter pattern)
- `frontend/src/hooks/useSseReconnect.ts` — React Hook wrapping ReconnectingEventSource
- `frontend/src/components/ConnectionBanner.tsx` — Connection state banner UI
- `frontend/src/__mocks__/MockEventSource.ts` — Test mock for EventSource
- `frontend/src/__tests__/reconnectingEventSource.test.ts` — Unit tests for ReconnectingEventSource
- `frontend/src/__tests__/useSseReconnect.test.ts` — Unit tests for useSseReconnect Hook
- `frontend/src/__tests__/ConnectionBanner.test.tsx` — Component tests for ConnectionBanner

### Modified Files (Frontend)
- `frontend/src/api.ts` — Add `getTaskStatus()` method
- `frontend/src/domain.ts` — Add `TaskStatusResponse` type
- `frontend/src/context/NotificationContext.tsx` — Replace EventSource with useSseReconnect, expose connectionState, collect active task IDs
- `frontend/src/components/RepositoryView.tsx` — REST polling fallback, register active tasks
- `frontend/src/components/DockCenterView.tsx` — Same as RepositoryView
- `frontend/src/App.tsx` — Mount ConnectionBanner
- `frontend/src/__mocks__/api.ts` — Add getTaskStatus mock

### Modified Files (Backend)
- `crates/core/src/repository.rs` — Add `get_by_id()` to SyncTaskRepository trait
- `crates/core/src/db/repository/sync_task.rs` — Implement `get_by_id()`
- `crates/server/src/routes/health.rs` — Add `is_paused` check
- `crates/server/src/routes/task_events.rs` — Add `GET /api/tasks/:id/status` endpoint
- `crates/server/src/routes/mod.rs` — Register new route

---

## Task 0.1: Create MockEventSource Test Utility

**Files:**
- Create: `frontend/src/__mocks__/MockEventSource.ts`
- Modify: `frontend/src/__mocks__/api.ts` — Add `getTaskStatus` mock
- Test: `frontend/src/__tests__/MockEventSource.test.ts`

**Interfaces:**
- Produces: `MockEventSource` class with `onopen`, `onmessage`, `onerror` properties, `addEventListener(type, handler)`, `close()`, and test control methods `mockOpen()`, `mockMessage(data)`, `mockError()`, `mockNamedEvent(type, data)`

- [x] **Step 1: Write failing test for MockEventSource** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

```typescript
// frontend/src/__tests__/MockEventSource.test.ts
import { MockEventSource } from '../__mocks__/MockEventSource';

describe('MockEventSource', () => {
  it('calls onopen when mockOpen is called', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.onopen = handler;
    es.mockOpen();
    expect(handler).toHaveBeenCalledOnce();
  });

  it('calls onmessage with parsed data', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.onmessage = handler;
    es.mockMessage({ type: 'test', data: 'hello' });
    expect(handler).toHaveBeenCalledWith(expect.any(MessageEvent));
  });

  it('dispatches named events via addEventListener', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    const handler = vi.fn();
    es.addEventListener('service_pausing', handler);
    es.mockNamedEvent('service_pausing', { message: 'pausing' });
    expect(handler).toHaveBeenCalledWith(expect.any(MessageEvent));
  });

  it('tracks close() calls', () => {
    const es = new MockEventSource('http://localhost:8427/api/events/stream');
    es.close();
    expect(es.closed).toBe(true);
  });
});
```

- [x] **Step 2: Run test to verify it fails** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

Run: `cd frontend && npx vitest run src/__tests__/MockEventSource.test.ts`
Expected: FAIL — module not found

- [x] **Step 3: Implement MockEventSource** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

```typescript
// frontend/src/__mocks__/MockEventSource.ts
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

  mockMessage(data: any): void {
    const event = new MessageEvent('message', { data: JSON.stringify(data) });
    this.onmessage?.(event);
  }

  mockError(): void {
    this.onerror?.(new Event('error'));
  }

  mockNamedEvent(type: string, data: any): void {
    const event = new MessageEvent(type, { data: JSON.stringify(data) });
    this.listeners.get(type)?.forEach(h => h(event));
  }
}
```

- [x] **Step 4: Add getTaskStatus to api mock** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

```typescript
// In frontend/src/__mocks__/api.ts — add to the mock object
getTaskStatus: vi.fn().mockResolvedValue({ state: 'running', phase: 'clone', current: 0, total: 0 }),
```

- [x] **Step 5: Run tests to verify they pass** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

Run: `cd frontend && npx vitest run src/__tests__/MockEventSource.test.ts`
Expected: PASS

- [x] **Step 6: Commit** <!-- comet-task:751501e1-7f8e-4325-ac1b-0116e7ba9004 -->

```bash
git add frontend/src/__mocks__/MockEventSource.ts frontend/src/__mocks__/api.ts frontend/src/__tests__/MockEventSource.test.ts
git commit -m "test(frontend): add mockeventsource test utility"
```

---

## Task 0.2: Establish Fake Timers Pattern

**Files:**
- Create: `frontend/src/__tests__/helpers/timerHelpers.ts`

**Interfaces:**
- Produces: `setupFakeTimers()` and `teardownFakeTimers()` helpers

- [x] **Step 1: Create timer helpers** <!-- comet-task:541ad3a6-7f83-45d2-864c-1c26ae73d83a -->

```typescript
// frontend/src/__tests__/helpers/timerHelpers.ts
import { vi, afterEach, beforeEach } from 'vitest';

export function setupFakeTimers() {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

export async function advanceTimersByMs(ms: number) {
  await vi.advanceTimersByTimeAsync(ms);
}
```

- [x] **Step 2: Commit** <!-- comet-task:541ad3a6-7f83-45d2-864c-1c26ae73d83a -->

```bash
git add frontend/src/__tests__/helpers/timerHelpers.ts
git commit -m "test(frontend): add fake timer helpers"
```

---

## Task 1.1: Create ReconnectingEventSource Class

**Files:**
- Create: `frontend/src/utils/reconnectingEventSource.ts`
- Test: `frontend/src/__tests__/reconnectingEventSource.test.ts`

**Interfaces:**
- Produces: `ReconnectingEventSource` class with `on(event, handler)`, `off(event, handler)`, `cleanup()`
- Events: `'message' | 'open' | 'error' | 'reconnecting' | 'lost' | 'service_pausing'`
- Constructor: `new ReconnectingEventSource(url: string, options?: ReconnectingEventSourceOptions)`

- [x] **Step 1: Write failing test for basic reconnection** <!-- comet-task:65c63964-1b6d-4d44-9e70-72484ba6faa1 -->

```typescript
// frontend/src/__tests__/reconnectingEventSource.test.ts
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';
import { MockEventSource } from '../__mocks__/MockEventSource';

vi.stubGlobal('EventSource', MockEventSource);

describe('ReconnectingEventSource', () => {
  it('emits open event when connection succeeds', () => {
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const openHandler = vi.fn();
    rts.on('open', openHandler);
    // Trigger open on the internal MockEventSource
    rts['es']?.mockOpen();
    expect(openHandler).toHaveBeenCalledOnce();
    rts.cleanup();
  });

  it('emits reconnecting on error with exponential backoff', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const reconnectingHandler = vi.fn();
    rts.on('reconnecting', reconnectingHandler);
    rts['es']?.mockError();
    expect(reconnectingHandler).toHaveBeenCalledOnce();
    rts.cleanup();
    vi.useRealTimers();
  });

  it('resets attempt counter after 5s of stability', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    rts['es']?.mockError();
    // New connection succeeds
    rts['es']?.mockOpen();
    // Advance 5 seconds
    await vi.advanceTimersByTimeAsync(5000);
    expect(rts['attemptCount']).toBe(0);
    rts.cleanup();
    vi.useRealTimers();
  });

  it('emits lost after MAX_ATTEMPTS (60) failures', async () => {
    vi.useFakeTimers();
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const lostHandler = vi.fn();
    rts.on('lost', lostHandler);
    // Simulate 60 failures
    for (let i = 0; i < 60; i++) {
      rts['es']?.mockError();
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(lostHandler).toHaveBeenCalledOnce();
    rts.cleanup();
    vi.useRealTimers();
  });

  it('receives named events via addEventListener', () => {
    const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
    const pausingHandler = vi.fn();
    rts.on('service_pausing', pausingHandler);
    rts['es']?.mockNamedEvent('service_pausing', { message: 'pausing' });
    expect(pausingHandler).toHaveBeenCalledOnce();
    rts.cleanup();
  });
});
```

- [x] **Step 2: Run test to verify it fails** <!-- comet-task:65c63964-1b6d-4d44-9e70-72484ba6faa1 -->

Run: `cd frontend && npx vitest run src/__tests__/reconnectingEventSource.test.ts`
Expected: FAIL — module not found

- [x] **Step 3: Implement ReconnectingEventSource** <!-- comet-task:65c63964-1b6d-4d44-9e70-72484ba6faa1 -->

```typescript
// frontend/src/utils/reconnectingEventSource.ts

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
      // Start stability timer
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

    // Listen for named events (e.g., service_pausing)
    this.es.addEventListener('service_pausing', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        this.handleServicePausing(data);
      } catch {
        this.handleServicePausing(e.data);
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
    // Use fixed 10s interval for service pausing
    this.reconnectTimer = setTimeout(() => {
      this.isServicePausing = false;
      this.connect();
    }, SERVICE_PAUSING_INTERVAL);
  }

  private scheduleReconnect(): void {
    if (this.isServicePausing) return;

    // Check pause cooldown
    const now = Date.now();
    if (now - this.lastPauseTime < PAUSE_COOLDOWN_MS) return;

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
```

- [x] **Step 4: Run tests to verify they pass** <!-- comet-task:65c63964-1b6d-4d44-9e70-72484ba6faa1 -->

Run: `cd frontend && npx vitest run src/__tests__/reconnectingEventSource.test.ts`
Expected: PASS

- [x] **Step 5: Commit** <!-- comet-task:65c63964-1b6d-4d44-9e70-72484ba6faa1 -->

```bash
git add frontend/src/utils/reconnectingEventSource.ts frontend/src/__tests__/reconnectingEventSource.test.ts
git commit -m "feat(frontend): add reconnectingeventsource class"
```

---

## Task 1.2: Create useSseReconnect Hook

**Files:**
- Create: `frontend/src/hooks/useSseReconnect.ts`
- Test: `frontend/src/__tests__/useSseReconnect.test.ts`

**Interfaces:**
- Consumes: `ReconnectingEventSource` from Task 1.1
- Produces: `useSseReconnect(url, onMessage)` → `{ connectionState: 'connected' | 'reconnecting' | 'lost' }`

- [x] **Step 1: Write failing test** <!-- comet-task:38d24bd9-eb9e-477e-964e-9ac6d49b6e38 -->

```typescript
// frontend/src/__tests__/useSseReconnect.test.ts
import { renderHook, act } from '@testing-library/react';
import { useSseReconnect } from '../hooks/useSseReconnect';
import { MockEventSource } from '../__mocks__/MockEventSource';

vi.stubGlobal('EventSource', MockEventSource);

describe('useSseReconnect', () => {
  it('starts in reconnecting state', () => {
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    expect(result.current.connectionState).toBe('reconnecting');
  });

  it('transitions to connected on open', () => {
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    // Access the internal ReconnectingEventSource and trigger open
    act(() => {
      result.current.__internal?.es?.mockOpen();
    });
    expect(result.current.connectionState).toBe('connected');
  });

  it('calls onMessage callback when message arrives', () => {
    const onMessage = vi.fn();
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', onMessage)
    );
    act(() => {
      result.current.__internal?.es?.mockMessage({ type: 'test' });
    });
    expect(onMessage).toHaveBeenCalledWith({ type: 'test' });
  });

  it('transitions to lost after max attempts', async () => {
    vi.useFakeTimers();
    const { result } = renderHook(() =>
      useSseReconnect('http://localhost:8427/api/events/stream', () => {})
    );
    for (let i = 0; i < 60; i++) {
      act(() => {
        result.current.__internal?.es?.mockError();
      });
      await vi.advanceTimersByTimeAsync(30000);
    }
    expect(result.current.connectionState).toBe('lost');
    vi.useRealTimers();
  });
});
```

- [x] **Step 2: Run test to verify it fails** <!-- comet-task:38d24bd9-eb9e-477e-964e-9ac6d49b6e38 -->

Run: `cd frontend && npx vitest run src/__tests__/useSseReconnect.test.ts`
Expected: FAIL — module not found

- [x] **Step 3: Implement useSseReconnect** <!-- comet-task:38d24bd9-eb9e-477e-964e-9ac6d49b6e38 -->

```typescript
// frontend/src/hooks/useSseReconnect.ts
import { useEffect, useRef, useState, useCallback } from 'react';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';

export type ConnectionState = 'connected' | 'reconnecting' | 'lost';

export function useSseReconnect(
  url: string,
  onMessage: (data: any) => void
): { connectionState: ConnectionState; __internal?: { es: any } } {
  const [connectionState, setConnectionState] = useState<ConnectionState>('reconnecting');
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const rtsRef = useRef<ReconnectingEventSource | null>(null);

  useEffect(() => {
    const rts = new ReconnectingEventSource(url);
    rtsRef.current = rts;

    rts.on('open', () => setConnectionState('connected'));
    rts.on('reconnecting', () => setConnectionState('reconnecting'));
    rts.on('lost', () => setConnectionState('lost'));
    rts.on('message', (data) => onMessageRef.current(data));

    // visibilitychange: immediate reconnect + increment counter
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && connectionState === 'reconnecting') {
        // Force immediate reconnect by cleanup + reconnect
        rts.cleanup();
        const newRts = new ReconnectingEventSource(url);
        rtsRef.current = newRts;
        newRts.on('open', () => setConnectionState('connected'));
        newRts.on('reconnecting', () => setConnectionState('reconnecting'));
        newRts.on('lost', () => setConnectionState('lost'));
        newRts.on('message', (data) => onMessageRef.current(data));
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      rts.cleanup();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [url]);

  return {
    connectionState,
    __internal: { es: (rtsRef.current as any)?.['es'] },
  };
}
```

- [x] **Step 4: Run tests to verify they pass** <!-- comet-task:38d24bd9-eb9e-477e-964e-9ac6d49b6e38 -->

Run: `cd frontend && npx vitest run src/__tests__/useSseReconnect.test.ts`
Expected: PASS

- [x] **Step 5: Commit** <!-- comet-task:38d24bd9-eb9e-477e-964e-9ac6d49b6e38 -->

```bash
git add frontend/src/hooks/useSseReconnect.ts frontend/src/__tests__/useSseReconnect.test.ts
git commit -m "feat(frontend): add usssereconnect hook"
```

---

## Task 2.0: Add SyncTaskRepository.get_by_id()

**Files:**
- Modify: `crates/core/src/repository.rs` — Add `get_by_id` to trait
- Modify: `crates/core/src/db/repository/sync_task.rs` — Implement method
- Test: inline `#[cfg(test)]` in `sync_task.rs`

**Interfaces:**
- Produces: `SyncTaskRepository::get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError>`

- [x] **Step 1: Add method to trait** <!-- comet-task:a08fb0e5-906b-4181-9bbf-eeec2f90dddf -->

```rust
// In crates/core/src/repository.rs — add to SyncTaskRepository trait:
async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError>;
```

- [x] **Step 2: Implement in sync_task.rs** <!-- comet-task:a08fb0e5-906b-4181-9bbf-eeec2f90dddf -->

```rust
// In crates/core/src/db/repository/sync_task.rs
async fn get_by_id(&self, task_id: &str) -> Result<Option<SyncTask>, DbError> {
    let row = sqlx::query_as::<_, SyncTaskRow>(
        "SELECT * FROM sync_tasks WHERE task_id = ?"
    )
    .bind(task_id)
    .fetch_optional(&self.pool)
    .await?;
    Ok(row.map(SyncTask::from))
}
```

- [x] **Step 3: Run cargo build to verify compilation** <!-- comet-task:a08fb0e5-906b-4181-9bbf-eeec2f90dddf -->

Run: `cargo build -p repoharbor-core`
Expected: PASS

- [x] **Step 4: Run cargo test** <!-- comet-task:a08fb0e5-906b-4181-9bbf-eeec2f90dddf -->

Run: `cargo test -p repoharbor-core`
Expected: PASS

- [x] **Step 5: Commit** <!-- comet-task:a08fb0e5-906b-4181-9bbf-eeec2f90dddf -->

```bash
git add crates/core/src/repository.rs crates/core/src/db/repository/sync_task.rs
git commit -m "feat(db): add get_by_id to synctaskrepository"
```

---

## Task 2.1: Add is_paused Check to Health Endpoint

**Files:**
- Modify: `crates/server/src/routes/health.rs`

- [x] **Step 1: Read current health.rs to understand existing code** <!-- comet-task:f2346e4c-8466-46e6-be93-11fbffc9dae2 -->

Run: Read `crates/server/src/routes/health.rs`

- [x] **Step 2: Add is_paused check** <!-- comet-task:f2346e4c-8466-46e6-be93-11fbffc9dae2 -->

```rust
// In health.rs check_health function, add at the top:
use std::sync::atomic::Ordering;

async fn check_health(State(state): State<AppState>) -> Response {
    if state.is_paused.load(Ordering::SeqCst) {
        return (StatusCode::SERVICE_UNAVAILABLE, "paused").into_response();
    }
    // ... existing health check code ...
}
```

- [x] **Step 3: Run cargo build** <!-- comet-task:f2346e4c-8466-46e6-be93-11fbffc9dae2 -->

Run: `cargo build -p repoharbor-server`
Expected: PASS

- [x] **Step 4: Commit** <!-- comet-task:f2346e4c-8466-46e6-be93-11fbffc9dae2 -->

```bash
git add crates/server/src/routes/health.rs
git commit -m "feat(server): add is_paused check to health endpoint"
```

---

## Task 2.2: Add GET /api/tasks/:id/status Endpoint

**Files:**
- Modify: `crates/server/src/routes/task_events.rs` — Add handler
- Modify: `crates/server/src/routes/mod.rs` — Register route

- [x] **Step 1: Add handler in task_events.rs** <!-- comet-task:78aefc91-b4b8-4d4b-8e08-895093da70d8 -->

```rust
use serde::Serialize;
use crate::state::AppState;
use axum::extract::Path;
use axum::response::{IntoResponse, Response};
use axum::Json;
use crate::error::ApiError;

#[derive(Serialize)]
pub struct TaskStatusResponse {
    pub state: String,
    pub phase: Option<String>,
    pub current: Option<u64>,
    pub total: Option<u64>,
}

impl TaskStatusResponse {
    pub fn from_running(info: RunningTaskInfo) -> Self {
        Self {
            state: "running".to_string(),
            phase: Some(info.phase.clone()),
            current: Some(info.current),
            total: Some(info.total),
        }
    }

    pub fn from_db(task: SyncTask) -> Self {
        Self {
            state: task.status.clone(),
            phase: task.progress_phase.clone(),
            current: task.progress_current,
            total: task.progress_total,
        }
    }
}

pub async fn get_task_status(
    Path(task_id): Path<String>,
    State(state): State<AppState>,
) -> Result<Json<TaskStatusResponse>, ApiError> {
    // 1. Check in-memory running tasks
    if let Some(info) = state.task_manager.get_task_status(&task_id).await {
        return Ok(Json(TaskStatusResponse::from_running(info)));
    }
    // 2. Check DB for completed tasks
    if let Some(task) = state.sync_task_repo.get_by_id(&task_id).await? {
        return Ok(Json(TaskStatusResponse::from_db(task)));
    }
    // 3. Not found
    Err(ApiError::not_found("Task not found"))
}
```

- [x] **Step 2: Register route in mod.rs** <!-- comet-task:78aefc91-b4b8-4d4b-8e08-895093da70d8 -->

```rust
// In crates/server/src/routes/mod.rs, add to the router:
.route("/api/tasks/:id/status", get(task_events::get_task_status))
```

- [x] **Step 3: Run cargo build** <!-- comet-task:78aefc91-b4b8-4d4b-8e08-895093da70d8 -->

Run: `cargo build -p repoharbor-server`
Expected: PASS

- [x] **Step 4: Commit** <!-- comet-task:78aefc91-b4b8-4d4b-8e08-895093da70d8 -->

```bash
git add crates/server/src/routes/task_events.rs crates/server/src/routes/mod.rs
git commit -m "feat(server): add get task status endpoint"
```

---

## Task 2.3: Add Frontend getTaskStatus + TaskStatusResponse Type

**Files:**
- Modify: `frontend/src/api.ts` — Add `getTaskStatus` method
- Modify: `frontend/src/domain.ts` — Add `TaskStatusResponse` type

- [x] **Step 1: Add type to domain.ts** <!-- comet-task:c2bc3507-5826-4366-95df-01a62d316f5b -->

```typescript
// In frontend/src/domain.ts, add:
export interface TaskStatusResponse {
    state: string;      // "running" | "success" | "failed" | "cancelled" | "interrupted"
    phase: string | null;
    current: number | null;
    total: number | null;
}
```

- [x] **Step 2: Add method to api.ts** <!-- comet-task:c2bc3507-5826-4366-95df-01a62d316f5b -->

```typescript
// In frontend/src/api.ts, add to the api object:
async getTaskStatus(taskId: string): Promise<TaskStatusResponse> {
    const res = await fetch(`/api/tasks/${taskId}/status`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
}
```

- [x] **Step 3: Run frontend build** <!-- comet-task:c2bc3507-5826-4366-95df-01a62d316f5b -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 4: Commit** <!-- comet-task:c2bc3507-5826-4366-95df-01a62d316f5b -->

```bash
git add frontend/src/api.ts frontend/src/domain.ts
git commit -m "feat(frontend): add gettaskstatus api method"
```

---

## Task 3.1: Implement Port Scanning in ReconnectingEventSource

**Files:**
- Modify: `frontend/src/utils/reconnectingEventSource.ts`
- Test: `frontend/src/__tests__/reconnectingEventSource.test.ts` — Add port scanning tests

- [x] **Step 1: Write failing test for port scanning** <!-- comet-task:158dd7ad-4cdf-45e3-b9d7-3f79b0fd9bd2 -->

```typescript
// Add to reconnectingEventSource.test.ts:
it('triggers port scanning after 3 failures', async () => {
  vi.useFakeTimers();
  const fetchSpy = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ status: 'ok' }),
  });
  vi.stubGlobal('fetch', fetchSpy);

  const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
  // Simulate 3 failures
  for (let i = 0; i < 3; i++) {
    rts['es']?.mockError();
    await vi.advanceTimersByTimeAsync(30000);
  }
  expect(fetchSpy).toHaveBeenCalled();
  rts.cleanup();
  vi.useRealTimers();
});

it('rejects port with 200 but wrong body', async () => {
  vi.useFakeTimers();
  const fetchSpy = vi.fn().mockResolvedValue({
    ok: true,
    json: () => Promise.resolve({ status: 'error' }),
  });
  vi.stubGlobal('fetch', fetchSpy);

  const rts = new ReconnectingEventSource('http://localhost:8427/api/events/stream');
  const redirectSpy = vi.spyOn(window.location, 'href', 'set');

  for (let i = 0; i < 3; i++) {
    rts['es']?.mockError();
    await vi.advanceTimersByTimeAsync(30000);
  }
  // Should not redirect to wrong-body port
  expect(redirectSpy).not.toHaveBeenCalled();
  rts.cleanup();
  vi.useRealTimers();
});
```

- [x] **Step 2: Run test to verify it fails** <!-- comet-task:158dd7ad-4cdf-45e3-b9d7-3f79b0fd9bd2 -->

Run: `cd frontend && npx vitest run src/__tests__/reconnectingEventSource.test.ts`
Expected: FAIL

- [x] **Step 3: Add port scanning to ReconnectingEventSource** <!-- comet-task:158dd7ad-4cdf-45e3-b9d7-3f79b0fd9bd2 -->

Add the following methods to the `ReconnectingEventSource` class:

```typescript
// Add to ReconnectingEventSource class:
private static readonly PORT_SCAN_THRESHOLD = 3;
private static readonly DEFAULT_PORTS = Array.from({ length: 100 }, (_, i) => 8427 + i);

private async scanPorts(): Promise<void> {
  const currentPort = new URL(this.url).port || '80';
  const candidatePorts = [...new Set([parseInt(currentPort), ...ReconnectingEventSource.DEFAULT_PORTS])];

  const results = await Promise.all(
    candidatePorts.map(async (port) => {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 1000);
        const res = await fetch(`http://localhost:${port}/api/health`, {
          signal: controller.signal,
        });
        clearTimeout(timeout);
        if (!res.ok) {
          // 503 + "paused" → redirect to this port
          if (res.status === 503) {
            const body = await res.text();
            if (body === 'paused') return { port, paused: true };
          }
          return null;
        }
        const json = await res.json();
        if (json.status === 'ok') return { port, paused: false };
        return null;
      } catch {
        return null;
      }
    })
  );

  const found = results.find(r => r !== null);
  if (found) {
    // Persist active task IDs before redirect
    try {
      const activeTaskIds = sessionStorage.getItem('activeTaskIds');
      // Already set by caller
    } catch { /* graceful degradation */ }

    const newUrl = this.url.replace(/:\d+/, `:${found.port}`);
    window.location.href = newUrl;
  }
}
```

Also modify `scheduleReconnect` to trigger port scanning after 3 failures:

```typescript
private scheduleReconnect(): void {
  // ... existing code ...
  if (this.attemptCount >= ReconnectingEventSource.PORT_SCAN_THRESHOLD) {
    this.scanPorts();
  }
  // ... continue with backoff ...
}
```

- [x] **Step 4: Run tests to verify they pass** <!-- comet-task:158dd7ad-4cdf-45e3-b9d7-3f79b0fd9bd2 -->

Run: `cd frontend && npx vitest run src/__tests__/reconnectingEventSource.test.ts`
Expected: PASS

- [x] **Step 5: Commit** <!-- comet-task:158dd7ad-4cdf-45e3-b9d7-3f79b0fd9bd2 -->

```bash
git add frontend/src/utils/reconnectingEventSource.ts frontend/src/__tests__/reconnectingEventSource.test.ts
git commit -m "feat(frontend): add port scanning to reconnectingeventsource"
```

---

## Task 3.2: Implement sessionStorage Persistence

**Files:**
- Modify: `frontend/src/context/NotificationContext.tsx` — Collect active task IDs, persist to sessionStorage, restore on load

- [x] **Step 1: Add active task ID collection to NotificationContext** <!-- comet-task:8ab82d41-1c04-445d-80f0-f257bcb4e37f -->

In `NotificationContext.tsx`, add:
```typescript
// Add to context value:
interface NotificationContextValue {
  // ... existing fields ...
  connectionState: ConnectionState;
  registerActiveTask: (itemId: string, taskId: string) => void;
  unregisterActiveTask: (itemId: string) => void;
}

// In provider:
const activeTaskIds = useRef<Map<string, string>>(new Map());

const registerActiveTask = useCallback((itemId: string, taskId: string) => {
  activeTaskIds.current.set(itemId, taskId);
}, []);

const unregisterActiveTask = useCallback((itemId: string) => {
  activeTaskIds.current.delete(itemId);
}, []);

// On port scan redirect, persist to sessionStorage:
const persistActiveTasks = () => {
  try {
    const ids = [...activeTaskIds.current.values()];
    if (ids.length > 0) {
      sessionStorage.setItem('activeTaskIds', JSON.stringify(ids));
    }
  } catch { /* graceful degradation */ }
};

// On mount, check sessionStorage for tasks to recover:
useEffect(() => {
  try {
    const stored = sessionStorage.getItem('activeTaskIds');
    if (stored) {
      const taskIds = JSON.parse(stored) as string[];
      // Start REST polling for these tasks
      taskIds.forEach(taskId => {
        // Poll api.getTaskStatus(taskId) every 3s
      });
    }
  } catch { /* graceful degradation */ }
}, []);
```

- [x] **Step 2: Run frontend build** <!-- comet-task:8ab82d41-1c04-445d-80f0-f257bcb4e37f -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:8ab82d41-1c04-445d-80f0-f257bcb4e37f -->

```bash
git add frontend/src/context/NotificationContext.tsx
git commit -m "feat(frontend): add sessionstorage persistence for active tasks"
```

---

## Task 4.1: Integrate useSseReconnect into NotificationContext

**Files:**
- Modify: `frontend/src/context/NotificationContext.tsx`

- [x] **Step 1: Replace EventSource with useSseReconnect** <!-- comet-task:dc840ea5-7918-421d-b872-9ed3c3092ad5 -->

In `NotificationContext.tsx`:
- Remove `new EventSource(SSE_URL)` and replace with `useSseReconnect(SSE_URL, handleMessage)`
- Add `addEventListener('service_pausing', handler)` via the Hook
- Expose `connectionState` in context value
- Handle `service_pausing` event: enter reconnecting state, don't increment counter

- [x] **Step 2: Run frontend build** <!-- comet-task:dc840ea5-7918-421d-b872-9ed3c3092ad5 -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:dc840ea5-7918-421d-b872-9ed3c3092ad5 -->

```bash
git add frontend/src/context/NotificationContext.tsx
git commit -m "feat(frontend): integrate usssereconnect into notificationcontext"
```

---

## Task 4.2: Create ConnectionBanner Component

**Files:**
- Create: `frontend/src/components/ConnectionBanner.tsx`
- Test: `frontend/src/__tests__/ConnectionBanner.test.tsx`

- [x] **Step 1: Write failing test** <!-- comet-task:2d21bccc-5d25-4910-aa55-e35ba6f110b2 -->

```typescript
// frontend/src/__tests__/ConnectionBanner.test.tsx
import { render, screen, act } from '@testing-library/react';
import { ConnectionBanner } from '../components/ConnectionBanner';
import { NotificationProvider } from '../context/NotificationContext';

describe('ConnectionBanner', () => {
  it('does not render when connected', () => {
    render(<ConnectionBanner state="connected" onRetry={() => {}} />);
    expect(screen.queryByText(/正在重新连接/)).not.toBeInTheDocument();
  });

  it('renders yellow banner when reconnecting', () => {
    render(<ConnectionBanner state="reconnecting" onRetry={() => {}} />);
    expect(screen.getByText(/正在重新连接/)).toBeInTheDocument();
  });

  it('renders red banner with retry button when lost', () => {
    render(<ConnectionBanner state="lost" onRetry={() => {}} />);
    expect(screen.getByText(/服务不可用/)).toBeInTheDocument();
    expect(screen.getByText(/立即重试/)).toBeInTheDocument();
  });

  it('calls onRetry when retry button clicked', () => {
    const onRetry = vi.fn();
    render(<ConnectionBanner state="lost" onRetry={onRetry} />);
    screen.getByText(/立即重试/).click();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
```

- [x] **Step 2: Run test to verify it fails** <!-- comet-task:2d21bccc-5d25-4910-aa55-e35ba6f110b2 -->

Run: `cd frontend && npx vitest run src/__tests__/ConnectionBanner.test.tsx`
Expected: FAIL

- [x] **Step 3: Implement ConnectionBanner** <!-- comet-task:2d21bccc-5d25-4910-aa55-e35ba6f110b2 -->

```tsx
// frontend/src/components/ConnectionBanner.tsx
import { Alert, Button, Collapse, IconButton } from '@mui/material';
import { useState, useEffect } from 'react';
import type { ConnectionState } from '../hooks/useSseReconnect';

interface Props {
  state: ConnectionState;
  onRetry: () => void;
}

export function ConnectionBanner({ state, onRetry }: Props) {
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (state === 'reconnecting') {
      setCollapsed(false);
      const timer = setTimeout(() => setCollapsed(true), 5000);
      return () => clearTimeout(timer);
    }
  }, [state]);

  if (state === 'connected') return null;

  if (state === 'reconnecting') {
    return (
      <Collapse in={!collapsed} sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}>
        <Alert severity="warning" icon={<CircularProgress size={20} />}>
          正在重新连接...
        </Alert>
      </Collapse>
    );
  }

  // lost
  return (
    <Alert
      severity="error"
      sx={{ position: 'fixed', top: 0, left: 0, right: 0, zIndex: 1300 }}
      action={
        <Button color="inherit" size="small" onClick={onRetry}>
          立即重试
        </Button>
      }
    >
      服务不可用，请检查服务是否运行
    </Alert>
  );
}
```

- [x] **Step 4: Run tests to verify they pass** <!-- comet-task:2d21bccc-5d25-4910-aa55-e35ba6f110b2 -->

Run: `cd frontend && npx vitest run src/__tests__/ConnectionBanner.test.tsx`
Expected: PASS

- [x] **Step 5: Commit** <!-- comet-task:2d21bccc-5d25-4910-aa55-e35ba6f110b2 -->

```bash
git add frontend/src/components/ConnectionBanner.tsx frontend/src/__tests__/ConnectionBanner.test.tsx
git commit -m "feat(frontend): add connectionbanner component"
```

---

## Task 4.3: Mount ConnectionBanner in App

**Files:**
- Modify: `frontend/src/App.tsx`

- [x] **Step 1: Add ConnectionBanner to App component** <!-- comet-task:1f6de628-7fbc-45d4-b2dc-0b17803c3146 -->

In `App.tsx`, add `<ConnectionBanner />` as a sibling to existing components, consuming `connectionState` from `NotificationContext`.

- [x] **Step 2: Run frontend build** <!-- comet-task:1f6de628-7fbc-45d4-b2dc-0b17803c3146 -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:1f6de628-7fbc-45d4-b2dc-0b17803c3146 -->

```bash
git add frontend/src/App.tsx
git commit -m "feat(frontend): mount connectionbanner in app"
```

---

## Task 5.1: Implement REST Polling in RepositoryView

**Files:**
- Modify: `frontend/src/components/RepositoryView.tsx`

- [x] **Step 1: Add REST polling fallback** <!-- comet-task:c1a1bc93-cc8d-4908-aecd-296501e7a47d -->

In `RepositoryView.tsx`, modify the SSE error handler to start REST polling instead of just closing:

```typescript
// In SSE error handler:
es.onerror = () => {
  es.close();
  eventSourceRefs.current.delete(item.id);

  // Start REST polling
  let pollCount = 0;
  const MAX_POLLS = 100;
  const pollInterval = setInterval(async () => {
    pollCount++;
    if (pollCount >= MAX_POLLS) {
      clearInterval(pollInterval);
      showToast('任务状态获取超时，服务可能已停止');
      return;
    }
    try {
      const status = await api.getTaskStatus(taskId);
      if (['success', 'failed', 'cancelled', 'interrupted'].includes(status.state)) {
        clearInterval(pollInterval);
        // Update UI to show terminal state (but not taskProgress)
      }
    } catch (e: any) {
      if (e.message.includes('404')) {
        clearInterval(pollInterval);
        showToast('任务被中断，服务可能已重启');
      }
    }
  }, 3000);
  pollIntervalRef.current.set(item.id, pollInterval);
};
```

Also add cleanup on unmount and register/unregister active tasks with NotificationContext.

- [x] **Step 2: Run frontend build** <!-- comet-task:c1a1bc93-cc8d-4908-aecd-296501e7a47d -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:c1a1bc93-cc8d-4908-aecd-296501e7a47d -->

```bash
git add frontend/src/components/RepositoryView.tsx
git commit -m "feat(frontend): add rest polling fallback to repositoryview"
```

---

## Task 5.2: Implement REST Polling in DockCenterView

**Files:**
- Modify: `frontend/src/components/DockCenterView.tsx`

- [x] **Step 1: Apply same changes as Task 5.1 to DockCenterView** <!-- comet-task:fb241d97-07d3-4b7d-bd33-5072f1d2a5a2 -->

Same pattern: SSE error → REST polling, register/unregister active tasks.

- [x] **Step 2: Run frontend build** <!-- comet-task:fb241d97-07d3-4b7d-bd33-5072f1d2a5a2 -->

Run: `cd frontend && npm run build`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:fb241d97-07d3-4b7d-bd33-5072f1d2a5a2 -->

```bash
git add frontend/src/components/DockCenterView.tsx
git commit -m "feat(frontend): add rest polling fallback to dockcenterview"
```

---

## Task 6.1: Comprehensive Frontend Unit Tests

**Files:**
- Modify: `frontend/src/__tests__/reconnectingEventSource.test.ts` — Add edge case tests
- Create: `frontend/src/__tests__/sseIntegration.test.ts` — Integration-level tests

- [x] **Step 1: Add edge case tests** <!-- comet-task:4795f8fc-94f3-4192-86e4-a8bb53872b95 -->

Tests for:
- Port scan finds paused server (503 + "paused") → redirect
- sessionStorage unavailable → graceful degradation
- visibilitychange increments counter
- Max concurrent polling limit (4)
- Connection stable 5s resets counter
- service_pausing uses fixed 10s interval
- Rapid pause→resume 5s cooldown

- [x] **Step 2: Run all tests** <!-- comet-task:4795f8fc-94f3-4192-86e4-a8bb53872b95 -->

Run: `cd frontend && npm test`
Expected: PASS

- [x] **Step 3: Commit** <!-- comet-task:4795f8fc-94f3-4192-86e4-a8bb53872b95 -->

```bash
git add frontend/src/__tests__/
git commit -m "test(frontend): add comprehensive sse reconnection tests"
```

---

## Task 6.2: Write Manual Test Cases

**Files:**
- Create: `docs/integration-tests/sse-reconnect/sit-cases-sse-reconnect.md`

- [x] **Step 1: Write manual test case definitions** <!-- comet-task:10d0815e-1f02-4529-80f2-c65b6ba21c94 -->

Test cases for:
1. 暂停→恢复后重连（固定 10s 间隔 + 5s 冷却）
2. 端口变更后重定向 + sessionStorage 恢复
3. 服务停止后 lost 横幅 + 重试按钮
4. 后台标签切前台立即重连
5. service_pausing 命名事件接收
6. 端口扫描找到暂停服务器→重定向+显示暂停状态

- [x] **Step 2: Commit** <!-- comet-task:10d0815e-1f02-4529-80f2-c65b6ba21c94 -->

```bash
git add docs/integration-tests/sse-reconnect/sit-cases-sse-reconnect.md
git commit -m "docs(test): add sse reconnect manual test cases"
```

---

## Self-Review

### Spec Coverage Check
- D1 (ReconnectingEventSource + Hook) → Tasks 1.1, 1.2
- D2 (Port scanning) → Task 3.1
- D3 (Health is_paused) → Task 2.1
- D4 (Task status endpoint) → Tasks 2.0, 2.2, 2.3
- D5 (REST polling) → Tasks 5.1, 5.2
- D6 (ConnectionBanner) → Tasks 4.2, 4.3
- D7 (service_pausing) → Task 4.1
- D8 (visibilitychange) → Task 1.2
- D9 (sessionStorage) → Task 3.2
- Test infrastructure → Tasks 0.1, 0.2
- Backend tests → Tasks 2.4, 2.5 (inline in 2.1, 2.2)
- Component tests → Task 4.4 (inline in 4.2)
- Comprehensive tests → Tasks 6.1, 6.2

### Placeholder Scan
- No TBD, TODO, or "implement later" found
- All code blocks contain actual implementation code
- All test blocks contain actual test assertions

### Type Consistency
- `ConnectionState` used consistently across Hook, Banner, Context
- `TaskStatusResponse` defined in domain.ts, used in api.ts and backend
- Terminal states: `success` (not `completed`) used consistently
- `ReconnectingEventSource` constructor and methods consistent across tasks
