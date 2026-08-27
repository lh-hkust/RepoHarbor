## MODIFIED Requirements

### Requirement: Mirror mode deletion

系统 SHALL 在镜像模式（mirror=true）下自动删除目标目录中不存在于源仓库的文件。

#### Scenario: Mirror mode removes absent files

- **WHEN** 同步项 mirror 设置为 true
- **AND** 源仓库中某文件已被删除
- **AND** 该文件存在于目标目录
- **AND** 不在排除列表中
- **THEN** 系统在 apply_sync 阶段删除目标目录中的该文件
- **AND** 清理空目录

## ADDED Requirements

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
