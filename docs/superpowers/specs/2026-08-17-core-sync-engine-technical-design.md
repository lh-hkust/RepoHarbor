---
comet_change: core-sync-engine
role: technical-design
canonical_spec: openspec
---

# Core Sync Engine — Technical Design

**Date:** 2026-08-17
**Change:** core-sync-engine
**Phase:** Design (comet-design)

## Overview

本文档是 `core-sync-engine` 变更的深度技术设计，基于 Open 阶段的高层架构决策，细化实现层面的技术方案。涵盖：自动同步状态机、错误类型系统、许可证类型识别、Repository 模式、缓存设计、测试策略和边界条件。

## 1. Auto-Sync State Machine

### Two-Phase Flow

采用两阶段同步流程：preview → execute。

```
POST /api/sync/preview
  ├─ prepare_source(item) → clone to cache dir
  │   ├─ git clone --depth 1 --filter=blob:none --sparse --branch <branch>
  │   ├─ git sparse-checkout set --no-cone <source_path>  (if directory type)
  │   ├─ git rev-parse HEAD → commit hash
  │   └─ Store in CachedPreview (memory + disk)
  ├─ compare_trees(source, dest, mirror, excludes) → Vec<PreviewChange>
  ├─ detect_exceptions(changes, source, dest) → Vec<SyncException>
  │   ├─ mass_deletion: delete count > 50% of total
  │   ├─ license_type_change: identify_license(old) vs identify_license(new)
  │   └─ source_unavailable: already caught in prepare_source
  ├─ Cache result with previewId (UUID)
  └─ Return { previewId, commit, changes, exceptions }

POST /api/sync/execute
  ├─ Lookup CachedPreview by previewId
  │   ├─ Memory cache hit → reuse
  │   ├─ Memory miss → disk cache (check commit match)
  │   └─ Cache miss → return error (previewId not found)
  ├─ If exceptions exist AND force != true → return paused status
  ├─ apply_sync(source, dest, mirror, excludes) → SyncResult
  │   ├─ Create destination directories
  │   ├─ Write new/modified files (skip identical)
  │   ├─ Mirror mode: remove absent files, clean empty dirs
  │   └─ Return { files_added, files_modified, files_deleted }
  ├─ Update sync_items: last_status, last_synced_at, last_commit
  ├─ Clean up cache entry
  └─ Return SyncResult
```

### Frontend Auto-Sync Behavior

正常同步（无异常）：
1. Frontend calls `POST /api/sync/preview`
2. Response has empty `exceptions` array
3. Frontend automatically calls `POST /api/sync/execute` with `previewId`
4. No user confirmation needed

异常同步（有异常）：
1. Frontend calls `POST /api/sync/preview`
2. Response has non-empty `exceptions` array
3. Frontend shows exception details to user
4. User reviews and confirms (or cancels)
5. If confirmed: Frontend calls `POST /api/sync/execute` with `previewId` and `force: true`
6. If cancelled: Frontend calls `POST /api/sync/cancel` with `previewId`

### Pause Timeout

- Default: 24 hours (configurable via `pause_timeout_hours` setting)
- After timeout: auto-cancel paused sync, clean up cache entry
- Background task checks every hour for expired pauses

## 2. Clone Result Caching

### Data Structure

```rust
pub struct CachedPreview {
    pub preview_id: Uuid,
    pub item_id: String,
    pub commit: String,
    pub cache_dir: PathBuf,           // disk path to cloned repo
    pub changes: Vec<PreviewChange>,
    pub exceptions: Vec<SyncException>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub expires_at: chrono::DateTime<chrono::Utc>,
}
```

### Memory Layer

```rust
// server/state.rs
pub struct AppState {
    pub db: Arc<dyn DatabaseRepository>,
    pub preview_cache: Arc<Mutex<HashMap<Uuid, CachedPreview>>>,
    pub settings: Arc<RwLock<Settings>>,
}
```

