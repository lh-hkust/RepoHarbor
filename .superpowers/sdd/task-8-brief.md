# Task 8: Sync Engine — prepare_source, compare_trees, apply_sync, detect_exceptions

## Context
This is the core sync engine that orchestrates git clone, file comparison, file synchronization, and exception detection. It consumes GitCommand (Task 7), error types (Task 2), models (Task 2), and license detection (Task 3).

## Files
- Create: `crates/core/src/sync.rs`
- Test: `crates/core/tests/sync_test.rs`

## Interfaces
- Consumes: `GitCommand`, `SyncError`/`SyncException`, `PreviewChange`/`ChangeKind`/`SyncResult`, `identify_license`/`detect_license_change`
- Produces: `prepare_source()`, `collect_files()`, `compare_trees()`, `apply_sync()`, `detect_exceptions()`

## TDD Instructions
1. RED: Write `crates/core/tests/sync_test.rs` first. Run `cargo test -p repomirror-core --test sync_test` — it should FAIL to compile (sync.rs doesn't exist yet).
2. GREEN: Write `crates/core/src/sync.rs` to make all tests pass.
3. Verify: `cargo test -p repomirror-core` — all tests pass (including existing config_test, error_test, license_test, db_test).

## Plan Reference
Read the complete code for all 4 steps from the plan file:
`docs/superpowers/plans/2026-08-17-core-sync-engine.md` (lines 1593-1855, Task 8 section)

The plan contains the full source code for:
- Step 1 (lines 1603-1743): sync.rs — prepare_source, collect_files, compare_trees, apply_sync, detect_exceptions, clean_empty_dirs, is_excluded, files_equal
- Step 2 (lines 1745-1841): sync_test.rs — 9 tests (collect_files excludes .git, compare detects add/modify/delete, compare same no change, apply adds files, apply mirror deletes, detect mass deletion, no mass deletion under threshold)
- Step 3 (lines 1843-1846): Run tests
- Step 4 (lines 1848-1853): Commit

## Important Notes
1. Check if `pub mod sync;` is already declared in `crates/core/src/lib.rs` — if so, don't add it again
2. The sync_test.rs uses `mod common;` and `use common::*;` to import test utilities from Task 6's `common.rs`. The `create_test_git_repo()` and `commit_file()` functions are needed for the `test_collect_files_excludes_git` test
3. The `prepare_source` function uses `GitCommand::new(None)` — this requires `git` to be on PATH. The test for `prepare_source` is NOT in the test file (it would require network access), so compilation is sufficient for this function
4. The `detect_exceptions` function calls `detect_license_change` from the license module — verify the function signature matches
5. The `SyncItem` struct fields used in `prepare_source`: `id`, `repo_url`, `branch`, `source_path` — verify these exist in models.rs
6. The `files_equal` function reads entire files into memory for comparison — this is acceptable for the initial implementation (8KB buffer optimization can come later)
7. After writing tests, run: `cargo test -p repomirror-core --test sync_test` to see RED
8. After writing implementation, run: `cargo test -p repomirror-core` to see ALL tests GREEN
9. Commit with: `git add crates/core/src/sync.rs crates/core/tests/sync_test.rs && git commit -m "feat: implement sync engine with compare_trees, apply_sync, and exception detection"`

## Risk Signals to Self-Report
After completing, report whether any of these apply:
- Cross-module changes (changes files outside sync.rs and sync_test.rs)
- Security-sensitive surface (API keys, credentials, auth)
- Concurrency/lock/shared mutable state
- Data/schema migration
- Public API contract change (new public types/functions)
- Single-task diff > 200 lines

## Constraints
- Follow TDD: write tests first, see them fail, then implement
- Do not modify existing files unless necessary (lib.rs module declaration may already exist)
- Ensure `cargo build` and `cargo test -p repomirror-core` pass before committing
- The `HARDCODED_EXCLUSIONS` list excludes `.git`, `node_modules`, `.DS_Store` from file collection
- The `compare_trees` function returns `Vec<PreviewChange>` with Add/Modify/Delete kinds
- The `apply_sync` function only deletes files when `mirror=true`
- The `detect_exceptions` function checks for mass deletion (>50% files deleted) and license changes
- The `clean_empty_dirs` function removes empty directories after mirror deletion
