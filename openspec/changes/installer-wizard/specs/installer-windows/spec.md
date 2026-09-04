## Purpose

Windows 安装器增强，整合路径记忆、端口冲突检测、安装完成选项和 per-user 安装，提供完整的安装体验改进。

## ADDED Requirements

### Requirement: 安装模式自动判断

Windows 安装器 SHALL 自动检测是否已安装 RepoHarbor，无需用户手动选择"全新安装"或"升级安装"。检测到已安装时 SHALL 自动进入升级模式，复用上次安装路径和配置。未检测到已安装时 SHALL 进入全新安装模式。

#### Scenario: 全新安装自动判断

- **WHEN** 系统未安装 RepoHarbor，用户运行安装向导
- **THEN** 安装器自动进入全新安装模式，显示默认路径和所有安装选项

#### Scenario: 升级安装自动判断

- **WHEN** 系统已安装 RepoHarbor，用户运行安装向导
- **THEN** 安装器自动进入升级模式，复用上次路径，跳过不必要的交互步骤

#### Scenario: 卸载后重新安装

- **WHEN** 用户之前卸载了 RepoHarbor（但保留了用户数据），重新运行安装向导
- **THEN** 安装器进入全新安装模式，使用默认路径

### Requirement: Per-user 安装

Windows 安装器 SHALL 使用 `PrivilegesRequired=lowest` 实现 per-user 安装，不需要管理员权限。默认安装路径 SHALL 为 `%LOCALAPPDATA%\Programs\RepoHarbor`，与数据存储位置 `%APPDATA%\repoharbor` 一致，均位于用户空间。

#### Scenario: 安装不需要管理员权限

- **WHEN** 用户运行安装向导
- **THEN** 不弹出 UAC 提权对话框，安装直接进行

#### Scenario: 安装路径在用户空间

- **WHEN** 用户使用默认路径安装
- **THEN** 安装路径为 `%LOCALAPPDATA%\Programs\RepoHarbor`，不需要管理员权限写入

### Requirement: Windows 安装器整合增强

Windows 安装器 SHALL 整合路径记忆、端口冲突检测、安装完成选项和 per-user 安装。Inno Setup 脚本 SHALL 使用 `UsePreviousAppDir=yes` 启用路径记忆。Inno Setup 脚本 SHALL 在 `[Code]` 段添加端口检测函数。Inno Setup 脚本 SHALL 在 `[Run]` 段添加 `postinstall` 选项。Inno Setup 脚本 SHALL 使用 `PrivilegesRequired=lowest`。

#### Scenario: 整合后的安装流程

- **WHEN** 用户运行增强后的安装向导
- **THEN** 安装流程依次执行：自动判断安装模式 → 复用或选择路径 → 检测端口冲突 → 执行安装 → 显示完成选项

#### Scenario: 增强不影响卸载流程

- **WHEN** 用户卸载 RepoHarbor
- **THEN** 卸载流程保持不变，仍提供用户数据清理选项
