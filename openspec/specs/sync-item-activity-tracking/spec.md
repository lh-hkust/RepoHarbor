# sync-item-activity-tracking Specification

## Purpose
追踪和展示同步项的活跃度信息，让用户直观感知仓库的更新频率和活跃程度，为后续智能调度提供数据基础。

## Requirements

### Requirement: Source 同步项最近提交日期记录

系统 SHALL 在 Source 类型同步项完成同步后，将该分支的最近提交日期记录到同步项的 `last_commit_date` 字段。

#### Scenario: Source 同步完成后记录最近提交日期

- **WHEN** Source 类型同步项完成同步
- **THEN** 系统从同步结果中提取该分支的最新提交日期
- **AND** 将该日期写入 sync_items 表的 `last_commit_date` 字段

#### Scenario: 首次同步记录提交日期

- **WHEN** Source 类型同步项首次完成同步
- **THEN** 系统记录该分支的最新提交日期
- **AND** 前端展示该日期对应的相对时间

### Requirement: Release 同步项最新发布日期记录

系统 SHALL 在 Release 类型同步项完成同步后，将最新 Release 的发布日期记录到同步项的 `latest_release_date` 字段。

#### Scenario: Release 同步完成后记录最新发布日期

- **WHEN** Release 类型同步项完成同步
- **THEN** 系统从同步结果中提取最新 Release 的发布日期
- **AND** 将该日期写入 sync_items 表的 `latest_release_date` 字段

#### Scenario: 无 Release 时日期为空

- **WHEN** Release 类型同步项完成同步但该仓库无任何 Release
- **THEN** 系统将 `latest_release_date` 设为 null
- **AND** 前端不展示活跃度时间

### Requirement: 相对时间展示

系统 SHALL 在前端以相对时间格式展示同步项的最近更新时间，格式为：xx分钟前、xx小时前、xx天前、xx周前（小于4周）。超过4周 SHALL 展示绝对日期。

#### Scenario: 分钟级相对时间

- **WHEN** 同步项的 `last_commit_date` 或 `latest_release_date` 距当前时间不足 1 小时
- **THEN** 前端展示"xx分钟前"

#### Scenario: 小时级相对时间

- **WHEN** 同步项的更新时间距当前时间不足 1 天
- **THEN** 前端展示"xx小时前"

#### Scenario: 天级相对时间

- **WHEN** 同步项的更新时间距当前时间不足 7 天
- **THEN** 前端展示"xx天前"

#### Scenario: 周级相对时间

- **WHEN** 同步项的更新时间距当前时间不足 4 周
- **THEN** 前端展示"xx周前"

#### Scenario: 超过4周展示绝对日期

- **WHEN** 同步项的更新时间距当前时间超过 4 周
- **THEN** 前端展示绝对日期（YYYY-MM-DD 格式）

#### Scenario: 相对时间国际化

- **WHEN** 系统语言设置为中文
- **THEN** 相对时间展示为"xx分钟前/xx小时前/xx天前/xx周前"
- **AND** 当系统语言设置为英文时展示为"xx minutes ago / xx hours ago / xx days ago / xx weeks ago"

### Requirement: 活跃度时间数据同步响应

系统 SHALL 在同步项列表 API 响应中包含 `last_commit_date` 和 `latest_release_date` 字段，供前端展示。

#### Scenario: 列表 API 返回活跃度字段

- **WHEN** 客户端请求 GET /api/items?repo_id=<id>
- **THEN** 响应中每个同步项 SHALL 包含 `last_commit_date`（Source 类型）或 `latest_release_date`（Release 类型）
- **AND** 未同步过的同步项对应字段为 null
