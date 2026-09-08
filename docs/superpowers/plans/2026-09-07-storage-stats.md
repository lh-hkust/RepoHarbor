---
change: storage-stats
design-doc: docs/superpowers/specs/2026-09-05-storage-stats-design.md
base-ref: d0ba2109d29d422faf615aeb1e338a0b89ce3e41
archived-with: 2026-09-08-storage-stats
---

# storage-stats 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 新增全局/单 dock 存储统计 API 和前端仪表盘视图，使用无截断文件系统遍历获取文件数和大小。

**Architecture:** 在 `crates/core/src/paths.rs` 新增 `count_files_and_size_unbounded()` 函数（去掉 10K 截断），在 `crates/server/src/routes/stats.rs` 新建 stats 模块提供两个 API 端点，前端新增 `StorageStatsView.tsx` 组件和侧边栏导航。

**Tech Stack:** Rust (axum, sea-orm, tokio), React (TypeScript, Vite)

## Global Constraints

- 产物语言：zh-CN（所有注释、UI 文本、commit message 用中文）
- 不修改 `count_files_and_size()` 函数及其 10K 截断行为
- 不修改数据库 schema
- `spawn_blocking` 执行文件系统遍历
- 跳过符号链接（与原函数一致）

---

## File Structure

| 文件 | 操作 | 职责 |
|------|------|------|
| `crates/core/src/paths.rs` | 修改 | 新增 `count_files_and_size_unbounded` 函数 + 单元测试 |
| `crates/server/src/routes/stats.rs` | 新建 | 存储统计 API handler 和响应结构体 |
| `crates/server/src/routes/mod.rs` | 修改 | 注册 stats 模块和路由 |
| `crates/server/tests/stats_test.rs` | 新建 | API 集成测试 |
| `frontend/src/domain.ts` | 修改 | 新增 `StorageStats` 类型 |
| `frontend/src/api.ts` | 修改 | 新增 `getStorageStats` 函数 |
| `frontend/src/components/StorageStatsView.tsx` | 新建 | 存储统计仪表盘组件 |
| `frontend/src/components/Sidebar.tsx` | 修改 | 添加"存储统计"导航项 |
| `frontend/src/App.tsx` | 修改 | 添加 `storage-stats` view 路由 |
| `frontend/src/context/ConfigContext.tsx` | 修改 | 扩展 `View` 类型 |
| `frontend/src/i18n.ts` | 修改 | 添加存储统计翻译键 |
| `README.md` | 修改 | 功能列表添加存储统计 |
| `README.zh-CN.md` | 修改 | 功能列表添加存储统计 |

---

### Task 1: count_files_and_size_unbounded 函数与测试

**Files:**
- Modify: `crates/core/src/paths.rs` (在 `count_files_and_size` 函数后新增)
- Test: `crates/core/src/paths.rs` (在 `#[cfg(test)] mod tests` 中新增)

**Interfaces:**
- Produces: `pub fn count_files_and_size_unbounded(path: &Path) -> (u64, u64)` — 返回 (file_count, total_size)，无截断

- [x] **Step 1: 编写失败测试**

在 `crates/core/src/paths.rs` 的 `#[cfg(test)] mod tests` 中，`test_count_files_and_size_truncation` 测试之后添加：

```rust
    #[test]
    fn test_count_files_and_size_unbounded() {
        let tmp = std::env::temp_dir().join(format!("rh_test_unbounded_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(tmp.join("subdir")).unwrap();
        std::fs::write(tmp.join("a.txt"), "aaaa").unwrap();
        std::fs::write(tmp.join("subdir/b.txt"), "bb").unwrap();
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 2);
        assert_eq!(size, 6);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_empty() {
        let tmp = std::env::temp_dir().join(format!("rh_test_unbounded_empty_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 0);
        assert_eq!(size, 0);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_no_truncation() {
        let tmp = std::env::temp_dir().join(format!("rh_test_unbounded_no_trunc_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&tmp).unwrap();
        for i in 0..10_001 {
            std::fs::write(tmp.join(format!("file_{}.txt", i)), "x").unwrap();
        }
        let (count, size) = count_files_and_size_unbounded(&tmp);
        assert_eq!(count, 10_001);
        assert!(size > 0);
        std::fs::remove_dir_all(&tmp).ok();
    }

    #[test]
    fn test_count_files_and_size_unbounded_nonexistent() {
        let path = std::path::Path::new("/tmp/rh_nonexistent_unbounded_test");
        let (count, size) = count_files_and_size_unbounded(path);
        assert_eq!(count, 0);
        assert_eq!(size, 0);
    }
```

