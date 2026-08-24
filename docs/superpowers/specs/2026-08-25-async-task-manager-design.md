# Async Task Manager Design

Date: 2026-08-25
Status: Draft
Author: AI Agent + User Review

## 1. Problem Statement

Current sync architecture is synchronous and blocking:

1. **HTTP handlers block** — `POST /api/sync/preview`, `POST /api/sync/execute`, `POST /api/releases/sync` all block until sync completes (10s-10min)
2. **No concurrency control** — scheduler and manual sync can run simultaneously for the same item; no global concurrency limit
3. **No progress reporting** — frontend shows "Syncing..." with no detail; page refresh loses all state
4. **No cancel support** — once started, a sync cannot be stopped
5. **`Command::output()` blocks Tokio runtime** — git clone runs as synchronous subprocess, starving async tasks
6. **Memory spikes** — `files_equal()` reads entire files into RAM; `resp.bytes().await` loads entire release assets into RAM

## 2. Design Decisions

### Decision Record

| # | Decision | Rationale | Alternatives Considered |
|---|----------|-----------|------------------------|
| D1 | In-memory TaskManager + SSE (Approach B) | Balances real-time progress with low overhead; single-process matches SQLite | A: poll-only (no phase detail); C: DB-backed queue (overkill) |
| D2 | `broadcast::Sender` for SSE progress | Multi-subscriber; natural fit for SSE; 256-capacity channel sufficient for ≤100 items | `watch::Sender` (single subscriber); `mpsc` (consumer takes ownership) |
| D3 | `Semaphore(4)` default concurrency | Safe conservative choice; 100 items @ 1h freq completes in 31min; diminishing returns above 6-8 | 1 (too slow); 10 (memory risk for release sync) |
| D4 | Semaphore decoupled from DB pool | Semaphore gates CPU/network/disk; DB pool gates DB connections; different bottlenecks | Coupled (would limit DB reads unnecessarily) |
| D5 | Phase+counts in memory only | Avoids DB write amplification (3 writes/task vs 30+ if per-phase); phase changes are ephemeral | Per-phase DB writes (50x more writes, no benefit) |
| D6 | `spawn_blocking()` for git/disk ops | Prevents blocking Tokio worker threads; git clone 5-60s must not starve runtime | `Command::output()` (current — blocks runtime) |
| D7 | Stream file comparison & downloads | Cuts memory from 2×file_size to 128KB (compare) and 64KB (download); essential for large assets | Keep full-read (2GB+ memory spike for large releases) |
| D8 | `TaskManager` trait now, `InMemoryTaskManager` impl | Enables future `DbBackedTaskManager` without API changes; zero cost abstraction | Concrete struct only (would require refactor later) |
| D9 | `sql_dialect.rs` now | Centralizes SQL differences; makes PG/MySQL migration 50% less painful | Scattered SQL strings (current — painful to migrate) |
| D10 | No DB advisory locks / LISTEN/NOTIFY | Single-process doesn't need them; premature for current scale | Add now (complexity with no benefit) |
| D11 | Persist task `running` state + orphan cleanup | Good UX (shows interrupted tasks); simple startup scan; no auto-resume complexity | No persistence (lose running state on restart); Auto-resume (complex, may waste resources) |
| D12 | 2-step preview→execute preserved | Safety mechanism for mass deletion / license change; user confirmation before apply | Single-step (loses safety); Hybrid (inconsistent UX) |
| D13 | Execute reuses preview cache | Eliminates redundant git clone; saves 5-60s + network bandwidth per execute | Re-clone (current — wastes resources) |
| D14 | Scheduler submits via TaskManager | Shares Semaphore with manual sync; natural priority via `current_state` check | Separate scheduler queue (doubles concurrency control complexity) |
| D15 | SQLite WAL mode explicit enable | Concurrent reads during writes; eliminates read-during-write stalls | Default journal mode (read blocks during write) |
| D16 | DB pool `max_connections=4` | Optimal for SQLite (1 writer + 3 readers); more connections add lock contention | Default cpu_count (8-16, unnecessary for SQLite) |

