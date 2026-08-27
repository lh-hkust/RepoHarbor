---
change: dock-scheduler-toggle
design-doc: docs/superpowers/specs/2026-08-26-dock-scheduler-toggle-design.md
base-ref: 54104fbe5a81afdf52268c7b0a8764fd4e2704bd
archived-with: 2026-08-27-dock-scheduler-toggle
---

# 渡口级调度开关 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 为每个渡口添加 `scheduler_enabled` 布尔字段，禁用时调度器跳过该渡口下所有同步项并取消运行中任务。

**Architecture:** 在 docks 表新增 `scheduler_enabled` 列（默认 1），通过 SQL LEFT JOIN 在 `list_with_frequency()` 层过滤禁用渡口的同步项，关闭调度时在 `update_dock` 处理器中取消该渡口运行中任务，前端在渡口行内添加 toggle 开关。

**Tech Stack:** Rust (sqlx, axum, tokio), TypeScript (React), SQLite

## Global Constraints

- `scheduler_enabled` 存储为 SQLite INTEGER (0/1)，Rust 层映射为 `bool`
- 新渡口默认 `scheduler_enabled = true`
- 关闭调度时立即取消运行中任务，取消失败仅记录警告不使渡口更新失败
- LEFT JOIN 保留 `dock_id` 为 NULL 的遗留同步项
- `scheduler_enabled` 不纳入配置导出/导入
- 复用现有 `PATCH /api/docks/:id` 端点，不新增 API
- 前端 toggle 使用现有 `toggle-switch` CSS 类

archived-with: 2026-08-27-dock-scheduler-toggle
---

## File Structure

| 操作 | 文件路径 | 职责 |
|------|----------|------|
| Create | `crates/core/migrations/007_add_dock_scheduler_enabled.sql` | Schema 迁移：添加 scheduler_enabled 列 |
| Modify | `crates/core/src/migrate.rs:161-197` | 注册 v7 数据迁移，更新 CREATE TABLE DDL 回退 |
| Modify | `crates/core/src/models.rs:24-44` | Dock/DockPatch 添加 scheduler_enabled 字段 |
| Modify | `crates/core/src/db/sqlite.rs:157-161` | list_with_frequency SQL 改为 LEFT JOIN |
| Modify | `crates/core/src/db/sqlite.rs:382-417` | DockRepository::create/update 及 row_to_dock |
| Modify | `crates/core/src/task_manager.rs:101-113` | TaskManager trait 添加 get_running_task_id_for_item |
| Modify | `crates/core/src/task_manager.rs:518-524` | InMemoryTaskManager 实现 get_running_task_id_for_item |
| Modify | `crates/server/src/routes/docks.rs:24-25,58-61` | DockPatch 构造 + 关闭时取消任务 |
| Modify | `crates/server/src/routes/scheduler.rs:7-12,14-23` | SchedulerStatus 添加 docks 字段，get_status 扩展 |
| Modify | `frontend/src/domain.ts:8-18,29-33` | Dock/DockPatch/SchedulerStatus 类型扩展 |
| Modify | `frontend/src/i18n.ts` | 添加调度开关 i18n 键 |
| Modify | `frontend/src/components/SettingsView.tsx:316-327` | 渡口行内添加 toggle 开关 |

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 1: 数据库迁移

**Files:**
- Create: `crates/core/migrations/007_add_dock_scheduler_enabled.sql`
- Modify: `crates/core/src/migrate.rs:63-72,161-197`

**Interfaces:**
- Consumes: 无（首个任务）
- Produces: docks 表 `scheduler_enabled INTEGER NOT NULL DEFAULT 1` 列；`run_data_migration_v7` 函数；`DATA_MIGRATIONS` 数组新增 v7 条目；`CREATE TABLE IF NOT EXISTS docks` DDL 包含 `scheduler_enabled`

- [x] **Step 1: 创建 schema 迁移文件**

```sql
-- Add scheduler_enabled column to docks
ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1;
```

- [x] **Step 2: 添加 run_data_migration_v7 函数**

在 `crates/core/src/migrate.rs` 的 `run_data_migration_v6` 函数之后（第 168 行之后）添加：

