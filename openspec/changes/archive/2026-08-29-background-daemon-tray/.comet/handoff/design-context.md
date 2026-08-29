# Comet Design Handoff

- Change: background-daemon-tray
- Phase: design
- Mode: compact
- Context hash: c8ca36b53346ae724229e32370443fee7c768a4065f20e614cc35202182cb365

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/background-daemon-tray/proposal.md

- Source: openspec/changes/background-daemon-tray/proposal.md
- Lines: 1-27
- SHA256: 990093889349dee26f9494853e4741c74df568b4343db2f9f161fec218109853

```md
## Why

RepoHarbor 服务当前以前台控制台程序运行，用户关闭命令行窗口即导致服务退出。安装程序的开机自启功能也通过 `start.bat` 弹出可见窗口实现，体验不佳。需要将服务改为后台运行，并提供系统托盘 UI 让用户控制服务的启停。

## What Changes

- 新增后台守护进程模式：服务以隐藏窗口方式运行，关闭控制台窗口不影响服务
- 新增系统托盘图标：右键菜单提供"打开 Web UI"、"重启服务"、"停止服务"等操作
- 修改 `start.bat` 启动方式：使用 `start /min` 或 PowerShell 隐藏窗口启动，不再显示可见控制台
- 修改安装程序 ISS：开机自启改为后台启动方式（无可见窗口）
- 新增优雅关闭机制：服务收到停止信号时完成进行中的任务后退出
- 分析是否实现完整 Windows 服务（SCM 注册）的收益，决定是否采用

## Capabilities

### New Capabilities
- `background-daemon`: 后台守护进程模式，包括隐藏窗口启动、系统托盘 UI（启停/重启服务）、优雅关闭信号处理

### Modified Capabilities
- `release-packaging`: 安装程序启动方式和快捷方式需要适配后台模式

## Impact

- **代码**：`crates/server/src/main.rs`（启动逻辑、信号处理）、新增托盘模块、`scripts/installer/start.bat`、`scripts/installer/repoharbor.iss`
- **依赖**：可能新增 `tray-icon` 或 `tao`/`wry` crate 用于系统托盘
- **API**：无需新增 API，托盘直接调用本地进程管理
- **安装程序**：快捷方式和注册表自启项需要适配后台启动

```

## openspec/changes/background-daemon-tray/design.md

- Source: openspec/changes/background-daemon-tray/design.md
- Lines: 1-82
- SHA256: ce83124ffce15ce453bfa1c86eaf787d19a3c8c40261150aefc532e869fc113f

[TRUNCATED]

```md
## Context

RepoHarbor 服务当前通过 `start.bat` 以前台控制台方式启动，显示可见的命令行窗口。安装程序通过注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 实现开机自启，但启动的也是 `start.bat`，会弹出可见窗口。用户关闭窗口即导致服务退出，体验不佳。

当前架构：
- `crates/server/src/main.rs`：tokio 异步运行时，`axum::serve` 阻塞主线程
- `scripts/installer/start.bat`：`repoharbor-server.exe --port 8080` + `pause`
- `scripts/installer/repoharbor.iss`：注册表自启指向 `start.bat`
- `crates/desktop/`：占位 crate，未实现

## Goals / Non-Goals

**Goals:**
- 服务以隐藏窗口方式后台运行，关闭控制台窗口不影响服务
- 提供系统托盘图标，右键菜单支持"打开 Web UI"、"重启服务"、"停止服务"
- 开机自启以后台方式启动（无可见窗口）
- 服务收到停止信号时优雅关闭（完成进行中的任务后退出）

**Non-Goals:**
- 不实现完整 Windows 服务（SCM 注册）——经分析收益不足（见 Decisions）
- 不实现 Linux 后台守护进程（本次仅 Windows）
- 不添加通知气泡推送功能
- 不修改前端 UI

## Decisions

### D1: 不采用 Windows SCM 服务，使用隐藏窗口 + 系统托盘方案

**选择**：隐藏窗口 + `tray-icon` crate 实现后台运行
**替代方案**：Windows 服务（SCM 注册，使用 `windows-service` crate）
**理由**：
- SCM 方式需要管理员权限安装/卸载服务，增加部署复杂度
- SCM 服务运行在 `LocalSystem` 账户下，文件权限和用户数据路径与用户交互模式不一致
- SCM 服务调试困难，开发体验差
- 隐藏窗口方案足够满足"关窗口不退出"需求，且托盘 UI 提供直观的启停控制
- 后续如需 SCM 可独立变更，不影响当前架构

### D2: 使用 `tray-icon` crate 实现系统托盘

**选择**：`tray-icon` crate（跨平台、轻量、纯 Rust）
**替代方案**：`tao` + `wry`（太重，引入 WebView2 依赖）、`systray`（已停止维护）
**理由**：`tray-icon` 仅依赖 Win32 API，无额外运行时依赖，与 Rust tokio 生态兼容

### D3: 启动方式改为 PowerShell 隐藏窗口

**选择**：`start.bat` 改用 `powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"`
**替代方案**：`start /min repoharbor-server.exe`（仍会在任务栏显示最小化窗口）
**理由**：`-WindowStyle Hidden` 完全隐藏窗口，不在任务栏显示

