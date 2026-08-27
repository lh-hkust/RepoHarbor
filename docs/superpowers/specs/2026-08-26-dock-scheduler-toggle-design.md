---
comet_change: dock-scheduler-toggle
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-27-dock-scheduler-toggle
status: final
---

# C3: 渡口级调度开关 — 设计文档

**日期:** 2026-08-26  
**状态:** 已批准（经独立审核修订）  
**价值评分:** 2.85 (P2)

## 问题

当前调度器只能全局切换——要么所有渡口都调度，要么都不调度。用户想要暂停某个特定渡口的同步（例如临时维护、调试、存储压力），必须逐个禁用该渡口下每个同步项的频率，操作繁琐且容易遗漏。

## 方案

为每个渡口添加 `scheduler_enabled` 布尔字段。禁用时，调度器跳过该渡口下所有同步项。关闭时还会取消该渡口正在运行的任务。

## 设计决策

| 决策 | 选择 | 理由 |
|------|------|------|
| UI 放置 | 渡口行内 toggle 开关 | 快速访问，与全局开关风格一致 |
| 关闭行为 | 立即取消运行中任务 | 强制停止；用户期望即时中止 |
| API | 复用现有 `PATCH /api/docks/:id` | 无需新增端点 |
| 调度过滤 | `list_with_frequency()` 中 SQL LEFT JOIN | 最高效，数据库层过滤；LEFT JOIN 保留 dock_id 为 NULL 的遗留项 |
| 配置导入/导出 | 不在范围内 | `scheduler_enabled` 是运行时设置，非配置属性；不纳入导出/导入 |

## 架构

### 第 1 层：数据库

**迁移 `007_dock_scheduler_toggle.sql`:**
```sql
ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER NOT NULL DEFAULT 1;
```

**`migrate.rs` 中的回退逻辑：**
1. 添加 `run_data_migration_v7` 函数，使用 `ensure_column_exists("docks", "scheduler_enabled", "INTEGER NOT NULL DEFAULT 1")`。
2. 在 `DATA_MIGRATIONS` 常量数组中注册（在 v6 之后）。
3. 更新 `migrate.rs` 中的 `CREATE TABLE IF NOT EXISTS docks` DDL，包含 `scheduler_enabled INTEGER NOT NULL DEFAULT 1`，用于全新数据库创建的回退路径。

### 第 2 层：后端模型 (`crates/core/src/models.rs`)

**Dock 结构体** — 添加字段：
```rust
pub scheduler_enabled: bool,
```

**DockPatch** — 添加可选字段用于部分更新：
```rust
pub scheduler_enabled: Option<bool>,
```

**DockSnapshot** — 无需修改。`scheduler_enabled` 是渡口级运行时设置，与任务快照无关。

### 第 3 层：SQLite 层 (`crates/core/src/db/sqlite.rs`)

**`row_to_dock` 映射器：** 读取新列，默认 `true`：
```rust
scheduler_enabled: r.try_get::<i64, _>("scheduler_enabled").ok().unwrap_or(1) != 0,
```

**`DockRepository::create`：** 无需修改 INSERT。迁移的 `DEFAULT 1` 确保新渡口自动获得 `scheduler_enabled = 1`。`create()` 签名（`name, root_path, naming_strategy`）保持不变。

**`DockRepository::update`：** 在现有无条件 UPDATE 语句中添加 `scheduler_enabled`，遵循 `unwrap_or` 模式：
```rust
let scheduler_enabled = patch.scheduler_enabled.unwrap_or(existing.scheduler_enabled);
// ... 然后在 UPDATE SQL 中包含 scheduler_enabled
```
现有 `update` 方法读取当前渡口，对每个 patch 字段应用 `unwrap_or`，然后在单条 UPDATE 中写入所有字段。`scheduler_enabled` 遵循相同模式。

**`SyncItemRepository::list_with_frequency`：** 修改 SQL 为 LEFT JOIN docks（保留 dock_id 为 NULL 的遗留项）：
```sql
SELECT si.* FROM sync_items si
LEFT JOIN docks d ON si.dock_id = d.id
WHERE si.sync_frequency IS NOT NULL
  AND si.sync_frequency != ''
  AND (d.scheduler_enabled = 1 OR d.id IS NULL)
ORDER BY si.created_at DESC
```

`LEFT JOIN` + `(d.scheduler_enabled = 1 OR d.id IS NULL)` 条件确保：
- 属于已启用渡口的项被包含（与之前一致）。
- 属于已禁用渡口的项被排除。
- dock_id 为 NULL 或不匹配的遗留项仍然被包含（保留当前行为）。

### 第 4 层：任务取消 (`crates/server/src/routes/docks.rs`)

**集成点：** 在 `update_dock` 处理器中，`!dangerous_changed` 提前返回分支内（约第 58-61 行），在调用 `DockRepository::update` 之前。

当 `patch.scheduler_enabled == Some(false) && existing.scheduler_enabled == true` 时：

1. 使用现有模式查询该渡口的所有同步项：
```rust
let items = SyncItemRepository::list(db, ItemFilter { 
    dock_id: Some(id.clone()), 
    repo_id: None, 
    status: None 
}).await.unwrap_or_default();
```
2. 对每个项，通过新方法查找运行中任务：`task_manager.get_running_task_id_for_item(&item.id)`
3. 如果有运行中任务，取消它：`task_manager.cancel(&task_id).await`

**新增 `TaskManager` trait 方法：** `get_running_task_id_for_item(item_id: &str) -> Option<String>`

实现：遍历 `running` HashMap 的值，找到 `t.item_id == item_id` 的条目，返回 `Some(t.task_id)`。这是在现有 `is_item_running` 方法（`task_manager.rs:518-524`）基础上的直接扩展。

