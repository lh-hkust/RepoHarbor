# storage-trend Specification

## Purpose
提供存储趋势数据采集和查询能力，每日定时记录各 dock 存储快照，支持按天/按 dock 的趋势查询，作为存储统计仪表盘趋势折线图的数据源。趋势数据包含增长率、异常标注等衍生指标。

## Requirements

### Requirement: 存储快照定时采集

系统 SHALL 每日定时采集各 dock 的存储快照并持久化到 `storage_snapshots` 表。快照包含：dock_id、采集日期、dock_path_size（文件系统遍历）、sync_items_size（DB 聚合）、source_size、release_size、files_count、sync_items_count。采集过程 SHALL 设置 `snapshot_in_progress` 标志（非阻塞，不修改 `scheduler_enabled`），同步调度器的 `scheduler_tick()` SHALL 同时检查 `scheduler_enabled` 和 `!snapshot_in_progress` 后再处理同步项。采集时间 SHALL 对齐午夜（计算下一个午夜时间戳，`sleep_until` 后以 24 小时间隔循环），防止数周后间隔漂移。

#### Scenario: 每日自动采集

- **WHEN** 到达每日采集时间（午夜 00:00，对齐本地时区）
- **THEN** 系统设置 `snapshot_in_progress = true`（不修改 `scheduler_enabled`）
- **AND** 等待所有正在执行的同步任务完成，最多等待 5 分钟（超时后记录警告并继续采集）
- **AND** 遍历所有 dock 的 root_path 计算文件数和大小（定期检查 `shutdown_flag`）
- **AND** 从 DB 聚合 source_size 和 release_size
- **AND** 将结果在事务中写入 `storage_snapshots` 表（遍历完成 + 聚合后原子写入）
- **AND** 设置 `snapshot_in_progress = false`（无论成功/失败/异常）

#### Scenario: 首次启动采集

- **WHEN** 系统启动且 `storage_snapshots` 表中无任何记录
- **THEN** 延迟 30 秒后立即执行一次采集
- **AND** 然后开始午夜对齐的 24 小时循环
- **AND** 如已有快照记录，等待下一个午夜 tick

#### Scenario: 手动触发采集

- **WHEN** 客户端请求 `POST /api/stats/storage-snapshot`
- **THEN** 系统检查 `snapshot_in_progress`，如为 true 则返回 409 Conflict
- **AND** 如为 false 则立即执行一次采集（同样设置/清除 `snapshot_in_progress`）
- **AND** 返回采集结果

#### Scenario: dock 不存在时跳过

- **WHEN** 某 dock 的 root_path 不存在
- **THEN** 该 dock 的 dock_path_size 和 files_count 为 0
- **AND** 仍然记录该 dock 的 sync_items_size（从 DB 获取）

#### Scenario: 采集原子性

- **WHEN** 采集过程中某 dock 遍历失败
- **THEN** 该 dock 的快照记录 dock_path_size 和 files_count 为 0
- **AND** 不影响其他 dock 的采集
- **AND** 采集完成后 `snapshot_in_progress` 始终恢复为 false（即使采集出错）

#### Scenario: 关机安全

- **WHEN** 服务器在快照采集期间收到关机信号
- **THEN** 文件系统遍历定期检查 `shutdown_flag`，收到后尽快退出
- **AND** DB 写入使用事务，未完成的遍历不会写入部分快照
- **AND** `snapshot_in_progress` 在退出前重置为 false

### Requirement: 存储趋势查询 API

系统 SHALL 提供 `GET /api/stats/storage-trend` 端点，返回按天/按 dock 的存储趋势数据，包含增长率等衍生指标。

#### Scenario: 查询全局趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?days=30`
- **THEN** 系统返回最近 30 天每日的全局汇总趋势，每项包含 `date`、`total_dock_path_size`、`total_sync_items_size`、`total_source_size`、`total_release_size`、`total_files_count`、`total_sync_items_count`、`growth_rate`（与前一日的增长率百分比，首日为 null）

#### Scenario: 查询单 dock 趋势

- **WHEN** 客户端请求 `GET /api/stats/storage-trend?dock_id=<id>&days=30`
- **THEN** 系统返回该 dock 最近 30 天的每日趋势数据，包含增长率

#### Scenario: 趋势异常标注

- **WHEN** 某日增长率绝对值超过 10%（异常增长或异常缩减）
- **THEN** 该日趋势数据包含 `anomaly: true` 标注
- **AND** `anomaly_type` 字段标注 `"growth"` 或 `"shrink"`

#### Scenario: 增长率陈旧检测

- **WHEN** 前一日快照不存在或距当前时间超过 36 小时（陈旧数据）
- **THEN** 该日 `growth_rate` 为 null（不计算多日增量作为日增长率）
- **AND** `anomaly` 为 false，`anomaly_type` 为 null
- **AND** 前一快照 `total_size == 0` 时 `growth_rate` 也为 null（避免除零）
- **AND** 增长率计算 SHALL 在除法前将整数转换为 `f64` 以避免整数除法截断

#### Scenario: 无历史数据时

- **WHEN** `storage_snapshots` 表中无数据
- **THEN** 系统返回空数组

### Requirement: storage_snapshots 表结构

系统 SHALL 创建 `storage_snapshots` 表，包含：id（主键，自增）、dock_id（文本，可空，NULL 表示全局汇总）、snapshot_date（日期）、dock_path_size（BIGINT）、sync_items_size（BIGINT）、source_size（BIGINT，默认 0）、release_size（BIGINT，默认 0）、files_count（BIGINT）、sync_items_count（INTEGER，默认 0）、created_at（时间戳）。

#### Scenario: 表创建

- **WHEN** 系统启动且 `storage_snapshots` 表不存在
- **THEN** 系统自动创建该表

#### Scenario: 唯一约束

- **WHEN** 同一 dock_id + snapshot_date 的记录已存在
- **THEN** 新采集结果覆盖（UPSERT）已有记录

### Requirement: 快照数据保留策略

系统 SHALL 自动清理超过 90 天的 `storage_snapshots` 记录，在每日快照采集完成后执行。

#### Scenario: 自动清理过期快照

- **WHEN** 每日快照采集完成
- **THEN** 删除 `snapshot_date` 早于 90 天前的所有记录
- **AND** 保留最近 90 天的快照数据