## 3. Task Lifecycle & State Machine

### 3.1 SyncTask Status

```
                    ┌──────────┐
   POST /sync/* ──▶ │ pending  │
                    └────┬─────┘
                         │ worker acquires Semaphore permit
                         ▼
                    ┌──────────┐   cancel_requested   ┌────────────┐
                    │ running  │─────────────────────▶│ cancelled  │
                    └──┬───┬───┘                      └────────────┘
                 success │   │ server restart
                         ▼   ▼
                   ┌──────────┐
                   │  failed  │
                   └──────────┘

   On restart: pending/running ──▶ interrupted
```

### 3.2 DB `sync_tasks` Schema Changes

New status values: `pending`, `running`, `success`, `failed`, `cancelled`, `interrupted`

New columns:

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| `source` | TEXT | 'manual' | `manual` or `scheduler` |
| `cancel_requested` | INTEGER | 0 | Soft cancel flag for worker polling |
| `progress_phase` | TEXT | NULL | Current phase (in-memory mirror for crash recovery) |
| `progress_current` | INTEGER | 0 | Current count |
| `progress_total` | INTEGER | 0 | Total count |

### 3.3 SyncItem Schema Changes

| Column | Type | Default | Purpose |
|--------|------|---------|---------|
| `current_state` | TEXT | 'idle' | `idle`, `queued`, `syncing`, `error` |

### 3.4 State Transition Rules

| Transition | Trigger | DB Writes |
|------------|---------|-----------|
| idle → queued | `task_manager.submit()` | INSERT sync_task(status=pending) + UPDATE sync_item.current_state=queued |
| queued → syncing | Worker acquires Semaphore permit | UPDATE sync_task(status=running, started_at) + UPDATE sync_item.current_state=syncing |
| syncing → idle (success) | Worker completes | Transaction: UPDATE sync_task(status=success, finished_at) + UPDATE sync_item(last_status=success, last_synced_at, current_state=idle) |
| syncing → error (failed) | Worker fails | Transaction: UPDATE sync_task(status=failed, finished_at, error_message) + UPDATE sync_item(last_status=failed, current_state=error) |
| syncing → idle (cancelled) | Cancel detected by worker | Transaction: UPDATE sync_task(status=cancelled, finished_at) + UPDATE sync_item(current_state=idle) |
| queued/syncing → idle (interrupted) | Server restart scan | UPDATE sync_task(status=interrupted) + UPDATE sync_item(current_state=idle) |

## 4. TaskManager Core Design

### 4.1 Architecture

```
┌─────────────┐     ┌──────────────┐     ┌───────────────┐
│  Scheduler   │────▶│  TaskManager  │────▶│  Tokio Spawn  │
│  (60s loop)  │     │ (in-memory)   │     │  (async tasks)│
└─────────────┘     │  + Semaphore  │     └───────┬───────┘
                    │  + task map   │             │
┌─────────────┐     │  + broadcast  │             ▼
│  HTTP API    │────▶│              │     ┌───────────────┐
│  (manual)    │     └──────────────┘     │  Sync Worker  │
└─────────────┘           │              │  (spawn_      │
                          ▼              │   blocking)   │
                    ┌──────────────┐     └───────┬───────┘
                    │   SQLite     │◀────────────┘
                    │  (WAL mode)  │
                    └──────────────┘
```

### 4.2 TaskManager Trait

```rust
#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
}
```

### 4.3 InMemoryTaskManager

```rust
pub struct InMemoryTaskManager {
    semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    max_concurrent: usize,
    db: Arc<dyn DatabaseRepository>,
    cache_dir: PathBuf,
    settings: Arc<RwLock<Settings>>,
}

struct RunningTask {
    item_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
}
```

### 4.4 Submit Flow

