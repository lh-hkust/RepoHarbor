# Comet Design Handoff

- Change: release-packaging-installer
- Phase: design
- Mode: compact
- Context hash: 43f3258c6cf3cc61286641c0273613cd64e24b6ff5ef2ebf4d83632db163462d

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/release-packaging-installer/proposal.md

- Source: openspec/changes/release-packaging-installer/proposal.md
- Lines: 1-33
- SHA256: 1736962a2bb6104257914f3bccac8882c453bde63b6c5df0162d0aa8db2d074a

```md
## Why

当前 RepoHarbor 的构建制品仅有一个简单的 ZIP 便携包（`repoharbor-server.exe` + `start.bat` + `README.txt`），缺少正式的安装向导体验。用户需要手动解压、创建快捷方式、配置自启动。此外，编译产物未做体积优化（无 strip、无 LTO），制品体积偏大。本次变更引入 Inno Setup 安装向导、多格式分发制品（exe 安装包 + ZIP 便携版 + exe 便携版）和标准体积优化，覆盖 Windows 和 Linux 平台，并建立统一的制品命名规范。

## What Changes

- 新增 Inno Setup 安装向导脚本，生成 Windows 安装包（`.exe`），支持自定义安装路径、开始菜单/桌面快捷方式、自启动注册、`repoharbor://` 协议关联、数据目录初始化、卸载清理选项
- 新增 ZIP 便携版分发格式（解压后可包含多个文件，非单一 exe），与 exe 便携版并行提供
- 新增 Linux 平台构建脚本和 `.tar.gz` 打包格式
- 新增制品命名规范：`repoharbor-v{version}-{platform}-{arch}.{ext}`
- 新增 Cargo profile 体积优化配置（`strip=true`、`lto=true`、`opt-level="z"`）
- 重构现有 `build-release.ps1`，统一构建流程为多制品输出
- 新增 Linux `.desktop` 文件生成（快捷方式 + 协议关联 + 自启动）
- 预留 ARM64 和 macOS 扩展（命名方案兼容，构建脚本参数化 `--target`）

## Capabilities

### New Capabilities

- `release-packaging`: 制品打包与分发管线——定义构建流程、分发制品格式、命名规范、体积优化策略、安装向导功能、卸载行为和跨平台构建规则

### Modified Capabilities

无。本次变更不修改任何运行时行为或 API，仅涉及构建和分发层面。

## Impact

- **构建脚本**: 重构 `scripts/build-release.ps1`，新增 `scripts/build-release.sh`（Linux）
- **Inno Setup 脚本**: 新增 `scripts/installer/repoharbor.iss`（Inno Setup 配置）
- **Cargo 配置**: 修改 `Cargo.toml` 新增 `[profile.release]` 体积优化段
- **Linux 桌面集成**: 新增 `scripts/linux/repoharbor.desktop` 模板
- **制品输出**: 构建产物从单一 ZIP 变为多制品（安装包 + 便携 ZIP + 便携 exe + Linux 包）
- **文档**: 更新 `README.md` 的下载安装说明和构建指南

```

## openspec/changes/release-packaging-installer/design.md

- Source: openspec/changes/release-packaging-installer/design.md
- Lines: 1-82
- SHA256: cbc836aeb5ecc28a42140ff1fd9a2e9775a3052f27a1b75fbc7b4af5d0aebda7

[TRUNCATED]

```md
## Context

