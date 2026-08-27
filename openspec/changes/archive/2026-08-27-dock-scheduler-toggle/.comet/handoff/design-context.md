# Comet Design Handoff

- Change: dock-scheduler-toggle
- Phase: design
- Mode: compact
- Context hash: e82dd38297f05342d8bf7392d550d98bc533f6d97d2a22a18e78f64a18e1535a

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/dock-scheduler-toggle/proposal.md

- Source: openspec/changes/dock-scheduler-toggle/proposal.md
- Lines: 1-34
- SHA256: b769f892eaab4e966ecc1e7bc163759eb92e182533d3a93dd338716e401e773f

```md
## Why

当前调度器只有全局开关，无法单独暂停某个渡口的定时同步。用户在调试渡口配置、处理磁盘空间问题或临时排查故障时，需要逐个暂停该渡口下的同步项，操作繁琐且容易遗漏。为每个渡口添加独立的调度开关，可以让用户一键暂停/恢复某渡口的所有定时同步，提升运维灵活性。

## What Changes

- Dock 模型新增 `scheduler_enabled: bool` 字段，默认 `true`
- 数据库迁移：`docks` 表新增 `scheduler_enabled INTEGER DEFAULT 1` 列
- 调度器 `list_with_frequency()` SQL 改为 LEFT JOIN `docks` 表，过滤 `scheduler_enabled = 1`，同时保留 `dock_id IS NULL` 的遗留数据
- 关闭渡口调度时，立即取消该渡口下所有正在运行的同步任务
- `PATCH /api/docks/:id` 端点支持 `scheduler_enabled` 字段更新
- `GET /api/scheduler/status` 端点返回各渡口的调度开关状态
- 前端渡口行新增 toggle 开关组件，支持即时切换

## Capabilities

### New Capabilities

（无新增能力——本变更是对现有调度器能力的扩展）

### Modified Capabilities

- `scheduler`: 新增渡口级调度过滤需求——调度器在全局开关开启时，还需检查每个同步项所属渡口的 `scheduler_enabled` 字段，关闭的渡口下的同步项不被调度
- `rest-api`: `PATCH /api/docks/:id` 的 DockPatch 新增 `scheduler_enabled` 可选字段；`GET /api/scheduler/status` 返回各渡口调度开关状态
- `web-ui`: 渡口管理行新增调度开关 toggle 组件，切换时即时调用 API 并反馈状态

## Impact

- **数据库**：新增迁移脚本 007，`docks` 表增加 `scheduler_enabled` 列
- **后端核心** (`crates/core`)：Dock/DockPatch 模型、SQLite 层（`list_with_frequency`、`row_to_dock`、`DockRepository::create/update`）
- **任务管理** (`crates/core/src/task_manager.rs`)：新增 `get_running_task_id_for_item()` trait 方法
- **调度器** (`crates/server/src/scheduler_loop.rs`)：无需修改（过滤在 SQL 层完成）
- **API 路由** (`crates/server/src/routes/docks.rs`, `scheduler.rs`)：`update_dock` 处理器增加任务取消逻辑，`get_status` 增加渡口状态
- **前端** (`frontend/src/domain.ts`, `components/SettingsView.tsx`, `api.ts`, `i18n.ts`)：Dock 接口、toggle 组件、API 调用、国际化

```

## openspec/changes/dock-scheduler-toggle/design.md

- Source: openspec/changes/dock-scheduler-toggle/design.md
- Lines: 1-78
- SHA256: c084b7d2065597134be06f60f0cc32a9cfa8db41158b954b4537bbbef122daac

```md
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

```

## openspec/changes/dock-scheduler-toggle/tasks.md

- Source: openspec/changes/dock-scheduler-toggle/tasks.md
- Lines: 1-60
- SHA256: a5de1001c93c6f1d55cc3e2c9fc359425945aa2562cf3ed42c21d4af6f18ec08

