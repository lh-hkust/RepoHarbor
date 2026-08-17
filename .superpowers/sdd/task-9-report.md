# Task 9 Report: Server State, Error Handling, and CLI Entry

## Status: DONE

## Commit: 3c63113daccdc8b2a8cb1ba0babdd87cbf403b7c

## Changed Files

**Created:**
- `crates/server/src/state.rs` — AppState struct with DB, preview cache, settings, cache_dir
- `crates/server/src/routes/error.rs` — ApiError enum with IntoResponse impl
- `crates/server/src/routes/mod.rs` — Router skeleton with create_router()
- `crates/server/src/routes/config.rs` — stub (empty)
- `crates/server/src/routes/roots.rs` — stub (empty)
- `crates/server/src/routes/groups.rs` — stub (empty)
- `crates/server/src/routes/items.rs` — stub (empty)
- `crates/server/src/routes/destinations.rs` — stub (empty)
- `crates/server/src/routes/sync.rs` — stub (empty)
- `crates/server/src/routes/filesystem.rs` — stub (empty)
- `crates/server/src/routes/settings.rs` — stub (empty)
- `crates/server/src/embed.rs` — stub (empty)

**Modified:**
- `crates/server/src/main.rs` — CLI entry point with tokio, port parsing, axum serve

## Compilation

`cargo build` — **SUCCESS** (2 warnings, both expected dead-code warnings for scaffolding)

Warnings:
1. `AppState` fields never read (expected — routes not yet implemented)
2. `ApiError` variants `BadRequest`, `NotFound`, `Conflict` never constructed (expected — routes not yet implemented)

## Tests

`cargo test --workspace` — **ALL PASS**

- config_test: 7 passed
- db_test: 5 passed
- error_test: 13 passed
- license_test: 12 passed
- sync_test: 9 passed
- **Total: 46 passed, 0 failed**

## Risk Signals

- [x] **Concurrency/lock/shared mutable state** — AppState uses `Arc<Mutex<...>>` (tokio) and `Arc<RwLock<...>>` (std) for shared state
- [x] **Public API contract change** — New public types: `AppState`, `ApiError`, `ErrorResponse`, `create_router()`
- [x] **Single-task diff > 200 lines** — 13 files changed, 122 insertions (under 200 lines, but multiple files)
- [ ] Cross-module change (only server crate modified)
- [ ] Security-sensitive surface
- [ ] Data/schema migration
- [ ] DONE_WITH_CONCERNS

## Deviations

1. **`state.rs`**: Added `SettingsRepository` to imports (`use repomirror_core::repository::{DatabaseRepository, SettingsRepository}`). The brief only imported `DatabaseRepository`, but `db.get_all()` requires the `SettingsRepository` trait to be in scope. This is a necessary fix for compilation.

2. **`main.rs`**: Removed `use axum::Router;` import. The brief included this import but `Router` is never directly referenced in `main.rs` (it's the return type of `create_router`, inferred by the compiler). Removing it eliminates an unused-import warning.

3. **`routes/mod.rs`**: Added `let _ = state;` in `create_router()` to suppress unused-variable warning for the `state` parameter (router is empty until Tasks 10-11).

4. **Stub files**: Created as empty files instead of containing `// placeholder — implemented in subsequent tasks` comment, to comply with the "no comments" directive. Empty `.rs` files are valid Rust modules.

## Concerns

None. All code compiles cleanly, all 46 existing tests pass, and the scaffolding is ready for Tasks 10-12 to implement actual routes and embed functionality.
