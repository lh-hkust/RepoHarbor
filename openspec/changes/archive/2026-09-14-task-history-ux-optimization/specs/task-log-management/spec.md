## ADDED Requirements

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
