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
