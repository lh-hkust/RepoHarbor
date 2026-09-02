## Why

RepoHarbor 的日志清理功能目前仅支持按天数和数量手动清理，用户无法按渡口、时间范围、状态或类型筛选清理。清理操作需要用户手动点击按钮触发，无自动定时清理机制。随着使用时间增长，日志数据不断积累，需要更灵活的清理策略和自动化机制。

## What Changes

- 新增按渡口（dock_id）筛选清理日志
- 新增按时间范围筛选清理日志
- 新增按状态（success/failed/cancelled/interrupted）筛选清理日志
- 新增按来源（manual/scheduler）筛选清理日志
- 新增自动定时清理：在 scheduler tick 中执行清理，频率可配置
- 修改前端 UI：新增筛选条件选择器
- 新增 `POST /api/logs/cleanup` 支持筛选参数

## Capabilities

### New Capabilities
- `task-log-management`: 任务日志管理，包括按渡口/时间/状态/类型筛选清理、自动滚动定时清理

### Modified Capabilities
- `async-task-management`: 在 scheduler tick 中新增自动日志清理调用
- `rest-api`: 日志清理 API 支持筛选参数

## Impact

- **代码**：`crates/core/src/db/sqlite.rs`（`cleanup_old_tasks` 增加筛选参数）、`crates/server/src/scheduler_loop.rs`（新增自动清理调用）、`crates/server/src/routes/tasks.rs`（API 适配筛选参数）、`frontend/src/components/SettingsView.tsx`（清理 UI 增强）
- **API**：`POST /api/logs/cleanup` 支持 `{ dock_id, start_date, end_date, status, source }` 筛选参数
- **依赖**：无新增依赖
