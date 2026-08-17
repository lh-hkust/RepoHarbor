# Task 11: REST API Routes — Items, Destinations, Sync

## Context

You are working in a Cargo workspace at `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`.

The `core` crate is complete (46 tests). The `server` crate has scaffolding from Task 9 + config/roots/groups/settings/filesystem routes from Task 10. This task implements the remaining REST API routes: items, destinations, and sync operations.

## Files

- **Modify**: `crates/server/src/routes/items.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/destinations.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/sync.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/mod.rs` (register new routes)

## Existing Code Reference

### Core crate sync module functions (already implemented):

```rust
pub fn prepare_source(item: &SyncItem, cache_dir: &Path, proxy: Option<&str>) -> Result<(PathBuf, String), SyncError>
pub fn compare_trees(source: &Path, dest: &Path, excludes: &[String]) -> Vec<PreviewChange>
pub fn apply_sync(source: &Path, dest: &Path, mirror: bool, excludes: &[String]) -> Result<SyncResult, SyncError>
pub fn detect_exceptions(changes: &[PreviewChange], source: &Path, dest: &Path) -> Vec<SyncException>
```

### Repository trait methods (all async, return Result<T, DbError>):

- `SyncItemRepository::create(NewSyncItem) -> Result<SyncItem, DbError>`
- `SyncItemRepository::get(&str) -> Result<Option<SyncItem>, DbError>`
- `SyncItemRepository::list(ItemFilter) -> Result<Vec<SyncItem>, DbError>`
- `SyncItemRepository::update(&str, ItemPatch) -> Result<SyncItem, DbError>`
- `SyncItemRepository::delete(&str) -> Result<(), DbError>`
- `SyncItemRepository::move_item(&str, &str, &str, bool) -> Result<(), DbError>`
- `SyncItemRepository::update_status(&str, &str, Option<&str>) -> Result<(), DbError>`
- `DestinationRepository::create(&str, NewDestination) -> Result<Destination, DbError>`
- `DestinationRepository::update(&str, DestinationPatch) -> Result<Destination, DbError>`
- `DestinationRepository::delete(&str) -> Result<(), DbError>`
- `DestinationRepository::list_by_item(&str) -> Result<Vec<Destination>, DbError>`
- `DestinationRepository::count_direct(&str) -> Result<i64, DbError>`
- `RootDirectoryRepository::get(&str) -> Result<Option<RootDirectory>, DbError>`

### Server crate (from Task 9 + 10):

- `crate::state::AppState` — `db: Arc<dyn DatabaseRepository>`, `preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>`, `settings: Arc<RwLock<Settings>>`, `cache_dir: PathBuf`
- `crate::routes::error::ApiError` — implements IntoResponse, From<DbError>, From<SyncError>
- `crate::routes::mod::create_router(state: Arc<AppState>) -> Router` — already has config/roots/groups/settings/filesystem routes

### Axum version: 0.7.9

**CRITICAL**: Use `:id` and `:dest_id` NOT `{id}` and `{dest_id}` for path parameters.

## CRITICAL: Trait Method Disambiguation

The `DatabaseRepository` super-trait combines multiple traits that have methods with the same name:
- `create` exists in `RootDirectoryRepository`, `FolderGroupRepository`, `SyncItemRepository`, `DestinationRepository`
- `get` exists in `RootDirectoryRepository` and `SyncItemRepository`
- `delete` exists in `RootDirectoryRepository`, `FolderGroupRepository`, `SyncItemRepository`, `DestinationRepository`
- `list` exists in `RootDirectoryRepository` and `SyncItemRepository`
- `update` exists in `SyncItemRepository` and `DestinationRepository`

**You MUST use trait narrowing** to disambiguate. For example:
```rust
use repomirror_core::repository::SyncItemRepository;
let db: &dyn SyncItemRepository = &*state.db;
let item = db.get(item_id).await?;
```

Or use fully-qualified syntax:
```rust
SyncItemRepository::get(&*state.db, item_id).await?
```

Use whichever approach works best with the compiler. The Task 10 implementer used `let db: &dyn SpecificRepository = &*state.db;` pattern successfully.

## CRITICAL: Proxy Lifetime Issue

The plan has this code in `sync.rs`:
```rust
let proxy = item.proxy.as_deref().or_else(|| state.settings.read().unwrap().default_proxy.as_deref());
```

