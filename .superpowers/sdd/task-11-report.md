# Task 11 Report: REST API Routes — Items, Destinations, Sync

## Status: DONE

## Commit: 17635fa

## Changed Files

1. `crates/server/src/routes/items.rs` — Created (83 lines) — Items CRUD, move, URL parsing
2. `crates/server/src/routes/destinations.rs` — Created (34 lines) — Destinations CRUD, direct count check
3. `crates/server/src/routes/sync.rs` — Created (88 lines) — Preview, execute, cancel sync operations
4. `crates/server/src/routes/mod.rs` — Modified — Added `patch` import and 8 new routes

## Compilation

`cargo build` — Success, no errors. Finished in 5.57s.

## Tests

`cargo test --workspace` — All 46 tests pass (0 fail, 0 ignored).
- config_test: 7 passed
- db_test: 5 passed
- error_test: 13 passed
- license_test: 12 passed
- sync_test: 9 passed

## Risk Signals

- **Cross-module change**: Yes — server crate routes consume core crate traits, models, and sync functions
- **Security-sensitive surface**: Yes — REST API endpoints with URL parsing, filesystem path construction, and sync operations
- **Concurrency/lock/shared mutable state**: Yes — `preview_cache` (tokio Mutex), `settings` (RwLock)
- **Data/schema migration**: No
- **Public API contract change**: Yes — 8 new REST API endpoints added
- **Single-task diff > 200 lines**: Yes — 219 insertions across 4 files

## Deviations from Brief

1. **Trait narrowing**: The plan code used `state.db.create(...)`, `state.db.get(...)`, etc. directly. Since `DatabaseRepository` is a super-trait with ambiguous method names (`create`, `get`, `delete`, `list`, `update`), I used the `let db: &dyn SpecificRepository = &*state.db;` pattern (as done in Task 10) to disambiguate. This required adding trait imports (`SyncItemRepository`, `DestinationRepository`, `RootDirectoryRepository`) to each route file.

2. **Proxy lifetime fix**: Applied the brief's recommended fix — cloned `default_proxy` from the `RwLock` read guard before using it in `or_else`, avoiding a dangling reference.

3. **Path parameters**: Used `:id` and `:dest_id` (axum 0.7.9 syntax) instead of `{id}` and `{dest_id}` as specified in the brief.

4. **`patch` import**: Added `patch` to `axum::routing` imports in `mod.rs`.

## Concerns

None. All code compiles cleanly, all 46 existing tests pass, and the implementation follows the established patterns from Task 10.
