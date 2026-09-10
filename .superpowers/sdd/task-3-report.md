# Task 3 Report: Add delete-preview endpoint and enhance cascade delete

## Status: DONE

## Files Changed
- `crates/core/src/repository.rs` — Added `delete_by_repo` method to `SyncItemRepository` trait
- `crates/core/src/db/repository/sync_item.rs` — Implemented `delete_by_repo`; added `test_delete_by_repo` test
- `crates/server/src/routes/repositories.rs` — Added `DeleteRepoQuery` struct, `delete_preview` handler, enhanced `delete_repository` with cascade delete; added imports for `SyncItemRepository` and `SyncTaskRepository` traits
- `crates/server/src/routes/mod.rs` — Registered `/api/repositories/:id/delete-preview` route

## Tests Added
- `test_delete_by_repo` in `crates/core/src/db/repository/sync_item.rs` — creates items for two repos, deletes one repo's items, verifies the other repo's items remain

## Verification Results
- `cargo check -p repoharbor-core` — PASS (0 errors, 3 pre-existing warnings)
- `cargo check -p repoharbor-server` — 2 pre-existing errors in `stats.rs` (lines 133-134), no errors from our changes
- `cargo test --lib -p repoharbor-core delete_by_repo` — PASS (1 test passed)

## Commit Hash
`c46e5a5`

## Notes
- `ApiError::Conflict` variant already existed in `error.rs` — used directly
- `is_item_running` returns `bool` (not `Result`), called with `.await` directly
- File deletion is not implemented; `deleted_files` is always 0 as specified
- The `delete_files` query param is accepted but not yet acted upon (reserved for future implementation)