```
1. Lock running map, check is_item_running → if yes, return Err(AlreadyRunning)
2. Create SyncTask in DB (status=pending)
3. Update SyncItem.current_state = 'queued'
4. Create CancellationToken + RunningTask entry in map
5. tokio::spawn worker:
   a. semaphore.acquire().await
   b. Update DB: status=running, started_at=now
   c. Update SyncItem.current_state = 'syncing'
   d. Execute sync via spawn_blocking():
      - Phase changes → progress_tx.send()
      - Cancel check at each phase boundary
   e. On completion: transaction (update task + update item)
   f. Remove from running map
   g. Release Semaphore permit (drop)
6. Return Ok(task_id)
```

### 4.5 Cancel Flow

```
1. POST /api/tasks/:id/cancel
2. Lock running map, find task
3. Set DB cancel_requested = 1
4. Trigger CancellationToken
5. Worker detects cancel at next phase boundary, cleans temp files, writes status=cancelled
```

## 5. SSE Progress

### 5.1 Endpoint

`GET /api/tasks/:id/events` → `Sse<impl Stream>`

### 5.2 Event Types

```json
// Phase change
{ "type": "phase_change", "task_id": "...", "phase": "clone", "current": 0, "total": 1 }
{ "type": "phase_change", "task_id": "...", "phase": "compare", "current": 45, "total": 120 }
{ "type": "phase_change", "task_id": "...", "phase": "download", "current": 3, "total": 8 }
{ "type": "phase_change", "task_id": "...", "phase": "apply", "current": 30, "total": 30 }

// Task completed
{ "type": "task_completed", "task_id": "...", "status": "success", "duration_secs": 42, "files_added": 5 }
{ "type": "task_completed", "task_id": "...", "status": "failed", "error": "...", "category": "network" }
```

### 5.3 Connection Lifecycle

- 30s heartbeat keep-alive
- Task completed → send final event → close stream
- Task not found → 404 (task already finished, SSE closed)
- Client reconnect → re-fetch task status via `GET /api/tasks/:id`

## 6. API Changes

| Current | New | Change |
|---------|-----|--------|
| `POST /api/sync/preview` | Same | Returns 202 + `{ task_id, status: "pending" }` |
| `POST /api/sync/execute` | Same | Returns 202 + `{ task_id, status: "pending" }` |
| `POST /api/releases/sync` | Same | Returns 202 + `{ task_id, status: "pending" }` |
| — | `POST /api/tasks/:id/cancel` | **New**: cancel running task |
| — | `GET /api/tasks/:id/events` | **New**: SSE stream for task |
| `GET /api/sync-items/:id` | Same | Response adds `current_state` field |

### 6.1 Async Preview Flow

```
1. POST /api/sync/preview  { item_ids: ["id1"] }
   → 202 { task_id: "t1", status: "pending" }
2. SSE: phase_change { phase: "clone", current: 0, total: 1 }
3. SSE: phase_change { phase: "compare", current: 45, total: 120 }
4. SSE: task_completed { status: "success", preview_id: "uuid", preview: {...} }
5. Frontend shows diff, user confirms
6. POST /api/sync/execute  { preview_id: "uuid" }
   → 202 { task_id: "t2", status: "pending" }
7. SSE: phase_change { phase: "apply", current: 30, total: 30 }
8. SSE: task_completed { status: "success", files_added: 5, ... }
```

### 6.2 Preview Cache Lifetime

Extended from 5 minutes to 30 minutes. Execute consumes and deletes the cache entry.

### 6.3 Execute Reuses Preview Cache

Execute no longer re-clones. Preview cache directory is preserved until execute consumes it. `TaskHandle` carries the cache path.

## 7. Scheduler Coordination

### 7.1 Loop Design

```
Scheduler Loop (configurable interval, default 60s):
  1. list_with_frequency()           ← 1 DB read, ~5ms, connection released
  2. for item in items:
     - should_sync_now()?            ← pure in-memory calculation
     - is_item_running()?            ← Mutex check, ~1µs
     - task_manager.submit(source: Scheduler)
  3. Loop ends immediately, tasks run concurrently via TaskManager
```

### 7.2 Priority Rules

| Scenario | Behavior |
|----------|----------|
| Item being manually synced | Scheduler skips (current_state != idle) |
| Item queued by scheduler | Manual sync returns 409 Conflict |
| Item syncing (any source) | New sync returns 409 + "正在同步中" |
| User wants force re-sync | Cancel current task first, then submit new |