RepoHarbor 当前的构建流程（`scripts/build-release.ps1`）产出单一 ZIP 包，包含 `repoharbor-server.exe`（内嵌前端静态资源）、`start.bat` 和 `README.txt`。前端通过 `rust-embed` 编译时嵌入，数据库迁移通过 `sqlx::migrate!` 编译时嵌入，运行时数据存储在 `%APPDATA%\repoharbor\`。无外部 DLL 依赖，无独立静态资源文件。

当前编译配置未启用 `strip`、`lto` 或体积优化 profile，制品体积偏大。无安装向导，用户需手动创建快捷方式和配置自启动。

## Goals / Non-Goals

**Goals:**
- 提供 Inno Setup 安装向导，支持自定义安装路径、快捷方式、自启动、协议关联、卸载清理
- 提供 ZIP 便携版（可含多文件）和 exe 便携版两种便携分发格式
- 覆盖 Windows x64 和 Linux x64 平台
- 通过 `strip` + `lto` + `opt-level="z"` 减小制品体积约 50%
- 建立统一制品命名规范：`repoharbor-v{version}-{platform}-{arch}.{ext}`
- 构建脚本参数化，预留 ARM64 和 macOS 扩展

**Non-Goals:**
- 不做 macOS 打包（留到 Phase 5 Tauri）
- 不做 .deb/.rpm 包（Linux 先用 .tar.gz）
- 不引入 Tauri 依赖
- 不做代码签名（预留 Inno Setup 签名配置段）
- 不做自动更新机制
- 不做 ARM64 构建（命名方案兼容，未来扩展）

## Decisions

### D1: 安装向导技术 — Inno Setup

**选择**: Inno Setup
**理由**: 免费轻量、Pascal 脚本灵活、Windows 原生安装体验、社区成熟、生成单文件 `.exe` 安装包。支持自定义安装路径（含 OS 文件浏览器选择）、快捷方式、注册表写入、协议关联、卸载逻辑。
**备选方案**:
- NSIS：脚本语法古老，可定制性高但开发效率低
- WiX/cargo-wix：生成 MSI 但配置复杂、体积大
- Tauri bundler：需引入 Tauri 依赖，与 Phase 5 绑定过早

### D2: 制品命名规范 — `repoharbor-v{version}-{platform}-{arch}.{ext}`

**选择**: `repoharbor-v{version}-{platform}-{arch}.{ext}`
**理由**: 版本号前缀 `v` 符合 GitHub Releases 惯例，`platform` 和 `arch` 使用小写短名（`windows`/`linux`、`x64`/`arm64`），与 Terraform、Node.js 等主流开源项目一致。可排序、可解析、简洁。
**备选方案**:
- Rust target triple 命名（`x86_64-pc-windows-msvc`）：过于冗长
- 下划线分隔（`repoharbor_0.2.0_windows_x64`）：与项目现有连字符风格不一致

### D3: 体积优化 — strip + LTO + opt-level=z

**选择**: 在 `Cargo.toml` 新增 `[profile.release]` 段配置 `strip=true`、`lto=true`、`opt-level="z"`、`codegen-units=1`
**理由**: 预期减小约 50% 体积，无运行时副作用。`codegen-units=1` 牺牲编译速度换取更好的体积优化。
**备选方案**:
- UPX 压缩：进一步减小 50% 但可能触发杀毒软件误报，不采用
- 仅 strip：减小约 40% 但不够充分

### D4: Linux 打包 — .tar.gz + .desktop 文件

**选择**: `.tar.gz` 压缩包 + `.desktop` 桌面文件模板
**理由**: `.tar.gz` 是 Linux 通用格式，无需依赖特定包管理器。`.desktop` 文件提供快捷方式、协议关联和自启动支持。不选 .deb/.rpm 是因为当前 Linux 用户基数小，跨发行版维护成本高。
**备选方案**:
- .deb/.rpm：需分别构建，维护成本高
- AppImage：可行但体积偏大，且与本项目"工具而非平台"定位不完全匹配

### D5: 构建脚本架构 — 参数化单脚本多制品输出

**选择**: 重构 `build-release.ps1` 为参数化脚本，单次执行产出所有 Windows 制品（安装包 + 便携 ZIP + 便携 exe）。新增 `build-release.sh` 处理 Linux 构建。两个脚本共享相同的制品命名规范和目录结构逻辑。
**理由**: 避免维护多个独立脚本，单次构建产出全部制品减少重复编译。参数化 `--target` 预留跨架构扩展。
**备选方案**:
- Makefile/justfile：跨平台但 Windows 用户体验差
- 独立脚本 per 制品：维护成本高

### D6: 便携版 exe — 自解压 7z

**选择**: 使用 7z 自解压格式（`7z -sfx`）生成 exe 便携版
**理由**: 用户双击即可解压到指定目录，比 ZIP 更友好。7z 压缩率优于 ZIP。自解压 exe 不需要安装软件即可使用。
**备选方案**:
- 仅 ZIP：用户需自行解压
- Inno Setup 生成的"便携安装"：与安装向导界限模糊

## Risks / Trade-offs

- **[Inno Setup 仅 Windows]** → Linux 使用 .tar.gz + .desktop 替代，功能等价但用户体验不同
- **[LTO 编译时间增加]** → `codegen-units=1` 和 `lto=true` 会显著增加编译时间（2-3x），仅在 release 构建时启用
- **[`repoharbor://` 协议关联]** → 需在 Inno Setup 脚本中写注册表，Linux 需在 .desktop 文件配置 `MimeType`。当前无浏览器扩展消费此协议，仅预留注册