- [x] **Step 2: 运行测试验证失败**

Run: `cargo test -p repoharbor-core --lib paths::tests::test_count_files_and_size_unbounded -- --nocapture`
Expected: 编译失败，`count_files_and_size_unbounded` 未定义

- [x] **Step 3: 编写实现**

在 `crates/core/src/paths.rs` 的 `count_files_and_size` 函数之后（第 204 行后）添加：

```rust
pub fn count_files_and_size_unbounded(path: &Path) -> (u64, u64) {
    let mut file_count: u64 = 0;
    let mut total_size: u64 = 0;
    fn walk(dir: &Path, file_count: &mut u64, total_size: &mut u64) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for entry in entries.flatten() {
                let entry_path = entry.path();
                if let Ok(meta) = std::fs::symlink_metadata(&entry_path) {
                    if meta.file_type().is_symlink() {
                        continue;
                    }
                    if meta.is_dir() {
                        walk(&entry_path, file_count, total_size);
                    } else {
                        *file_count += 1;
                        if let Ok(file_meta) = entry.metadata() {
                            *total_size += file_meta.len();
                        }
                    }
                }
            }
        }
    }
    walk(path, &mut file_count, &mut total_size);
    (file_count, total_size)
}
```

- [x] **Step 4: 运行测试验证通过**

Run: `cargo test -p repoharbor-core --lib paths::tests -- --nocapture`
Expected: 所有 paths 测试通过

- [x] **Step 5: 提交**

```bash
git add crates/core/src/paths.rs
git commit -m "feat: 新增 count_files_and_size_unbounded 无截断遍历函数"
```

---

### Task 2: 存储统计 API 模块

**Files:**
- Create: `crates/server/src/routes/stats.rs`
- Modify: `crates/server/src/routes/mod.rs` (添加 `pub mod stats;` 和路由注册)

**Interfaces:**
- Consumes: `count_files_and_size_unbounded` from `repoharbor_core::paths`
- Consumes: `AppState` from `crate::state` (fields: `dock_repo`, `sync_item_repo`, `cache_dir`)
- Consumes: `DockRepository::list()`, `SyncItemRepository::count_by_dock()`, `SyncItemRepository::list(ItemFilter)`
- Produces: `StorageStatsResponse` struct, `DockStorageStats` struct, `get_storage_stats` handler, `get_dock_storage_stats` handler

- [x] **Step 1: 创建 stats.rs 模块**

创建 `crates/server/src/routes/stats.rs`：

