---
change: filesystem-path-guard
design-doc: docs/superpowers/specs/2026-09-04-filesystem-path-guard-design.md
base-ref: 08e2de8023d4df0f8296be756c9bdd7437af6bbf
archived-with: 2026-09-05-filesystem-path-guard
---

# filesystem-path-guard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 filesystem 路由的 4 个端点增加 dock 路径边界校验，新增 4 个系统级端点供 folder picker 使用。

**Architecture:** 在 `crates/core/src/paths.rs` 中修复 `is_path_descendant` 的 Windows 兼容性问题（`\\?\` 前缀、大小写不敏感）。在 `crates/server/src/routes/filesystem.rs` 中新增 `validate_path` 异步函数，通过 `spawn_blocking` 调用 `is_path_descendant`。4 个原端点新增 `dock_id` 必填参数，4 个系统级端点不校验 dock 边界。前端 `api.ts` 和组件同步适配。

**Tech Stack:** Rust (axum, tokio, sea-orm), TypeScript (React, Vite)

## Global Constraints

- 语言: zh-CN（代码注释和 commit message 使用英文）
- 异步文件操作使用 `tokio::task::spawn_blocking` + `std::fs`（Design Doc Decision 5）
- `normalize_path` 需改为 `pub`（供 `system-canonical` 端点回退使用）
- `ApiError::Forbidden` 映射 HTTP 403，`category: "forbidden"`
- 所有新端点要求绝对路径（`path.is_absolute()`）

---

## Task 1: ApiError::Forbidden 变体

**Files:**
- Modify: `crates/server/src/routes/error.rs:10-17` (enum), `crates/server/src/routes/error.rs:27-52` (IntoResponse)

**Interfaces:**
- Produces: `ApiError::Forbidden(String)` — HTTP 403, `category: "forbidden"`

- [x] **Step 1: Add Forbidden variant to ApiError enum**

In `crates/server/src/routes/error.rs`, add `Forbidden(String)` to the enum after `NotFound(String)`:

```rust
#[derive(Debug)]
pub enum ApiError {
    Db(DbError),
    Sync(SyncError),
    BadRequest(String),
    NotFound(String),
    Forbidden(String),
    Conflict(String),
    Internal(String),
}
```

- [x] **Step 2: Add Forbidden match arm to IntoResponse**

In the same file, add the match arm after `ApiError::NotFound(m)`:

```rust
ApiError::Forbidden(m) => (StatusCode::FORBIDDEN, m, "forbidden".into()),
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS (no errors)

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/error.rs
git commit -m "feat: add ApiError::Forbidden variant (HTTP 403)"
```

---

## Task 2: strip_verbatim_prefix + is_path_descendant fix

**Files:**
- Modify: `crates/core/src/paths.rs:206-210` (is_path_descendant)
- Create: new functions in `crates/core/src/paths.rs` (strip_verbatim_prefix)

**Interfaces:**
- Produces: `strip_verbatim_prefix(path: &Path) -> PathBuf` (pub(crate) or private)
- Produces: modified `is_path_descendant(child: &Path, parent: &Path) -> bool`

- [x] **Step 1: Write failing test for strip_verbatim_prefix**

In `crates/core/src/paths.rs`, add test in `#[cfg(test)] mod tests`:

```rust
#[cfg(windows)]
#[test]
fn test_strip_verbatim_prefix_regular() {
    use std::path::Path;
    let input = Path::new(r"\\?\C:\Data");
    let result = strip_verbatim_prefix(input);
    assert_eq!(result, PathBuf::from(r"C:\Data"));
}

#[cfg(windows)]
#[test]
fn test_strip_verbatim_prefix_unc() {
    use std::path::Path;
    let input = Path::new(r"\\?\UNC\server\share");
    let result = strip_verbatim_prefix(input);
    assert_eq!(result, PathBuf::from(r"\\server\share"));
}

#[cfg(windows)]
#[test]
fn test_strip_verbatim_prefix_no_prefix() {
    use std::path::Path;
    let input = Path::new(r"C:\Data");
    let result = strip_verbatim_prefix(input);
    assert_eq!(result, PathBuf::from(r"C:\Data"));
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test --package repoharbor-core paths::tests::test_strip_verbatim`
Expected: FAIL (function not defined)

