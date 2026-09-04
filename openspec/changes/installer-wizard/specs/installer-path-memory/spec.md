## Purpose

安装路径记忆功能让升级安装时自动复用上次安装路径，减少用户认知负担，避免误装到不同目录导致数据孤立。

## ADDED Requirements

### Requirement: 安装路径记忆

Windows 安装器 SHALL 在升级安装时自动检测并复用上次安装路径。安装器 SHALL 通过 Inno Setup 的 `UsePreviousAppDir=yes` 和 `AppId` 机制实现路径记忆。首次安装时 SHALL 使用默认路径 `{localappdata}\Programs\RepoHarbor`，升级安装时 SHALL 自动填入上次路径且不弹出路径选择页面。

#### Scenario: 首次安装使用默认路径

- **WHEN** 用户在未安装过 RepoHarbor 的系统上运行安装向导
- **THEN** 安装向导显示默认路径 `%LOCALAPPDATA%\Programs\RepoHarbor` 并提供"浏览"按钮让用户自定义

#### Scenario: 升级安装自动复用路径

- **WHEN** 用户在已安装 RepoHarbor 的系统上运行安装向导
- **THEN** 安装向导自动使用上次安装路径，不弹出路径选择页面

#### Scenario: 升级安装仍允许修改路径

- **WHEN** 用户在已安装 RepoHarbor 的系统上运行安装向导，且希望更改安装路径
- **THEN** 用户可通过"浏览"按钮手动选择新路径，安装器 SHALL 接受新路径并更新记录
