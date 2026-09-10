# Task Group 3 Report: Backend API — All New Endpoints + Refactor

## Summary

Implemented all 5 backend API tasks (Tasks 3-7) for the storage dashboard feature.

## Tasks Completed

### Task 7 (BREAKING): Refactor `GET /api/stats/storage`
- Restructured response to use nested `DockPathSize`, `SyncItemsSize` inside `DockStorageStats` and `StorageStatsResponse`
- Added `total_repos` field
- Dropped old field aliases (no backward compatibility)

### Task 3: `GET /api/stats/storage-overview`
- Returns disk usage, program data size, cache size
- Uses existing `get_disk_usage()` and `count_files_and_size_unbounded()`

### Task 4: Snapshot Collection System
- New `crates/server/src/snapshot.rs` module with `collect_snapshot()` and `spawn_snapshot_task()`
- `POST /api/stats/storage-snapshot` — triggers snapshot, returns 409 if already in progress
- `GET /api/stats/storage-trend` — returns historical snapshots with growth rate calculation
- Growth rate: 36-hour staleness check, divide-by-zero protection, anomaly detection (>10% change → null)
- Snapshot scheduling: midnight-aligned, daily interval, `tokio::select!` shutdown
- RAII `SnapshotGuard` with Drop trait ensures `snapshot_in_progress` flag is reset

### Task 5: `GET /api/stats/storage-by-platform`
- Raw SQL JOINs across `sync_item`, `git_repository`, `dock` tables
- Added `get_storage_by_platform()` to `SyncItemRepository` trait
- Returns `PlatformStorageBreakdown` with per-platform size/count breakdown

### Task 6: `GET /api/stats/storage-top-repos`
- Raw SQL with ORDER BY + LIMIT
- Added `get_storage_top_repos()` to `SyncItemRepository` trait
- Supports `limit` query parameter (10/20/50, default 10)
- Returns `TopRepoStorageBreakdown` with repo/dock/platform details

## Files Modified

| File | Change |
|------|--------|
| `crates/server/src/state.rs` | Added `storage_snapshot_repo` field, updated `create_repos()` and both `AppState::new()` paths |
| `crates/core/src/models.rs` | Added `PlatformStorageBreakdown` and `TopRepoStorageBreakdown` structs |
| `crates/core/src/repository.rs` | Added `get_storage_by_platform` and `get_storage_top_repos` to `SyncItemRepository` trait |
| `crates/core/src/db/repository/sync_item.rs` | Implemented new trait methods with raw SQL + FromQueryResult structs |
| `crates/server/src/routes/stats.rs` | Complete rewrite: refactored structs + 5 new handlers |
| `crates/server/src/snapshot.rs` | **New file**: `collect_snapshot`, `spawn_snapshot_task`, `SnapshotGuard` |
| `crates/server/src/lib.rs` | Added `pub mod snapshot;` |
| `crates/server/src/routes/mod.rs` | Registered 5 new routes |
| `crates/server/src/main.rs` | Spawn snapshot task at startup |
| `crates/server/src/scheduler_loop.rs` | Added `snapshot_in_progress` check |
| `crates/server/tests/stats_test.rs` | Complete rewrite with updated + new tests |
| 14 other test files | Added `storage_snapshot_repo` field to AppState construction |
| `crates/server/tests/platform_fixup.rs` | Added `storage_snapshot_repo` field to AppState construction |

## Verification

- `cargo build -p repoharbor-server` — **PASS** (only pre-existing warnings in core crate)
- `cargo test` — **ALL PASS** (415+ tests, 0 failures, 3 ignored)
