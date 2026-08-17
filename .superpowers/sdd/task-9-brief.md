# Task 9: Server State, Error Handling, and CLI Entry

## Context

You are working in a Cargo workspace at `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`.

The `core` crate (`repomirror-core`) is complete with these modules: config, db, error, git, license, models, paths, repository, sync. All 46 tests pass.

The `server` crate (`repomirror-server`) currently has only a placeholder `main.rs`. This task sets up the server infrastructure: AppState, error handling, router skeleton, CLI entry point, and stub files for all route modules.

## Files

- **Create**: `crates/server/src/state.rs`
- **Create**: `crates/server/src/routes/mod.rs`
- **Create**: `crates/server/src/routes/error.rs`
- **Modify**: `crates/server/src/main.rs`
- **Create**: stub files for all route modules + `embed.rs`

## Existing Code Reference

### Core crate public API (already implemented):

- `repomirror_core::db::SqliteRepository` — implements `DatabaseRepository` trait
  - `SqliteRepository::new(db_path: &str) -> Result<Self, DbError>` (async)
- `repomirror_core::repository::DatabaseRepository` — super-trait combining all repository traits
  - Includes `SettingsRepository::get_all() -> Result<HashMap<String, String>, DbError>`
- `repomirror_core::models::Settings` (derives Default) — fields: default_proxy, cache_ttl_days (u32), db_path, pause_timeout_hours (u32), git_path, theme, llm_api_key, llm_model
- `repomirror_core::models::CachedPreview` — fields: preview_id (Uuid), item_id, commit, cache_dir (PathBuf), changes (Vec<PreviewChange>), exceptions (Vec<SyncException>), created_at (DateTime<Utc>), expires_at (DateTime<Utc>)
- `repomirror_core::error::SyncError` — variants: Network(String), Auth(String), NotFound(String), GitError(String), ApiRateLimit, Other(anyhow::Error). Has `category() -> &'static str` method.
- `repomirror_core::error::DbError` — variants: Sqlx(sqlx::Error), Migrate(MigrateError), NotFound(String), Conflict(String), Validation(String)
- `repomirror_core::paths::resolve_db_path(&Settings) -> PathBuf`
- `repomirror_core::paths::resolve_cache_dir(&Settings) -> PathBuf`

### Server crate Cargo.toml already has these dependencies:
repomirror-core, tokio, serde, serde_json, sqlx, axum, tower, tower-http, thiserror, anyhow, uuid, chrono, rust-embed, mime_guess, async-trait

### Workspace Cargo.toml has:
uuid = { version = "1", features = ["v4", "serde"] }

## Implementation

### Step 1: Write `crates/server/src/state.rs`

```rust
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use uuid::Uuid;
use repomirror_core::db::SqliteRepository;
use repomirror_core::models::{CachedPreview, Settings};
use repomirror_core::repository::DatabaseRepository;
use repomirror_core::paths;

pub struct AppState {
    pub db: Arc<dyn DatabaseRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
    pub cache_dir: std::path::PathBuf,
}

impl AppState {
    pub async fn new() -> Result<Self, Box<dyn std::error::Error>> {
        let tmp_settings = Settings::default();
        let db_path = paths::resolve_db_path(&tmp_settings);
        if let Some(parent) = db_path.parent() { std::fs::create_dir_all(parent)?; }
        let db = SqliteRepository::new(db_path.to_str().unwrap()).await?;
        let settings_map = db.get_all().await?;
        let settings = Settings {
            default_proxy: settings_map.get("default_proxy").cloned(),
            cache_ttl_days: settings_map.get("cache_ttl_days").and_then(|v| v.parse().ok()).unwrap_or(7),
            db_path: settings_map.get("db_path").cloned(),
            pause_timeout_hours: settings_map.get("pause_timeout_hours").and_then(|v| v.parse().ok()).unwrap_or(24),
            git_path: settings_map.get("git_path").cloned(),
            theme: settings_map.get("theme").cloned(),
            llm_api_key: settings_map.get("llm_api_key").cloned(),
            llm_model: settings_map.get("llm_model").cloned(),
        };
        let cache_dir = paths::resolve_cache_dir(&settings);
        std::fs::create_dir_all(&cache_dir)?;
        Ok(Self {
            db: Arc::new(db),
            preview_cache: Arc::new(Mutex::new(HashMap::new())),
            settings: Arc::new(RwLock::new(settings)),
            cache_dir,
        })
    }
}
```

### Step 2: Write `crates/server/src/routes/error.rs`