- TTL: 5 minutes (in-memory only, for immediate preview→execute reuse)
- On expiry: remove from memory, keep on disk
- Max entries: 100 (evict oldest when full)

### Disk Layer

- Location: `<data_dir>/cache/<item_id>/` (replaces directory each clone)
- TTL: configurable via `cache_ttl_days` (default: 7 days)
- Cleanup: background tokio task runs every hour, scans cache directory, removes expired entries
- On item delete: cache directory for that item is also deleted

### Cache Validation

When `execute` looks up a `previewId`:
1. Check memory cache → if found and not expired, reuse
2. If memory miss, check disk cache → if `commit` matches and not expired, reload into memory and reuse
3. If disk miss or commit mismatch → return error `previewId not found or expired`

## 3. Error Type System

### SyncError Enum

```rust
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
        if lower.contains("could not resolve host") || lower.contains("connection refused") || lower.contains("timeout") {
            Self::Network(stderr.to_string())
        } else if lower.contains("401") || lower.contains("403") || lower.contains("authentication failed") || lower.contains("not authorized") {
            Self::Auth(stderr.to_string())
        } else if lower.contains("404") || lower.contains("not found") || lower.contains("repository unavailable") {
            Self::NotFound(stderr.to_string())
        } else if lower.contains("rate limit") || lower.contains("403") && lower.contains("x-ratelimit") {
            Self::ApiRateLimit
        } else if exit_code != 0 {
            Self::GitError(stderr.to_string())
        } else {
            Self::Other(anyhow::anyhow!("unknown git error: {}", stderr))
        }
    }
}
```

### SyncException (non-error, pause reason)

```rust
#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "kind")]
pub enum SyncException {
    MassDeletion {
        deleted_count: usize,
        total_count: usize,
        ratio: f64,
        files: Vec<String>,
    },
    LicenseTypeChange {
        old_type: String,
        new_type: String,
        file: String,
        severity: ExceptionSeverity,
    },
    SourceUnavailable {
        category: String,
        message: String,
    },
}

#[derive(Debug, Clone, serde::Serialize)]
pub enum ExceptionSeverity {
    Warning,
    Critical,
}
```

### HTTP Error Mapping

```rust
// server/routes/error.rs
fn map_error_to_response(err: &SyncError) -> (StatusCode, Json<ErrorResponse>) {
    let status = match err {
        SyncError::NotFound(_) => StatusCode::NOT_FOUND,
        SyncError::Auth(_) => StatusCode::UNAUTHORIZED,
        SyncError::Network(_) => StatusCode::BAD_GATEWAY,
        SyncError::GitError(_) => StatusCode::BAD_GATEWAY,
        SyncError::ApiRateLimit => StatusCode::TOO_MANY_REQUESTS,
        SyncError::Other(_) => StatusCode::INTERNAL_SERVER_ERROR,
    };
    let body = ErrorResponse {
        error: err.to_string(),
        category: err.category().to_string(),
    };
    (status, Json(body))
}
```

## 4. License Type Identification

### LicenseType Enum

```rust
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub enum LicenseType {
    Mit,
    Apache2,
    GplV2,
    GplV3,
    Lgpl,
    Agpl,
    Bsd2Clause,
    Bsd3Clause,
    Mpl,
    Unlicense,
    Proprietary,
    Unknown,
}
```

### Identification Function