```rust
use crate::routes::error::ApiError;
use crate::state::AppState;
use axum::{
    extract::{Query, State},
    Json,
};
use repoharbor_core::models::ItemFilter;
use repoharbor_core::paths;
use repoharbor_core::repository::{DockRepository, SyncItemRepository};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Arc;

#[derive(Serialize)]
pub struct DockStorageStats {
    pub dock_id: String,
    pub dock_name: String,
    pub sync_items_count: i64,
    pub files_count: u64,
    pub total_size: u64,
    pub last_synced_at: Option<String>,
}

#[derive(Serialize)]
pub struct StorageStatsResponse {
    pub total_docks: usize,
    pub total_sync_items: i64,
    pub total_files: u64,
    pub total_size: u64,
    pub cache_size: u64,
    pub docks: Vec<DockStorageStats>,
}

#[derive(Deserialize)]
pub struct StorageStatsQuery {
    pub dock_id: Option<String>,
}

pub async fn get_storage_stats(
    State(state): State<Arc<AppState>>,
    Query(query): Query<StorageStatsQuery>,
) -> Result<Json<StorageStatsResponse>, ApiError> {
    let docks = state.dock_repo.list().await?;

    if let Some(dock_id) = query.dock_id {
        let dock = state.dock_repo.get(&dock_id).await?
            .ok_or_else(|| ApiError::NotFound(format!("dock {} 不存在", dock_id)))?;

        let sync_items_count = state.sync_item_repo.count_by_dock(&dock_id).await?;

        let items = state.sync_item_repo.list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        }).await?;

        let last_synced_at = items.iter()
            .filter_map(|i| i.last_synced_at.as_ref())
            .max()
            .map(|dt| dt.to_rfc3339());

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, total_size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(&dock_path)
        }).await.unwrap_or((0, 0));

        let dock_stats = DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            files_count,
            total_size,
            last_synced_at,
        };

        return Ok(Json(StorageStatsResponse {
            total_docks: 1,
            total_sync_items: sync_items_count,
            total_files: files_count,
            total_size,
            cache_size: 0,
            docks: vec![dock_stats],
        }));
    }

    let mut dock_stats_list = Vec::new();
    let mut total_files = 0u64;
    let mut total_size = 0u64;
    let mut total_sync_items = 0i64;

    for dock in &docks {
        let sync_items_count = state.sync_item_repo.count_by_dock(&dock.id).await?;

        let items = state.sync_item_repo.list(ItemFilter {
            dock_id: Some(dock.id.clone()),
            ..Default::default()
        }).await?;

        let last_synced_at = items.iter()
            .filter_map(|i| i.last_synced_at.as_ref())
            .max()
            .map(|dt| dt.to_rfc3339());

        let dock_path = PathBuf::from(&dock.root_path);
        let (files_count, size) = tokio::task::spawn_blocking(move || {
            paths::count_files_and_size_unbounded(&dock_path)
        }).await.unwrap_or((0, 0));

        total_files += files_count;
        total_size += size;
        total_sync_items += sync_items_count;

        dock_stats_list.push(DockStorageStats {
            dock_id: dock.id.clone(),
            dock_name: dock.name.clone(),
            sync_items_count,
            files_count,
            total_size: size,
            last_synced_at,
        });
    }

    let cache_dir = state.cache_dir.clone();
    let cache_size = tokio::task::spawn_blocking(move || {
        paths::count_files_and_size_unbounded(&cache_dir).1
    }).await.unwrap_or(0);

    Ok(Json(StorageStatsResponse {
        total_docks: docks.len(),
        total_sync_items,
        total_files,
        total_size,
        cache_size,
        docks: dock_stats_list,
    }))
}
```

- [x] **Step 2: 在 mod.rs 注册模块和路由**

在 `crates/server/src/routes/mod.rs` 中：

1. 在模块声明区（第 10 行 `pub mod roots;` 之前）添加：
```rust
pub mod stats;
```

2. 在 `create_router` 函数中，`.route("/api/scheduler/status"` 之前添加：
```rust
        .route("/api/stats/storage", get(stats::get_storage_stats))
```

- [x] **Step 3: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- [x] **Step 4: 提交**

```bash
git add crates/server/src/routes/stats.rs crates/server/src/routes/mod.rs
git commit -m "feat: 新增存储统计 API 端点 GET /api/stats/storage"
```

---

### Task 3: API 集成测试

**Files:**
- Create: `crates/server/tests/stats_test.rs`

**Interfaces:**
- Consumes: `routes::create_router`, `AppState` from `repoharbor_server`, test setup pattern from `async_api_test.rs`

- [x] **Step 1: 编写测试文件**

创建 `crates/server/tests/stats_test.rs`：