- [x] **Step 3: Implement strip_verbatim_prefix**

In `crates/core/src/paths.rs`, add before `is_path_descendant`:

```rust
#[cfg(windows)]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    let s = path.to_string_lossy();
    if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
        PathBuf::from(format!(r"\\{}", rest))
    } else if let Some(rest) = s.strip_prefix(r"\\?\") {
        PathBuf::from(rest)
    } else {
        path.to_path_buf()
    }
}

#[cfg(not(windows))]
fn strip_verbatim_prefix(path: &Path) -> PathBuf {
    path.to_path_buf()
}
```

- [x] **Step 4: Modify is_path_descendant to use strip_verbatim_prefix**

Replace the existing `is_path_descendant` function:

```rust
pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    let child = strip_verbatim_prefix(&child);
    let parent = strip_verbatim_prefix(&parent);
    child.starts_with(&parent)
}
```

- [x] **Step 5: Run tests to verify they pass**

Run: `cargo test --package repoharbor-core paths`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/paths.rs
git commit -m "fix: strip Windows \\?\ prefix in is_path_descendant"
```

---

## Task 3: normalize_for_comparison (Windows case-insensitivity)

**Files:**
- Modify: `crates/core/src/paths.rs` (add function, modify is_path_descendant)

**Interfaces:**
- Produces: `normalize_for_comparison(path: &Path) -> PathBuf` (cfg-gated)

- [x] **Step 1: Write failing test for normalize_for_comparison**

In `crates/core/src/paths.rs` test module:

```rust
#[cfg(windows)]
#[test]
fn test_normalize_for_comparison_windows() {
    use std::path::Path;
    let input = Path::new(r"C:\Data");
    let result = normalize_for_comparison(input);
    assert_eq!(result, PathBuf::from(r"c:\data"));
}
```

- [x] **Step 2: Run test to verify it fails**

Run: `cargo test --package repoharbor-core paths::tests::test_normalize_for_comparison`
Expected: FAIL (function not defined)

- [x] **Step 3: Implement normalize_for_comparison**

In `crates/core/src/paths.rs`, add after `strip_verbatim_prefix`:

```rust
#[cfg(windows)]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    PathBuf::from(path.to_string_lossy().to_lowercase())
}

