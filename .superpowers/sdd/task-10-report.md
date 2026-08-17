# Task 10 Report: REST API Routes — Config, Roots, Groups, Settings, Filesystem

## Status
DONE

## Commit
`745d214`

## Changed Files
- `crates/server/src/routes/config.rs` — implemented `get_config`, `import_config`, `export_config` handlers
- `crates/server/src/routes/roots.rs` — implemented `create_root`, `delete_root`, `list_roots` handlers
- `crates/server/src/routes/groups.rs` — implemented `create_group`, `delete_group` handlers
- `crates/server/src/routes/settings.rs` — implemented `get_settings`, `update_settings` handlers
- `crates/server/src/routes/filesystem.rs` — implemented `browse`, `validate` handlers
- `crates/server/src/routes/mod.rs` — registered all routes in `create_router`

## Compilation
`cargo build` — succeeded with 2 pre-existing warnings (dead_code for unused AppState fields and unused ApiError variants).

## Tests
`cargo test --workspace` — 46 tests passed, 0 failed.
- config_test: 7 passed
- db_test: 5 passed
- error_test: 13 passed
- license_test: 12 passed
- sync_test: 9 passed

## Risk Signals
- **Security-sensitive surface**: The filesystem routes (`browse`, `validate`) expose path traversal capabilities and the groups route validates against `.`/`..` path components. The settings route handles `llm_api_key` (returned as empty string in GET for security). No auth middleware is in place yet.
- **Public API contract change**: New public types (`ImportBody`, `CreateRootBody`, `GroupBody`, `SettingsResponse`, `UpdateSettingsBody`, `BrowseQuery`, `DirEntry`, `ValidateQuery`, `ValidateResponse`) and route handler functions are now exposed.
- **DONE_WITH_CONCERNS**: N/A — task completed successfully.

## Deviations

### 1. Trait method disambiguation via trait object upcasting
**Brief code**: `state.db.create(&body.path)` (method call on `Arc<dyn DatabaseRepository>`)
**Actual code**: `let db: &dyn RootDirectoryRepository = &*state.db; db.create(&body.path)`

**Reason**: `DatabaseRepository` is a super-trait combining `RootDirectoryRepository`, `FolderGroupRepository`, `SyncItemRepository`, `DestinationRepository`, `SettingsRepository`, and `ConfigRepository`. Multiple sub-traits define methods with the same name (`create`, `delete`, `list`), causing E0034 (multiple applicable items in scope). The brief's approach of importing the trait doesn't resolve this because the trait object's vtable has all methods from all sub-traits.

The fix uses Rust 1.87's trait object upcasting (stabilized in 1.86) to cast `&dyn DatabaseRepository` to `&dyn RootDirectoryRepository` (or `&dyn FolderGroupRepository`), which narrows the method set to a single trait, eliminating ambiguity.

**Affected files**: `roots.rs` (3 methods), `groups.rs` (2 methods)

### 2. Removed unused trait imports in config.rs and settings.rs
**Brief code**: `use repomirror_core::repository::ConfigRepository;` and `use repomirror_core::repository::SettingsRepository;`
**Actual code**: Removed these imports.

**Reason**: `ConfigRepository` methods (`export_config`, `import_config`) and `SettingsRepository` methods (`get_all`, `set`) are not ambiguous — only one trait defines each. The compiler emitted `unused import` warnings because the methods are already available through the `DatabaseRepository` trait object's vtable without needing the sub-trait import.

### 3. Removed unused `put` import in mod.rs
**Brief code**: `use axum::routing::{get, post, delete, put};`
**Actual code**: `use axum::routing::{get, post, delete};`

**Reason**: In axum 0.7, `.put(handler)` is a method on `MethodRouter`, not a free function from `axum::routing`. The `put` free function creates a `MethodRouter` that only handles PUT, but it's not used — `.put()` is called as a method on the `MethodRouter` returned by `get(...)`.

## Concerns
- No integration tests for the route handlers themselves (the brief noted this was acceptable — primary goal was compilation).
- The `state.rs` LSP error about `get_all` not found on `SqliteRepository` is pre-existing from Task 9 and does not affect compilation (the trait is imported in `state.rs` line 7).