```rust
pub fn identify_license(content: &str) -> LicenseType {
    let lower = content.to_lowercase();
    // Check in order of specificity (more specific patterns first)

    if lower.contains("gnu affero general public license") {
        return LicenseType::Agpl;
    }
    if lower.contains("gnu lesser general public license") {
        return LicenseType::Lgpl;
    }
    if lower.contains("gnu general public license") {
        if lower.contains("version 3") || lower.contains("v3") {
            return LicenseType::GplV3;
        }
        if lower.contains("version 2") || lower.contains("v2") {
            return LicenseType::GplV2;
        }
        return LicenseType::GplV3; // default to latest
    }
    if lower.contains("apache license") && (lower.contains("version 2.0") || lower.contains("v2")) {
        return LicenseType::Apache2;
    }
    if lower.contains("mit license") || lower.contains("permission is hereby granted, free of charge") {
        return LicenseType::Mit;
    }
    if lower.contains("bsd 2-clause") || lower.contains("simplified bsd license") {
        return LicenseType::Bsd2Clause;
    }
    if lower.contains("bsd 3-clause") || lower.contains("new bsd license") || lower.contains("redistribution and use in source and binary forms") {
        return LicenseType::Bsd3Clause;
    }
    if lower.contains("mozilla public license") || lower.contains("mpl") {
        return LicenseType::Mpl;
    }
    if lower.contains("public domain") || lower.contains("unlicense") {
        return LicenseType::Unlicense;
    }
    if lower.contains("all rights reserved") || lower.contains("proprietary") || lower.contains("confidential") {
        return LicenseType::Proprietary;
    }
    LicenseType::Unknown
}
```

### License Change Detection

```rust
const LICENSE_FILES: &[&str] = &[
    "LICENSE", "LICENSE.md", "LICENSE.txt", "LICENSE-MIT",
    "COPYING", "COPYING.md", "COPYING.txt",
    "NOTICE", "NOTICE.md",
    "UNLICENSE",
];

pub fn detect_license_change(
    changes: &[PreviewChange],
    source_dir: &Path,
    dest_dir: &Path,
) -> Option<SyncException> {
    for change in changes {
        let file_name = change.path.file_name()?.to_string_lossy().to_uppercase();
        if !LICENSE_FILES.iter().any(|lf| lf.to_uppercase() == file_name) {
            continue;
        }
        // License file appears in changes
        match change.kind {
            ChangeKind::Add => {
                // New license file added — read source content
                let source_content = std::fs::read_to_string(source_dir.join(&change.path)).ok()?;
                let new_type = identify_license(&source_content);
                return Some(SyncException::LicenseTypeChange {
                    old_type: LicenseType::Unknown.to_string(), // no previous license
                    new_type: new_type.to_string(),
                    file: change.path.to_string_lossy().to_string(),
                    severity: ExceptionSeverity::Warning,
                });
            }
            ChangeKind::Modify => {
                // License file modified — compare old and new types
                let source_content = std::fs::read_to_string(source_dir.join(&change.path)).ok()?;
                let dest_content = std::fs::read_to_string(dest_dir.join(&change.path)).ok()?;
                let new_type = identify_license(&source_content);
                let old_type = identify_license(&dest_content);
                let severity = if new_type != old_type {
                    ExceptionSeverity::Critical // type changed (e.g., MIT → GPL)
                } else {
                    ExceptionSeverity::Warning // same type, content updated
                };
                return Some(SyncException::LicenseTypeChange {
                    old_type: old_type.to_string(),
                    new_type: new_type.to_string(),
                    file: change.path.to_string_lossy().to_string(),
                    severity,
                });
            }
            ChangeKind::Delete => {
                // License file deleted — potential concern
                return Some(SyncException::LicenseTypeChange {
                    old_type: LicenseType::Unknown.to_string(),
                    new_type: LicenseType::Unknown.to_string(),
                    file: change.path.to_string_lossy().to_string(),
                    severity: ExceptionSeverity::Critical,
                });
            }
        }
    }
    None
}
```

### Severity Classification

| Scenario | Severity | Rationale |
|----------|----------|-----------|
| Type change (e.g., MIT → GPL) | Critical | May impose new obligations |
| Type change to Proprietary | Critical | May lose usage rights |
| Same type, content modified | Warning | Likely version update |
| License file added (new) | Warning | New license, review recommended |
| License file deleted | Critical | License removed, legal risk |