```

Full source: openspec/changes/release-packaging-installer/design.md

## openspec/changes/release-packaging-installer/tasks.md

- Source: openspec/changes/release-packaging-installer/tasks.md
- Lines: 1-57
- SHA256: 03abc64059937b0d7d2496c736494156d1564a50261b8bfa78ff1732b7835fb7

```md
## 1. 编译体积优化

- [ ] 1.1 在 `Cargo.toml` 新增 `[profile.release]` 段，配置 `strip=true`、`lto=true`、`opt-level="z"`、`codegen-units=1`
- [ ] 1.2 验证 release 构建体积减小效果（对比优化前后二进制大小）
- [ ] 1.3 验证 debug 构建不受影响（编译速度和体积正常）

## 2. 制品命名规范与构建脚本参数化

- [ ] 2.1 重构 `scripts/build-release.ps1`，支持 `-Version`、`-Port`、`-Target`（预留）参数，输出统一命名制品
- [ ] 2.2 新增 `scripts/build-release.sh`，Linux 平台构建脚本，输出 `.tar.gz` 和 ZIP 便携版
- [ ] 2.3 验证 Windows 构建脚本产出三个制品（setup.exe + portable.zip + portable.exe）
- [ ] 2.4 验证 Linux 构建脚本产出两个制品（.tar.gz + portable.zip）

## 3. Windows ZIP 便携版

- [ ] 3.1 构建脚本生成 ZIP 便携版，包含 `repoharbor-server.exe` + `start.bat` + `README.txt`
- [ ] 3.2 验证 ZIP 解压后所有文件位于同一目录层级，双击 `start.bat` 可启动服务

## 4. Windows exe 便携版（直接运行）

- [ ] 4.1 构建脚本将 `repoharbor-server.exe` 重命名为 `repoharbor-v{version}-windows-x64-portable.exe` 作为 exe 便携版
- [ ] 4.2 验证双击 exe 便携版可直接启动服务，无需解压
- [ ] 4.3 验证 exe 便携版不修改注册表、不创建快捷方式

## 5. Windows 安装向导（Inno Setup）

