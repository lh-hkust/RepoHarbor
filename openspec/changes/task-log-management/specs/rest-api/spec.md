## ADDED Requirements

### Requirement: 日志清理 API 端点

系统 SHALL 提供 `POST /api/logs/cleanup` API 端点，支持可选筛选参数：`dock_id`（渡口 ID）、`start_date`（开始日期）、`end_date`（结束日期）、`status`（状态，支持单个值或数组）、`source`（来源）、`dry_run`（预览模式）。不传任何筛选参数时系统 SHALL 执行默认的天数+数量策略清理。

#### Scenario: 无筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 无 body
- **THEN** 系统使用 `log_retention_days` 和 `log_retention_count` 设置执行清理
- **AND** 返回 `{ deleted: N }`

#### Scenario: 带筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dock_id: "dock-001", status: "failed" }`
- **THEN** 系统仅清理符合条件的日志记录
- **AND** 返回 `{ deleted: N }`

#### Scenario: 预览模式
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dry_run: true, status: "failed" }`
- **THEN** 系统返回 `{ would_delete: N }` 但不删除任何记录
