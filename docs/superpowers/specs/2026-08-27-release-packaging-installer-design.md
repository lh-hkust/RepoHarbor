---
comet_change: release-packaging-installer
role: technical-design
canonical_spec: openspec
archived-with: 2026-08-28-release-packaging-installer
status: final
---

# Release Packaging Installer — 技术设计文档

## 1. 概述

本文档是 OpenSpec 变更 `release-packaging-installer` 的深度技术设计，基于 proposal.md 的目标和 design.md 的高层决策，细化实现方案、技术风险和测试策略。

## 2. 编译体积优化

### 2.1 Cargo Profile 配置

在 `Cargo.toml` workspace 根级新增 `[profile.release]` 段：

```toml
[profile.release]
strip = true
lto = true
opt-level = "z"
codegen-units = 1
```

- `strip = true`: 移除调试符号，预期减小 ~40%
- `lto = true`: 跨 crate 链接时优化，预期减小 ~10-15%
- `opt-level = "z"`: 体积优先优化
- `codegen-units = 1`: 单代码生成单元，最大化优化效果，但编译时间增加 2-3x

### 2.2 影响分析

- **debug 构建不受影响**: `[profile.release]` 仅影响 `cargo build --release`
- **编译时间**: release 构建时间增加 2-3x，可接受（release 构建频率低）
- **运行时性能**: `opt-level="z"` 可能微幅降低性能，但对 I/O 密集型应用（Git 操作 + HTTP 服务）影响可忽略

## 3. 制品命名规范

### 3.1 命名模式

```
repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}
```

| 字段 | 取值 | 说明 |
|------|------|------|
| version | `0.2.0` | 语义版本号，带 `v` 前缀 |
| platform | `windows` / `linux` | 小写短名 |
| arch | `x64` | 当前仅 x64，未来可 `arm64` |
| variant | `setup` / `portable` | 仅 Windows 需要；Linux 无 variant |
| ext | `exe` / `zip` / `tar.gz` | 扩展名 |

### 3.2 制品清单

| 平台 | 制品 | 文件名示例 |
|------|------|------------|
| Windows | exe 便携版 | `repoharbor-v0.2.0-windows-x64-portable.exe` |
| Windows | ZIP 便携版 | `repoharbor-v0.2.0-windows-x64-portable.zip` |
| Windows | 安装向导 | `repoharbor-v0.2.0-windows-x64-setup.exe` |
| Linux | .tar.gz | `repoharbor-v0.2.0-linux-x64.tar.gz` |
| Linux | ZIP 便携版 | `repoharbor-v0.2.0-linux-x64-portable.zip` |

## 4. 构建脚本设计

### 4.1 Windows 构建脚本 (`scripts/build-release.ps1`)

**参数**:
- `-Version`: 版本号，默认 `0.1.0`
- `-Port`: 服务端口，默认 `8080`
- `-Target`: Rust 编译目标（预留，默认 `x86_64-pc-windows-msvc`）
- `-SkipInstaller`: 跳过 Inno Setup 编译（当 ISCC.exe 不可用时）

**流程**:
1. 检查前置依赖（rustc、node、git、可选 ISCC.exe）
2. 前端构建（`npm install` + `npm run build`）
3. Rust 编译（`cargo build --release -p repoharbor-server`）
4. 准备打包目录（`dist/repoharbor-v{version}-windows-x64/`）
5. 复制 exe 便携版（重命名 `repoharbor-server.exe` → `repoharbor-v{version}-windows-x64-portable.exe`）
6. 创建 ZIP 便携版（`Compress-Archive`）
7. 调用 ISCC.exe 编译安装向导（如可用）
8. 输出制品清单和体积

### 4.2 Linux 构建脚本 (`scripts/build-release.sh`)

**参数**:
- `--version`: 版本号，默认 `0.1.0`
- `--port`: 服务端口，默认 `8080`
- `--target`: Rust 编译目标（预留）