```rust
use axum::{http::StatusCode, response::{IntoResponse, Response}, Json};
use serde::Serialize;
use repomirror_core::error::{DbError, SyncError};

#[derive(Debug)]
pub enum ApiError {
    Db(DbError), Sync(SyncError),
    BadRequest(String), NotFound(String), Conflict(String),
}

#[derive(Serialize)]
pub struct ErrorResponse { pub error: String, pub category: String }

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error, category) = match self {
            ApiError::Db(e) => match e {
                DbError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found".into()),
                DbError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict".into()),
                DbError::Validation(m) => (StatusCode::BAD_REQUEST, m, "validation".into()),
                _ => (StatusCode::INTERNAL_SERVER_ERROR, e.to_string(), "database".into()),
            },
            ApiError::Sync(e) => {
                let status = match &e {
                    SyncError::NotFound(_) => StatusCode::NOT_FOUND,
                    SyncError::Auth(_) => StatusCode::UNAUTHORIZED,
                    SyncError::Network(_) | SyncError::GitError(_) => StatusCode::BAD_GATEWAY,
                    SyncError::ApiRateLimit => StatusCode::TOO_MANY_REQUESTS,
                    SyncError::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
                };
                (status, e.to_string(), e.category().into())
            }
            ApiError::BadRequest(m) => (StatusCode::BAD_REQUEST, m, "validation".into()),
            ApiError::NotFound(m) => (StatusCode::NOT_FOUND, m, "not_found".into()),
            ApiError::Conflict(m) => (StatusCode::CONFLICT, m, "conflict".into()),
        };
        (status, Json(ErrorResponse { error, category })).into_response()
    }
}

impl From<DbError> for ApiError { fn from(e: DbError) -> Self { ApiError::Db(e) } }
impl From<SyncError> for ApiError { fn from(e: SyncError) -> Self { ApiError::Sync(e) } }
```

### Step 3: Write `crates/server/src/routes/mod.rs`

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
use std::sync::Arc;
use crate::state::AppState;

pub fn create_router(state: Arc<AppState>) -> Router {
    Router::new()
}
```

### Step 4: Write `crates/server/src/main.rs`

```rust
mod state;
mod routes;
mod embed;

use std::sync::Arc;
use axum::Router;
use tower_http::cors::CorsLayer;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port: u16 = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok()).unwrap_or(8080);
    let state = Arc::new(state::AppState::new().await?);
    let app = routes::create_router(state).layer(CorsLayer::permissive());
    let addr = format!("0.0.0.0:{}", port);
    println!("repomirror-server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
```

### Step 5: Create stub files

Each stub file: `// placeholder — implemented in subsequent tasks`

Files to create:
- `crates/server/src/routes/config.rs`
- `crates/server/src/routes/roots.rs`
- `crates/server/src/routes/groups.rs`
- `crates/server/src/routes/items.rs`
- `crates/server/src/routes/destinations.rs`
- `crates/server/src/routes/sync.rs`
- `crates/server/src/routes/filesystem.rs`
- `crates/server/src/routes/settings.rs`
- `crates/server/src/embed.rs`

### Step 6: Verify compilation

Run: `cargo build`
Expected: Compiles without errors

### Step 7: Commit

```bash
git add crates/server/
git commit -m "feat: add server state, error handling, and CLI entry"
```

## TDD Notes

This task is primarily scaffolding (state struct, error handling, router skeleton, CLI entry, stub files). There are no explicit tests in the plan. Focus on:
1. All code compiles cleanly with `cargo build`
2. The `create_router` function returns a valid (empty) Router
3. The `ApiError` enum properly converts core errors to HTTP responses
4. The `AppState::new()` function initializes correctly

If you can write a basic test for `ApiError::IntoResponse` (e.g., verifying status codes), that's a bonus. But the primary success criterion is compilation.

## Risk Signal Self-Report

After completing the task, report which risk signals apply:
- Cross-module change (modified files outside the task's primary crate)?
- Security-sensitive surface (auth, crypto, secrets)?
- Concurrency/lock/shared mutable state?
- Data/schema migration?
- Public API contract change (new public types/functions)?
- DONE_WITH_CONCERNS?
- Single-task diff > 200 lines?

## Important Notes

- The `DatabaseRepository` trait is a super-trait that combines all repository traits. `SqliteRepository` implements it.
- `db.get_all()` returns `HashMap<String, String>` from the settings table.
- `SyncError` has a `category()` method that returns a `&'static str`.
- The `embed` module is a stub for now (rust-embed will be implemented in Task 12).
- The router is empty for now (routes will be added in Tasks 10-11).
- Do NOT add any comments to the code unless absolutely necessary.
