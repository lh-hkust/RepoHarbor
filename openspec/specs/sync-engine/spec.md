# sync-engine Specification

## Purpose
TBD - created by archiving change core-sync-engine. Update Purpose after archive.

## Requirements

### Requirement: Auto-sync repository

系统 SHALL 在用户触发同步操作时自动执行仓库同步，无需用户逐次确认文件变更。同步完成后系统 SHALL 更新 sync_items 表的 last_status、last_synced_at、last_commit，并 SHALL 遍历同步项目标路径计算存储大小并更新 `storage_size` 字段。

#### Scenario: Normal auto-sync

- **WHEN** 用户对一个 repo 类型的同步项触发同步
- **AND** 源仓库可正常访问
- **AND** 变更中不存在异常情况（大规模删除、许可证变更）
- **THEN** 系统自动执行 shallow clone、文件对比、写入目标目录
- **AND** 同步完成后更新 sync_items 表的 last_status、last_synced_at、last_commit
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Subdirectory auto-sync

- **WHEN** 用户对一个 directory 类型的同步项触发同步（sourcePath 不为空）
- **THEN** 系统执行 `git clone --depth 1 --filter=blob:none --sparse --branch <branch>` 后执行 `git sparse-checkout set --no-cone <source_path>`
- **AND** 仅同步指定子目录的文件到目标位置
- **AND** 同步完成后遍历目标路径计算总大小并更新 storage_size 字段

#### Scenario: Storage size update after failed sync

- **WHEN** 同步任务以失败状态结束
- **AND** 目标路径中已有部分文件写入
- **THEN** 系统 SHALL 仍然遍历目标路径并更新 storage_size 字段
- **AND** storage_size 反映当前目标路径的实际占用大小

### Requirement: Mirror mode deletion

系统 SHALL 在镜像模式（mirror=true）下自动删除目标目录中不存在于源仓库的文件。

#### Scenario: Mirror mode removes absent files

- **WHEN** 同步项 mirror 设置为 true
- **AND** 源仓库中某文件已被删除
- **AND** 该文件存在于目标目录
- **AND** 不在排除列表中
- **THEN** 系统在 apply_sync 阶段删除目标目录中的该文件
- **AND** 清理空目录

### Requirement: Exception detection - mass deletion

系统 SHALL 在检测到变更中删除文件数量超过总文件数 50% 时暂停同步并请求用户确认。

#### Scenario: Mass deletion pauses sync

- **WHEN** compare_trees 结果中 delete 类型的变更数量 > 总文件数的 50%
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态，包含删除文件列表和比例
- **AND** 等待用户确认后才继续执行

#### Scenario: User confirms mass deletion

- **WHEN** 系统因大规模删除暂停同步
- **AND** 用户确认继续
- **THEN** 系统执行 apply_sync 完成同步

#### Scenario: User cancels mass deletion sync

- **WHEN** 系统因大规模删除暂停同步
- **AND** 用户取消同步
- **THEN** 系统不执行任何文件变更
- **AND** 记录同步状态为 cancelled

### Requirement: Exception detection - source unavailable

系统 SHALL 在源仓库不可访问时暂停同步并返回分类错误。当错误原因为 GitHub API 限流时，系统 SHALL 在错误信息中包含配额恢复时间。

#### Scenario: Repository not found
- **WHEN** git clone 返回 HTTP 404 或 "Repository not found"
- **THEN** 系统返回错误，category 为 not_found
- **AND** 不执行任何文件变更

#### Scenario: Authentication failed
- **WHEN** git clone 返回 HTTP 401/403 或 "Authentication failed"
- **THEN** 系统返回错误，category 为 auth
- **AND** 不执行任何文件变更

#### Scenario: Network failure
- **WHEN** git clone 返回连接超时、DNS 失败或 "Could not resolve host"
- **THEN** 系统返回错误，category 为 network
- **AND** 不执行任何文件变更

#### Scenario: API rate limit with recovery time
- **WHEN** GitHub API 返回 403（配额耗尽）或 429
- **AND** 退避重试次数已耗尽
- **THEN** 系统返回错误，category 为 api_rate_limit
- **AND** 错误信息包含 `reset_at` 时间戳和恢复倒计时
- **AND** 不执行任何文件变更

