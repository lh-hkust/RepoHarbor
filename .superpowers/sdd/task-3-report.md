# Task 3 Report: Storage Analysis API Endpoint

## What I Implemented

### Task 3.1 — Storage Analysis API Endpoint

**Backend (Rust):**

1. **`crates/core/src/models.rs`** — Added 3 new result structs:
   - `DockStorageBreakdown` — aggregated storage by dock
   - `RepoStorageBreakdown` — aggregated storage by repository
   - `DockRepoStorageBreakdown` — aggregated storage by dock+repo combination

2. **`crates/core/src/repository.rs`** — Added 3 new trait methods to `SyncItemRepository`:
   - `get_storage_breakdown_by_dock(dock_id: Option<&str>)` → `Vec<DockStorageBreakdown>`
   - `get_storage_breakdown_by_repo(dock_id: Option<&str>)` → `Vec<RepoStorageBreakdown>`
   - `get_storage_breakdown_by_dock_repo(dock_id: Option<&str>)` → `Vec<DockRepoStorageBreakdown>`

3. **`crates/core/src/db/repository/sync_item.rs`** — Implemented the 3 new methods:
   - Added `DockBreakdownResult`, `RepoBreakdownResult`, `DockRepoBreakdownResult` `FromQueryResult` structs
   - `get_storage_breakdown_by_dock`: LEFT JOIN docks ↔ sync_items, GROUP BY dock, optional `WHERE d.id = ?`
   - `get_storage_breakdown_by_repo`: LEFT JOIN git_repositories ↔ sync_items, GROUP BY repo, optional `WHERE si.dock_id = ?`
   - `get_storage_breakdown_by_dock_repo`: INNER JOIN sync_items → docks + git_repositories, GROUP BY dock+repo, optional `WHERE si.dock_id = ?`
   - **Note**: Used `r.repo` (not `r.name`) for the repo name column, matching the actual `git_repositories` table schema

4. **`crates/server/src/routes/stats.rs`** — Added:
   - Response types: `StorageAnalysisGlobal`, `StorageAnalysisDockItem`, `StorageAnalysisRepoItem`, `StorageAnalysisDockRepoItem`
   - Query params: `StorageAnalysisQuery` with `group_by` and `dock_id`
   - Handler: `get_storage_analysis` — dispatches to appropriate repository method based on `group_by` param

5. **`crates/server/src/routes/mod.rs`** — Registered route: `/api/stats/storage-analysis`

### Task 3.2 — Frontend API Types

6. **`frontend/src/domain.ts`** — Added TypeScript interfaces:
   - `StorageAnalysisGlobal`, `StorageAnalysisDockItem`, `StorageAnalysisRepoItem`, `StorageAnalysisDockRepoItem`
   - `StorageAnalysisResponse` union type

7. **`frontend/src/api.ts`** — Added `getStorageAnalysis` function with `group_by` and `dock_id` params

### Pre-existing Compilation Fixes

Fixed compilation errors in the server crate that were present at commit f2a1e37:
- **`crates/server/src/routes/items.rs`**: Added `..Default::default()` to `ItemFilter` construction; added `storage_size: 0` to test `SyncItem` construction
- **`crates/server/src/routes/docks.rs`**: Added `..Default::default()` to 5 `ItemFilter` constructions
- **`crates/server/src/scheduler_loop.rs`**: Added `storage_size: 0` to test `SyncItem` construction
- **`crates/server/tests/stats_test.rs`**: Added `quota_tracker` to `InMemoryTaskManager::new()` call and `AppState` construction
- **`frontend/dist/index.html`**: Created placeholder file for RustEmbed compilation

## TDD Evidence

### RED Phase

Command: `cargo check -p repoharbor-core --tests`

Output:
```
error[E0046]: not all trait items implemented, missing: `get_storage_breakdown_by_dock`, `get_storage_breakdown_by_repo`, `get_storage_breakdown_by_dock_repo`
error: could not compile `repoharbor-core` (lib) due to 1 previous error; 1 warning emitted
error: could not compile `repoharbor-core` (lib test) due to 1 previous error; 1 warning emitted
```

Failure was expected because the trait methods were declared but not yet implemented in `SyncItemRepo`.

### GREEN Phase

Command: `cargo test -p repoharbor-core --lib -- sync_item::tests`

Output:
```
test db::repository::sync_item::tests::test_storage_breakdown_derives ... ok
test db::repository::sync_item::tests::test_item_filter_size_fields ... ok
test db::repository::sync_item::tests::test_storage_size_field_default ... ok
test db::repository::sync_item::tests::test_update_status_with_storage_size ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown ... ok
test db::repository::sync_item::tests::test_get_repo_sizes ... ok
test db::repository::sync_item::tests::test_get_dock_sizes ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_all ... ok
test db::repository::sync_item::tests::test_update_status_without_storage_size ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_by_repo ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_by_dock_repo_with_filter ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_by_dock_with_filter ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_by_dock ... ok
test db::repository::sync_item::tests::test_get_storage_breakdown_by_dock_repo ... ok
test result: ok. 14 passed; 0 failed; 0 ignored; 0 measured; 78 filtered out
```

Command: `cargo test -p repoharbor-server --test stats_test`

Output:
```
test test_global_stats_empty ... ok
test test_global_stats_with_dock ... ok
test test_single_dock_stats_not_found ... ok
test test_single_dock_stats ... ok
test test_storage_analysis_by_dock_repo ... ok
test test_storage_analysis_by_dock ... ok
test test_storage_analysis_by_dock_with_filter ... ok
test test_storage_analysis_global ... ok
test test_storage_analysis_by_repo ... ok
test result: ok. 9 passed; 0 failed; 0 ignored; 0 measured
```

Full workspace test suite: All tests passing (0 failures).

## Files Changed

1. `crates/core/src/models.rs` — Added 3 new structs
2. `crates/core/src/repository.rs` — Added 3 trait methods
3. `crates/core/src/db/repository/sync_item.rs` — Added 3 `FromQueryResult` structs, 3 method implementations, 6 tests, 2 test helpers
4. `crates/server/src/routes/stats.rs` — Added 4 response types, query struct, handler
5. `crates/server/src/routes/mod.rs` — Registered new route
6. `crates/server/src/routes/items.rs` — Fixed pre-existing compilation (ItemFilter, SyncItem)
7. `crates/server/src/routes/docks.rs` — Fixed pre-existing compilation (ItemFilter)
8. `crates/server/src/scheduler_loop.rs` — Fixed pre-existing compilation (SyncItem)
9. `crates/server/tests/stats_test.rs` — Fixed pre-existing compilation (quota_tracker), added 5 new tests
10. `frontend/src/domain.ts` — Added 5 TypeScript types
11. `frontend/src/api.ts` — Added `getStorageAnalysis` function
12. `frontend/dist/index.html` — Created placeholder for RustEmbed

## Self-Review Findings

- **Column name correction**: The task brief mentioned `r.name` for the git_repositories table, but the actual column is `r.repo`. Used `r.repo as repo_name` in SQL queries.
- **dock_repository SQL**: Used INNER JOIN (not CROSS JOIN) per the task brief's revised SQL, which only returns dock+repo combinations that have sync_items.
- **Pre-existing fixes**: The server crate had compilation errors from Phase 1 changes (missing `storage_size` field, missing `ItemFilter` fields, missing `quota_tracker`). These were fixed to enable the new feature to compile.
- **No overbuilding**: Only implemented what was specified in the task brief.
