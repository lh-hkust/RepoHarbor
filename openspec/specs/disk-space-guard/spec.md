# disk-space-guard Specification

## Purpose
在同步引擎执行文件写入前检查目标磁盘剩余空间，空间不足时拒绝同步并返回包含所需空间与剩余空间的友好错误信息。

## Requirements

### Requirement: 同步前磁盘空间检查

系统 SHALL 在同步引擎执行文件写入前检查目标磁盘剩余空间是否足以容纳待写入内容。检查 SHALL 在实际写入时执行（而非仅在请求提交时），以确保检查结果在写入时仍然有效。

#### Scenario: 磁盘空间充足

- **WHEN** 同步引擎准备执行文件写入（clone 和 apply 阶段）
- **AND** 目标磁盘剩余空间大于待写入内容预估大小与安全阈值之和
- **THEN** 系统正常执行同步流程

#### Scenario: 磁盘空间不足

- **WHEN** 同步引擎准备执行文件写入
- **AND** 目标磁盘剩余空间小于待写入内容预估大小与安全阈值之和
- **THEN** 系统拒绝同步并返回 `disk_space` 类别错误
- **AND** 错误信息包含所需空间（字节）和当前剩余空间（字节）

#### Scenario: 安全阈值可配置

- **WHEN** 管理员在设置中配置了磁盘空间安全阈值
- **THEN** 系统在检查时使用该阈值作为额外缓冲量
- **AND** 默认安全阈值为 1GB

### Requirement: 磁盘空间检查覆盖 clone 和 apply 阶段

系统 SHALL 在 clone 阶段（写入 cache 目录）和 apply 阶段（写入 dock root_path 目标目录）前分别检查对应磁盘的剩余空间。

#### Scenario: clone 阶段检查 cache 目录磁盘空间

- **WHEN** 同步引擎进入 clone 阶段，准备将源仓库克隆到 cache 目录
- **THEN** 系统检查 cache 目录所在磁盘的剩余空间

#### Scenario: apply 阶段检查目标目录磁盘空间

- **WHEN** 同步引擎进入 apply 阶段，准备将文件写入 dock root_path 下的目标目录
- **THEN** 系统检查目标目录所在磁盘的剩余空间

#### Scenario: cache 和目标目录在不同磁盘

- **WHEN** cache 目录和 dock root_path 目标目录位于不同磁盘分区
- **THEN** 系统分别检查各自磁盘的剩余空间

#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub（无法通过 API 获取仓库大小）
- **THEN** 系统跳过 clone 阶段的磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查

### Requirement: 磁盘空间不足错误分类

系统 SHALL 在磁盘空间不足时返回 `SyncError::DiskSpace` 错误，错误信息 SHALL 包含 `required_space`（所需空间字节数）和 `available_space`（当前剩余空间字节数）。

#### Scenario: 错误信息包含空间详情

- **WHEN** 磁盘空间不足导致同步被拒绝
- **THEN** 返回的错误信息包含 `required_space` 和 `available_space` 字段
- **AND** 错误类别为 `disk_space`

#### Scenario: 前端展示友好错误

- **WHEN** 前端收到 `disk_space` 类别错误
- **THEN** 展示格式化的错误信息，包含所需空间和剩余空间的人类可读格式（如 GB、MB）