```md
## 1. 数据库迁移

- [ ] 1.1 创建迁移脚本 `crates/core/migrations/007_add_dock_scheduler_enabled.sql`，DDL: `ALTER TABLE docks ADD COLUMN scheduler_enabled INTEGER DEFAULT 1`
- [ ] 1.2 在 `crates/core/src/migrate.rs` 的 `DATA_MIGRATIONS` 数组中注册 007 迁移，使用 `ensure_column_exists()` 检查
- [ ] 1.3 验证迁移在全新数据库和现有数据库上均能正确执行

## 2. 后端模型层

- [ ] 2.1 在 `crates/core/src/models.rs` 的 `Dock` 结构体中添加 `pub scheduler_enabled: bool` 字段
- [ ] 2.2 在 `crates/core/src/models.rs` 的 `DockPatch` 结构体中添加 `pub scheduler_enabled: Option<bool>` 字段
- [ ] 2.3 更新 `crates/core/src/models.rs` 中 `Dock` 的 `Default` 实现，设置 `scheduler_enabled: true`

## 3. SQLite 数据层

- [ ] 3.1 修改 `crates/core/src/db/sqlite.rs` 的 `list_with_frequency()` SQL，改为 LEFT JOIN docks 表，过滤 `scheduler_enabled = 1 OR d.id IS NULL`
- [ ] 3.2 更新 `row_to_dock()` 映射器，从行数据中读取 `scheduler_enabled` 字段
- [ ] 3.3 更新 `DockRepository::create()` 的 INSERT 语句，添加 `scheduler_enabled` 列
- [ ] 3.4 更新 `DockRepository::update()` 的 UPDATE 语句，添加 `scheduler_enabled` 字段的 unwrap_or 更新逻辑

## 4. 任务管理层

- [ ] 4.1 在 `crates/core/src/task_manager.rs` 的 `TaskManager` trait 中新增 `get_running_task_id_for_item(&self, item_id: &str) -> Option<String>` 方法
- [ ] 4.2 实现 `get_running_task_id_for_item()`：遍历 `running` HashMap，查找匹配 `item_id` 的运行任务，返回其 `task_id`

## 5. API 路由层

- [ ] 5.1 在 `crates/server/src/routes/docks.rs` 的 `update_dock` 处理器中，为 DockPatch 构造添加 `scheduler_enabled: None`
- [ ] 5.2 在 `update_dock` 的 `!dangerous_changed` 分支中，当 `scheduler_enabled` 从 true 变为 false 时，查询该渡口下所有同步项并取消运行中任务
- [ ] 5.3 在 `crates/server/src/routes/scheduler.rs` 的 `SchedulerStatus` 结构体中添加 `docks: Vec<DockSchedulerState>` 字段
- [ ] 5.4 更新 `get_status` 处理器，调用 `DockRepository::list()` 获取各渡口的调度开关状态

## 6. 前端类型与 API

- [ ] 6.1 在 `frontend/src/domain.ts` 的 `Dock` 接口中添加 `scheduler_enabled: boolean` 字段
- [ ] 6.2 在 `frontend/src/domain.ts` 的 `DockPatch` 接口中添加 `scheduler_enabled?: boolean` 字段
- [ ] 6.3 在 `frontend/src/domain.ts` 的 `SchedulerStatus` 接口中添加 `docks: DockSchedulerState[]` 字段及相关类型定义
- [ ] 6.4 确认 `frontend/src/api.ts` 的 `updateDock` 方法已支持传递 `scheduler_enabled` 字段（现有 PATCH 实现）

## 7. 前端 UI 组件

- [ ] 7.1 在 `frontend/src/components/SettingsView.tsx` 的渡口行渲染中添加 toggle 开关组件
- [ ] 7.2 实现 toggle 切换事件：调用 `updateDock({ scheduler_enabled: newValue })`，成功后更新本地状态
- [ ] 7.3 添加加载状态和错误处理（API 失败时回滚 toggle 状态）
- [ ] 7.4 在 `frontend/src/i18n.ts` 中添加调度开关相关的国际化键（en 和 zh-CN）

## 8. 编译验证

- [ ] 8.1 运行 `cargo build` 确保后端编译通过
- [ ] 8.2 运行 `cargo clippy` 确保无 lint 警告
- [ ] 8.3 运行 `npm run build` 确保前端编译通过
- [ ] 8.4 运行 `cargo test` 确保现有测试不受影响

## 9. 集成测试

- [ ] 9.1 测试：创建渡口，默认 `scheduler_enabled` 为 true
- [ ] 9.2 测试：PATCH 切换 `scheduler_enabled` 为 false，验证数据库更新
- [ ] 9.3 测试：调度关闭的渡口下同步项不被调度 tick 提交
- [ ] 9.4 测试：关闭调度时正在运行的同步任务被取消
- [ ] 9.5 测试：`GET /api/scheduler/status` 返回各渡口调度状态
- [ ] 9.6 测试：前端 toggle 切换正确调用 API 并更新 UI

```

## openspec/changes/dock-scheduler-toggle/specs/rest-api/spec.md

- Source: openspec/changes/dock-scheduler-toggle/specs/rest-api/spec.md
- Lines: 1-28
- SHA256: b37cc478c9d903ce2dda4881b72bb5cbfde6c74922fe661d1b6d4f8c5518cd0a