#[cfg(not(windows))]
fn normalize_for_comparison(path: &Path) -> PathBuf {
    path.to_path_buf()
}
```

- [x] **Step 4: Modify is_path_descendant to use normalize_for_comparison**

Update `is_path_descendant`:

```rust
pub fn is_path_descendant(child: &Path, parent: &Path) -> bool {
    let child = std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child));
    let parent = std::fs::canonicalize(parent).unwrap_or_else(|_| normalize_path(parent));
    let child = strip_verbatim_prefix(&child);
    let parent = strip_verbatim_prefix(&parent);
    let child = normalize_for_comparison(&child);
    let parent = normalize_for_comparison(&parent);
    child.starts_with(&parent)
}
```

- [x] **Step 5: Run tests to verify they pass**

Run: `cargo test --package repoharbor-core paths`
Expected: PASS

- [x] **Step 6: Commit**

```bash
git add crates/core/src/paths.rs
git commit -m "feat: add normalize_for_comparison for Windows case-insensitivity"
```

---

## Task 4: Make normalize_path pub

**Files:**
- Modify: `crates/core/src/paths.rs:212` (visibility change)

**Interfaces:**
- Produces: `pub fn normalize_path(path: &Path) -> PathBuf` (was private `fn`)

- [x] **Step 1: Change visibility**

In `crates/core/src/paths.rs`, change `fn normalize_path` to `pub fn normalize_path`:

```rust
pub fn normalize_path(path: &Path) -> PathBuf {
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/core/src/paths.rs
git commit -m "refactor: make normalize_path pub for cross-crate access"
```

---

## Task 5: Windows unit tests for is_path_descendant edge cases

**Files:**
- Modify: `crates/core/src/paths.rs` (test module)

- [x] **Step 1: Write tests for prefix mismatch and case-insensitivity**

In `crates/core/src/paths.rs` test module, add:

```rust
#[cfg(windows)]
#[test]
fn test_is_path_descendant_prefix_mismatch() {
    let parent =
        std::env::temp_dir().join(format!("rh_test_prefix_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&parent).unwrap();
    let child = parent.join("subdir");
    // parent exists (canonicalize returns \\?\ prefix), child doesn't (normalize_path fallback)
    assert!(is_path_descendant(&child, &parent));
    std::fs::remove_dir_all(&parent).ok();
}

#[cfg(windows)]
#[test]
fn test_is_path_descendant_case_insensitive() {
    let parent =
        std::env::temp_dir().join(format!("rh_test_case_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&parent).unwrap();
    let child_str = parent.to_string_lossy().to_uppercase();
    let child = std::path::Path::new(&child_str);
    assert!(is_path_descendant(child, &parent));
    std::fs::remove_dir_all(&parent).ok();
}

#[test]
fn test_is_path_descendant_empty_path() {
    let parent = std::path::Path::new("/tmp/rh_empty_parent");
    let child = std::path::Path::new("");
    assert!(!is_path_descendant(child, parent));
}

#[test]
fn test_is_path_descendant_relative_path() {
    let parent = std::path::Path::new("/tmp/rh_relative_parent");
    let child = std::path::Path::new("../outside");
    assert!(!is_path_descendant(child, parent));
}
```

- [x] **Step 2: Run tests to verify they pass**

Run: `cargo test --package repoharbor-core paths`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/core/src/paths.rs
git commit -m "test: add Windows prefix mismatch and case-insensitivity tests"
```

---

## Task 6: validate_path async function

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs` (add imports + function)

**Interfaces:**
- Consumes: `is_path_descendant` from `repoharbor_core::paths`, `normalize_path` from `repoharbor_core::paths`, `DockRepository::get` from `repoharbor_core::repository`
- Produces: `async fn validate_path(state: &AppState, dock_id: &str, raw_path: &str) -> Result<PathBuf, ApiError>`

- [x] **Step 1: Add imports to filesystem.rs**

At the top of `crates/server/src/routes/filesystem.rs`, add:

```rust
use repoharbor_core::paths::{is_path_descendant, normalize_path};
use repoharbor_core::repository::DockRepository;
use std::path::PathBuf;
```

- [x] **Step 2: Implement validate_path**

Add the function in `crates/server/src/routes/filesystem.rs`:

```rust
async fn validate_path(
    state: &AppState,
    dock_id: &str,
    raw_path: &str,
) -> Result<PathBuf, ApiError> {
    if raw_path.is_empty() {
        return Err(ApiError::BadRequest("Path cannot be empty".into()));
    }
    let path = std::path::Path::new(raw_path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let dock = DockRepository::get(&*state.dock_repo, dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;
    let dock_root = dock.root_path.clone();
    let raw_path_owned = raw_path.to_string();
    let validated_path = tokio::task::spawn_blocking(move || {
        let child = std::path::Path::new(&raw_path_owned);
        let parent = std::path::Path::new(&dock_root);
        if !is_path_descendant(child, parent) {
            return None;
        }
        Some(std::fs::canonicalize(child).unwrap_or_else(|_| normalize_path(child)))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Path validation task failed: {}", e)))?
    .ok_or_else(|| ApiError::Forbidden("Path is outside dock root".into()))?;
    Ok(validated_path)
}
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add validate_path async function with dock boundary check"
```

---

## Task 7: resolve_dock_root helper

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs`

**Interfaces:**
- Produces: `async fn resolve_dock_root(state: &AppState, dock_id: &str) -> Result<String, ApiError>`

- [x] **Step 1: Implement resolve_dock_root**

Add to `crates/server/src/routes/filesystem.rs`:

```rust
async fn resolve_dock_root(
    state: &AppState,
    dock_id: &str,
) -> Result<String, ApiError> {
    let dock = DockRepository::get(&*state.dock_repo, dock_id)
        .await?
        .ok_or_else(|| ApiError::NotFound(format!("Dock {} not found", dock_id)))?;
    Ok(dock.root_path)
}
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add resolve_dock_root helper"
```

---

## Task 8: Modify browse handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs:10-41` (BrowseQuery + browse fn)

**Interfaces:**
- Consumes: `validate_path` from Task 6
- Produces: modified `browse` handler with `dock_id` parameter

- [x] **Step 1: Add dock_id to BrowseQuery**

```rust
#[derive(Deserialize)]
pub struct BrowseQuery {
    pub path: String,
    pub dock_id: String,
}
```

- [x] **Step 2: Modify browse handler to use validate_path + spawn_blocking**

```rust
pub async fn browse(
    State(state): State<Arc<AppState>>,
    Query(q): Query<BrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;
    let entries = tokio::task::spawn_blocking(move || {
        if !validated_path.exists() || !validated_path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
        }
        let mut entries = Vec::new();
        for entry in std::fs::read_dir(&validated_path)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?
        {
            let entry = entry.map_err(|e| ApiError::BadRequest(e.to_string()))?;
            entries.push(DirEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                is_dir: entry.file_type().map(|t| t.is_dir()).unwrap_or(false),
            });
        }
        entries.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Browse task failed: {}", e)))??;
    Ok(Json(entries))
}
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add dock_id to browse handler with path validation"
```

---

## Task 9: Modify validate handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs:43-68` (ValidateBody + validate fn)

- [x] **Step 1: Add dock_id to ValidateBody**

```rust
#[derive(Deserialize)]
pub struct ValidateBody {
    pub path: String,
    pub dock_id: String,
}
```

- [x] **Step 2: Modify validate handler**

```rust
pub async fn validate(
    State(state): State<Arc<AppState>>,
    Json(body): Json<ValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;
    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let exists = validated_path.exists();
        let is_dir = exists && validated_path.is_dir();
        let is_readable = exists && std::fs::metadata(&validated_path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Validate task failed: {}", e)))?;
    Ok(Json(ValidateResponse { exists, is_dir, is_readable }))
}
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add dock_id to validate handler with path validation"
```

---

## Task 10: Modify mkdir handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs:70-91` (MkdirBody + mkdir fn)

- [x] **Step 1: Add dock_id to MkdirBody**

```rust
#[derive(Deserialize)]
pub struct MkdirBody {
    pub path: String,
    pub dock_id: String,
}
```

- [x] **Step 2: Modify mkdir handler**

```rust
pub async fn mkdir(
    State(state): State<Arc<AppState>>,
    Json(body): Json<MkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let validated_path = validate_path(&state, &body.dock_id, &body.path).await?;
    let result = tokio::task::spawn_blocking(move || {
        if validated_path.exists() {
            if validated_path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(&validated_path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Mkdir task failed: {}", e)))??;
    Ok(Json(result))
}
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add dock_id to mkdir handler with path validation"
```

---

## Task 11: Modify canonical handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs:93-120` (CanonicalQuery + canonical fn)

- [x] **Step 1: Add dock_id to CanonicalQuery**

```rust
#[derive(Deserialize)]
pub struct CanonicalQuery {
    pub path: String,
    pub dock_id: String,
}
```

- [x] **Step 2: Modify canonical handler**

```rust
pub async fn canonical(
    State(state): State<Arc<AppState>>,
    Query(q): Query<CanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    let validated_path = validate_path(&state, &q.dock_id, &q.path).await?;
    let path_str = tokio::task::spawn_blocking(move || {
        if !validated_path.exists() {
            return Err(ApiError::BadRequest("Path does not exist".into()));
        }
        let canonical = std::fs::canonicalize(&validated_path)
            .map_err(|e| ApiError::BadRequest(e.to_string()))?;
        let mut s = canonical.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if s.starts_with(r"\\?\") {
                s = s[4..].to_string();
            }
        }
        Ok(s)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("Canonical task failed: {}", e)))??;
    Ok(Json(CanonicalResponse { path: path_str }))
}
```

- [x] **Step 3: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add dock_id to canonical handler with path validation"
```

---

## Task 12: system_browse handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs` (add handler + query struct)

**Interfaces:**
- Produces: `pub async fn system_browse(Query<SystemBrowseQuery>) -> Result<Json<Vec<DirEntry>>, ApiError>`

- [x] **Step 1: Add SystemBrowseQuery and system_browse handler**

```rust
#[derive(Deserialize)]
pub struct SystemBrowseQuery {
    pub path: String,
}

pub async fn system_browse(
    Query(q): Query<SystemBrowseQuery>,
) -> Result<Json<Vec<DirEntry>>, ApiError> {
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = q.path.clone();
    let entries = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        if !path.exists() || !path.is_dir() {
            return Err(ApiError::BadRequest(
                "Path does not exist or is not a directory".into(),
            ));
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
        Ok(entries)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System browse task failed: {}", e)))??;
    Ok(Json(entries))
}
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add system_browse endpoint (no dock boundary check)"
```

---

## Task 13: system_validate handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs`

- [x] **Step 1: Add SystemValidateBody and system_validate handler**

```rust
#[derive(Deserialize)]
pub struct SystemValidateBody {
    pub path: String,
}

pub async fn system_validate(
    Json(body): Json<SystemValidateBody>,
) -> Result<Json<ValidateResponse>, ApiError> {
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = body.path.clone();
    let (exists, is_dir, is_readable) = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        let exists = path.exists();
        let is_dir = exists && path.is_dir();
        let is_readable = exists && std::fs::metadata(path).is_ok();
        (exists, is_dir, is_readable)
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System validate task failed: {}", e)))?;
    Ok(Json(ValidateResponse { exists, is_dir, is_readable }))
}
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add system_validate endpoint (no dock boundary check)"
```

---

## Task 14: system_canonical handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs`

- [x] **Step 1: Add SystemCanonicalQuery and system_canonical handler**

```rust
#[derive(Deserialize)]
pub struct SystemCanonicalQuery {
    pub path: String,
}

pub async fn system_canonical(
    Query(q): Query<SystemCanonicalQuery>,
) -> Result<Json<CanonicalResponse>, ApiError> {
    let path = std::path::Path::new(&q.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = q.path.clone();
    let path_str = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        let canonical = std::fs::canonicalize(path).unwrap_or_else(|_| normalize_path(path));
        let mut s = canonical.to_string_lossy().to_string();
        #[cfg(windows)]
        {
            if s.starts_with(r"\\?\") {
                s = s[4..].to_string();
            }
        }
        s
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System canonical task failed: {}", e)))?;
    Ok(Json(CanonicalResponse { path: path_str }))
}
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add system_canonical endpoint with normalize_path fallback"
```

---

## Task 15: system_mkdir handler

**Files:**
- Modify: `crates/server/src/routes/filesystem.rs`

- [x] **Step 1: Add SystemMkdirBody and system_mkdir handler**

```rust
#[derive(Deserialize)]
pub struct SystemMkdirBody {
    pub path: String,
}

pub async fn system_mkdir(
    Json(body): Json<SystemMkdirBody>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let path = std::path::Path::new(&body.path);
    if !path.is_absolute() {
        return Err(ApiError::BadRequest("Path must be absolute".into()));
    }
    let path_owned = body.path.clone();
    let result = tokio::task::spawn_blocking(move || {
        let path = std::path::Path::new(&path_owned);
        if path.exists() {
            if path.is_dir() {
                return Ok(serde_json::json!({"status": "exists"}));
            }
            return Err(ApiError::BadRequest(
                "Path exists but is not a directory".into(),
            ));
        }
        std::fs::create_dir_all(path)
            .map_err(|e| ApiError::BadRequest(format!("Failed to create directory: {}", e)))?;
        Ok(serde_json::json!({"status": "created"}))
    })
    .await
    .map_err(|e| ApiError::Internal(format!("System mkdir task failed: {}", e)))??;
    Ok(Json(result))
}
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/filesystem.rs
git commit -m "feat: add system_mkdir endpoint (no dock boundary check)"
```

---

## Task 16: Register system-level routes

**Files:**
- Modify: `crates/server/src/routes/mod.rs:48-51` (add 4 routes)

- [x] **Step 1: Add 4 system-level routes to create_router**

In `crates/server/src/routes/mod.rs`, after the existing filesystem routes (line 51), add:

```rust
.route("/api/fs/system-browse", get(filesystem::system_browse))
.route("/api/fs/system-validate", post(filesystem::system_validate))
.route("/api/fs/system-mkdir", post(filesystem::system_mkdir))
.route("/api/fs/system-canonical", get(filesystem::system_canonical))
```

- [x] **Step 2: Verify compilation**

Run: `cargo check`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/mod.rs
git commit -m "feat: register 4 system-level filesystem routes"
```

---

## Task 17: Modify frontend API client — existing functions

**Files:**
- Modify: `frontend/src/api.ts:138-142`

- [x] **Step 1: Add dockId parameter to 4 existing functions**

Replace lines 138-142 in `frontend/src/api.ts`:

```typescript
  // Filesystem
  browse: (path: string, dockId: string) => req<DirEntry[]>(`/fs/browse?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),
  validate: (path: string, dockId: string) => req<ValidateResponse>('/fs/validate', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),
  mkdir: (path: string, dockId: string) => req<{ status: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),
  canonicalize: (path: string, dockId: string) => req<{ path: string }>(`/fs/canonical?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),
```

- [x] **Step 2: Verify build**

Run: `npm run build`
Expected: PASS (may have type errors in components that don't pass dockId yet — fix in Task 19/20)

- [x] **Step 3: Commit**

```bash
git add frontend/src/api.ts
git commit -m "feat: add dockId parameter to filesystem API functions"
```

---

## Task 18: Add frontend system-level API functions

**Files:**
- Modify: `frontend/src/api.ts` (add 4 functions)

- [x] **Step 1: Add 4 system-level functions after canonicalize**

In `frontend/src/api.ts`, after the `canonicalize` function, add:

```typescript
  systemBrowse: (path: string) => req<DirEntry[]>(`/fs/system-browse?path=${encodeURIComponent(path)}`),
  systemValidate: (path: string) => req<ValidateResponse>('/fs/system-validate', { method: 'POST', body: JSON.stringify({ path }) }),
  systemMkdir: (path: string) => req<{ status: string }>('/fs/system-mkdir', { method: 'POST', body: JSON.stringify({ path }) }),
  systemCanonical: (path: string) => req<{ path: string }>(`/fs/system-canonical?path=${encodeURIComponent(path)}`),
```

- [x] **Step 2: Verify build**

Run: `npm run build`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add frontend/src/api.ts
git commit -m "feat: add system-level filesystem API functions"
```

---

## Task 19: Adapt FolderPickerModal

**Files:**
- Modify: `frontend/src/components/FolderPickerModal.tsx`

- [x] **Step 1: Replace api.browse → api.systemBrowse, api.canonicalize → api.systemCanonical, api.mkdir → api.systemMkdir**

In `FolderPickerModal.tsx`, make these replacements:

- Line 26: `api.canonicalize(p)` → `api.systemCanonical(p)`
- Line 37: `api.browse(root)` → `api.systemBrowse(root)`
- Line 47: `api.browse(normalized)` → `api.systemBrowse(normalized)`
- Line 72: `api.mkdir(path)` → `api.systemMkdir(path)`
- Line 85: `api.browse(normalized)` → `api.systemBrowse(normalized)`

- [x] **Step 2: Verify build**

Run: `npm run build`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/FolderPickerModal.tsx
git commit -m "refactor: FolderPickerModal uses system-level filesystem API"
```

---

## Task 20: Adapt SettingsView

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx:40-68`

- [x] **Step 1: Replace api.validate → api.systemValidate, api.browse → api.systemBrowse**

In `SettingsView.tsx` useEffect (lines 40-68):

- Line 45: `api.validate(dockPath)` → `api.systemValidate(dockPath)`
- Line 50: `api.browse(driveMatch[1] + '\\')` → `api.systemBrowse(driveMatch[1] + '\\')`
- Line 61: `api.browse(dockPath)` → `api.systemBrowse(dockPath)`

- [x] **Step 2: Verify build**

Run: `npm run build`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "refactor: SettingsView uses system-level filesystem API"
```

---

## Task 21: Integration tests — dock context valid paths

**Files:**
- Create: `crates/server/tests/filesystem_path_guard_test.rs`

**Interfaces:**
- Consumes: axum test utilities, `AppState`, `DockRepository`

- [x] **Step 1: Create test file with dock context valid path tests**

Create `crates/server/tests/filesystem_path_guard_test.rs`:

```rust
use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::repository::DockRepository;
use tower::ServiceExt;

async fn setup_app_with_dock(dock_root: &str) -> (axum::Router, String) {
    let state = repoharbor_server::state::create_test_state().await;
    let dock = DockRepository::create(&*state.dock_repo, "test", dock_root, "{owner}/{repo}/{type}")
        .await
        .unwrap();
    let router = repoharbor_server::routes::create_router(state.into());
    (router, dock.id)
}

#[tokio::test]
async fn test_browse_within_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_browse_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/browse?path={}&dock_id={}", 
                    urlencoding::encode(tmp.to_str().unwrap()), dock_id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    std::fs::remove_dir_all(&tmp).ok();
}
```

**Note:** The test setup depends on the project's existing test infrastructure. Check `crates/server/tests/` for existing test patterns and adapt accordingly.

- [x] **Step 2: Run test to verify it passes**

Run: `cargo test filesystem_path_guard_test`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/tests/filesystem_path_guard_test.rs
git commit -m "test: dock context valid path access (browse/validate/mkdir/canonical)"
```

---

## Task 22: Integration tests — path traversal rejection

**Files:**
- Modify: `crates/server/tests/filesystem_path_guard_test.rs`

- [x] **Step 1: Add tests for path traversal rejection (403)**

```rust
#[tokio::test]
async fn test_browse_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_outside_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let outside_path = std::env::temp_dir().to_string_lossy().to_string();
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/browse?path={}&dock_id={}",
                    urlencoding::encode(&outside_path), dock_id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_mkdir_outside_dock() {
    let tmp = std::env::temp_dir().join(format!("rh_test_mkdir_out_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let outside_path = std::env::temp_dir().join("rh_forbidden_mkdir");
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/fs/mkdir")
                .method("POST")
                .header("content-type", "application/json")
                .body(Body::from(
                    serde_json::json!({
                        "path": outside_path.to_str().unwrap(),
                        "dock_id": dock_id
                    }).to_string(),
                ))
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::FORBIDDEN);
    std::fs::remove_dir_all(&tmp).ok();
}
```

- [x] **Step 2: Run tests**

Run: `cargo test filesystem_path_guard_test`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/tests/filesystem_path_guard_test.rs
git commit -m "test: path traversal rejection returns 403"
```

---

## Task 23: Integration tests — missing dock_id, empty/relative path

**Files:**
- Modify: `crates/server/tests/filesystem_path_guard_test.rs`

- [x] **Step 1: Add tests for 400 errors**

```rust
#[tokio::test]
async fn test_browse_missing_dock_id() {
    let tmp = std::env::temp_dir().join(format!("rh_test_missing_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, _dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/browse?path={}", 
                    urlencoding::encode(tmp.to_str().unwrap())))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_empty_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_empty_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/browse?path=&dock_id={}", dock_id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_test_rel_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, dock_id) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/browse?path=../outside&dock_id={}", dock_id))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    std::fs::remove_dir_all(&tmp).ok();
}
```

- [x] **Step 2: Run tests**

Run: `cargo test filesystem_path_guard_test`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/tests/filesystem_path_guard_test.rs
git commit -m "test: missing dock_id, empty path, relative path return 400"
```

---

## Task 24: Integration tests — system endpoints

**Files:**
- Modify: `crates/server/tests/filesystem_path_guard_test.rs`

- [x] **Step 1: Add tests for system-level endpoints**

```rust
#[tokio::test]
async fn test_system_browse_any_path() {
    let tmp = std::env::temp_dir().join(format!("rh_sys_browse_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, _) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/system-browse?path={}",
                    urlencoding::encode(tmp.to_str().unwrap())))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_browse_relative_path() {
    let tmp = std::env::temp_dir().join(format!("rh_sys_rel_{}", uuid::Uuid::new_v4()));
    std::fs::create_dir_all(&tmp).unwrap();
    let (app, _) = setup_app_with_dock(tmp.to_str().unwrap()).await;
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/fs/system-browse?path=../outside")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::BAD_REQUEST);
    std::fs::remove_dir_all(&tmp).ok();
}

#[tokio::test]
async fn test_system_canonical_nonexistent() {
    let tmp = std::env::temp_dir().join(format!("rh_sys_nonexist_{}", uuid::Uuid::new_v4()));
    let (app, _) = setup_app_with_dock("/tmp").await;
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/fs/system-canonical?path={}",
                    urlencoding::encode(tmp.to_str().unwrap())))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
}
```

- [x] **Step 2: Run tests**

Run: `cargo test filesystem_path_guard_test`
Expected: PASS

- [x] **Step 3: Commit**

```bash
git add crates/server/tests/filesystem_path_guard_test.rs
git commit -m "test: system-level endpoints work without dock_id"
```

---

## Task 25: Full cargo test

- [x] **Step 1: Run full test suite**

Run: `cargo test`
Expected: All tests pass (existing + new)

- [x] **Step 2: If any tests fail, debug and fix**

If tests fail, use systematic-debugging skill to find root cause before fixing.

- [x] **Step 3: Commit any fixes** (N/A — no failures)

```bash
git add -A
git commit -m "fix: resolve test failures from full test suite"
```

---

## Task 26: Frontend build

- [x] **Step 1: Run frontend build**

Run: `npm run build`
Expected: Build succeeds with no errors

- [x] **Step 2: If build fails, fix type errors** (N/A — build passed)

Common issues: missing `dockId` arguments at call sites that weren't updated.

- [x] **Step 3: Commit any fixes** (N/A — no fixes needed)

```bash
git add -A
git commit -m "fix: resolve frontend build errors"
```

---

## Task 27: cargo clippy

- [x] **Step 1: Run clippy**

Run: `cargo clippy --all-targets`
Expected: No warnings

- [x] **Step 2: Fix any clippy warnings** (N/A — only pre-existing warnings)

- [x] **Step 3: Commit fixes** (N/A — no new warnings)

```bash
git add -A
git commit -m "fix: resolve clippy warnings"
```