```rust
async fn run_data_migration_v7(pool: &SqlitePool) -> Result<(), sqlx::Error> {
    if !ensure_column_exists(pool, "docks", "scheduler_enabled").await {
        tracing::info!("adding scheduler_enabled column to docks");
        sqlx::query("ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1")
            .execute(pool).await?;
    }
    Ok(())
}
```

- [x] **Step 3: 注册 v7 迁移到 DATA_MIGRATIONS 数组**

在 `DATA_MIGRATIONS` 常量数组中，v6 条目之后添加：

```rust
    DataMigration {
        version: 7,
        name: "dock_scheduler_toggle",
        run: |pool| Box::pin(run_data_migration_v7(pool)),
    },
```

- [x] **Step 4: 更新 CREATE TABLE docks 回退 DDL**

在 `run_data_migration_v3` 函数中，`docks` 表的 DDL（第 63-72 行）添加 `scheduler_enabled` 列：

```rust
        ("docks", r#"CREATE TABLE IF NOT EXISTS docks (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    naming_strategy TEXT NOT NULL DEFAULT '{owner}/{repo}',
    default_proxy TEXT,
    default_sync_frequency TEXT,
    scheduler_enabled INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(root_path)
)"#),
```

- [x] **Step 5: 验证编译**

Run: `cargo build -p repoharbor-core`
Expected: 编译成功，无错误

- [x] **Step 6: Commit**

```bash
git add crates/core/migrations/007_add_dock_scheduler_enabled.sql crates/core/src/migrate.rs
git commit -m "feat: add scheduler_enabled column to docks table (migration v7)"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 2: 后端模型层

**Files:**
- Modify: `crates/core/src/models.rs:24-44`

**Interfaces:**
- Consumes: Task 1 的 `scheduler_enabled` 列
- Produces: `Dock.scheduler_enabled: bool`，`DockPatch.scheduler_enabled: Option<bool>`

- [x] **Step 1: 修改 Dock 结构体**

在 `crates/core/src/models.rs` 的 `Dock` 结构体（第 24-32 行），在 `default_sync_frequency` 之后、`created_at` 之前添加字段：

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Dock {
    pub id: String,
    pub name: String,
    pub root_path: String,
    pub naming_strategy: String,
    pub default_proxy: Option<String>,
    pub default_sync_frequency: Option<String>,
    pub scheduler_enabled: bool,
    pub created_at: DateTime<Utc>,
}
```

- [x] **Step 2: 修改 DockPatch 结构体**

在 `DockPatch` 结构体（第 34-44 行），在 `move_files` 之前添加字段：

```rust
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct DockPatch {
    pub name: Option<String>,
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
    #[serde(default, with = "double_option")]
    pub default_proxy: Option<Option<String>>,
    #[serde(default, with = "double_option")]
    pub default_sync_frequency: Option<Option<String>>,
    pub scheduler_enabled: Option<bool>,
    pub move_files: Option<bool>,
}
```

- [x] **Step 3: 验证编译**

Run: `cargo build -p repoharbor-core`
Expected: 编译失败（`row_to_dock` 等引用 `Dock` 的代码需要更新），这是预期的——Task 3 修复

- [x] **Step 4: Commit**

