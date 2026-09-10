# path-conflict-detection Specification

## Purpose
检测同 Dock 内不同 Git 平台但 owner/repo 相同的仓库在路径策略下是否产生相同的本地路径，冲突时阻断保存并引导用户选择其它 Dock 或修改路径策略。

## Requirements

### Requirement: 路径冲突检测

系统 SHALL 在添加仓库到 Dock 或保存 Dock 配置时，检测同 Dock 内所有仓库的解析路径是否冲突。当两个仓库来自不同平台但 owner/repo 相同，且 Dock 的路径策略（naming strategy）导致解析后本地路径相同时，系统 SHALL 阻断保存。

#### Scenario: 不同平台相同 owner/repo 路径冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo` 到同一 Dock
- **AND** Dock 的 naming strategy 为 `{host}/{owner}/{repo}`
- **THEN** 两个仓库解析路径分别为 `github.com/owner/repo` 和 `gitlab.com/owner/repo`
- **AND** 路径不冲突，允许添加

#### Scenario: 路径策略导致冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加 `https://gitlab.com/owner/repo` 到同一 Dock
- **AND** Dock 的 naming strategy 为 `{owner}/{repo}`（不含 `{host}`）
- **THEN** 两个仓库解析路径均为 `owner/repo`
- **AND** 系统阻断保存，返回冲突错误

#### Scenario: 同平台相同仓库不触发冲突

- **WHEN** Dock 中已有仓库 `https://github.com/owner/repo`
- **AND** 用户尝试添加相同的 `https://github.com/owner/repo`
- **THEN** 系统返回"仓库已存在"错误，不触发路径冲突检测

### Requirement: 冲突提示与引导

系统 SHALL 在路径冲突时返回详细的冲突信息，包含冲突的仓库名称、平台、解析路径，并引导用户选择其它 Dock 或修改 naming strategy 加入 `{host}` 变量。

#### Scenario: 冲突错误信息

- **WHEN** 路径冲突被检测到
- **THEN** 系统返回错误信息，包含：
  - 冲突仓库列表（平台、URL、解析路径）
  - 建议操作：修改 naming strategy 加入 `{host}` 变量，或选择其它 Dock

#### Scenario: 前端冲突提示

- **WHEN** 前端收到路径冲突错误
- **THEN** 显示冲突详情对话框
- **AND** 提供"修改 naming strategy"和"选择其它 Dock"两个操作入口

### Requirement: 冲突检测时机

系统 SHALL 在以下时机执行路径冲突检测：添加仓库到 Dock 时、修改 Dock naming strategy 时、导入配置时。

#### Scenario: 添加仓库时检测

- **WHEN** 用户通过 API 添加仓库到 Dock
- **THEN** 系统在保存前执行路径冲突检测
- **AND** 如有冲突，阻断保存并返回错误

#### Scenario: 修改 naming strategy 时检测

- **WHEN** 用户修改 Dock 的 naming strategy
- **THEN** 系统在保存前对 Dock 内所有已有仓库执行路径冲突检测
- **AND** 如有冲突，阻断保存并返回错误

#### Scenario: 导入配置时检测

- **WHEN** 用户导入配置文件
- **THEN** 系统在写入数据库前对所有 Dock 执行路径冲突检测
- **AND** 如有冲突，拒绝导入并返回所有冲突详情