## 5. Repository Trait Pattern

### Trait Definitions

```rust
// core/repository.rs
use async_trait::async_trait;

#[async_trait]
pub trait RootDirectoryRepository: Send + Sync {
    async fn create(&self, path: &str) -> Result<RootDirectory, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn list(&self) -> Result<Vec<RootDirectory>, DbError>;
    async fn get(&self, id: &str) -> Result<Option<RootDirectory>, DbError>;
}

#[async_trait]
pub trait FolderGroupRepository: Send + Sync {
    async fn create(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn delete(&self, root_id: &str, path: &str) -> Result<(), DbError>;
    async fn list_by_root(&self, root_id: &str) -> Result<Vec<FolderGroup>, DbError>;
}

#[async_trait]
pub trait SyncItemRepository: Send + Sync {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError>;
    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError>;
    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError>;
    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError>;
    async fn delete(&self, id: &str) -> Result<(), DbError>;
    async fn move_item(&self, id: &str, root_id: &str, folder_group: &str, move_files: bool) -> Result<(), DbError>;
    async fn update_status(&self, id: &str, status: &str, commit: Option<&str>) -> Result<(), DbError>;
}

#[async_trait]
pub trait DestinationRepository: Send + Sync {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError>;
    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError>;
    async fn delete(&self, dest_id: &str) -> Result<(), DbError>;
    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError>;
}

#[async_trait]
pub trait SettingsRepository: Send + Sync {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError>;
    async fn set(&self, key: &str, value: &str) -> Result<(), DbError>;
    async fn get_all(&self) -> Result<HashMap<String, String>, DbError>;
}

#[async_trait]
pub trait ConfigRepository: Send + Sync {
    async fn export_config(&self) -> Result<ConfigJson, DbError>;
    async fn import_config(&self, config: ConfigJson) -> Result<(), DbError>;
}
```

### SqliteRepository Implementation

```rust
// core/db.rs
pub struct SqliteRepository {
    pool: sqlx::SqlitePool,
}

impl SqliteRepository {
    pub async fn new(db_path: &str) -> Result<Self, DbError> {
        let pool = sqlx::SqlitePool::connect(&format!("sqlite://{}?mode=rwc", db_path)).await?;
        // Run migrations
        sqlx::migrate!("./migrations").run(&pool).await?;
        Ok(Self { pool })
    }
}

#[async_trait]
impl RootDirectoryRepository for SqliteRepository {
    async fn create(&self, path: &str) -> Result<RootDirectory, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        sqlx::query("INSERT INTO root_directories (id, path) VALUES (?, ?)")
            .bind(&id).bind(path)
            .execute(&self.pool).await?;
        Ok(RootDirectory { id, path: path.to_string() })
    }
    // ... other methods
}
```

### Server Handler Usage

```rust
// server/routes/items.rs
pub async fn create_items(
    State(state): State<Arc<AppState>>,
    Json(req): Json<CreateItemsRequest>,
) -> Result<Json<Vec<SyncItem>>, ApiError> {
    let mut items = Vec::new();
    for url in &req.urls {
        let parsed = parse_github_url(url)?;
        let item = state.db.create_sync_item(NewSyncItem {
            source_url: parsed.source_url,
            repo_url: parsed.repo_url,
            branch: parsed.branch,
            source_path: parsed.source_path,
            ..Default::default()
        }).await?;
        state.db.create_destination(&item.id, NewDestination {
            root_id: req.root_id.clone(),
            folder_group: req.folder_group.clone(),
            destination_name: parsed.repo_name,
            mode: "direct".to_string(),
        }).await?;
        items.push(item);
    }
    Ok(Json(items))
}
```

## 6. Data Directory Resolution

```rust
pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("."))
            .join("repoharbor")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("."))
            .join("repoharbor")
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("~/.local/share"))
            .join("repoharbor")
    }
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    data_dir.join("repoharbor.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path
        .as_ref()
        .map(PathBuf::from)
        .unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}
```