```bash
git add crates/core/src/models.rs
git commit -m "feat: add scheduler_enabled field to Dock and DockPatch models"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 3: SQLite 数据层**

**Files:**
- Modify: `crates/core/src/db/sqlite.rs:157-161,382-417,710-724`

**Interfaces:**
- Consumes: `Dock.scheduler_enabled` (Task 2)，`DockPatch.scheduler_enabled` (Task 2)
- Produces: `row_to_dock` 读取 `scheduler_enabled`；`DockRepository::update` 处理 `scheduler_enabled`；`list_with_frequency` LEFT JOIN 过滤

- [x] **Step 1: 更新 row_to_dock 映射器**

在 `crates/core/src/db/sqlite.rs` 的 `row_to_dock` 函数（第 710-724 行），在 `default_sync_frequency` 之后、`created_at` 之前添加：

```rust
fn row_to_dock(r: &sqlx::sqlite::SqliteRow) -> Dock {
    let created_at_str: String = r.get("created_at");
    let created_at = chrono::NaiveDateTime::parse_from_str(&created_at_str, "%Y-%m-%d %H:%M:%S")
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|_| chrono::Utc::now());
    Dock {
        id: r.get("id"),
        name: r.get("name"),
        root_path: r.get("root_path"),
        naming_strategy: r.get("naming_strategy"),
        default_proxy: r.try_get("default_proxy").ok().flatten(),
        default_sync_frequency: r.try_get("default_sync_frequency").ok().flatten(),
        scheduler_enabled: r.try_get::<i64, _>("scheduler_enabled").ok().unwrap_or(1) != 0,
        created_at,
    }
}
```

- [x] **Step 2: 更新 DockRepository::update 的 UPDATE 语句**

修改 `DockRepository::update` 实现（第 405-417 行），在 `unwrap_or` 链中添加 `scheduler_enabled`，并更新 SQL：

```rust
    async fn update(&self, id: &str, patch: DockPatch) -> Result<Dock, DbError> {
        let existing = DockRepository::get(self, id).await?.ok_or_else(|| DbError::NotFound(id.to_string()))?;
        let name = patch.name.unwrap_or(existing.name);
        let root_path = patch.root_path.unwrap_or(existing.root_path);
        let naming_strategy = patch.naming_strategy.unwrap_or(existing.naming_strategy);
        let default_proxy = patch.default_proxy.unwrap_or(existing.default_proxy);
        let default_sync_frequency = patch.default_sync_frequency.unwrap_or(existing.default_sync_frequency);
        let scheduler_enabled = patch.scheduler_enabled.unwrap_or(existing.scheduler_enabled);
        sqlx::query("UPDATE docks SET name = ?, root_path = ?, naming_strategy = ?, default_proxy = ?, default_sync_frequency = ?, scheduler_enabled = ? WHERE id = ?")
            .bind(&name).bind(&root_path).bind(&naming_strategy)
            .bind(&default_proxy).bind(&default_sync_frequency).bind(scheduler_enabled).bind(id)
            .execute(&self.pool).await?;
        DockRepository::get(self, id).await?.ok_or_else(|| DbError::NotFound(id.to_string()))
    }
```

- [x] **Step 3: 修改 list_with_frequency SQL 为 LEFT JOIN**

修改 `SyncItemRepository::list_with_frequency` 实现（第 157-161 行）：

```rust
    async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError> {
        let rows = sqlx::query(
            "SELECT si.* FROM sync_items si \
             LEFT JOIN docks d ON si.dock_id = d.id \
             WHERE si.sync_frequency IS NOT NULL \
               AND si.sync_frequency != '' \
               AND (d.scheduler_enabled = 1 OR d.id IS NULL) \
             ORDER BY si.created_at DESC"
        )
            .fetch_all(&self.pool).await?;
        Ok(rows.into_iter().map(|r| row_to_sync_item(&r)).collect())
    }
```

- [x] **Step 4: 验证编译**

Run: `cargo build -p repoharbor-core`
Expected: 编译成功

- [x] **Step 5: Commit**

```bash
git add crates/core/src/db/sqlite.rs
git commit -m "feat: update SQLite layer for scheduler_enabled (row_to_dock, update, list_with_frequency LEFT JOIN)"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 4: 任务管理层

**Files:**
- Modify: `crates/core/src/task_manager.rs:101-113,518-524`

**Interfaces:**
- Consumes: `InMemoryTaskManager.running` HashMap
- Produces: `TaskManager::get_running_task_id_for_item(item_id: &str) -> Option<String>`

- [x] **Step 1: 在 TaskManager trait 中添加方法签名**

在 `crates/core/src/task_manager.rs` 的 `TaskManager` trait（第 101-113 行），在 `is_item_running` 之后添加：

```rust
    async fn get_running_task_id_for_item(&self, item_id: &str) -> Option<String>;
```

完整的 trait 变为：

```rust
#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_release_preview(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    async fn submit_release(&self, item_id: String, source: TaskSource, checksum_action: Option<ChecksumAction>, preview_id: Option<String>) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn get_running_task_id_for_item(&self, item_id: &str) -> Option<String>;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo>;
    fn available_permits(&self) -> usize;
}
```

- [x] **Step 2: 在 InMemoryTaskManager 中实现方法**

在 `is_item_running` 实现（第 518-524 行）之后添加：

