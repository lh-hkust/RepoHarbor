# release-packaging Specification

## Purpose
TBD - created by archiving change release-packaging-installer. Update Purpose after archive.
## Requirements
### Requirement: 制品命名规范

系统 SHALL 使用统一命名规范 `repoharbor-v{version}-{platform}-{arch}.{ext}` 标识所有分发制品，其中 `{platform}` 为 `windows` 或 `linux`，`{arch}` 为 `x64`（未来可扩展 `arm64`）。

#### Scenario: Windows 安装包命名
- **WHEN** 构建版本 0.2.0 的 Windows x64 安装包
- **THEN** 产出文件名为 `repoharbor-v0.2.0-windows-x64-setup.exe`

#### Scenario: Linux 便携包命名
- **WHEN** 构建版本 0.2.0 的 Linux x64 便携包
- **THEN** 产出文件名为 `repoharbor-v0.2.0-linux-x64.tar.gz`

#### Scenario: ZIP 便携版命名
- **WHEN** 构建版本 0.2.0 的 Windows x64 ZIP 便携版
- **THEN** 产出文件名为 `repoharbor-v0.2.0-windows-x64-portable.zip`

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

### Requirement: exe 便携版

系统 SHALL 提供可直接运行的 exe 便携版制品，即 `repoharbor-server.exe` 重命名为规范文件名。用户下载后直接运行即可启动服务，无需解压或安装。exe 便携版 SHALL 不修改注册表、不创建快捷方式，与安装向导完全独立。

#### Scenario: 直接运行启动服务
- **WHEN** 用户下载 exe 便携版并双击运行
- **THEN** 服务直接启动，浏览器访问对应端口可打开 RepoHarbor 界面，无需解压或安装过程

### Requirement: Linux 打包

系统 SHALL 为 Linux 平台提供 `.tar.gz` 格式分发包，包含可执行文件、启动脚本、`.desktop` 桌面文件模板和用户文档。

#### Scenario: Linux 解压运行
- **WHEN** 用户下载 `.tar.gz` 包并解压
- **THEN** 解压目录包含 `repoharbor-server`（无扩展名）、`start.sh`、`repoharbor.desktop` 和 `README.txt`

#### Scenario: Linux 桌面集成
- **WHEN** 用户将 `repoharbor.desktop` 复制到 `~/.local/share/applications/`
- **THEN** 应用菜单中出现 RepoHarbor 条目，点击启动服务

#### Scenario: Linux 自启动
- **WHEN** 用户将 `repoharbor.desktop` 复制到 `~/.config/autostart/`
- **THEN** 系统登录时自动启动 RepoHarbor 服务

### Requirement: 制品体积优化

系统 SHALL 在 release 编译配置中启用 `strip=true`、`lto=true`、`opt-level="z"` 和 `codegen-units=1`，以最小化制品体积。优化配置 SHALL 仅影响 release 构建，不影响 debug 构建。

#### Scenario: 体积优化效果
- **WHEN** 使用优化后的 release profile 构建服务器二进制
- **THEN** 二进制体积相比优化前减小不少于 40%

#### Scenario: debug 构建不受影响
- **WHEN** 使用 debug profile 构建
- **THEN** 编译速度和二进制体积与优化前一致，不启用 strip 和 LTO

### Requirement: 构建脚本参数化

系统 SHALL 提供参数化的构建脚本，支持 `--version`、`--port`、`--target`（预留跨架构）和 `--platform`（windows/linux）参数，单次执行产出该平台的所有分发制品。

#### Scenario: Windows 全制品构建
- **WHEN** 运行 `scripts/build-release.ps1 -Version "0.2.0"`
- **THEN** 产出 `repoharbor-v0.2.0-windows-x64-setup.exe`、`repoharbor-v0.2.0-windows-x64-portable.zip` 和 `repoharbor-v0.2.0-windows-x64-portable.exe` 三个制品

#### Scenario: Linux 全制品构建
- **WHEN** 运行 `scripts/build-release.sh --version 0.2.0`
- **THEN** 产出 `repoharbor-v0.2.0-linux-x64.tar.gz` 和 `repoharbor-v0.2.0-linux-x64-portable.zip` 两个制品

#### Scenario: 预留架构扩展
- **WHEN** 未来需要构建 ARM64 制品
- **THEN** 构建脚本通过 `--target aarch64-pc-windows-msvc` 参数即可产出 `repoharbor-v{version}-windows-arm64-*` 制品，无需修改脚本逻辑

