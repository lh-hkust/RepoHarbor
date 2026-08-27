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
