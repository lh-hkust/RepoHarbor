# Brainstorm Summary

- Change: async-task-manager
- Date: 2026-08-25

## Confirmed Technical Approach

In-memory TaskManager (Approach B): `Arc<Semaphore>` + `Arc<Mutex<HashMap<String, RunningTask>>>` + `broadcast::Sender<TaskEvent>`. Async API returning 202 + task_id. SSE for real-time progress (phase + counts). Soft-cancel via CancellationToken at phase boundaries. `spawn_blocking()` for git/disk ops. Streaming file comparison (64KB chunks) and download. SQLite WAL mode + max_connections=4. TaskManager trait abstraction for future DB-backed implementations. sql_dialect.rs for future PG/MySQL migration. Scheduler rewritten to submit via TaskManager, sharing Semaphore(4). Startup orphan cleanup marks pending/running tasks as interrupted.

## Key Trade-offs and Risks

- [In-memory state lost on crash] → DB persists running state, restart marks interrupted
- [SSE adds moderate complexity] → but phase+counts is a user requirement
- [Single-process limit] → matches SQLite single-writer model; future PG migration enables multi-process
- [preview cache 30min expiry] → user may need to re-preview, but more lenient than 5min
- [Semaphore(4) may be insufficient] → configurable via settings

## Testing Strategy

5 integration tests: manual source sync (submit → SSE → task_completed), release sync, cancel (submit → cancel → status=cancelled), 409 Conflict (duplicate submission), scheduler (enable → wait → scheduler submits). Build verification: cargo build --release, cargo test, npm run build.

## Spec Patches

None — all 4 delta specs have complete acceptance scenarios with WHEN/THEN format.
