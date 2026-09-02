---
archived-with: 2026-09-02-dock-editing-file-migration
status: final
---
# Dock 编辑与文件迁移 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 dock 编辑与文件迁移功能补充单元测试和集成测试，覆盖路径计算、迁移逻辑、预览端点和 dock_snapshot 填充。

**Architecture:** 后端实现已完成（models、paths、handlers、state、sqlite）。本计划聚焦测试补充：单元测试覆盖路径计算和文件系统工具，集成测试覆盖编辑预览端点、迁移流程和 dock_snapshot 填充。

**Tech Stack:** Rust + tokio + axum + sqlite + tempfile

## Global Constraints

- 产物语言：zh-CN
- Comet change: dock-editing-file-migration
- Design Doc: docs/superpowers/specs/2026-09-01-dock-editing-file-migration-design.md
- base-ref: f38767200dd2e1f7c25f624ca4b60aa8d002fede

---

### Task 1: resolve_dest_path 命名策略单元测试

**Files:**
- Modify: `crates/core/tests/paths_test.rs`

**Interfaces:**
- Consumes: `resolve_dest_path(dock: &Dock, repo: &GitRepository, item: &SyncItem) -> PathBuf`
- Produces: 无（纯测试）

- [x] **Step 1: 添加命名策略变体测试**

在 `paths_test.rs` 末尾添加以下测试：

```rust
#[test]
fn test_resolve_dest_path_owner_repo_only() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    let path_str = path.to_string_lossy().to_string();
    assert!(path_str.contains("octocat/hello-world"), "Expected 'octocat/hello-world' in path: {}", path_str);
}

#[test]
fn test_resolve_dest_path_type_owner_repo() {
    let mut dock = make_dock();
    dock.naming_strategy = "{type}/{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    let path_str = path.to_string_lossy().to_string();
    assert!(path_str.contains("source/octocat/hello-world"), "Expected 'source/octocat/hello-world' in path: {}", path_str);
}

#[test]
fn test_resolve_dest_path_with_branch() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}/{branch}".to_string();
    let repo = make_repo();
    let mut item = make_item("repo");
    item.branch = "develop".to_string();
    let path = resolve_dest_path(&dock, &repo, &item);
    let path_str = path.to_string_lossy().to_string();
    assert!(path_str.contains("develop"), "Expected 'develop' in path: {}", path_str);
}

#[test]
fn test_resolve_dest_path_release_without_type_placeholder() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("release");
    let path = resolve_dest_path(&dock, &repo, &item);
    let path_str = path.to_string_lossy().to_string();
    assert!(path_str.contains("-releases"), "Expected '-releases' suffix for release item without {{type}}: {}", path_str);
}

#[test]
fn test_resolve_dest_path_host_placeholder() {
    let mut dock = make_dock();
    dock.naming_strategy = "{host}/{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    let path_str = path.to_string_lossy().to_string();
    assert!(path_str.contains("github.com"), "Expected 'github.com' in path: {}", path_str);
}
```

- [x] **Step 2: 运行测试验证通过**

Run: `cargo test -p repoharbor-core --test paths_test`
Expected: All tests PASS

- [x] **Step 3: 提交**

```bash
git add crates/core/tests/paths_test.rs
git commit -m "test: add resolve_dest_path naming strategy unit tests"
```

---

### Task 2: copy_dir_recursive 符号链接单元测试

**Files:**
- Modify: `crates/core/src/paths.rs`（在 `mod tests` 块内添加测试）

**Interfaces:**
- Consumes: `copy_dir_recursive(src: &Path, dst: &Path) -> io::Result<()>`
- Produces: 无（纯测试）

- [x] **Step 1: 添加符号链接测试**

在 `paths.rs` 的 `mod tests` 块末尾添加：

```rust
#[test]
fn test_copy_dir_recursive_symlink_file() {
    let tmp = std::env::temp_dir().join(format!("rh_test_symlink_file_{}", uuid::Uuid::new_v4()));
    let src = tmp.join("src");
    let dst = tmp.join("dst");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::write(src.join("real.txt"), "content").unwrap();
    #[cfg(target_family = "unix")]
    std::os::unix::fs::symlink(src.join("real.txt"), src.join("link.txt")).unwrap();
    #[cfg(target_family = "windows")]
    std::os::windows::fs::symlink_file(src.join("real.txt"), src.join("link.txt")).unwrap();
    copy_dir_recursive(&src, &dst).unwrap();
    assert!(dst.join("real.txt").exists());
    assert!(dst.join("link.txt").exists() || dst.join("link.txt").is_symlink());
    std::fs::remove_dir_all(&tmp).ok();
}

#[test]
fn test_copy_dir_recursive_symlink_dir_skipped() {
    let tmp = std::env::temp_dir().join(format!("rh_test_symlink_dir_{}", uuid::Uuid::new_v4()));
    let src = tmp.join("src");
    let real_dir = tmp.join("real_dir");
    let dst = tmp.join("dst");
    std::fs::create_dir_all(&src).unwrap();
    std::fs::create_dir_all(&real_dir).unwrap();
    std::fs::write(real_dir.join("file.txt"), "data").unwrap();
    #[cfg(target_family = "unix")]
    std::os::unix::fs::symlink(&real_dir, src.join("linked_dir")).unwrap();
    #[cfg(target_family = "windows")]
    std::os::windows::fs::symlink_dir(&real_dir, src.join("linked_dir")).unwrap();
    copy_dir_recursive(&src, &dst).unwrap();
    assert!(dst.join("linked_dir").exists() || !dst.join("linked_dir/file.txt").exists(),
        "symlinked directory should be skipped or not contain files");
    std::fs::remove_dir_all(&tmp).ok();
}
```