```rust
    async fn get_running_task_id_for_item(&self, item_id: &str) -> Option<String> {
        self.running
            .lock()
            .await
            .values()
            .find(|t| t.item_id == item_id)
            .map(|t| t.task_id.clone())
    }
```

- [x] **Step 3: 验证编译**

Run: `cargo build -p repoharbor-core`
Expected: 编译失败（server crate 中使用 TaskManager 的代码需要更新），Task 5 修复

- [x] **Step 4: Commit**

```bash
git add crates/core/src/task_manager.rs
git commit -m "feat: add get_running_task_id_for_item to TaskManager trait and impl"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 5: API 路由层 — 渡口更新与任务取消

**Files:**
- Modify: `crates/server/src/routes/docks.rs:24-25,58-61`

**Interfaces:**
- Consumes: `TaskManager::get_running_task_id_for_item` (Task 4)，`DockPatch.scheduler_enabled` (Task 2)，`SyncItemRepository::list`，`TaskManager::cancel`
- Produces: `update_dock` 处理器在关闭调度时取消运行中任务

- [x] **Step 1: 更新 create_dock 中的 DockPatch 构造**

在 `crates/server/src/routes/docks.rs` 第 24-25 行，`create_dock` 函数中的 `DockPatch` 构造添加 `scheduler_enabled: None`：

```rust
        let patch = DockPatch { name: None, root_path: None, naming_strategy: None,
            default_proxy: Some(Some(proxy)), default_sync_frequency: req.default_sync_frequency.map(Some), scheduler_enabled: None, move_files: None };
```

- [x] **Step 2: 在 update_dock 的 !dangerous_changed 分支中添加任务取消逻辑**

修改 `update_dock` 函数第 58-61 行的 `!dangerous_changed` 分支，在调用 `DockRepository::update` 之前添加任务取消逻辑：

```rust
    if !dangerous_changed {
        if patch.scheduler_enabled == Some(false) && existing.scheduler_enabled {
            let items = SyncItemRepository::list(db, ItemFilter {
                dock_id: Some(id.clone()), repo_id: None, status: None
            }).await.unwrap_or_default();
            for item in &items {
                if let Some(task_id) = task_mgr.get_running_task_id_for_item(&item.id).await {
                    if let Err(e) = task_mgr.cancel(&task_id).await {
                        tracing::warn!(task_id, error = %e, "failed to cancel running task when disabling dock scheduler");
                    }
                }
            }
        }
        let updated_dock = DockRepository::update(db, &id, patch).await?;
        return Ok(Json(DockUpdateResponse { dock: updated_dock, migration_summary: None }));
    }
```

- [x] **Step 3: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- [x] **Step 4: Commit**

```bash
git add crates/server/src/routes/docks.rs
git commit -m "feat: cancel running tasks when dock scheduler is disabled"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 6: API 路由层 — 调度器状态扩展

**Files:**
- Modify: `crates/server/src/routes/scheduler.rs:1-36`

**Interfaces:**
- Consumes: `DockRepository::list` (通过 `DatabaseRepository`)，`Dock.scheduler_enabled` (Task 2)
- Produces: `SchedulerStatus.docks: Vec<DockSchedulerState>`，`DockSchedulerState` 结构体

- [x] **Step 1: 添加 DockSchedulerState 结构体并扩展 SchedulerStatus**

替换 `crates/server/src/routes/scheduler.rs` 的完整内容：