### D4: 优雅关闭通过 `ctrlc` crate 捕获 Ctrl+C 信号

**选择**：`ctrlc` crate 设置信号处理器，设置全局 shutdown 标志，tokio 任务检测标志后优雅退出
**替代方案**：`tokio::signal::ctrl_c()`（功能相同但不需要额外依赖）
**理由**：`tokio::signal::ctrl_c()` 已足够，不引入额外依赖

### D5: 托盘菜单项

- "打开 RepoHarbor" → 调用 `webbrowser` crate 打开 `http://localhost:{port}`
- "重启服务" → 终止当前进程并重新启动（通过 `std::process::Command::new(current_exe)`）
- "停止服务" → 触发优雅关闭
- 托盘图标使用 `repoharbor.ico`

## Risks / Trade-offs

- **[风险] 隐藏窗口方式仍可在任务管理器中被误杀** → 托盘图标提供"停止服务"菜单，用户有明确停止途径
- **[风险] 重启服务时端口可能未及时释放** → 重启前等待 1 秒，绑定失败时重试 3 次
- **[风险] 托盘图标在某些 Windows 版本上可能不显示** → 使用标准 Win32 API，兼容 Windows 10/11
- **[权衡] 隐藏窗口方式不如 SCM 服务"真正"后台** → 对于桌面应用场景足够，SCM 是过度工程化

## Migration Plan

1. 在 `crates/server/Cargo.toml` 添加 `tray-icon`、`webbrowser` 依赖
2. 新增 `crates/server/src/tray.rs` 模块，实现托盘图标和菜单
3. 修改 `main.rs`：在 `axum::serve` 之前初始化托盘，在 tokio spawn 中运行托盘事件循环
4. 修改 `start.bat`：改用 PowerShell 隐藏窗口启动
5. 修改 `repoharbor.iss`：注册表自启改为指向新的 `start.bat`
6. 快捷方式目标改为 `start.bat`（已适配隐藏窗口）

## Open Questions


```

Full source: openspec/changes/background-daemon-tray/design.md

## openspec/changes/background-daemon-tray/tasks.md

- Source: openspec/changes/background-daemon-tray/tasks.md
- Lines: 1-52
- SHA256: e927ec7da93f1ff3488727e052d205d5e5eeda21e73fa6dcbc60db6644834a02

```md
## 1. 依赖与基础设施

- [ ] 1.1 在 `crates/server/Cargo.toml` 添加 `tray-icon` 和 `webbrowser` crate 依赖
- [ ] 1.2 创建 `crates/server/src/tray.rs` 模块文件，声明模块结构
- [ ] 1.3 在 `crates/server/src/lib.rs` 中注册 `tray` 模块

## 2. 系统托盘实现

- [ ] 2.1 实现托盘图标初始化：使用 `repoharbor.ico` 创建系统托盘图标
- [ ] 2.2 实现托盘右键菜单：构建"打开 RepoHarbor"、"重启服务"、"停止服务"三个菜单项
- [ ] 2.3 实现"打开 RepoHarbor"菜单回调：调用 `webbrowser::open()` 打开 `http://localhost:{port}`
- [ ] 2.4 实现"停止服务"菜单回调：设置全局 shutdown 标志，触发优雅关闭流程
- [ ] 2.5 实现"重启服务"菜单回调：终止当前进程并通过 `std::process::Command` 重新启动

## 3. 优雅关闭机制

- [ ] 3.1 在 `AppState` 中添加 `shutdown_flag: Arc<AtomicBool>` 字段
- [ ] 3.2 使用 `tokio::signal::ctrl_c()` 注册 Ctrl+C 信号处理器，设置 shutdown 标志
- [ ] 3.3 实现优雅关闭流程：停止接受新任务、等待进行中任务完成（最长 30 秒）、关闭 HTTP 服务器
- [ ] 3.4 实现超时强制退出：30 秒后仍有未完成任务则强制退出，未完成任务在下次启动时由 `cleanup_orphaned_tasks` 处理

