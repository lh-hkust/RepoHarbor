# Task 10: REST API Routes — Config, Roots, Groups, Settings, Filesystem

## Context

You are working in a Cargo workspace at `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`.

The `core` crate (`repomirror-core`) is complete with 46 tests passing. The `server` crate has scaffolding from Task 9: `state.rs` (AppState), `routes/error.rs` (ApiError), `routes/mod.rs` (empty router), `main.rs` (CLI entry), and stub route files.

This task implements the first set of REST API routes: config, roots, groups, settings, and filesystem.

## Files

- **Modify**: `crates/server/src/routes/config.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/roots.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/groups.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/settings.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/filesystem.rs` (currently empty stub)
- **Modify**: `crates/server/src/routes/mod.rs` (register routes)

## Existing Code Reference

### Core crate public API (already implemented):

- `repomirror_core::config::{Config, ConfigError, parse_config_json}` — Config derives Serialize; ConfigError has InvalidVersion(u32), Validation(String), Json(serde_json::Error)
- `repomirror_core::models::{RootDirectory, Settings}` — both derive Serialize
- `repomirror_core::repository::DatabaseRepository` — super-trait with all repository methods
- `repomirror_core::error::{DbError, SyncError}`

### Repository trait methods (all async, return Result<T, DbError>):

- `ConfigRepository::export_config() -> Result<Config, DbError>`
- `ConfigRepository::import_config(&Config) -> Result<(), DbError>`
- `RootDirectoryRepository::create(&str) -> Result<RootDirectory, DbError>`
- `RootDirectoryRepository::delete(&str) -> Result<(), DbError>`
- `RootDirectoryRepository::list() -> Result<Vec<RootDirectory>, DbError>`
- `FolderGroupRepository::create(&str, &str) -> Result<(), DbError>`
- `FolderGroupRepository::delete(&str, &str) -> Result<(), DbError>`
- `SettingsRepository::get_all() -> Result<HashMap<String, String>, DbError>`
- `SettingsRepository::set(&str, &str) -> Result<(), DbError>`

### Server crate (from Task 9):

- `crate::state::AppState` — has `db: Arc<dyn DatabaseRepository>`, `settings: Arc<RwLock<Settings>>`, `cache_dir: PathBuf`
- `crate::routes::error::ApiError` — implements IntoResponse, From<DbError>, From<SyncError>

### Axum version: 0.7.9

**IMPORTANT**: In axum 0.7, path parameters use `:id` syntax, NOT `{id}` syntax. The plan uses `{id}` which is axum 0.8 syntax. You MUST change `/api/roots/{id}` to `/api/roots/:id`.

## Implementation

### Step 1: Write config routes (`crates/server/src/routes/config.rs`)

```rust
use axum::{extract::State, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repomirror_core::config::{parse_config_json, Config, ConfigError};
use repomirror_core::repository::ConfigRepository;

#[derive(Deserialize)]
pub struct ImportBody { pub json: String }

pub async fn get_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.db.export_config().await?))
}

pub async fn import_config(State(state): State<Arc<AppState>>, Json(body): Json<ImportBody>) -> Result<Json<serde_json::Value>, ApiError> {
    let config = parse_config_json(&body.json).map_err(|e| match e {
        ConfigError::InvalidVersion(v) => ApiError::BadRequest(format!("Unsupported schemaVersion: {}", v)),
        ConfigError::Validation(m) => ApiError::BadRequest(m),
        ConfigError::Json(e) => ApiError::BadRequest(format!("JSON parse error: {}", e)),
    })?;
    state.db.import_config(&config).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn export_config(State(state): State<Arc<AppState>>) -> Result<Json<Config>, ApiError> {
    Ok(Json(state.db.export_config().await?))
}
```

**Note**: You need to import `ConfigRepository` trait for `export_config()` and `import_config()` to be in scope.

### Step 2: Write roots routes (`crates/server/src/routes/roots.rs`)