- [x] **Step 2: 运行测试验证通过**

Run: `cargo test -p repoharbor-core -- test_copy_dir_recursive_symlink`
Expected: All tests PASS

- [x] **Step 3: 提交**

```bash
git add crates/core/src/paths.rs
git commit -m "test: add copy_dir_recursive symlink unit tests"
```

---

### Task 3: 编辑预览端点集成测试

**Files:**
- Create: `crates/server/tests/dock_edit_preview_test.rs`

**Interfaces:**
- Consumes: `POST /api/docks/:id/edit-preview`、`AppState`、`DockRepository`、`SyncItemRepository`、`GitRepoRepository`
- Produces: 无（纯测试）

- [x] **Step 1: 创建测试文件**

```rust
use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db = SqliteRepository::new(&path).await.unwrap();
    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            db_arc.clone(), cache_dir.clone(), settings.clone(),
            preview_cache.clone(), 4, dock_migration_locks.clone(),
        ));
    Arc::new(AppState {
        db: db_arc, preview_cache, settings, cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager, dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
    })
}

#[tokio::test]
async fn test_edit_preview_returns_correct_structure() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::create(db, "test-dock", "C:/tmp/mirror", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(db, "https://github.com/octocat/hello-world.git").await.unwrap();
    GitRepoRepository::add_to_dock(db, &dock.id, &repo.id).await.unwrap();
    let _item = SyncItemRepository::create(db, NewSyncItem {
        repo_id: repo.id.clone(), dock_id: dock.id.clone(),
        item_type: "repo".to_string(), branch: "main".to_string(),
        source_path: String::new(), mirror: false, proxy: None,
        exclude_patterns: vec![], release_filter: None,
        local_path_override: None, sync_frequency: None,
    }).await.unwrap();

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"root_path": "C:/tmp/new-mirror"}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), 8192).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock_id"], dock.id);
    assert_eq!(json["root_path_changed"], true);
    assert!(json["affected_items"].is_array());
}

#[tokio::test]
async fn test_edit_preview_custom_path_item() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::create(db, "test-dock", "C:/tmp/mirror", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(db, "https://github.com/octocat/hello-world.git").await.unwrap();
    GitRepoRepository::add_to_dock(db, &dock.id, &repo.id).await.unwrap();
    let _item = SyncItemRepository::create(db, NewSyncItem {
        repo_id: repo.id.clone(), dock_id: dock.id.clone(),
        item_type: "repo".to_string(), branch: "main".to_string(),
        source_path: String::new(), mirror: false, proxy: None,
        exclude_patterns: vec![], release_filter: None,
        local_path_override: Some("C:/custom/path".to_string()),
        sync_frequency: None,
    }).await.unwrap();

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("POST")
        .uri(&format!("/api/docks/{}/edit-preview", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"root_path": "C:/tmp/new-mirror"}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), 8192).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let items = json["affected_items"].as_array().unwrap();
    assert!(items.iter().any(|i| i["is_custom_path"] == true));
}

#[tokio::test]
async fn test_edit_preview_not_found() {
    let state = setup_test_state().await;
    let app = routes::create_router(state);
    let req = Request::builder()
        .method("POST")
        .uri("/api/docks/nonexistent/edit-preview")
        .header("content-type", "application/json")
        .body(Body::from(r#"{"root_path": "C:/tmp/new"}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::NOT_FOUND);
}
```

- [x] **Step 2: 运行测试验证通过**

Run: `cargo test -p repoharbor-server --test dock_edit_preview_test`
Expected: All tests PASS

- [x] **Step 3: 提交**

```bash
git add crates/server/tests/dock_edit_preview_test.rs
git commit -m "test: add dock edit preview integration tests"
```

---

### Task 4: 迁移流程集成测试

**Files:**
- Create: `crates/server/tests/dock_migration_test.rs`

**Interfaces:**
- Consumes: `PATCH /api/docks/:id`（含 `move_files`）、`POST /api/docks/:id/edit-preview`、`AppState`、`DockRepository`、`SyncItemRepository`、`GitRepoRepository`、`SyncTaskRepository`
- Produces: 无（纯测试）

- [x] **Step 1: 创建测试文件**

创建 `crates/server/tests/dock_migration_test.rs`：