## 4. 启动流程修改

- [ ] 4.1 修改 `main.rs`：在 `axum::serve` 之前初始化系统托盘
- [ ] 4.2 修改 `main.rs`：将托盘事件循环放在独立的 tokio task 中运行
- [ ] 4.3 修改 `main.rs`：将 `axum::serve` 包装在 `tokio::select!` 中监听 shutdown 信号
- [ ] 4.4 确保服务启动时打印日志到文件而非仅控制台（可选，不影响后台运行）

## 5. 启动脚本修改

- [ ] 5.1 修改 `scripts/installer/start.bat`：改用 `powershell -WindowStyle Hidden -Command "repoharbor-server.exe --port 8080"` 启动
- [ ] 5.2 移除 `start.bat` 中的 `pause` 语句（后台模式不需要）
- [ ] 5.3 测试 `start.bat` 双击启动后无可见窗口出现

## 6. 安装程序修改

- [ ] 6.1 修改 `repoharbor.iss`：注册表自启项指向 `start.bat`（已适配隐藏窗口）
- [ ] 6.2 修改 `repoharbor.iss`：快捷方式目标指向 `start.bat`（已适配隐藏窗口）
- [ ] 6.3 确保 `repoharbor.ico` 文件包含在安装包中（已在之前修复中添加）
- [ ] 6.4 重新编译安装包验证快捷方式和自启行为

## 7. 测试与验证

- [ ] 7.1 编写单元测试：托盘菜单项构建逻辑
- [ ] 7.2 编写单元测试：优雅关闭标志设置和检测
- [ ] 7.3 手动测试：启动服务后关闭窗口，验证服务仍在运行
- [ ] 7.4 手动测试：托盘菜单"打开 RepoHarbor"功能
- [ ] 7.5 手动测试：托盘菜单"停止服务"触发优雅关闭
- [ ] 7.6 手动测试：托盘菜单"重启服务"功能
- [ ] 7.7 手动测试：开机自启无可见窗口
- [ ] 7.8 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [ ] 7.9 运行 `cargo test` 确认所有测试通过

```

## openspec/changes/background-daemon-tray/specs/background-daemon/spec.md

- Source: openspec/changes/background-daemon-tray/specs/background-daemon/spec.md
- Lines: 1-53
- SHA256: 99f83c37836f305927f07df0abcc9132a50f075c3df53309c2e41c167d04bbad

```md
## ADDED Requirements

### Requirement: 后台进程模式

系统 SHALL 以隐藏窗口方式运行服务进程，关闭命令行窗口 SHALL NOT 导致服务退出。服务进程 SHALL 在后台持续运行直到用户通过系统托盘菜单或任务管理器显式停止。

#### Scenario: 关闭控制台窗口服务不退出
- **WHEN** 用户通过 `start.bat` 启动服务后关闭弹出的命令行窗口
- **THEN** 服务进程继续在后台运行，Web UI 仍可正常访问

#### Scenario: 开机自启无可见窗口
- **WHEN** 系统开机并触发注册表自启项
- **THEN** 服务以后台方式启动，不显示任何可见窗口

#### Scenario: 后台进程可被任务管理器终止
- **WHEN** 用户打开任务管理器找到 `repoharbor-server.exe` 进程并结束进程
- **THEN** 服务停止运行

### Requirement: 系统托盘图标

系统 SHALL 在服务运行时在 Windows 系统托盘显示 RepoHarbor 图标。托盘图标 SHALL 提供右键菜单包含以下操作："打开 RepoHarbor"（在默认浏览器打开 Web UI）、"重启服务"（终止当前进程并重新启动）、"停止服务"（触发优雅关闭）。

#### Scenario: 托盘图标显示
- **WHEN** 服务启动
- **THEN** 系统托盘出现 RepoHarbor 图标（使用 `repoharbor.ico`）

#### Scenario: 打开 Web UI
- **WHEN** 用户右键托盘图标并点击"打开 RepoHarbor"
- **THEN** 系统在默认浏览器中打开 `http://localhost:{port}`

#### Scenario: 重启服务
- **WHEN** 用户右键托盘图标并点击"重启服务"
- **THEN** 当前服务进程终止并立即重新启动，端口在 3 秒内重新可用