```rust
use axum::{extract::{Path, State}, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repomirror_core::models::RootDirectory;
use repomirror_core::repository::RootDirectoryRepository;

#[derive(Deserialize)]
pub struct CreateRootBody { pub path: String }

pub async fn create_root(State(state): State<Arc<AppState>>, Json(body): Json<CreateRootBody>) -> Result<Json<RootDirectory>, ApiError> {
    if !std::path::Path::new(&body.path).is_dir() {
        return Err(ApiError::BadRequest("Path does not exist or is not a directory".into()));
    }
    Ok(Json(state.db.create(&body.path).await?))
}

pub async fn delete_root(State(state): State<Arc<AppState>>, Path(id): Path<String>) -> Result<Json<serde_json::Value>, ApiError> {
    state.db.delete(&id).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn list_roots(State(state): State<Arc<AppState>>) -> Result<Json<Vec<RootDirectory>>, ApiError> {
    Ok(Json(state.db.list().await?))
}
```

**Note**: You need to import `RootDirectoryRepository` trait for `create()`, `delete()`, `list()` to be in scope.

### Step 3: Write groups routes (`crates/server/src/routes/groups.rs`)

```rust
use axum::{extract::State, Json};
use std::sync::Arc;
use serde::Deserialize;
use crate::state::AppState;
use crate::routes::error::ApiError;
use repomirror_core::repository::FolderGroupRepository;

#[derive(Deserialize)]
pub struct GroupBody { pub root_id: String, pub path: String }

pub async fn create_group(State(state): State<Arc<AppState>>, Json(body): Json<GroupBody>) -> Result<Json<serde_json::Value>, ApiError> {
    if body.path.contains("/./") || body.path.contains("/../") || body.path.starts_with("./") || body.path.starts_with("../") {
        return Err(ApiError::BadRequest("Path contains . or .. components".into()));
    }
    state.db.create(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}

pub async fn delete_group(State(state): State<Arc<AppState>>, Json(body): Json<GroupBody>) -> Result<Json<serde_json::Value>, ApiError> {
    state.db.delete(&body.root_id, &body.path).await?;
    Ok(Json(serde_json::json!({"status": "ok"})))
}
```

**Note**: You need to import `FolderGroupRepository` trait for `create()` and `delete()` to be in scope.

### Step 4: Write settings routes (`crates/server/src/routes/settings.rs`)

```rust
use axum::{extract::State, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;
use repomirror_core::repository::SettingsRepository;

#[derive(Serialize)]
pub struct SettingsResponse {
    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
    pub db_path: Option<String>, pub pause_timeout_hours: u32,
    pub git_path: Option<String>, pub theme: Option<String>,
    pub llm_api_key: String, pub llm_model: Option<String>,
}

pub async fn get_settings(State(state): State<Arc<AppState>>) -> Result<Json<SettingsResponse>, ApiError> {
    let all = state.db.get_all().await?;
    Ok(Json(SettingsResponse {
        default_proxy: all.get("default_proxy").cloned(),
        cache_ttl_days: all.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
        db_path: all.get("db_path").cloned(),
        pause_timeout_hours: all.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24),
        git_path: all.get("git_path").cloned(),
        theme: all.get("theme").cloned(),
        llm_api_key: String::new(),
        llm_model: all.get("llm_model").cloned(),
    }))
}

#[derive(Deserialize)]
pub struct UpdateSettingsBody {
    pub cache_ttl_days: Option<u32>,
    pub pause_timeout_hours: Option<u32>,
    pub theme: Option<String>,
    pub default_proxy: Option<String>,
    pub git_path: Option<String>,
    pub db_path: Option<String>,
    pub llm_api_key: Option<String>,
    pub llm_model: Option<String>,
}

pub async fn update_settings(State(state): State<Arc<AppState>>, Json(body): Json<UpdateSettingsBody>) -> Result<Json<serde_json::Value>, ApiError> {
    if let Some(v) = body.cache_ttl_days { state.db.set("cache_ttl_days", &v.to_string()).await?; }
    if let Some(v) = body.pause_timeout_hours { state.db.set("pause_timeout_hours", &v.to_string()).await?; }
    if let Some(v) = body.theme { state.db.set("theme", &v).await?; }
    if let Some(v) = body.default_proxy { state.db.set("default_proxy", &v).await?; }
    if let Some(v) = body.git_path { state.db.set("git_path", &v).await?; }
    if let Some(v) = body.db_path { state.db.set("db_path", &v).await?; }
    if let Some(v) = body.llm_api_key { state.db.set("llm_api_key", &v).await?; }
    if let Some(v) = body.llm_model { state.db.set("llm_model", &v).await?; }
    Ok(Json(serde_json::json!({"status": "ok"})))
}
```

**Note**: You need to import `SettingsRepository` trait for `get_all()` and `set()` to be in scope.