**流程**:
1. 检查前置依赖（rustc、node、git）
2. 前端构建
3. Rust 编译
4. 准备打包目录
5. 创建 .tar.gz（`tar -czf`）
6. 创建 ZIP 便携版（`zip` 命令或 Python `zipfile`）
7. 输出制品清单和体积

### 4.3 打包目录结构

所有制品统一输出到 `dist/` 目录：

```
dist/
├── repoharbor-v0.2.0-windows-x64-portable.exe    ← exe 便携版
├── repoharbor-v0.2.0-windows-x64-portable.zip    ← ZIP 便携版
├── repoharbor-v0.2.0-windows-x64-setup.exe      ← 安装向导
├── repoharbor-v0.2.0-linux-x64.tar.gz            ← Linux 包
└── repoharbor-v0.2.0-linux-x64-portable.zip      ← Linux ZIP
```

ZIP 便携版内部结构（解压后）：
```
repoharbor-v0.2.0-windows-x64/
├── repoharbor-server.exe
├── start.bat
└── README.txt
```

Linux .tar.gz 内部结构：
```
repoharbor-v0.2.0-linux-x64/
├── repoharbor-server
├── start.sh
├── repoharbor.desktop
└── README.txt
```

## 5. Inno Setup 安装向导设计

### 5.1 脚本文件: `scripts/installer/repoharbor.iss`

### 5.2 [Setup] 段

```pascal
[Setup]
AppName=RepoHarbor
AppVersion={#Version}
AppPublisher=RepoHarbor
AppURL=https://github.com/nichuanfang/RepoHarbor
DefaultDirName={autopf}\RepoHarbor
DefaultGroupName=RepoHarbor
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\
OutputBaseFilename=repoharbor-v{#Version}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64
```

关键设计：
- `PrivilegesRequiredOverridesAllowed=dialog`: 安装时弹窗让用户选择"当前用户"或"所有用户"
- `{autopf}`: 根据权限选择自动映射到 `%LOCALAPPDATA%\Programs` 或 `%ProgramFiles%`
- `Compression=lzma2` + `SolidCompression=yes`: 最大压缩率
- `ArchitecturesInstallIn64BitMode=x64`: 仅支持 64 位

### 5.3 [Files] 段

```pascal
[Files]
Source: "..\..\target\release\repoharbor-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion
```

### 5.4 [Icons] 段

```pascal
[Icons]
Name: "{group}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor-server.exe"
Name: "{group}\Uninstall RepoHarbor"; Filename: "{uninstallexe}"
Name: "{commondesktop}\RepoHarbor"; Filename: "{app}\start.bat"; Tasks: desktopicon
```

### 5.5 [Registry] 段

```pascal
[Registry]
; repoharbor:// protocol association
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: ""; ValueData: "URL:RepoHarbor Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\repoharbor\DefaultIcon"; ValueType: string; ValueData: "{app}\repoharbor-server.exe,0"
Root: HKCU; Subkey: "Software\Classes\repoharbor\shell\open\command"; ValueType: string; ValueData: "{app}\repoharbor-server.exe ""%1"""

; Autostart (optional, via Tasks)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RepoHarbor"; ValueData: "{app}\start.bat"; Tasks: autostart; Flags: uninsdeletevalue
```

### 5.6 [Tasks] 段

```pascal
[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加选项:"
Name: "autostart"; Description: "开机自启动"; GroupDescription: "附加选项:"
```

### 5.7 Code 段 — 卸载数据清理

```pascal
[Code]
function InitializeUninstall(): Boolean;
begin
  Result := True;
end;

procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
begin
  if CurUninstallStep = usPostUninstall then
  begin
    if MsgBox('是否删除用户数据（数据库和缓存）？', mbConfirmation, MB_YESNO) = IDYES then
    begin
      DelTree(ExpandConstant('{userappdata}\repoharbor'), True, True, True);
    end;
  end;
end;
```