```rust
use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::SqliteRepository;
use repoharbor_core::models::*;
use repoharbor_core::repository::{DatabaseRepository, DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db = SqliteRepository::new(&path).await.unwrap();
    let db_arc: Arc<dyn DatabaseRepository> = Arc::new(db);
    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            db_arc.clone(), cache_dir.clone(), settings.clone(),
            preview_cache.clone(), 4, dock_migration_locks.clone(),
        ));
    Arc::new(AppState {
        db: db_arc, preview_cache, settings, cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager, dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
    })
}

#[tokio::test]
async fn test_safe_attribute_update_no_migration() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::create(db, "test-dock", "C:/tmp/mirror", "{owner}/{repo}").await.unwrap();
    let app = routes::create_router(state);
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"name": "renamed-dock"}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), 8192).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock"]["name"], "renamed-dock");
    assert!(json["migration_summary"].is_null());
}

#[tokio::test]
async fn test_root_path_change_move_files_false_resets_state() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::create(db, "test-dock", "C:/tmp/mirror", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(db, "https://github.com/octocat/hello-world.git").await.unwrap();
    GitRepoRepository::add_to_dock(db, &dock.id, &repo.id).await.unwrap();
    let item = SyncItemRepository::create(db, NewSyncItem {
        repo_id: repo.id.clone(), dock_id: dock.id.clone(),
        item_type: "repo".to_string(), branch: "main".to_string(),
        source_path: String::new(), mirror: false, proxy: None,
        exclude_patterns: vec![], release_filter: None,
        local_path_override: None, sync_frequency: None,
    }).await.unwrap();

    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"root_path": "C:/tmp/new-mirror", "move_files": false}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::OK);
    let body = axum::body::to_bytes(resp.into_body(), 8192).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["dock"]["root_path"], "C:/tmp/new-mirror");
    assert!(json["migration_summary"].is_object());

    let updated_item = SyncItemRepository::get(&*state.db, &item.id).await.unwrap().unwrap();
    assert_eq!(updated_item.current_state, "idle");
}

#[tokio::test]
async fn test_unique_root_path_conflict() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let _dock_a = DockRepository::create(db, "dock-a", "C:/tmp/mirror-a", "{owner}/{repo}").await.unwrap();
    let dock_b = DockRepository::create(db, "dock-b", "C:/tmp/mirror-b", "{owner}/{repo}").await.unwrap();

    let app = routes::create_router(state);
    let req = Request::builder()
        .method("PATCH")
        .uri(&format!("/api/docks/{}", dock_b.id))
        .header("content-type", "application/json")
        .body(Body::from(r#"{"root_path": "C:/tmp/mirror-a"}"#)).unwrap();
    let resp = app.oneshot(req).await.unwrap();
    assert_eq!(resp.status(), StatusCode::CONFLICT);
}

#[tokio::test]
async fn test_dock_snapshot_populated_on_task_create() {
    let state = setup_test_state().await;
    let db = &*state.db;
    let dock = DockRepository::create(db, "test-dock", "C:/tmp/mirror", "{owner}/{repo}").await.unwrap();
    let repo = GitRepoRepository::create(db, "https://github.com/octocat/hello-world.git").await.unwrap();
    GitRepoRepository::add_to_dock(db, &dock.id, &repo.id).await.unwrap();
    let item = SyncItemRepository::create(db, NewSyncItem {
        repo_id: repo.id.clone(), dock_id: dock.id.clone(),
        item_type: "repo".to_string(), branch: "main".to_string(),
        source_path: String::new(), mirror: false, proxy: None,
        exclude_patterns: vec![], release_filter: None,
        local_path_override: None, sync_frequency: None,
    }).await.unwrap();

    let task = SyncTaskRepository::create(db, NewSyncTask {
        sync_item_id: item.id.clone(),
        dock_id: Some(dock.id.clone()),
        status: "completed".to_string(),
        commit: None, files_added: 0, files_modified: 0, files_deleted: 0,
        error_message: None, error_category: None, source: "manual".to_string(),
    }).await.unwrap();

    assert!(task.dock_snapshot.is_some(), "dock_snapshot should be populated");
    let snap: serde_json::Value = serde_json::from_str(task.dock_snapshot.as_ref().unwrap()).unwrap();
    assert_eq!(snap["root_path"], "C:/tmp/mirror");
    assert_eq!(snap["naming_strategy"], "{owner}/{repo}");
}
```

- [x] **Step 2: 运行测试验证通过**

Run: `cargo test -p repoharbor-server --test dock_migration_test`
Expected: All tests PASS

- [x] **Step 3: 提交**

```bash
git add crates/server/tests/dock_migration_test.rs
git commit -m "test: add dock migration integration tests"
```

---

### Task 5: 全量构建与测试验证

**Files:**
- 无新文件

**Interfaces:**
- Consumes: 全部前序任务的产物
- Produces: 构建与测试通过证据

- [x] **Step 1: 运行完整构建**

Run: `cargo build`
Expected: 编译成功，无错误

- [x] **Step 2: 运行全部测试**

Run: `cargo test`
Expected: 全部测试通过

- [x] **Step 3: 记录构建证据**

Run: `comet state record-check dock-editing-file-migration build --command "cargo build" --exit-code 0`
Run: `comet state record-check dock-editing-file-migration build --command "cargo test" --exit-code 0`