```rust
use axum::{extract::State, Json};
use std::sync::Arc;
use serde::{Deserialize, Serialize};
use crate::state::AppState;
use repoharbor_core::repository::{SyncItemRepository, SettingsRepository, DockRepository};

#[derive(Serialize)]
pub struct DockSchedulerState {
    pub dock_id: String,
    pub dock_name: String,
    pub scheduler_enabled: bool,
}

#[derive(Serialize)]
pub struct SchedulerStatus {
    pub enabled: bool,
    pub check_interval_secs: u64,
    pub items_with_schedule: usize,
    pub docks: Vec<DockSchedulerState>,
}

pub async fn get_status(State(state): State<Arc<AppState>>) -> Json<SchedulerStatus> {
    let enabled = *state.scheduler_enabled.read().unwrap();
    let db: &dyn SyncItemRepository = &*state.db;
    let items = db.list_with_frequency().await.unwrap_or_default();
    let dock_db: &dyn DockRepository = &*state.db;
    let docks = dock_db.list().await.unwrap_or_default();
    let dock_states: Vec<DockSchedulerState> = docks.iter()
        .map(|d| DockSchedulerState {
            dock_id: d.id.clone(),
            dock_name: d.name.clone(),
            scheduler_enabled: d.scheduler_enabled,
        })
        .collect();
    Json(SchedulerStatus {
        enabled,
        check_interval_secs: 60,
        items_with_schedule: items.len(),
        docks: dock_states,
    })
}

#[derive(Deserialize)]
pub struct ToggleRequest { pub enabled: bool }

#[derive(Serialize)]
pub struct ToggleResponse { pub enabled: bool }

pub async fn toggle(State(state): State<Arc<AppState>>, Json(req): Json<ToggleRequest>) -> Json<ToggleResponse> {
    *state.scheduler_enabled.write().unwrap() = req.enabled;
    let db: &dyn SettingsRepository = &*state.db;
    let _ = db.set("scheduler_enabled", if req.enabled { "true" } else { "false" }).await;
    Json(ToggleResponse { enabled: req.enabled })
}
```

- [x] **Step 2: 验证编译**

Run: `cargo build -p repoharbor-server`
Expected: 编译成功

- [x] **Step 3: Commit**

```bash
git add crates/server/src/routes/scheduler.rs
git commit -m "feat: add dock scheduler states to SchedulerStatus API response"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 7: 前端类型与 API

**Files:**
- Modify: `frontend/src/domain.ts:8-18,29-33`

**Interfaces:**
- Consumes: 后端 `Dock.scheduler_enabled`，`SchedulerStatus.docks` (Task 6)
- Produces: 前端 `Dock.scheduler_enabled: boolean`，`DockPatch.scheduler_enabled?: boolean`，`DockSchedulerState` 接口，`SchedulerStatus.docks`

- [x] **Step 1: 更新 Dock 接口**

在 `frontend/src/domain.ts` 第 8-12 行，`Dock` 接口添加 `scheduler_enabled`：

```typescript
export interface Dock {
  id: string; name: string; root_path: string; naming_strategy: string;
  default_proxy: string | null; default_sync_frequency: string | null;
  scheduler_enabled: boolean;
  created_at: string;
}
```

- [x] **Step 2: 更新 DockPatch 接口**

在第 14-18 行，`DockPatch` 接口添加 `scheduler_enabled`：

```typescript
export interface DockPatch {
  name?: string; root_path?: string; naming_strategy?: string;
  default_proxy?: string | null; default_sync_frequency?: string | null;
  scheduler_enabled?: boolean;
  move_files?: boolean;
}
```

- [x] **Step 3: 添加 DockSchedulerState 接口并更新 SchedulerStatus**

在第 29-33 行，添加 `DockSchedulerState` 并扩展 `SchedulerStatus`：

```typescript
export interface DockSchedulerState {
  dock_id: string;
  dock_name: string;
  scheduler_enabled: boolean;
}

export interface SchedulerStatus {
  enabled: boolean;
  check_interval_secs: number;
  items_with_schedule: number;
  docks: DockSchedulerState[];
}
```

- [x] **Step 4: 验证前端编译**

Run: `npm run build --prefix frontend`
Expected: 编译可能有类型错误（SettingsView.tsx 使用 Dock 但未处理新字段），Task 9 修复

- [x] **Step 5: Commit**

```bash
git add frontend/src/domain.ts
git commit -m "feat: add scheduler_enabled to frontend Dock/DockPatch/SchedulerStatus types"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 8: 前端 i18n

**Files:**
- Modify: `frontend/src/i18n.ts`

**Interfaces:**
- Consumes: 无
- Produces: `dockSchedulerEnabled` / `dockSchedulerDisabled` 翻译键

- [x] **Step 1: 在 en 翻译中添加键**

在 `frontend/src/i18n.ts` 的 `en` 对象中，`schedulerItemsScheduled` 键之后（约第 230 行）添加：

```typescript
    dockSchedulerEnabled: 'Scheduler',
    dockSchedulerDisabled: 'Scheduler paused',
```

- [x] **Step 2: 在 zh 翻译中添加键**