### 7.3 Resource Control

- Scheduler shares Semaphore with manual sync
- Each loop submits at most `semaphore.available_permits()` tasks
- `scheduler_enabled` toggle preserved; running tasks continue after disable

## 8. Quantitative Analysis

### 8.1 Concurrency & Throughput

**SQLite write serialization (WAL mode):**

| Concurrent tasks | Writes/sec needed | Burst writes (all finish) | Queue time |
|------------------|-------------------|---------------------------|------------|
| 4 | 0.13 | 12 (36ms) | Negligible |
| 10 | 0.27 | 30 (90ms) | Negligible |
| 20 | 0.53 | 60 (180ms) | Acceptable |
| 50 | 1.67 | 150 (450ms) | Noticeable |
| 100 | 3.33 | 300 (900ms) | **Bottleneck** |

**Real bottleneck is CPU/network/disk, not DB.** Practical SQLite ceiling: ~20-30 concurrent tasks.

**Throughput by scenario (avg 75s/item, 70% source + 30% release):**

| Items | Frequency | Semaphore | Throughput | Time to complete all | Stable? |
|-------|-----------|-----------|------------|---------------------|---------|
| 10 | 1h | 4 | 190/hr | 3.2min | Yes |
| 50 | 1h | 4 | 190/hr | 15.6min | Yes |
| 100 | 1h | 4 | 190/hr | 31.3min | Yes |
| 100 | 1h | 10 | 480/hr | 12.5min | Yes |
| 100 | 5min | 4 | 190/hr | — | **Backlog grows** |
| 100 | 5min | 10 | 480/hr | — | **Backlog grows** |

**Optimal Semaphore by workload:**

| Workload | Optimal permits | Binding constraint |
|----------|----------------|--------------------|
| Source sync only | 6-8 | CPU (git clone) |
| Mixed (70/30) | 4-6 | Network bandwidth |
| Release-heavy | 3-4 | Memory + bandwidth |
| **Default** | **4** | Safe conservative |

**Diminishing returns:** 4→8 yields ~1.8× for source, ~1.3× for mixed. 8→16 yields <1.2× for all.

### 8.2 Memory Per Task

| Component | Current | After fix |
|-----------|---------|-----------|
| `files_equal()` | 2 × largest file | 128KB (chunked streaming) |
| `download_asset()` | 1 × largest asset | 64KB (stream to file) |
| File lists (HashSet) | 1-5MB | 1-5MB (unchanged) |
| **Peak at 4 concurrent** | **Up to 8GB** (4×2GB assets) | **~20MB** |

### 8.3 Resource Budget Summary

| Resource | Per task | 4 concurrent | 10 concurrent |
|----------|----------|-------------|---------------|
| Memory (after fix) | ~5MB | ~20MB | ~50MB |
| TaskManager overhead | ~200B | ~800B | ~2KB |
| broadcast channel | 256 × ~200B | Same | Same |
| DB connections | 1 (momentary) | 2 peak | 2 peak |
| DB writes | 3 total | 12 total | 30 total |
| Git processes | 1 | 4 | 10 |

## 9. Database Migration Impact (SQLite → MySQL/PostgreSQL)

### 9.1 What Works As-Is

- All repository traits (`repository.rs`) — pure async interfaces
- Models — plain Rust structs with serde
- Business logic (`sync.rs`, `releases.rs`, `scheduler.rs`) — no DB coupling
- HTTP routes — depend on traits, not concrete DB
- SSE/broadcast — in-memory, DB-independent
- TaskManager trait — abstract interface

### 9.2 What Needs Adaptation (Minor)

| Component | Change | Effort |
|-----------|--------|--------|
| `SqliteRepository` → `PgRepository` | Change pool type, row type | Medium |
| SQL dialect | Placeholders (`?` → `$1`), date functions, upsert syntax | Medium |
| Connection pool | `max_connections=4` → `20-50` | Low |
| Migrations | Separate DDL per DB | Medium |
| `PRAGMA table_info` | → `information_schema` | Low |