### Requirement: License type identification

系统 SHALL 通过解析许可证文件头部内容识别许可证类型，支持识别 MIT、Apache 2.0、GPL v2、GPL v3、LGPL、AGPL、BSD 2-Clause、BSD 3-Clause、MPL、Unlicense、Proprietary 和 Unknown 类型。

#### Scenario: Identify MIT license

- **WHEN** 许可证文件内容包含 "MIT License" 或 "Permission is hereby granted, free of charge"
- **THEN** 系统识别为 LicenseType::Mit

#### Scenario: Identify Apache 2.0 license

- **WHEN** 许可证文件内容包含 "Apache License" 且包含 "Version 2.0"
- **THEN** 系统识别为 LicenseType::Apache2

#### Scenario: Identify GPL license

- **WHEN** 许可证文件内容包含 "GNU General Public License"
- **AND** 包含 "version 3" 或 "v3"
- **THEN** 系统识别为 LicenseType::GplV3

#### Scenario: Identify proprietary license

- **WHEN** 许可证文件内容包含 "All rights reserved" 或 "proprietary" 或 "confidential"
- **THEN** 系统识别为 LicenseType::Proprietary

#### Scenario: Unknown license type

- **WHEN** 许可证文件内容不匹配任何已知模式
- **THEN** 系统识别为 LicenseType::Unknown

### Requirement: Exception detection - license change

系统 SHALL 在检测到许可证文件变更时，通过对比旧许可证类型和新许可证类型判断变更严重程度，并在类型变更时暂停同步并请求用户确认。

#### Scenario: License type changed (critical)

- **WHEN** 许可证文件（LICENSE、LICENSE.md、LICENSE.txt、COPYING、COPYING.md、NOTICE、UNLICENSE）出现在变更列表中
- **AND** 识别出的旧许可证类型与新许可证类型不同（如 MIT → GPL）
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态（severity: critical），标注旧类型和新类型
- **AND** 等待用户确认后才继续执行

#### Scenario: License type same, content modified (warning)

- **WHEN** 许可证文件出现在变更列表中
- **AND** 识别出的旧许可证类型与新许可证类型相同
- **AND** 文件内容有修改
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态（severity: warning），标注类型未变但内容有修改

#### Scenario: License file deleted (critical)

- **WHEN** 许可证文件出现在变更列表中且变更类型为 delete
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态（severity: critical），标注许可证文件被删除

#### Scenario: License file added (warning)

- **WHEN** 许可证文件出现在变更列表中且变更类型为 add
- **AND** 目标目录中之前没有许可证文件
- **THEN** 系统暂停同步执行
- **AND** 返回异常状态（severity: warning），标注新增许可证文件

### Requirement: File comparison strategy

系统 SHALL 使用两步文件对比策略：先比较文件大小，大小相同则逐字节比较。

#### Scenario: Different file size

- **WHEN** 源文件和目标文件大小不同
- **THEN** 系统判定文件已修改，不执行逐字节比较

#### Scenario: Same size, different content

- **WHEN** 源文件和目标文件大小相同
- **AND** 逐字节比较发现内容不同
- **THEN** 系统判定文件已修改

#### Scenario: Same size, same content

- **WHEN** 源文件和目标文件大小相同
- **AND** 逐字节比较确认内容相同
- **THEN** 系统判定文件未变更，跳过写入

### Requirement: Hardcoded file exclusions

系统 SHALL 在文件遍历过程中始终排除 .git、node_modules 和 .DS_Store 目录/文件。

#### Scenario: Excluded directories not synced

- **WHEN** 源目录中包含 .git 或 node_modules 目录
- **THEN** 这些目录及其内容不出现在变更列表中
- **AND** 不被同步到目标目录

### Requirement: Proxy priority

系统 SHALL 按以下优先级使用代理：单项代理 > 全局默认代理 > .gitconfig 代理 > 无代理。

#### Scenario: Per-item proxy overrides global

- **WHEN** 同步项设置了 proxy
- **AND** 全局 settings 中也设置了 default_proxy
- **THEN** 系统使用同步项的 proxy 执行 git 操作

### Requirement: Rule engine driven platform matching