在 `zh` 对象中，`schedulerItemsScheduled` 键之后（约第 537 行）添加：

```typescript
    dockSchedulerEnabled: '调度',
    dockSchedulerDisabled: '调度已暂停',
```

- [x] **Step 3: Commit**

```bash
git add frontend/src/i18n.ts
git commit -m "feat: add dock scheduler toggle i18n keys (en/zh)"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 9: 前端 UI 组件

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx:316-327`

**Interfaces:**
- Consumes: `Dock.scheduler_enabled` (Task 7)，`api.updateDock` (已有)，`t()` 翻译函数 (Task 8)
- Produces: 渡口行内 toggle 开关 UI

- [x] **Step 1: 在渡口行中添加 toggle 开关**

修改 `SettingsView.tsx` 中渡口行渲染部分（约第 316-327 行），在 `dock-row-info` 和 `dock-row-actions` 之间添加 toggle：

```tsx
              {docks.map(dock => (
                <div key={dock.id} className="dock-row">
                  <div className="dock-row-info">
                    <span className="dock-row-name">{dock.name}</span>
                    <span className="dock-row-path">{dock.root_path}</span>
                    <span className="dock-row-path">{dock.naming_strategy}</span>
                  </div>
                  <label className="toggle-switch" title={dock.scheduler_enabled ? t('dockSchedulerEnabled') : t('dockSchedulerDisabled')}>
                    <input type="checkbox" checked={dock.scheduler_enabled} onChange={async () => {
                      try {
                        await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
                        await refresh();
                      } catch (e) {
                        onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
                      }
                    }} />
                    <span className="toggle-slider" />
                  </label>
                  <div className="dock-row-actions">
                    <button className="btn btn-sm" onClick={() => handleEditDock(dock)}>{t('edit')}</button>
                    <button className="btn btn-danger btn-sm" onClick={() => setDeleteDockId(dock.id)}>{t('delete')}</button>
                  </div>
                </div>
              ))}
```

- [x] **Step 2: 验证前端编译**

Run: `npm run build --prefix frontend`
Expected: 编译成功

- [x] **Step 3: Commit**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat: add scheduler toggle switch to dock rows in settings UI"
```

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 10: 全量编译验证

**Files:**
- 无新文件

**Interfaces:**
- Consumes: 所有前序任务的产出
- Produces: 编译通过确认

- [x] **Step 1: 后端编译**

Run: `cargo build`
Expected: 编译成功，无错误

- [x] **Step 2: Clippy 检查**

Run: `cargo clippy -- -D warnings`
Expected: 无警告

- [x] **Step 3: 前端编译**

Run: `npm run build --prefix frontend`
Expected: 编译成功

- [x] **Step 4: 运行现有测试**

Run: `cargo test`
Expected: 所有测试通过

- [x] **Step 5: Commit（如有 Clippy 修复）**

仅在修复了 Clippy 警告时提交。

archived-with: 2026-08-27-dock-scheduler-toggle
---

### Task 11: 集成验证

**Files:**
- 无新文件

**Interfaces:**
- Consumes: 完整功能链路
- Produces: 功能验证确认

- [x] **Step 1: 启动应用，验证新渡口默认 scheduler_enabled 为 true**

启动应用后调用 `GET /api/docks`，确认每个渡口的 `scheduler_enabled` 字段为 `true`。

- [x] **Step 2: 验证 PATCH 切换 scheduler_enabled**

调用 `PATCH /api/docks/:id` 传入 `{ "scheduler_enabled": false }`，确认返回的渡口 `scheduler_enabled` 为 `false`。再次调用切回 `true`，确认恢复。

- [x] **Step 3: 验证调度器状态 API**

调用 `GET /api/scheduler/status`，确认响应包含 `docks` 数组，每个渡口包含 `dock_id`、`dock_name`、`scheduler_enabled` 字段。

- [x] **Step 4: 验证前端 toggle**

在设置 → 渡口页面，确认每个渡口行显示 toggle 开关，切换后渡口调度状态变更，页面刷新后状态保持。

- [x] **Step 5: 验证调度过滤**

创建带定时同步项的渡口，关闭渡口调度，等待调度 tick，确认该渡口下无新的调度任务启动。

- [x] **Step 6: Commit（如有修复）**

仅在修复了发现的问题时提交。
