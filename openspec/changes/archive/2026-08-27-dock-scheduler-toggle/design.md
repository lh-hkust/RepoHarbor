## Context

RepoHarbor 当前的调度器（`scheduler_loop.rs`）每 60 秒执行一次 `scheduler_tick`，通过 `list_with_frequency()` 获取所有设置了同步频率的同步项，再逐个检查 `should_sync_now()` 和 `current_state`。调度器仅有全局开关（`scheduler_enabled`），无法按渡口粒度控制。

当前架构：
- Dock 模型（`models.rs:24-32`）无 `scheduler_enabled` 字段
- `list_with_frequency()`（`sqlite.rs:157-161`）直接查询 sync_items 表，无 JOIN docks
- `update_dock` 处理器（`docks.rs:41-230`）支持 name/naming_strategy/path 的更新，无调度开关
- TaskManager（`task_manager.rs`）有 `cancel()` 方法和 `running` HashMap，但无按 item 查找运行任务的方法

## Goals / Non-Goals

**Goals:**
- 为每个 Dock 新增 `scheduler_enabled` 布尔字段，默认开启
- 调度器自动跳过调度关闭的渡口下的同步项
- 关闭渡口调度时立即取消该渡口下正在运行的同步任务
- 前端渡口行提供 toggle 开关，即时切换

**Non-Goals:**
- 配置导入/导出纳入 `scheduler_enabled` 字段（不在本次范围）
- 批量渡口调度操作（如"全部暂停"）
- 调度开关的历史记录或审计日志
- 调度开关的权限控制（多用户场景）

## Decisions

### 决策 1：SQL LEFT JOIN 过滤（方案 A）

**选择**：修改 `list_with_frequency()` SQL，用 LEFT JOIN 关联 docks 表

**理由**：过滤在数据层完成，调度器逻辑无需修改，性能最优（单次查询）

**备选方案**：
- 方案 B（内存过滤）：在 `scheduler_tick` 中查询所有同步项后内存过滤——增加内存开销和代码复杂度
- 方案 C（AppState 缓存）：在 AppState 缓存调度开关状态——引入缓存一致性问题

**关键 SQL**：
```sql
SELECT si.* FROM sync_items si
LEFT JOIN docks d ON si.dock_id = d.id
WHERE si.sync_frequency IS NOT NULL
  AND si.sync_frequency != ''
  AND (d.scheduler_enabled = 1 OR d.id IS NULL)
ORDER BY si.created_at DESC
```

使用 LEFT JOIN 而非 INNER JOIN，以保留 `dock_id IS NULL` 的遗留数据（未分配渡口的同步项）。

### 决策 2：关闭渡口调度时立即取消运行中任务

**选择**：在 `update_dock` 处理器中，当 `scheduler_enabled` 从 true 变为 false 时，查询该渡口下所有同步项，对每个运行中的任务调用 `task_manager.cancel()`

**理由**：用户期望"关闭即停止"，而非等待任务自然完成

**实现要点**：
- 新增 `TaskManager::get_running_task_id_for_item(item_id: &str) -> Option<String>` trait 方法
- 在 `update_dock` 的 `!dangerous_changed` 分支中执行取消逻辑
- 使用 `SyncItemRepository::list(db, ItemFilter { dock_id: Some(id.clone()), .. })` 查询渡口下同步项

### 决策 3：使用现有 PATCH /api/docks/:id 端点

**选择**：复用现有 `PATCH /api/docks/:id` 端点，在 DockPatch 中新增 `scheduler_enabled: Option<bool>` 字段

**理由**：无需新增端点，前端只需在 toggle 切换时发送 PATCH 请求

### 决策 4：数据库迁移策略

**选择**：新增迁移脚本 007，使用 `ensure_column_exists()` 检查并添加列

**DDL**：`ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER DEFAULT 1`

默认值为 1（true），保证现有渡口默认开启调度。

## Risks / Trade-offs

- **TOCTOU 竞态**：检查 `scheduler_enabled` 与实际提交任务之间存在时间窗口 → 调度器在提交前再次检查 `should_sync_now()`，且 `submit` 会检查 `current_state`，竞态窗口极小且影响有限（最多多执行一次同步）
- **LEFT JOIN 性能**：每次调度 tick 需 JOIN 查询 → docks 表通常很小（几十条记录），性能影响可忽略
- **任务取消副作用**：强制取消正在运行的 git 同步可能留下临时文件 → TaskManager 的 `cancel()` 已处理清理逻辑（cancel token + join）
