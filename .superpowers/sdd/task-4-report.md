# Task 4 Report: Data Path Migration — Location Tracking File

## Task Status: DONE

## Commit
- **Hash:** e33e76238f140843be3cf0a412cc84892fb3ce5d
- **Message:** `feat: add data path migration with location tracking file`

## Changed Files
1. `crates/core/src/paths.rs` — +130 lines (LocationFile struct, read/write/migrate functions, 6 tests)
2. `crates/server/src/state.rs` — +54/-6 lines (migration-aware AppState::new(), PathBuf import)

## TDD Evidence

### RED Evidence (tests fail before implementation)
```
error[E0425]: cannot find function `read_location_file_from` in this scope
error[E0425]: cannot find function `write_location_file_to` in this scope
error[E0425]: cannot find function `migrate_data` in this scope
error: could not compile `repoharbor-core` (lib test) due to 9 previous errors
```

### GREEN Evidence (tests pass after implementation)
```
running 6 tests
test paths::tests::test_location_file_missing ... ok
test paths::tests::test_location_file_write_read ... ok
test paths::tests::test_location_file_corrupt_json ... ok
test paths::tests::test_location_file_write_null ... ok
test paths::tests::test_migrate_data_skips_location_file ... ok
test paths::tests::test_migrate_data_copies_files ... ok

test result: ok. 6 passed; 0 failed; 0 ignored; 0 measured; 33 filtered out
```

### Full Test Suite (no regressions)
- `cargo test -p repoharbor-core`: 182 tests passed, 0 failed
- `cargo build -p repoharbor-server`: compiled successfully

## Risk Signals Self-Report

| Risk Signal | Present | Notes |
|---|---|---|
| Data migration | YES | Core migration task — `migrate_data()` copies files between directories, skips location file, handles write permission test |
| Cross-module | YES | Modified files in both `repoharbor-core` (paths.rs) and `repoharbor-server` (state.rs) |
| Concurrency/shared state | YES | `AppState::new()` drops and recreates `Arc<dyn DatabaseRepository>` during migration — `db_arc` is reassigned. Safe because it happens during initialization before any other code holds a reference. |
| Public API change | YES | New public functions: `read_location_file_from`, `write_location_file_to`, `read_location_file`, `write_location_file`, `migrate_data`, and `LocationFile` struct |
| Diff size | NO | 178 insertions + 6 deletions = 184 lines total, under 200-line threshold |

## Concerns
- The `migrate_data` function performs a write-permission test before copying. If the target directory is on a read-only filesystem, migration fails gracefully and the old path is retained (logged via `tracing::warn!`).
- The `drop(db_arc)` before reopening the database at the new path ensures the SQLite connection is closed before migration. This is correct for the initialization path but would need care if ever called at runtime.
- One compiler warning about unused `Result` in test `test_migrate_data_skips_location_file` (line 347: `write_location_file_to(&src, Some("old_path"))` — the result is intentionally not handled in the test). This is a test-only warning, not a concern.
