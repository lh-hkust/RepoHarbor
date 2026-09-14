# task-log-management Specification

## Purpose
TBD - created by archiving change task-log-management. Update Purpose after archive.

## Requirements

### Requirement: 按渡口筛选清理日志

系统 SHALL 支持按渡口 ID（`dock_id`）筛选清理日志。用户指定渡口 ID 时系统 SHALL 仅清理该渡口关联的日志记录，不影响其他渡口的日志。

#### Scenario: 按渡口清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ dock_id: "dock-001" }`
- **THEN** 系统仅删除 `dock_id` 为 `dock-001` 的日志记录
- **AND** 返回删除的记录数量

#### Scenario: 不指定渡口清理全部
- **WHEN** 用户调用 `POST /api/logs/cleanup` 且未指定 `dock_id`
- **THEN** 系统清理所有渡口的日志（受其他筛选条件约束）

### Requirement: 按时间范围筛选清理日志

系统 SHALL 支持按时间范围（`start_date` 和 `end_date`）筛选清理日志。时间范围基于 `started_at` 字段。

#### Scenario: 按时间范围清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ start_date: "2026-01-01", end_date: "2026-06-30" }`
- **THEN** 系统删除 `started_at` 在该范围内的日志记录

#### Scenario: 仅指定开始时间
- **WHEN** 用户仅指定 `start_date` 未指定 `end_date`
- **THEN** 系统删除 `started_at` >= `start_date` 的日志记录

### Requirement: 按状态筛选清理日志

系统 SHALL 支持按任务状态（`status`）筛选清理日志。`status` 参数统一使用数组格式，不支持单值字符串。支持的状态值包括 `success`、`failed`、`cancelled`、`interrupted`。

#### Scenario: 按状态清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ status: ["failed"] }`
- **THEN** 系统仅删除状态为 `failed` 的日志记录

#### Scenario: 多状态清理
- **WHEN** 用户指定 `{ status: ["failed", "interrupted"] }`
- **THEN** 系统删除状态为 `failed` 或 `interrupted` 的日志记录

### Requirement: 按来源筛选清理日志

系统 SHALL 支持按任务来源（`source`）筛选清理日志。支持的来源值包括 `manual` 和 `scheduler`。

#### Scenario: 按来源清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ source: "scheduler" }`
- **THEN** 系统仅删除来源为 `scheduler` 的日志记录

### Requirement: 自动滚动清理

系统 SHALL 在 scheduler tick 中执行自动日志清理。自动清理使用设置中的 `log_retention_days` 和 `log_retention_count` 策略，不应用筛选条件。自动清理频率由 `log_auto_cleanup_interval` 设置项控制（单位：秒，默认 300）。

#### Scenario: 自动清理触发
- **WHEN** scheduler tick 累计时间达到 `log_auto_cleanup_interval`（默认 300 秒）
- **THEN** 系统执行天数+数量策略清理
- **AND** 通过 tracing 记录清理的日志数量

#### Scenario: 自动清理频率可配置
- **WHEN** 用户修改 `log_auto_cleanup_interval` 为 60 秒
- **THEN** 自动清理每 60 秒执行一次

#### Scenario: 自动清理不影响手动筛选清理
- **WHEN** 用户手动调用 `POST /api/logs/cleanup` 带筛选参数
- **THEN** 手动清理独立于自动清理执行，互不影响

### Requirement: 清理预览模式

系统 SHALL 支持清理预览模式。用户调用清理 API 时指定 `{ dry_run: true }` 时系统 SHALL 返回将删除的日志数量但不实际删除。

#### Scenario: 预览清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ dry_run: true, status: "failed" }`
- **THEN** 系统返回 `{ would_delete: N }` 但不删除任何记录

### Requirement: 运行时配置快照分层清理

系统 SHALL 对任务运行时配置快照实施独立的清理策略，其保留周期 SHALL 短于任务记录本身的保留周期。运行时配置快照的清理 SHALL 在 scheduler tick 中自动执行，在任务记录清理之前运行，清理频率和保留周期 SHALL 可配置。当运行时配置快照保留天数大于等于任务记录保留天数时，系统 SHALL 跳过配置快照的独立清理（因任务记录清理已覆盖）。

#### Scenario: 配置快照短于任务记录保留
- **WHEN** 自动清理触发时且 `runtime_config_retention_days` < `log_retention_days`
- **THEN** 运行时配置快照 SHALL 按独立的保留天数清理（默认 14 天），将过期快照列置空（NULL）
- **AND** 任务记录本身 SHALL 继续按现有保留天数清理（默认 30 天）

#### Scenario: 配置快照清理频率可配置
- **WHEN** 用户修改运行时配置快照清理保留天数设置
- **THEN** 下次自动清理 SHALL 使用新的保留天数

#### Scenario: 配置快照清理不影响任务记录
- **WHEN** 运行时配置快照被清理后（列置空）
- **THEN** 对应任务记录 SHALL 保留（在任务记录自身的保留周期内）
- **AND** 任务记录中的运行时配置快照字段 SHALL 为 NULL

#### Scenario: 配置快照清理先于任务记录清理
- **WHEN** scheduler tick 同时触发配置快照清理和任务记录清理
- **THEN** 配置快照清理 SHALL 先执行
- **AND** 任务记录清理 SHALL 后执行
- **AND** 即将被任务记录清理删除的行不会被无意义地置空

#### Scenario: 保留天数大于等于任务记录时跳过
- **WHEN** `runtime_config_retention_days` >= `log_retention_days`
- **THEN** 系统 SHALL 跳过配置快照的独立清理
- **AND** 任务记录清理已覆盖配置快照的清理需求

#### Scenario: 手动清理不影响配置快照分层策略
- **WHEN** 用户手动调用 `POST /api/logs/cleanup` 带筛选参数
- **THEN** 手动清理 SHALL 删除完整任务记录（包括配置快照）
- **AND** 自动分层清理 SHALL 独立于手动清理执行

#### Scenario: 配置快照已清理后的幂等性
- **WHEN** 配置快照已被置空后再次触发清理
- **THEN** 系统 SHALL 正常执行不报错
- **AND** 已为 NULL 的快照列保持不变