### 5.8 数据目录初始化

```pascal
[Run]
Filename: "{cmd}"; Parameters: "/c if not exist ""%APPDATA%\repoharbor\cache"" mkdir ""%APPDATA%\repoharbor\cache"""; Flags: runhidden
```

### 5.9 ISCC.exe 集成

构建脚本检测 Inno Setup 安装路径：
1. 检查 `ISCC.exe` 是否在 PATH
2. 检查常见安装路径 `C:\Program Files (x86)\Inno Setup 6\ISCC.exe`
3. 如不可用，跳过安装向导制品并输出警告

### 5.10 代码签名预留

```pascal
; SignTool: signtool
; SignTool=msi_sign
```

当前注释，未来取消注释并配置签名工具即可。

## 6. Linux 桌面集成

### 6.1 .desktop 文件模板

```ini
[Desktop Entry]
Name=RepoHarbor
Comment=GitHub Repository Mirror Tool
Exec=/path/to/repoharbor-server --port 8080
Terminal=true
Type=Application
Categories=Development;Network;
MimeType=x-scheme-handler/repoharbor;
```

- `Terminal=true`: 服务需要终端输出
- `MimeType`: 注册 `repoharbor://` 协议
- `Exec` 路径需用户安装后手动修改为实际路径

### 6.2 start.sh 启动脚本

```bash
#!/bin/bash
cd "$(dirname "$0")"
PORT="${1:-8080}"
echo "RepoHarbor is starting..."
echo "Open http://localhost:$PORT in your browser."
echo "Press Ctrl+C to stop."
./repoharbor-server --port "$PORT"
```

## 7. 测试策略

| 测试项 | 方法 | 验证标准 |
|--------|------|----------|
| 体积优化 | 对比 release 二进制大小 | 减小 ≥ 40% |
| debug 不受影响 | `cargo build` 时间和体积 | 与优化前一致 |
| 制品命名 | 检查产出文件名 | 符合 `repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}` |
| Windows 三制品 | 运行 `build-release.ps1` | 产出 3 个文件 |
| Linux 两制品 | 运行 `build-release.sh` | 产出 2 个文件 |
| ZIP 便携版 | 解压验证 | 包含 exe + start.bat + README.txt |
| exe 便携版 | 直接运行 | 服务正常启动 |
| Inno Setup 安装 | 手动安装 | 快捷方式、协议、数据目录正确 |
| Inno Setup 卸载 | 手动卸载 | 数据清理弹窗正确 |
| Linux .desktop | 手动复制到 applications | 应用菜单出现 |

## 8. 边界条件

- **ISCC.exe 不可用**: 构建脚本跳过安装向导，产出其余制品并输出警告
- **前端未构建**: 构建脚本自动执行 `npm run build`
- **Rust 编译失败**: 构建脚本立即终止，不产出任何制品
- **dist 目录已存在**: 构建脚本清理后重建
- **ARM64 扩展**: 命名方案天然兼容，构建脚本 `--target` 参数预留

## 9. 文件清单

| 文件 | 操作 | 说明 |
|------|------|------|
| `Cargo.toml` | 修改 | 新增 `[profile.release]` |
| `scripts/build-release.ps1` | 重构 | 参数化多制品输出 |
| `scripts/build-release.sh` | 新增 | Linux 构建脚本 |
| `scripts/installer/repoharbor.iss` | 新增 | Inno Setup 脚本 |
| `scripts/installer/start.bat` | 新增 | 安装版启动脚本模板 |
| `scripts/installer/README.txt` | 新增 | 安装版用户文档 |
| `scripts/linux/repoharbor.desktop` | 新增 | Linux 桌面文件模板 |
| `scripts/linux/start.sh` | 新增 | Linux 启动脚本模板 |
| `README.md` | 修改 | 下载安装说明 + 构建指南 |
| `README.zh-CN.md` | 修改 | 对应中文内容 |