### Step 5: Write filesystem routes (`crates/server/src/routes/filesystem.rs`)

```rust
use axum::{extract::{Query, State}, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use crate::routes::error::ApiError;

#[derive(Deserialize)]
pub struct BrowseQuery { pub path: String }

#[derive(Serialize)]
pub struct DirEntry { pub name: String, pub is_dir: bool }

pub async fn browse(State(_state): State<Arc<AppState>>, Query(q): Query<BrowseQuery>) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let path = std::path::Path::new(&q.path);
    if !path.exists() || !path.is_dir() {
        return Err(ApiError::BadRequest("Path does not exist or is not a directory".into()));
    }
    let mut entries = Vec::new();
    for entry in std::fs::read_dir(path).map_err(|e| ApiError::BadRequest(e.to_string()))? {
        let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
        entries.push(DirEntry {
            name: entry.file_name().to_string_lossy().to_string(),
            is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
        });
    }
    entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    Ok(Json(entries))
}

#[derive(Deserialize)]
pub struct ValidateQuery { pub path: String }

#[derive(Serialize)]
pub struct ValidateResponse { pub exists: bool, pub is_dir: bool, pub is_readable: bool }

pub async fn validate(State(_state): State<Arc<AppState>>, Query(q): Query<ValidateQuery>) -> Result<Json<ValidateResponse>, ApiError> {
    let path = std::path::Path::new(&q.path);
    let exists = path.exists();
    let is_dir = exists && path.is_dir();
    let is_readable = exists && std::fs::metadata(path).is_ok();
    Ok(Json(ValidateResponse { exists, is_dir, is_readable }))
}
```

### Step 6: Update `routes/mod.rs` to register routes

```rust
pub mod config;
pub mod roots;
pub mod groups;
pub mod items;
pub mod destinations;
pub mod sync;
pub mod filesystem;
pub mod settings;
pub mod error;

use axum::Router;
use axum::routing::{get, post, delete, put};
use std::sync::Arc;
use crate::state::AppState;

pub fn create_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/config", get(config::get_config))
        .route("/api/config/import", post(config::import_config))
        .route("/api/config/export", get(config::export_config))
        .route("/api/roots", get(roots::list_roots).post(roots::create_root))
        .route("/api/roots/:id", delete(roots::delete_root))
        .route("/api/groups", post(groups::create_group).delete(groups::delete_group))
        .route("/api/settings", get(settings::get_settings).put(settings::update_settings))
        .route("/api/fs/browse", get(filesystem::browse))
        .route("/api/fs/validate", post(filesystem::validate))
        .with_state(state)
}
```

**CRITICAL**: Use `:id` NOT `{id}` for path parameters — axum 0.7.9 uses `:id` syntax.

### Step 7: Verify compilation

Run: `cargo build`
Expected: Compiles without errors

### Step 8: Commit

```bash
git add crates/server/src/routes/
git commit -m "feat: implement config, roots, groups, settings, and filesystem API routes"
```

## Key Notes

1. **Trait imports**: Each route file needs to import the relevant repository trait(s) for the trait methods to be in scope:
   - `config.rs`: `use repomirror_core::repository::ConfigRepository;`
   - `roots.rs`: `use repomirror_core::repository::RootDirectoryRepository;`
   - `groups.rs`: `use repomirror_core::repository::FolderGroupRepository;`
   - `settings.rs`: `use repomirror_core::repository::SettingsRepository;`

2. **Axum 0.7 path syntax**: Use `:id` NOT `{id}` for path parameters.

3. **State extractor**: `State(state): State<Arc<AppState>>` — the state is `Arc<AppState>`, not `AppState` directly.

4. **`with_state`**: The `.with_state(state)` call converts `Router<Arc<AppState>>` to `Router<()>` (the default `Router` type).

5. Do NOT add any comments to the code.

## TDD Notes

This task is primarily route handler implementations. The primary success criterion is compilation. If you can write basic tests (e.g., using `axum::test` or `tower::ServiceExt`), that's a bonus. But the primary goal is `cargo build` success.

## Risk Signal Self-Report

After completing the task, report which risk signals apply:
- Cross-module change (modified files outside the task's primary crate)?
- Security-sensitive surface (auth, crypto, secrets)?
- Concurrency/lock/shared mutable state?
- Data/schema migration?
- Public API contract change (new public types/functions)?
- DONE_WITH_CONCERNS?
- Single-task diff > 200 lines?