```rust
use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, SettingsRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::models::*;
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository, SettingsRepository,
    SyncItemRepository, SyncTaskRepository,
};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::{ConnectionTrait, Database};
use sea_orm_migration::MigratorTrait;
use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use tokio::sync::Mutex;
use tower::ServiceExt;

async fn setup_test_state() -> Arc<AppState> {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    let db_conn = Database::connect(&format!("sqlite://{}?mode=rwc", path))
        .await
        .unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();

    let dock_repo: Arc<dyn DockRepository> = Arc::new(DockRepo::new(db_conn.clone()));
    let git_repo: Arc<dyn GitRepoRepository> = Arc::new(GitRepoRepo::new(db_conn.clone()));
    let sync_item_repo: Arc<dyn SyncItemRepository> = Arc::new(SyncItemRepo::new(db_conn.clone()));
    let sync_task_repo: Arc<dyn SyncTaskRepository> = Arc::new(SyncTaskRepo::new(db_conn.clone()));
    let config_repo: Arc<dyn ConfigRepository> = Arc::new(ConfigRepo::new(db_conn.clone()));
    let destination_repo: Arc<dyn DestinationRepository> =
        Arc::new(DestinationRepo::new(db_conn.clone()));
    let settings_repo: Arc<dyn SettingsRepository> = Arc::new(SettingsRepo::new(db_conn));

    let cache_dir = tempfile::tempdir().unwrap().keep();
    let settings = Arc::new(RwLock::new(Settings::default()));
    let preview_cache = Arc::new(Mutex::new(HashMap::new()));
    let dock_migration_locks = Arc::new(std::sync::Mutex::new(std::collections::HashSet::new()));
    let task_manager: Arc<dyn repoharbor_core::task_manager::TaskManager> =
        Arc::new(repoharbor_core::task_manager::InMemoryTaskManager::new(
            sync_item_repo.clone(),
            sync_task_repo.clone(),
            dock_repo.clone(),
            git_repo.clone(),
            cache_dir.clone(),
            settings.clone(),
            preview_cache.clone(),
            4,
            dock_migration_locks.clone(),
        ));

    Ok(Arc::new(AppState {
        dock_repo,
        git_repo,
        sync_item_repo,
        sync_task_repo,
        config_repo,
        destination_repo,
        settings_repo,
        preview_cache,
        settings,
        cache_dir,
        scheduler_enabled: Arc::new(RwLock::new(true)),
        task_manager,
        dock_migration_locks,
        shutdown_flag: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        last_log_cleanup: Arc::new(std::sync::Mutex::new(None)),
    }))
}

#[tokio::test]
async fn test_global_stats_empty() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 0);
    assert_eq!(json["total_sync_items"], 0);
    assert_eq!(json["total_files"], 0);
    assert_eq!(json["total_size"], 0);
}

#[tokio::test]
async fn test_global_stats_with_dock() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("file1.txt"), "hello").unwrap();
    std::fs::write(dock_dir.path().join("file2.txt"), "world!").unwrap();

    state.dock_repo
        .create("test-dock", dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["total_files"], 2);
    assert_eq!(json["total_size"], 11);
}

#[tokio::test]
async fn test_single_dock_stats_not_found() {
    let state = setup_test_state().await.unwrap();
    let app = routes::create_router(state);

    let response = app
        .oneshot(Request::builder().uri("/api/stats/storage?dock_id=nonexistent").body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_single_dock_stats() {
    let state = setup_test_state().await.unwrap();

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("a.txt"), "aaa").unwrap();

    let dock = state.dock_repo
        .create("my-dock", dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(Request::builder().uri(format!("/api/stats/storage?dock_id={}", dock.id)).body(Body::empty()).unwrap())
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX).await.unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["docks"][0]["dock_name"], "my-dock");
    assert_eq!(json["docks"][0]["files_count"], 1);
    assert_eq!(json["docks"][0]["total_size"], 3);
}
```

- [x] **Step 2: 运行测试验证**

Run: `cargo test -p repoharbor-server --test stats_test -- --nocapture`
Expected: 4 个测试全部通过

- [x] **Step 3: 提交**

```bash
git add crates/server/tests/stats_test.rs
git commit -m "test: 添加存储统计 API 集成测试"
```

---

### Task 4: 前端类型与 API 函数

**Files:**
- Modify: `frontend/src/domain.ts` (末尾添加类型)
- Modify: `frontend/src/api.ts` (在 `export const api` 对象中添加)

**Interfaces:**
- Produces: `DockStorageStats` interface, `StorageStats` interface
- Produces: `api.getStorageStats(dockId?)` function

- [x] **Step 1: 在 domain.ts 添加类型**

在 `frontend/src/domain.ts` 末尾（第 245 行后）添加：

```typescript
export interface DockStorageStats {
  dock_id: string;
  dock_name: string;
  sync_items_count: number;
  files_count: number;
  total_size: number;
  last_synced_at: string | null;
}

export interface StorageStats {
  total_docks: number;
  total_sync_items: number;
  total_files: number;
  total_size: number;
  cache_size: number;
  docks: DockStorageStats[];
}
```

- [x] **Step 2: 在 api.ts 添加导入和函数**

1. 在 `frontend/src/api.ts` 第 1 行的 import type 块中添加 `StorageStats`：

```typescript
import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  TaskSubmitResponse, TaskEvent, DirEntry, ValidateResponse,
  GitHubRelease, SchedulerStatus, TaskListResponse, LogsStats,
  ChecksumAction, DockEditPreview, DockUpdateResponse,
  ClassifyResponse, ConfigPreviewResult, LogCleanupFilter,
  StorageStats,
} from './domain';
```

2. 在 `export const api` 对象中，`// Config (unchanged)` 注释之前添加：

```typescript
  // Storage stats
  getStorageStats: (dockId?: string) => {
    const qs = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
    return req<StorageStats>(`/stats/storage${qs}`);
  },
```

- [x] **Step 3: 验证 TypeScript 编译**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无错误

