# Task 6: SqliteRepository Implementation

## Context
This task implements the `SqliteRepository` struct that implements all repository traits from Task 5. It also creates test utilities and database tests.

## Files
- Create: `crates/core/src/db.rs`
- Test: `crates/core/tests/common.rs`
- Test: `crates/core/tests/db_test.rs`

## Interfaces
- Consumes: all traits from `repository.rs`, domain types from `models.rs`, `Config` from `config.rs`
- Produces: `SqliteRepository` struct implementing `DatabaseRepository`
- Produces: test utilities `setup_test_db()`, `create_test_git_repo()`, `commit_file()`

## TDD Instructions
1. RED: Write `crates/core/tests/db_test.rs` and `crates/core/tests/common.rs` first. Run `cargo test -p repomirror-core --test db_test` — it should FAIL to compile (db.rs doesn't exist yet).
2. GREEN: Write `crates/core/src/db.rs` in 3 parts (Steps 1-3) to make all tests pass.
3. Verify: `cargo test -p repomirror-core` — all tests pass (including existing config_test, error_test, license_test).

## Plan Reference
Read the complete code for all 7 steps from the plan file:
`docs/superpowers/plans/2026-08-17-core-sync-engine.md` (lines 1098-1508, Task 6 section)

The plan contains the full source code for:
- Step 1 (lines 1110-1155): db.rs — struct + constructor + root_directories impl
- Step 2 (lines 1157-1287): folder_groups + sync_items + destinations + settings impls
- Step 3 (lines 1289-1389): ConfigRepository impl + helper + DatabaseRepository blanket impl
- Step 4 (lines 1391-1419): test utilities (common.rs)
- Step 5 (lines 1421-1496): failing db tests (db_test.rs)
- Step 6 (lines 1498-1501): Run tests
- Step 7 (lines 1503-1508): Commit

## Important Notes
1. Check if `pub mod db;` is already declared in `crates/core/src/lib.rs` — if so, don't add it again
2. The `sqlx::migrate!("./migrations")` macro requires the migrations directory to be relative to the crate root. The migrations directory was created in Task 5 at `crates/core/migrations/`
3. The `row_to_sync_item` helper function maps SQLite rows to `SyncItem` structs. Check `crates/core/src/models.rs` for the exact `SyncItem` field names and types
4. The `SyncItem` struct has `last_synced_at: Option<chrono::DateTime<chrono::Utc>>` — the helper parses the DB string to a DateTime
5. The `Settings` struct fields may differ from what the plan assumes — verify field names in `models.rs` before writing `config_to_settings()` equivalent code in `export_config()`
6. The `FolderGroup` model struct (models.rs) has `root_id` and `path` but NO `id` field — the SQL table has `id TEXT PRIMARY KEY`. The `list_by_root` implementation should NOT try to return the `id` field since the model doesn't have it
7. After writing tests but before implementation, run: `cargo test -p repomirror-core --test db_test` to see RED
8. After writing implementation, run: `cargo test -p repomirror-core` to see ALL tests GREEN
9. The `sqlx` crate needs the `sqlite` feature enabled. Check `crates/core/Cargo.toml` for `sqlx` with `sqlite` feature
10. The `sqlx::migrate!` macro needs `sqlx` with the `migrate` feature enabled
11. Commit with: `git add crates/core/src/db.rs crates/core/tests/common.rs crates/core/tests/db_test.rs && git commit -m "feat: implement SqliteRepository with all CRUD operations"`

## Risk Signals to Self-Report
After completing, report whether any of these apply:
- Cross-module changes (changes files outside db.rs, common.rs, db_test.rs)
- Security-sensitive surface (API keys, credentials, auth)
- Concurrency/lock/shared mutable state (connection pool)
- Data/schema migration
- Public API contract change (new public types/functions)
- Single-task diff > 200 lines

## Constraints
- Follow TDD: write tests first, see them fail, then implement
- Do not modify existing files unless necessary (lib.rs module declaration may already exist)
- Ensure `cargo build` and `cargo test -p repomirror-core` pass before committing
- The `SqliteRepository::new()` constructor uses `SqlitePool::connect()` and `sqlx::migrate!()`
- All repository trait methods must be implemented
- The `DatabaseRepository` super-trait requires an empty impl: `impl DatabaseRepository for SqliteRepository {}`
- Test utilities use `tempfile::NamedTempFile` and `std::mem::forget` to prevent cleanup during tests
