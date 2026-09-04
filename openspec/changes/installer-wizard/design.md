## Context

当前 Windows 安装向导基于 Inno Setup（`scripts/installer/repoharbor.iss`），存在以下限制：

- `UsePreviousAppDir=no` — 显式禁用路径记忆
- `PrivilegesRequired=admin` — 需要管理员权限，但数据存储在用户空间 `%APPDATA%`
- `start.bat` 硬编码 `--port 8080`，无法利用服务器已有的 `listen_port` 设置
- 安装完成页面无"立即运行"或"查看说明"选项
- 无安装模式自动检测，每次安装都走完整流程

服务器端口解析逻辑（`main.rs: resolve_port`）已支持 CLI > settings > 默认值的三级优先级，`listen_port` 可通过 Web UI 修改并持久化到数据库。

## Goals / Non-Goals

**Goals:**

- 通过 Inno Setup 内置机制和 Pascal Script 实现路径记忆、端口检测和完成选项
- 简化 `start.bat`，去掉硬编码端口，复用服务器已有的端口配置体系
- 将 `PrivilegesRequired` 改为 `lowest`，实现 per-user 安装，与数据存储位置一致

**Non-Goals:**

- 不修改服务器的端口解析逻辑或 `resolve_port` 函数
- 不修改 Web UI 的端口配置功能
- 不添加新的 Rust 依赖
- 不改变制品命名规范或构建脚本的参数化结构
- 不实现安装过程中的端口自动分配（用户需手动通过 UI 修改端口）
- 不涉及 Linux 安装改进（已拆分到 `linux-installer-enhancement` change）

## Decisions

### D1: 路径记忆 — 使用 Inno Setup 内置机制

**选择**: `UsePreviousAppDir=yes` + `AppId` 常量

**理由**: Inno Setup 原生支持路径记忆，只需一行配置变更。`AppId` 用于标识同一应用的安装实例，升级时自动匹配上次路径。

**备选方案**: 通过注册表存储路径并在 `[Code]` 段读取。更复杂且无额外收益。

### D2: 端口冲突检测 — Inno Setup Pascal Script

**选择**: 在 `PrepareToInstall` 事件函数中使用 Pascal Script 检测端口 8080 是否被占用

**理由**: 在文件复制前检测，避免安装到一半才发现端口冲突。Pascal Script 原生支持 Windows API 调用。

**备选方案**: 在 `start.bat` 中检测端口。缺点是安装已完成，用户体验差。

**实现**: 使用 Pascal Script 的 socket API 检测端口可用性。检测失败时通过 `MsgBox` 提示用户，允许用户选择继续或取消。

### D3: 安装完成选项 — Inno Setup postinstall

**选择**: 在 `[Run]` 段使用 `postinstall` 标志添加"立即运行"和"查看说明"选项

**理由**: Inno Setup 原生支持 `postinstall` 标志，会在完成页面显示复选框。无需自定义页面。

**备选方案**: 自定义 Pascal Script 页面。更灵活但复杂度高，收益不明显。

### D4: start.bat 端口配置 — 去掉 --port 参数

**选择**: `start.bat` 不再传递 `--port` 参数，让服务器使用 `resolve_port(None, settings_port)` 逻辑

**理由**: 服务器已支持从数据库读取 `listen_port`。去掉硬编码端口后，用户通过 Web UI 修改的端口设置会自动生效。这是最简洁的方案。

**备选方案**: `start.bat` 读取本地 `port.txt` 文件。增加了配置文件管理负担，且与数据库中的 `listen_port` 可能冲突。

### D5: 安装权限 — 改为 per-user 安装

**选择**: `PrivilegesRequired=lowest` + `DefaultDirName={localappdata}\Programs\RepoHarbor`

**理由**: 数据存储在 `%APPDATA%\repoharbor`（用户空间），不需要管理员权限。per-user 安装避免 UAC 弹窗，与 VS Code 用户安装器一致。这也与 `release-packaging` spec 中描述的默认路径一致。

**备选方案**: 保持 `PrivilegesRequired=admin`。缺点是 UAC 弹窗影响体验，且与数据存储位置矛盾。

### D6: 安装模式自动判断 — Inno Setup AppId 检测

**选择**: 通过 `AppId` 和注册表检测是否已安装，自动选择全新/升级模式

**理由**: Inno Setup 的 `AppId` 机制天然支持安装检测。升级时自动复用路径和配置，无需用户选择。

## Risks / Trade-offs

- **[端口检测误报]** → 某些防火墙可能阻止 Pascal Script 的 socket 操作。缓解：检测失败时仅警告，不阻止安装继续。
- **[Inno Setup 版本兼容性]** → `postinstall` 和 `UsePreviousAppDir` 需要 Inno Setup 5.5+。缓解：项目已使用 Inno Setup 6，无兼容性问题。
- **[start.bat 去掉端口后的兼容性]** → 已安装旧版本的用户升级后，`start.bat` 不再传 `--port`，但数据库中可能没有 `listen_port` 设置。缓解：`resolve_port(None, None)` 返回默认值 8080，行为与之前一致。
- **[per-user 安装权限变更]** → 从 admin 改为 lowest 后，已安装的 admin 版本升级可能出现权限冲突。缓解：Inno Setup 会检测到权限变化并提示用户。