This will NOT compile because the `RwLock` read guard is temporary and the reference would be invalid after the closure returns. Fix it by reading settings first:
```rust
let settings = state.settings.read().unwrap();
let default_proxy = settings.default_proxy.as_deref();
let proxy = item.proxy.as_deref().or_else(|| default_proxy);
```

Or clone the proxy string:
```rust
let default_proxy = state.settings.read().unwrap().default_proxy.clone();
let proxy = item.proxy.as_deref().or_else(|| default_proxy.as_deref());
```

## Implementation

The full code for each file is in the plan file at `docs/superpowers/plans/2026-08-17-core-sync-engine.md`, lines 2290-2533. Read that section for the complete code.

### Step 1: Write items routes (`crates/server/src/routes/items.rs`)

Read lines 2304-2386 from the plan file for the complete code. Key functions:
- `parse_github_url(url: &str) -> Result<ParsedUrl, ApiError>` — parses GitHub URL into components
- `create_items` — POST /api/items, creates items from URLs
- `list_items` — GET /api/items, lists with filter
- `get_item` — GET /api/items/:id
- `update_item` — PATCH /api/items/:id
- `delete_item` — DELETE /api/items/:id
- `move_item` — POST /api/items/:id/move

**Trait imports needed**: `SyncItemRepository`, `DestinationRepository`, `RootDirectoryRepository`

### Step 2: Write destinations routes (`crates/server/src/routes/destinations.rs`)

Read lines 2390-2418 from the plan file for the complete code. Key functions:
- `create_destination` — POST /api/items/:id/destinations, checks direct count
- `update_destination` — PATCH /api/items/:id/destinations/:dest_id
- `delete_destination` — DELETE /api/items/:id/destinations/:dest_id
- `list_destinations` — GET /api/items/:id/destinations

**Trait imports needed**: `DestinationRepository`

### Step 3: Write sync routes (`crates/server/src/routes/sync.rs`)

Read lines 2422-2507 from the plan file for the complete code. Key functions:
- `preview` — POST /api/sync/preview, runs prepare_source + compare_trees + detect_exceptions
- `execute` — POST /api/sync/execute, runs apply_sync with cached preview
- `cancel` — POST /api/sync/cancel, removes cached preview

**Trait imports needed**: `SyncItemRepository`, `DestinationRepository`, `RootDirectoryRepository`
**Sync function imports**: `use repomirror_core::sync::{prepare_source, compare_trees, apply_sync, detect_exceptions};`

### Step 4: Update `routes/mod.rs` to register new routes

Add these routes to the existing `create_router` function (from the plan, but with `:id` syntax):
```rust
.route("/api/items", post(items::create_items).get(items::list_items))
.route("/api/items/:id", get(items::get_item).patch(items::update_item).delete(items::delete_item))
.route("/api/items/:id/move", post(items::move_item))
.route("/api/items/:id/destinations", get(destinations::list_destinations).post(destinations::create_destination))
.route("/api/items/:id/destinations/:dest_id", patch(destinations::update_destination).delete(destinations::delete_destination))
.route("/api/sync/preview", post(sync::preview))
.route("/api/sync/execute", post(sync::execute))
.route("/api/sync/cancel", post(sync::cancel))
```

**CRITICAL**: Use `:id` and `:dest_id` NOT `{id}` and `{dest_id}`.

**Also**: Import `patch` from `axum::routing` in addition to the existing `get, post, delete, put`.

### Step 5: Verify compilation

Run: `cargo build`
Expected: Compiles without errors

### Step 6: Commit

```bash
git add crates/server/src/routes/
git commit -m "feat: implement items, destinations, and sync API routes"
```

## Key Notes

1. **Trait disambiguation**: Use trait narrowing for `create`, `get`, `delete`, `list`, `update` methods.
2. **Proxy lifetime**: Fix the `state.settings.read().unwrap()` lifetime issue as described above.
3. **Path parameters**: Use `:id` and `:dest_id` NOT `{id}` and `{dest_id}`.
4. **`patch` import**: Add `patch` to the `axum::routing` imports in `mod.rs`.
5. Do NOT add any comments to the code.

## Risk Signal Self-Report

After completing the task, report which risk signals apply:
- Cross-module change?
- Security-sensitive surface?
- Concurrency/lock/shared mutable state?
- Data/schema migration?
- Public API contract change?
- DONE_WITH_CONCERNS?
- Single-task diff > 200 lines?