- [ ] 5.1 创建 `scripts/installer/repoharbor.iss` Inno Setup 脚本文件
- [ ] 5.2 实现自定义安装路径步骤（含"浏览"按钮调用 OS 文件浏览器）
- [ ] 5.3 实现开始菜单快捷方式创建
- [ ] 5.4 实现桌面快捷方式创建（可选步骤）
- [ ] 5.5 实现自启动注册（写注册表 `HKCU\...\Run`）
- [ ] 5.6 实现 `repoharbor://` 协议关联（注册表 `HKCR\repoharbor`）
- [ ] 5.7 实现数据目录初始化（创建 `%APPDATA%\repoharbor\` + `cache\`）
- [ ] 5.8 实现卸载清理选项（询问是否删除用户数据）
- [ ] 5.9 预留代码签名配置段（`SignTool` 配置，当前注释）
- [ ] 5.10 构建脚本集成 Inno Setup 编译调用（`ISCC.exe`）

## 6. Linux 打包

- [ ] 6.1 创建 `scripts/linux/repoharbor.desktop` 桌面文件模板（含 `Name`、`Exec`、`Icon`、`MimeType` 字段）
- [ ] 6.2 构建脚本生成 `.tar.gz` 包，包含 `repoharbor-server` + `start.sh` + `repoharbor.desktop` + `README.txt`
- [ ] 6.3 验证 `.desktop` 文件复制到 `~/.local/share/applications/` 后应用菜单出现 RepoHarbor
- [ ] 6.4 验证 `.desktop` 文件复制到 `~/.config/autostart/` 后可自启动
- [ ] 6.5 构建脚本生成 Linux ZIP 便携版

## 7. 构建脚本集成与端到端验证

- [ ] 7.1 Windows 构建脚本完整流程验证（前端构建 → Rust 编译 → 三制品打包）
- [ ] 7.2 Linux 构建脚本完整流程验证（前端构建 → Rust 编译 → 两制品打包）
- [ ] 7.3 制品命名规范验证（所有制品文件名符合 `repoharbor-v{version}-{platform}-{arch}.{ext}`）
- [ ] 7.4 体积优化效果验证（release 二进制体积减小 ≥ 40%）

## 8. 文档更新

- [ ] 8.1 更新 `README.md` 下载安装说明（三种制品说明 + 命名规范）
- [ ] 8.2 更新 `README.md` 构建指南（构建脚本使用方法 + 前置依赖说明）
- [ ] 8.3 更新 `README.zh-CN.md` 对应内容

```

## openspec/changes/release-packaging-installer/specs/release-packaging/spec.md

- Source: openspec/changes/release-packaging-installer/specs/release-packaging/spec.md
- Lines: 1-109
- SHA256: ac2893a50fa9d5db4bf1d6111cc28bcd7702e6950fd8a7ee1aa2ce12cd6e2a2b

[TRUNCATED]

```md
## ADDED Requirements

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

系统 SHALL 提供 Inno Setup 生成的 Windows 安装向导（`.exe`），支持以下功能：自定义安装路径（含 OS 文件浏览器选择）、开始菜单快捷方式、桌面快捷方式（可选）、自启动注册、`repoharbor://` 协议关联、数据目录初始化、卸载清理选项。

#### Scenario: 自定义安装路径
- **WHEN** 用户运行安装向导并到达安装路径选择步骤
- **THEN** 安装向导显示默认路径（`%LOCALAPPDATA%\Programs\RepoHarbor`）并提供"浏览"按钮打开 OS 文件浏览器选择自定义路径

#### Scenario: 快捷方式创建
- **WHEN** 安装向导完成
- **THEN** 开始菜单中出现 RepoHarbor 快捷方式，且安装时用户选择"创建桌面快捷方式"时桌面也出现快捷方式

#### Scenario: 自启动注册
- **WHEN** 安装时用户选择"开机自启动"选项
- **THEN** 安装向导在注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` 写入 `RepoHarbor` 键值指向安装路径下的启动脚本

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

系统 SHALL 提供 ZIP 格式便携版制品，解压后包含可执行文件、启动脚本和用户文档，所有文件位于同一目录层级。ZIP 便携版 SHALL 不依赖安装过程，解压即可运行。

#### Scenario: ZIP 解压即用
- **WHEN** 用户下载 ZIP 便携版并解压到任意目录
- **THEN** 解压目录包含 `repoharbor-server.exe`、`start.bat`（Windows）或 `start.sh`（Linux）和 `README.txt`，双击启动脚本即可运行服务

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

```

Full source: openspec/changes/release-packaging-installer/specs/release-packaging/spec.md
