# Task 2: Error Types and Domain Models

**Files:**
- Create: `crates/core/src/error.rs`
- Create: `crates/core/src/models.rs`

**Interfaces:**
- Produces: `SyncError` enum with `category()` and `from_git_stderr()`
- Produces: `SyncException`, `ExceptionSeverity`, `DbError`
- Produces: domain structs: `RootDirectory`, `FolderGroup`, `SyncItem`, `Destination`, `Schedule`, `Settings`, `NewSyncItem`, `ItemFilter`, `ItemPatch`, `NewDestination`, `DestinationPatch`, `PreviewChange`, `ChangeKind`, `SyncResult`, `CachedPreview`

- [ ] **Step 1: Write error.rs**

```rust
use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error("network error: {0}")]
    Network(String),
    #[error("authentication failed: {0}")]
    Auth(String),
    #[error("repository not found: {0}")]
    NotFound(String),
    #[error("git error: {0}")]
    GitError(String),
    #[error("API rate limit exceeded")]
    ApiRateLimit,
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

impl SyncError {
    pub fn category(&self) -> &'static str {
        match self {
            Self::Network(_) => "network",
            Self::Auth(_) => "auth",
            Self::NotFound(_) => "not_found",
            Self::GitError(_) => "git_error",
            Self::ApiRateLimit => "api_rate_limit",
            Self::Other(_) => "unknown",
        }
    }

    pub fn from_git_stderr(stderr: &str, exit_code: i32) -> Self {
        let lower = stderr.to_lowercase();
        if lower.contains("could not resolve host")
            || lower.contains("connection refused")
            || lower.contains("timeout")
        { Self::Network(stderr.to_string()) }
        else if lower.contains("401") || lower.contains("403")
            || lower.contains("authentication failed") || lower.contains("not authorized")
        { Self::Auth(stderr.to_string()) }
        else if lower.contains("404") || lower.contains("not found")
            || lower.contains("repository unavailable")
        { Self::NotFound(stderr.to_string()) }
        else if lower.contains("rate limit") { Self::ApiRateLimit }
        else if exit_code != 0 { Self::GitError(stderr.to_string()) }
        else { Self::Other(anyhow::anyhow!("unknown git error: {}", stderr)) }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind")]
pub enum SyncException {
    MassDeletion { deleted_count: usize, total_count: usize, ratio: f64, files: Vec<String> },
    LicenseTypeChange { old_type: String, new_type: String, file: String, severity: ExceptionSeverity },
    SourceUnavailable { category: String, message: String },
}

#[derive(Debug, Clone, Serialize)]
pub enum ExceptionSeverity { Warning, Critical }

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error("database error: {0}")] Sqlx(#[from] sqlx::Error),
    #[error("migration error: {0}")] Migrate(#[from] sqlx::migrate::MigrateError),
    #[error("not found: {0}")] NotFound(String),
    #[error("conflict: {0}")] Conflict(String),
    #[error("validation error: {0}")] Validation(String),
}

impl From<DbError> for SyncError {
    fn from(e: DbError) -> Self { Self::Other(anyhow::anyhow!("database error: {}", e)) }
}
```

- [ ] **Step 2: Write models.rs**

```rust
use std::path::PathBuf;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use chrono::{DateTime, Utc};
use crate::error::SyncException;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RootDirectory { pub id: String, pub path: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FolderGroup { pub root_id: String, pub path: String }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncItem {
    pub id: String, pub source_url: String, pub repo_url: String,
    pub branch: String, pub source_path: String, pub item_type: String,
    pub mirror: bool, pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
    pub last_status: Option<String>, pub last_synced_at: Option<DateTime<Utc>>,
    pub last_commit: Option<String>, pub created_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Destination {
    pub id: String, pub item_id: String, pub root_id: String,
    pub folder_group: String, pub destination_name: String, pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Schedule { pub item_id: String, pub cron: String, pub enabled: bool }

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    pub default_proxy: Option<String>, pub cache_ttl_days: u32,
    pub db_path: Option<String>, pub pause_timeout_hours: u32,
    pub git_path: Option<String>, pub theme: Option<String>,
    pub llm_api_key: Option<String>, pub llm_model: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewSyncItem {
    pub source_url: String, pub repo_url: String, pub branch: String,
    pub source_path: String, pub item_type: String, pub mirror: bool,
    pub proxy: Option<String>, pub exclude_patterns: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemFilter {
    pub root_id: Option<String>, pub folder_group: Option<String>, pub status: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct ItemPatch {
    pub mirror: Option<bool>, pub proxy: Option<String>,
    pub exclude_patterns: Option<Vec<String>>, pub branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NewDestination {
    pub root_id: String, pub folder_group: String,
    pub destination_name: String, pub mode: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DestinationPatch {
    pub destination_name: Option<String>, pub mode: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PreviewChange { pub path: PathBuf, pub kind: ChangeKind }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum ChangeKind { Add, Modify, Delete }

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub files_added: usize, pub files_modified: usize, pub files_deleted: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedPreview {
    pub preview_id: Uuid, pub item_id: String, pub commit: String,
    pub cache_dir: PathBuf, pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<SyncException>,
    pub created_at: DateTime<Utc>, pub expires_at: DateTime<Utc>,
}
```

- [ ] **Step 3: Verify compilation**

Run: `cargo build`
Expected: Compiles

- [ ] **Step 4: Commit**

```bash
git add crates/core/src/error.rs crates/core/src/models.rs
git commit -m "feat: add error types and domain models"
```