## 7. Testing Strategy

### Unit Tests (core)

| Module | Test Cases |
|--------|-----------|
| `config.rs` | v3→v4 migration, validation rules (valid/invalid URLs, path consistency, duplicate destinations, multiple direct), v2 rejection, JSON serde |
| `sync.rs` | prepare_source (repo + directory types), compare_trees (add/modify/delete detection), apply_sync (mirror mode, non-mirror mode), file comparison (size + byte) |
| `sync.rs` | identify_license (MIT, Apache2, GPL v2/v3, BSD, MPL, Proprietary, Unknown), detect_license_change (type change, same type, add, delete) |
| `sync.rs` | detect_mass_deletion (50% threshold, 49%, 51%), error classification (network, auth, not_found, git_error) |
| `db.rs` | CRUD operations, cascade delete, settings upsert, config import/export |

### Integration Tests (server)

| Test | Description |
|------|-------------|
| API full flow | Create root → add items → preview → execute → verify files |
| Exception pause | Create item with mass deletion source → preview → verify paused → confirm → execute with force |
| Folder picker | Browse directories → validate path → select |
| Config import/export | Import v3 → verify migration → export → verify v4 format |
| Settings | GET (no api_key) → PUT → GET (updated) |

### Test Utilities

```rust
// tests/common/mod.rs
pub fn setup_test_db() -> SqliteRepository {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    SqliteRepository::new(tmp.path().to_str().unwrap()).unwrap()
}

pub fn create_test_git_repo() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    Command::new("git").arg("init").current_dir(dir.path()).output().unwrap();
    // ... create test files, commit
    dir
}
```

## 8. Edge Cases

| Edge Case | Handling |
|-----------|----------|
| Empty repository | clone succeeds, compare_trees returns empty changes, apply_sync no-ops |
| Large repository (>1GB) | shallow clone limits to latest commit, blob:none filter reduces download |
| Binary files | compare_trees uses size + byte comparison (no diff), apply_sync copies binary |
| Special characters in paths | std::path::Path handles platform separators, URL parsing validates format |
| Concurrent sync of same item | In-memory cache keyed by previewId, disk cache keyed by item_id with file lock |
| Source repo force-pushed | commit mismatch on cache validation → re-clone |
| Network proxy chain | per-item > global > gitconfig priority, passed as git -c http.proxy= |
| Non-existent destination | apply_sync creates directory structure before writing |
| Permission denied on destination | SyncError::GitError with descriptive message |
| License file in subdirectory | Only root-level license files checked (not nested) |

## 9. Performance Considerations

### Memory Budget (15-25MB RSS target)

| Component | Estimated RSS |
|-----------|--------------|
| Axum server + tokio runtime | ~3MB |
| SQLite connection pool | ~2MB |
| React frontend (embedded, not in RSS) | 0MB |
| Preview cache (max 100 entries) | ~5MB |
| Git process (child, short-lived) | ~5MB (shared) |
| Total | ~15MB |

### Async Patterns

- All database operations use `sqlx` async
- All git operations are `tokio::process::Command` (async)
- File I/O uses `tokio::fs` where possible, `std::fs` for small files
- Cache cleanup runs as background `tokio::spawn` task

## 10. Spec Patches Summary

### specs/sync-engine/spec.md
- **MODIFIED**: "Exception detection - license change" requirement → license type identification + type change detection
- **ADDED**: License type identification requirement with scenarios

### specs/config-management/spec.md
- **ADDED**: `cache_ttl_days` setting (default 7)
- **ADDED**: `db_path` setting (default platform data directory)
- **ADDED**: `pause_timeout_hours` setting (default 24)

### specs/rest-api/spec.md
- **MODIFIED**: "Sync operation endpoints" → two-phase flow with previewId
- **ADDED**: Cancel endpoint (POST /api/sync/cancel)