- [x] **Step 4: 提交**

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: 添加存储统计前端类型和 API 函数"
```

---

### Task 5: StorageStatsView 组件

**Files:**
- Create: `frontend/src/components/StorageStatsView.tsx`

**Interfaces:**
- Consumes: `api.getStorageStats` from `../api`, `useConfig` from `../context/ConfigContext`, `StorageStats`/`DockStorageStats` from `../domain`

- [x] **Step 1: 创建组件**

创建 `frontend/src/components/StorageStatsView.tsx`：

```tsx
import { useState, useEffect } from 'react';
import { api } from '../api';
import { useConfig } from '../context/ConfigContext';
import type { StorageStats, DockStorageStats } from '../domain';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function StorageStatsView() {
  const { t } = useConfig();
  const [stats, setStats] = useState<StorageStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedDock, setExpandedDock] = useState<string | null>(null);

  useEffect(() => {
    api.getStorageStats()
      .then(setStats)
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="storage-stats-view"><p>{t('loading')}</p></div>;
  if (error) return <div className="storage-stats-view"><p className="error">{error}</p></div>;
  if (!stats) return null;

  return (
    <div className="storage-stats-view">
      <h2 className="view-title">{t('storageStatsTitle')}</h2>

      <div className="stats-summary">
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalDocks')}</span>
          <span className="stat-value">{stats.total_docks}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalFiles')}</span>
          <span className="stat-value">{stats.total_files.toLocaleString()}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageTotalSize')}</span>
          <span className="stat-value">{formatSize(stats.total_size)}</span>
        </div>
        <div className="stat-card">
          <span className="stat-label">{t('storageCacheSize')}</span>
          <span className="stat-value">{formatSize(stats.cache_size)}</span>
        </div>
      </div>

      {stats.docks.length === 0 ? (
        <p className="empty-hint">{t('storageNoDocks')}</p>
      ) : (
        <div className="dock-stats-grid">
          {stats.docks.map((dock: DockStorageStats) => (
            <div
              key={dock.dock_id}
              className="dock-stat-card"
              onClick={() => setExpandedDock(expandedDock === dock.dock_id ? null : dock.dock_id)}
            >
              <div className="dock-stat-header">
                <span className="dock-name">{dock.dock_name}</span>
                <span className="dock-files">{dock.files_count.toLocaleString()} {t('files')}</span>
              </div>
              <div className="dock-stat-details">
                <span>{t('syncItems')}: {dock.sync_items_count}</span>
                <span>{t('size')}: {formatSize(dock.total_size)}</span>
                {dock.last_synced_at && (
                  <span>{t('lastSynced')}: {new Date(dock.last_synced_at).toLocaleString()}</span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
```

- [x] **Step 2: 验证 TypeScript 编译**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无错误

- [x] **Step 3: 提交**

```bash
git add frontend/src/components/StorageStatsView.tsx
git commit -m "feat: 新增存储统计仪表盘组件"
```

---

### Task 6: 侧边栏导航与路由

**Files:**
- Modify: `frontend/src/context/ConfigContext.tsx` (扩展 View 类型)
- Modify: `frontend/src/components/Sidebar.tsx` (添加导航项)
- Modify: `frontend/src/App.tsx` (添加视图路由)

- [x] **Step 1: 扩展 View 类型**

在 `frontend/src/context/ConfigContext.tsx` 第 7 行修改：

```typescript
export type View = 'repositories' | 'tasks' | 'settings' | 'storage-stats';
```

- [x] **Step 2: 在 Sidebar.tsx 添加导航项**

在 `frontend/src/components/Sidebar.tsx` 的 `nav` 区域，在 settings 按钮之后（第 78 行 `</button>` 之后）添加：

```tsx
        <button className={`nav-item ${view === 'storage-stats' ? 'active' : ''}`} onClick={() => setView('storage-stats')}>
          <svg className="nav-icon" viewBox="0 0 16 16" fill="currentColor">
            <path d="M1 3.5A1.5 1.5 0 012.5 2h11A1.5 1.5 0 0115 3.5v9a1.5 1.5 0 01-1.5 1.5h-11A1.5 1.5 0 011 12.5v-9zm1.5 0v9h11v-9h-11zM3 5h3v3H3V5zm0 4h3v3H3V9zm4 0h6v3H7V9zm0-4h6v3H7V5z" />
          </svg>
          {t('navStorageStats')}
        </button>
```

- [x] **Step 3: 在 App.tsx 添加视图路由**

在 `frontend/src/App.tsx` 中：

1. 在 import 区（第 6 行后）添加：

```typescript
import { StorageStatsView } from './components/StorageStatsView';
```

2. 在 `main` 区域，在 settings view 之后（第 27 行后）添加：

```tsx
        {view === 'storage-stats' && <StorageStatsView />}
```

- [x] **Step 4: 验证 TypeScript 编译**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无错误

- [x] **Step 5: 提交**

```bash
git add frontend/src/context/ConfigContext.tsx frontend/src/components/Sidebar.tsx frontend/src/App.tsx
git commit -m "feat: 添加存储统计侧边栏导航和路由"
```

---

### Task 7: 国际化文本

**Files:**
- Modify: `frontend/src/i18n.ts`

- [x] **Step 1: 在英文翻译中添加键值**

在 `frontend/src/i18n.ts` 的 `en:` 对象中，在 `dirtyBadge: 'Needs Cleanup',` 之后（第 361 行后）添加：

```typescript
    // Storage stats
    navStorageStats: 'Storage',
    storageStatsTitle: 'Storage Statistics',
    storageTotalDocks: 'Docks',
    storageTotalFiles: 'Total Files',
    storageTotalSize: 'Total Size',
    storageCacheSize: 'Cache Size',
    storageNoDocks: 'No docks configured',
```

- [x] **Step 2: 在中文翻译中添加键值**

在 `frontend/src/i18n.ts` 的 `zh:` 对象中，在 `dirtyBadge: '待清理',` 之后（第 721 行后）添加：

```typescript
    // 存储统计
    navStorageStats: '存储统计',
    storageStatsTitle: '存储统计',
    storageTotalDocks: '渡口数',
    storageTotalFiles: '总文件数',
    storageTotalSize: '总占用',
    storageCacheSize: '缓存占用',
    storageNoDocks: '暂无渡口',
```

- [x] **Step 3: 验证 TypeScript 编译**

Run: `cd frontend && npx tsc --noEmit`
Expected: 无错误

- [x] **Step 4: 提交**

```bash
git add frontend/src/i18n.ts
git commit -m "feat: 添加存储统计国际化文本"
```

---

### Task 8: README 更新与集成验证

**Files:**
- Modify: `README.md`
- Modify: `README.zh-CN.md`

- [x] **Step 1: 更新 README.md**

在 `README.md` 的功能列表中添加存储统计说明：

```markdown
- **Storage Statistics Dashboard**: View storage usage across all docks, including file counts, total sizes, and cache usage
```

- [x] **Step 2: 更新 README.zh-CN.md**

在 `README.zh-CN.md` 的功能列表中添加存储统计说明：

```markdown
- **存储统计仪表盘**：查看所有渡口的存储占用，包括文件数、总大小和缓存占用
```

- [x] **Step 3: 集成验证**

Run: `cargo build && cargo test`
Expected: 编译成功，所有测试通过

- [x] **Step 4: 提交**

```bash
git add README.md README.zh-CN.md
git commit -m "docs: 更新 README 添加存储统计功能说明"
```

---

## Self-Review

### Spec coverage check

| Spec Requirement | Task |
|-----------------|------|
| 全局存储统计 API `GET /api/stats/storage` | Task 2 |
| 单 dock 存储统计 API `GET /api/stats/storage?dock_id=<id>` | Task 2 |
| 文件数与大小从无截断遍历获取 | Task 1 (函数) + Task 2 (调用) |
| git cache 占用统计 | Task 2 (cache_dir 遍历) |
| 存储统计仪表盘前端组件 | Task 5 (组件) + Task 6 (导航) + Task 7 (i18n) |
| dock-edit-preview 仍使用截断遍历 | 无需修改（保持现状） |

### Placeholder scan

无 TBD/TODO/placeholder。所有代码步骤包含完整实现。

### Type consistency

- `count_files_and_size_unbounded(path: &Path) -> (u64, u64)` — Task 1 定义，Task 2 调用 ✅
- `StorageStatsResponse` / `DockStorageStats` — Task 2 Rust 定义，Task 4 TypeScript 镜像 ✅
- `api.getStorageStats(dockId?)` — Task 4 定义，Task 5 调用 ✅
- `View` 类型扩展 `'storage-stats'` — Task 6 定义，Sidebar/App 使用 ✅
- i18n 键 `navStorageStats`/`storageStatsTitle` 等 — Task 7 定义，Task 5/6 使用 ✅
