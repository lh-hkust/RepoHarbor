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