**DockPatch 构造：** 在 `docks.rs` 中所有现有的 `DockPatch` 构造处添加 `scheduler_enabled: None`（例如第 24-25 行构造 `DockPatch { ..., move_files: None }` 的位置）。

### 第 5 层：调度器 (`crates/server/src/scheduler_loop.rs`)

`scheduler_tick` 本身无需修改——过滤在 `list_with_frequency()` 的 SQL 层完成。全局 `scheduler_enabled` 检查仍然作为渡口级开关之上的主开关。

### 第 6 层：调度器状态 API (`crates/server/src/routes/scheduler.rs`)

**`get_status` 处理器：** 当前调用 `list_with_frequency()` 来计算 `items_with_schedule`。SQL 修改后，该计数将只包含已启用渡口的项。这是期望行为——状态显示"有多少项正在被调度"。

为展示渡口调度状态，处理器应调用 `DockRepository::list(db)` 并将每个渡口映射为 `DockSchedulerState`：

```rust
let docks = DockRepository::list(db).await.unwrap_or_default();
let dock_states: Vec<DockSchedulerState> = docks.iter()
    .map(|d| DockSchedulerState {
        dock_id: d.id.clone(),
        dock_name: d.name.clone(),
        scheduler_enabled: d.scheduler_enabled,
    })
    .collect();
```

**`DockSchedulerState` 结构体：**
```rust
pub struct DockSchedulerState {
    pub dock_id: String,
    pub dock_name: String,
    pub scheduler_enabled: bool,
}
```

**`SchedulerStatus` 结构体** — 添加字段：
```rust
pub docks: Vec<DockSchedulerState>,
```

**前端 `SchedulerStatus` 接口** (`domain.ts`) — 添加对应类型：
```typescript
interface DockSchedulerState {
  dock_id: string;
  dock_name: string;
  scheduler_enabled: boolean;
}

// SchedulerStatus 接口 — 添加字段
docks: DockSchedulerState[];
```

### 第 7 层：前端

**`domain.ts`:**
```typescript
// Dock 接口 — 添加字段
scheduler_enabled: boolean;

// DockPatch 接口 — 添加可选字段
scheduler_enabled?: boolean;

// SchedulerStatus 接口 — 添加字段
docks: DockSchedulerState[];
```

**`SettingsView.tsx`:** 在每个渡口行中，`dock-row-info` 和 `dock-row-actions` div 之间添加 toggle 开关：
```tsx
<label className="toggle-switch">
  <input type="checkbox" checked={dock.scheduler_enabled} onChange={async () => {
    await api.updateDock(dock.id, { scheduler_enabled: !dock.scheduler_enabled });
    await refresh();
  }} />
  <span className="toggle-slider" />
</label>
```

**`i18n.ts`:** 添加键：
- `dockSchedulerEnabled: 'Scheduler'` (en) / `dockSchedulerEnabled: '调度'` (zh)
- `dockSchedulerDisabled: 'Scheduler paused'` (en) / `dockSchedulerDisabled: '调度已暂停'` (zh)

## 错误处理

- **无效 `scheduler_enabled` 值：** SQLite 存储为 INTEGER（0 或 1）；`row_to_dock` 通过默认值 `true`（1）优雅处理缺失列。
- **任务取消失败：** 如果 `cancel()` 失败（任务已完成），记录警告但不使渡口更新失败。渡口的 `scheduler_enabled` 仍被设为 `false`。
- **并发切换：** 如果两个请求同时切换同一渡口，最后写入者胜出（标准 SQLite 行为）。无需特殊处理。
- **任务取消中的 TOCTOU：** 在 `is_item_running` 检查和 `cancel()` 调用之间存在一个小窗口，任务可能已完成。这是可接受的——`cancel()` 对已完成的任务会返回错误，该错误被记录并忽略。
- **`DockSnapshot` 一致性：** 如果任务在渡口被关闭时正在运行，快照在任务创建时已获取。快照不包含 `scheduler_enabled`（不需要——它是渡口级运行时设置，非每任务属性）。

## 测试

### 单元测试
1. **迁移测试：** 迁移后列 `scheduler_enabled` 存在，默认为 `true`（1）。
2. **调度过滤测试：** `list_with_frequency()` 对 `scheduler_enabled = false` 的渡口不返回项，但仍返回 `dock_id` 为 NULL 的项。
3. **任务取消测试：** 渡口调度关闭时，该渡口的运行中任务被取消。
4. **渡口更新测试：** `PATCH /api/docks/:id` 传入 `{ scheduler_enabled: false }` 正确更新字段。
5. **渡口创建测试：** 新渡口默认 `scheduler_enabled = true`。
6. **调度器状态测试：** `GET /api/scheduler/status` 返回 `docks` 列表，包含每个渡口的 `scheduler_enabled` 状态。

### 集成测试
1. **API：** 创建渡口 → 关闭调度 → 验证 `GET /api/docks` 显示 `scheduler_enabled: false`。
2. **调度器：** 创建带定时项的渡口 → 关闭渡口调度 → 等待 tick → 验证无同步任务启动。
3. **任务取消：** 启动同步任务 → 关闭渡口调度 → 验证任务被取消。
4. **浏览器：** 导航到设置 → 渡口 → toggle 开关可见且可用。

## 范围边界

- **在范围内：** 渡口上的 `scheduler_enabled` 字段、`list_with_frequency()` 中的 SQL LEFT JOIN 过滤、关闭时的任务取消、渡口行中的 UI toggle 开关、`SchedulerStatus` 扩展。
- **不在范围内：** 每项调度开关（已通过 `sync_frequency` 存在）、批量渡口调度操作、调度历史/审计日志、`scheduler_enabled` 的配置导出/导入。