### 9.3 What Needs Redesign (Fundamental)

| Area | SQLite | PG/MySQL | Why fundamental |
|------|--------|----------|-----------------|
| Migration system | `sqlx::migrate!()` SQLite DDL | Separate directories per DB | DDL is fundamentally different |
| TaskManager | In-memory `HashMap` | DB queue with `SELECT FOR UPDATE SKIP LOCKED` | Multi-process worker coordination |
| SSE | `broadcast::Sender` | PG: `LISTEN/NOTIFY` → broadcast bridge; MySQL: Redis pub/sub | Cross-process event delivery |

### 9.4 Forward-Compatible Abstractions (Introduce Now)

| Abstraction | Purpose | Cost |
|-------------|---------|------|
| `TaskManager` trait | Swap InMemory → DbBacked later | Zero-cost |
| `sql_dialect.rs` | Centralize SQL differences | ~1 day |
| Split `db.rs` → `db/sqlite.rs` + `db/mod.rs` | Clean backend separation | ~2 hours |

### 9.5 Explicitly NOT Introducing Now

| What | Why | When |
|------|-----|------|
| DB advisory locks | Single-process doesn't need them | Multi-process deployment |
| `LISTEN/NOTIFY` | Single-process broadcast is fine | Multi-process deployment |
| `sqlx::AnyPool` | Poor ergonomics, unnecessary complexity | 2+ DB backends actually supported |
| `RepositoryFactory` trait | Nice-to-have but no concrete need yet | PG support is actually requested |
| Separate migration directories | Required only when PG DDL is written | PG support is actually requested |

## 10. Startup Reconciliation

On server start:

```
1. Scan sync_tasks WHERE status IN ('pending', 'running')
2. For each: UPDATE status = 'interrupted', finished_at = now
3. Scan sync_items WHERE current_state IN ('queued', 'syncing')
4. For each: UPDATE current_state = 'idle'
5. Log warning for each reconciled task
```

This is safe because:
- Pending tasks haven't started — no partial state on disk
- Running tasks may have partial clones/downloads — cache directory is wiped on next `prepare_source()` call
- No auto-resume — avoids complex state reconstruction

## 11. Critical Bug Fixes (Included in This Change)

| Bug | Current | Fix |
|-----|---------|-----|
| `Command::output()` blocks Tokio | `std::process::Command::output()` in async handlers | `tokio::task::spawn_blocking()` |
| `files_equal()` reads entire files | `std::fs::read(a) == std::fs::read(b)` | Chunked streaming comparison (64KB) |
| `download_asset()` loads full asset | `resp.bytes().await` | Stream to file via `resp.chunk()` |
| No SQLite WAL mode | Default journal mode | `PRAGMA journal_mode=WAL` |
| DB pool unlimited | Default `cpu_count` connections | `max_connections=4` |
| `finished_at` never written | `NewSyncTask` doesn't set it | Write on task completion |
| `resolve_dest_path` in routes | Inaccessible from core | Move to `crates/core/src/paths.rs` |
| Preview → Execute re-clones | `prepare_source()` wipes and re-clones | Reuse cache directory from preview |

## 12. Scope Boundaries

### In Scope

- TaskManager trait + InMemoryTaskManager implementation
- Async sync API (202 + task_id)
- SSE progress endpoint
- Cancel endpoint
- Scheduler rewrite via TaskManager
- SyncItem.current_state field
- SyncTask new statuses + columns
- Startup reconciliation
- All bug fixes listed in Section 11
- sql_dialect.rs
- db.rs split into db/sqlite.rs + db/mod.rs

### Out of Scope

- Multi-process TaskManager (DbBackedTaskManager)
- LISTEN/NOTIFY or Redis pub/sub
- sqlx::AnyPool or RepositoryFactory
- Separate migration directories per DB
- Batch sync UI (frontend can submit multiple items, each gets independent task)
- Scheduler interval configuration UI (configurable in code, not yet in settings UI)