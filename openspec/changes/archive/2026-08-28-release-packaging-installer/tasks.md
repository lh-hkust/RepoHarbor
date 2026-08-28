## 1. 编译体积优化

- [x] 1.1 在 `Cargo.toml` 新增 `[profile.release]` 段，配置 `strip=true`、`lto=true`、`opt-level="z"`、`codegen-units=1`
- [x] 1.2 验证 release 构建体积减小效果（对比优化前后二进制大小）
- [x] 1.3 验证 debug 构建不受影响（编译速度和体积正常）

## 2. 制品命名规范与构建脚本参数化

- [x] 2.1 重构 `scripts/build-release.ps1`，支持 `-Version`、`-Port`、`-Target`（预留）参数，输出统一命名制品
- [x] 2.2 新增 `scripts/build-release.sh`，Linux 平台构建脚本，输出 `.tar.gz` 和 ZIP 便携版
- [x] 2.3 验证 Windows 构建脚本产出三个制品（setup.exe + portable.zip + portable.exe）
- [x] 2.4 验证 Linux 构建脚本产出两个制品（.tar.gz + portable.zip）

## 3. Windows ZIP 便携版

- [x] 3.1 构建脚本生成 ZIP 便携版，包含 `repoharbor-server.exe` + `start.bat` + `README.txt`
- [x] 3.2 验证 ZIP 解压后所有文件位于同一目录层级，双击 `start.bat` 可启动服务

## 4. Windows exe 便携版（直接运行）

- [x] 4.1 构建脚本将 `repoharbor-server.exe` 重命名为 `repoharbor-v{version}-windows-x64-portable.exe` 作为 exe 便携版
- [x] 4.2 验证双击 exe 便携版可直接启动服务，无需解压
- [x] 4.3 验证 exe 便携版不修改注册表、不创建快捷方式

## 5. Windows 安装向导（Inno Setup）

- [x] 5.1 创建 `scripts/installer/repoharbor.iss` Inno Setup 脚本文件
- [x] 5.2 实现自定义安装路径步骤（含"浏览"按钮调用 OS 文件浏览器）
- [x] 5.3 实现开始菜单快捷方式创建
- [x] 5.4 实现桌面快捷方式创建（可选步骤）
- [x] 5.5 实现自启动注册（写注册表 `HKCU\...\Run`）
- [x] 5.6 实现 `repoharbor://` 协议关联（注册表 `HKCR\repoharbor`）
- [x] 5.7 实现数据目录初始化（创建 `%APPDATA%\repoharbor\` + `cache\`）
- [x] 5.8 实现卸载清理选项（询问是否删除用户数据）
- [x] 5.9 预留代码签名配置段（`SignTool` 配置，当前注释）
- [x] 5.10 构建脚本集成 Inno Setup 编译调用（`ISCC.exe`）

## 6. Linux 打包

- [x] 6.1 创建 `scripts/linux/repoharbor.desktop` 桌面文件模板（含 `Name`、`Exec`、`Icon`、`MimeType` 字段）
- [x] 6.2 构建脚本生成 `.tar.gz` 包，包含 `repoharbor-server` + `start.sh` + `repoharbor.desktop` + `README.txt`
- [x] 6.3 验证 `.desktop` 文件复制到 `~/.local/share/applications/` 后应用菜单出现 RepoHarbor
- [x] 6.4 验证 `.desktop` 文件复制到 `~/.config/autostart/` 后可自启动
- [x] 6.5 构建脚本生成 Linux ZIP 便携版

## 7. 构建脚本集成与端到端验证

- [x] 7.1 Windows 构建脚本完整流程验证（前端构建 → Rust 编译 → 三制品打包）
- [x] 7.2 Linux 构建脚本完整流程验证（前端构建 → Rust 编译 → 两制品打包）
- [x] 7.3 制品命名规范验证（所有制品文件名符合 `repoharbor-v{version}-{platform}-{arch}.{ext}`）
- [x] 7.4 体积优化效果验证（release 二进制体积减小 ≥ 40%）

## 8. 文档更新

- [x] 8.1 更新 `README.md` 下载安装说明（三种制品说明 + 命名规范）
- [x] 8.2 更新 `README.md` 构建指南（构建脚本使用方法 + 前置依赖说明）
- [x] 8.3 更新 `README.zh-CN.md` 对应内容