#### Scenario: 停止服务
- **WHEN** 用户右键托盘图标并点击"停止服务"
- **THEN** 服务触发优雅关闭，完成进行中的任务后退出，托盘图标消失

### Requirement: 优雅关闭

系统 SHALL 在收到停止信号时执行优雅关闭流程：停止接受新的同步任务、等待进行中的任务完成（最长 30 秒）、关闭 HTTP 服务器、释放数据库连接、退出进程。

#### Scenario: 优雅关闭完成进行中任务
- **WHEN** 用户通过托盘菜单点击"停止服务"时有同步任务正在执行
- **THEN** 系统等待同步任务完成（最长 30 秒）后退出，未完成任务标记为 `interrupted` 状态

#### Scenario: 优雅关闭超时强制退出
- **WHEN** 优雅关闭等待超过 30 秒仍有任务未完成
- **THEN** 系统强制退出，未完成任务在下次启动时被 `cleanup_orphaned_tasks` 标记为 `interrupted`

#### Scenario: Ctrl+C 信号触发优雅关闭
- **WHEN** 服务进程收到 Ctrl+C 信号（SIGINT / CTRL_C_EVENT）
- **THEN** 系统执行与"停止服务"相同的优雅关闭流程

```

## openspec/changes/background-daemon-tray/specs/release-packaging/spec.md

- Source: openspec/changes/background-daemon-tray/specs/release-packaging/spec.md
- Lines: 1-41
- SHA256: 4ab152e7a50ca4432a96772176eefe82c6d2356d7fd6db4fd195ab68afafe057

```md
## MODIFIED Requirements

### Requirement: Windows 安装向导

系统 SHALL 提供 Inno Setup 生成的 Windows 安装向导（`.exe`），支持以下功能：自定义安装路径（含 OS 文件浏览器选择）、开始菜单快捷方式、桌面快捷方式（可选）、自启动注册（后台模式）、`repoharbor://` 协议关联、数据目录初始化、卸载清理选项。安装向导的自启动注册 SHALL 使用隐藏窗口启动方式，不弹出可见命令行窗口。

#### Scenario: 自定义安装路径
- **WHEN** 用户运行安装向导并到达安装路径选择步骤
- **THEN** 安装向导显示默认路径（`%LOCALAPPDATA%\Programs\RepoHarbor`）并提供"浏览"按钮打开 OS 文件浏览器选择自定义路径

#### Scenario: 快捷方式创建
- **WHEN** 安装向导完成
- **THEN** 开始菜单中出现 RepoHarbor 快捷方式，且安装时用户选择"创建桌面快捷方式"时桌面也出现快捷方式

#### Scenario: 自启动注册（后台模式）
- **WHEN** 安装时用户选择"开机自启动"选项
- **THEN** 安装向导在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值指向安装路径下的启动脚本，启动脚本使用隐藏窗口方式启动服务，不弹出可见命令行窗口

#### Scenario: 协议关联
- **WHEN** 安装完成
- **THEN** `repoharbor://` URI 协议注册到系统，指向安装路径下的 `repoharbor-server.exe`

#### Scenario: 数据目录初始化
- **WHEN** 安装完成
- **THEN** `%APPDATA%\repoharbor\` 目录结构已创建（含 `cache` 子目录），数据库文件在首次运行时自动创建

#### Scenario: 卸载清理选项
- **WHEN** 用户通过"添加/删除程序"卸载 RepoHarbor
- **THEN** 卸载向导询问"是否删除用户数据（数据库和缓存）"，用户选择"是"则删除 `%APPDATA%\repoharbor\`，选择"否"则保留

### Requirement: ZIP 便携版

系统 SHALL 提供 ZIP 格式便携版制品，解压后包含可执行文件、启动脚本和用户文档，所有文件位于同一目录层级。ZIP 便携版 SHALL 不依赖安装过程，解压即可运行。启动脚本 SHALL 使用隐藏窗口方式启动服务。

#### Scenario: ZIP 解压即用
- **WHEN** 用户下载 ZIP 便携版并解压到任意目录
- **THEN** 解压目录包含 `repoharbor-server.exe`、`start.bat`（Windows）或 `start.sh`（Linux）和 `README.txt`，双击启动脚本即以后台模式运行服务

#### Scenario: ZIP 多文件支持
- **WHEN** 未来构建产物包含额外的静态资源、DLL 或初始化文件
- **THEN** ZIP 便携版自动包含这些文件，所有文件位于同一目录层级或合理的子目录结构

```
