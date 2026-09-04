# sync-config-preview Specification

## Purpose
在用户修改同步项的危险配置字段前，提供文件影响预览，防止用户无意识地制造孤儿文件或覆盖已有文件。

## Requirements

### Requirement: Config change preview

系统 SHALL 在用户修改同步项的危险配置字段（branch、local_path_override、mirror、exclude_patterns、release_filter）前，提供配置变更预览能力，展示该变更对磁盘文件的影响。

#### Scenario: Branch change preview

- **WHEN** 用户请求修改同步项的 branch 字段
- **THEN** 系统返回预览结果，包含：旧路径下的文件将成为孤儿文件、新路径下已有文件将被覆盖、受影响文件数和总大小

#### Scenario: Local path override change preview

- **WHEN** 用户请求修改同步项的 local_path_override 字段
- **THEN** 系统返回预览结果，包含：旧路径文件将成为孤儿、新路径覆盖情况

#### Scenario: Mirror toggle preview

- **WHEN** 用户请求切换同步项的 mirror 模式
- **THEN** 系统返回预览结果，说明模式切换后的文件结构差异

#### Scenario: Exclude patterns narrowing preview

- **WHEN** 用户请求收窄 exclude_patterns（移除某些排除规则）
- **THEN** 系统返回预览结果，说明之前排除的文件现在将被同步覆盖

#### Scenario: Safe field change no preview

- **WHEN** 用户仅修改非危险字段（如 sync_frequency、proxy）
- **THEN** 系统不触发预览，直接允许提交

#### Scenario: Preview does not execute sync

- **WHEN** 用户请求配置变更预览
- **THEN** 系统仅计算和展示影响，不执行任何实际同步操作

### Requirement: Preview result structure

预览结果 SHALL 包含以下信息：受影响文件的旧路径到新路径映射、将成为孤儿的文件列表及总大小、将被覆盖的文件数、变更类型标签。

#### Scenario: Preview result contains orphan info

- **WHEN** 配置变更导致旧路径文件成为孤儿
- **THEN** 预览结果包含孤儿文件列表和总大小

#### Scenario: Preview result contains overwrite info

- **WHEN** 配置变更导致新路径下已有文件将被覆盖
- **THEN** 预览结果包含将被覆盖的文件数

#### Scenario: Preview result no impact

- **WHEN** 配置变更不影响任何磁盘文件（如目标路径不存在）
- **THEN** 预览结果明确标注"无文件影响"