```md
## ADDED Requirements

### Requirement: Dock scheduler toggle endpoint

系统 SHALL 通过 `PATCH /api/docks/:id` 端点支持 `scheduler_enabled` 字段的部分更新，切换渡口级调度开关。

#### Scenario: Toggle dock scheduler off

- **WHEN** 客户端发送 `PATCH /api/docks/:id`，body 包含 `{ "scheduler_enabled": false }`
- **THEN** 系统更新该渡口的 `scheduler_enabled` 为 false
- **AND** 取消该渡口下所有正在运行的同步任务
- **AND** 返回更新后的 Dock 对象（包含新的 `scheduler_enabled` 值）

#### Scenario: Toggle dock scheduler on

- **WHEN** 客户端发送 `PATCH /api/docks/:id`，body 包含 `{ "scheduler_enabled": true }`
- **THEN** 系统更新该渡口的 `scheduler_enabled` 为 true
- **AND** 不立即触发同步，等待下一次调度 tick

### Requirement: Scheduler status includes dock states

系统 SHALL 在 `GET /api/scheduler/status` 响应中包含各渡口的调度开关状态。

#### Scenario: Get scheduler status with dock states

- **WHEN** 客户端发送 `GET /api/scheduler/status`
- **THEN** 系统返回全局调度开关状态
- **AND** 返回各渡口的 `{ dock_id, dock_name, scheduler_enabled }` 列表

```

## openspec/changes/dock-scheduler-toggle/specs/scheduler/spec.md

- Source: openspec/changes/dock-scheduler-toggle/specs/scheduler/spec.md
- Lines: 1-45
- SHA256: b6893c0c85b4d559e4c54353629c9f09bfea68af70c556b61d145f5799ece547

```md
## ADDED Requirements

### Requirement: Dock-level scheduler filtering

调度器 SHALL 在全局 `scheduler_enabled` 开启时，额外检查每个同步项所属渡口的 `scheduler_enabled` 字段。调度关闭的渡口下的同步项 SHALL 不被调度执行。

#### Scenario: Scheduler skips items in disabled dock

- **WHEN** 全局 `scheduler_enabled` 为 true
- **AND** 某渡口的 `scheduler_enabled` 为 false
- **AND** 该渡口下有设置了同步频率的同步项
- **AND** 调度器的 60 秒 tick 触发
- **THEN** 调度器不提交该渡口下任何同步项的任务

#### Scenario: Scheduler includes items in enabled dock

- **WHEN** 全局 `scheduler_enabled` 为 true
- **AND** 某渡口的 `scheduler_enabled` 为 true
- **AND** 该渡口下的同步项的 `should_sync_now()` 返回 true
- **AND** 同步项的 `current_state` 为 `idle`
- **THEN** 调度器通过 `task_manager.submit(item_id, source: Scheduler)` 提交任务

#### Scenario: Scheduler includes items without dock assignment

- **WHEN** 同步项的 `dock_id` 为 NULL（遗留数据）
- **AND** 全局 `scheduler_enabled` 为 true
- **AND** 该同步项的 `should_sync_now()` 返回 true
- **THEN** 调度器正常提交该同步项的任务（不受渡口级开关影响）

### Requirement: Dock scheduler toggle cancels running tasks

当渡口的 `scheduler_enabled` 从 true 变为 false 时，系统 SHALL 立即取消该渡口下所有正在运行的同步任务。

#### Scenario: Toggle off cancels running sync

- **WHEN** 用户将某渡口的 `scheduler_enabled` 从 true 改为 false
- **AND** 该渡口下有同步项正在运行（current_state 为 syncing）
- **THEN** 系统调用 `task_manager.cancel()` 取消该运行中的任务
- **AND** 返回更新后的 Dock 对象

#### Scenario: Toggle on does not start tasks

- **WHEN** 用户将某渡口的 `scheduler_enabled` 从 false 改为 true
- **THEN** 系统不立即触发同步
- **AND** 等待下一次调度 tick 自然触发

```

## openspec/changes/dock-scheduler-toggle/specs/web-ui/spec.md

- Source: openspec/changes/dock-scheduler-toggle/specs/web-ui/spec.md
- Lines: 1-27
- SHA256: c9bb26c3fe9e81a0839a2840ea3ceaa98cb9a55c9b6bd46802d784c252bf354f

```md
## ADDED Requirements

### Requirement: Dock scheduler toggle switch

系统 SHALL 在渡口管理界面的每个渡口行中显示调度开关 toggle 组件，允许用户即时切换该渡口的调度状态。

#### Scenario: Toggle scheduler off from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为开启
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": false }`
- **AND** 成功后 toggle 切换为关闭状态
- **AND** 显示"调度已暂停"提示

#### Scenario: Toggle scheduler on from dock row

- **WHEN** 用户在渡口行中点击调度开关 toggle
- **AND** 当前开关状态为关闭
- **THEN** 前端调用 `PATCH /api/docks/:id` 发送 `{ "scheduler_enabled": true }`
- **AND** 成功后 toggle 切换为开启状态
- **AND** 显示"调度已开启"提示

#### Scenario: Toggle reflects server state on page load

- **WHEN** 用户打开渡口管理页面
- **THEN** 每个渡口行的 toggle 开关状态反映数据库中的 `scheduler_enabled` 值
- **AND** 新创建的渡口默认为开启状态

```
