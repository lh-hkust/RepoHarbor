## ADDED Requirements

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