系统 SHALL 使用规则引擎（扩展名映射表 + OS 关键词表 + 架构别名表）驱动 `matches_platform` 函数，替换原有硬编码关键词匹配逻辑。规则引擎是旧逻辑的超集，确保向后兼容。

#### Scenario: Rule engine matches Windows asset

- **WHEN** Release 制品文件名为 `rust-analyzer-x86_64-pc-windows-msi.exe`
- **AND** ReleaseFilter 的 platforms 包含 `"win"`
- **THEN** 规则引擎识别 OS 为 Windows
- **AND** `matches_platform` 返回 true

#### Scenario: Rule engine matches Linux asset

- **WHEN** Release 制品文件名为 `node-v20.0.0-linux-arm64.tar.gz`
- **AND** ReleaseFilter 的 platforms 包含 `"linux"`
- **THEN** 规则引擎识别 OS 为 Linux
- **AND** `matches_platform` 返回 true

#### Scenario: Rule engine returns unknown for unclassifiable asset

- **WHEN** Release 制品文件名为 `Source code.zip`
- **AND** ReleaseFilter 的 platforms 非空
- **THEN** 规则引擎无法识别 OS
- **AND** `matches_platform` 返回 false

#### Scenario: OS identified but arch unknown still matches

- **WHEN** Release 制品文件名为 `myapp-1.0.dmg`
- **AND** ReleaseFilter 的 platforms 包含 `"macos"`
- **THEN** 规则引擎识别 OS 为 macOS，架构为 unknown
- **AND** `matches_platform` 返回 true（仅按 OS 匹配，不要求架构同时命中）

#### Scenario: Empty platforms passes all assets

- **WHEN** ReleaseFilter 的 platforms 为空
- **THEN** `matches_platform` 对所有制品返回 true（保持原有行为）

### Requirement: API rate limit backoff and retry

系统 SHALL 在 GitHub API 触发限流时自动退避重试，退避期间释放并发资源。

#### Scenario: Auto-backoff on rate limit hit
- **WHEN** release 同步过程中 `fetch_releases()` 收到 403（配额耗尽）或 429
- **THEN** 系统释放当前任务持有的 Semaphore permit
- **AND** 等待至 `x-ratelimit-reset` 时间点后重试
- **AND** 重试时重新获取 Semaphore permit

#### Scenario: Other tasks proceed during backoff
- **WHEN** 任务 A 进入限流退避并释放 permit
- **AND** 任务 B 正在等待 Semaphore permit
- **THEN** 任务 B 获取到 permit 并开始执行

#### Scenario: Backoff retry exhausted
- **WHEN** 退避重试已执行 3 次仍收到限流响应
- **THEN** 系统返回 `SyncError::ApiRateLimit` 错误
- **AND** 错误信息包含配额恢复时间

### Requirement: 同步前磁盘空间检查

系统 SHALL 在同步引擎的 clone 阶段（写入 cache 目录前）和 apply 阶段（写入目标目录前）分别检查对应磁盘的剩余空间。空间不足时 SHALL 中止同步并返回 `disk_space` 类别错误，错误信息包含所需空间和剩余空间。

#### Scenario: clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，准备将源仓库克隆到 cache 目录
- **THEN** 系统检查 cache 目录所在磁盘的剩余空间
- **AND** 剩余空间不足时中止同步并返回 `disk_space` 错误

#### Scenario: apply 阶段磁盘空间检查

- **WHEN** 同步引擎进入 apply 阶段，准备将文件写入目标目录
- **THEN** 系统检查目标目录所在磁盘的剩余空间
- **AND** 剩余空间不足时中止同步并返回 `disk_space` 错误

#### Scenario: 磁盘空间充足正常同步

- **WHEN** 同步引擎在 clone 和 apply 阶段检查磁盘空间
- **AND** 剩余空间充足
- **THEN** 系统正常执行同步流程，不产生额外错误

#### Scenario: 非 GitHub 仓库跳过 clone 阶段磁盘空间检查

- **WHEN** 同步引擎进入 clone 阶段，且仓库平台不是 GitHub
- **THEN** 系统跳过 clone 阶段磁盘空间检查
- **AND** 仅在 apply 阶段执行磁盘空间检查
