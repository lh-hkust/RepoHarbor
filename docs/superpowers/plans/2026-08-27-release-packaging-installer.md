---
change: release-packaging-installer
design-doc: docs/superpowers/specs/2026-08-27-release-packaging-installer-design.md
base-ref: ee3d5619491e0e64ee1b6e1bd72b010b6327b055
archived-with: 2026-08-28-release-packaging-installer
---

# Release Packaging Installer 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 RepoHarbor 建立完整的发布打包和安装程序系统，包括 Cargo 编译体积优化、参数化多制品构建脚本（Windows 三制品 + Linux 两制品）、Inno Setup 安装向导、Linux 桌面集成和文档更新。

**Architecture:** 在 `Cargo.toml` 新增 `[profile.release]` 体积优化段。重构 `build-release.ps1` 为参数化脚本，单次执行产出 Windows 三制品（exe 便携版、ZIP 便携版、Inno Setup 安装包）。重构 `build-release.sh` 产出 Linux 两制品（.tar.gz、ZIP 便携版）。Inno Setup 脚本提供自定义安装路径、快捷方式、协议关联、自启动、数据目录初始化和卸载清理。制品命名规范：`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`。

**Tech Stack:** Rust/Cargo (profile 优化)、PowerShell (Windows 构建脚本)、Bash (Linux 构建脚本)、Inno Setup/Pascal (安装向导)、Linux .desktop (桌面集成)

## Global Constraints

- 制品命名规范：`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`（version 带 `v` 前缀，platform 小写短名 `windows`/`linux`，arch 为 `x64`，variant 为 `setup`/`portable`）
- exe 便携版是 `repoharbor-server.exe` 的重命名副本，不是自解压档案，用户直接双击运行
- `[profile.release]` 仅影响 `cargo build --release`，debug 构建不受影响
- `codegen-units=1` 和 `lto=true` 会增加 release 编译时间 2-3x，可接受
- ISCC.exe 不可用时跳过安装向导制品，产出其余制品并输出警告
- 所有制品统一输出到 `dist/` 目录
- 不做 macOS 打包、不做 .deb/.rpm、不做代码签名（预留配置段）、不做 ARM64 构建（命名方案兼容）
- 前端通过 `rust-embed` 编译时嵌入，无独立静态资源文件
- 运行时数据存储在 `%APPDATA%\repoharbor\`（Windows）或 `~/.local/share/repoharbor/`（Linux）

archived-with: 2026-08-28-release-packaging-installer
---

## File Structure

| 文件 | 操作 | 职责 |
|------|------|------|
| `Cargo.toml` | 修改 | 新增 `[profile.release]` 体积优化段 |
| `scripts/installer/start.bat` | 新增 | 安装版 Windows 启动脚本（静态模板） |
| `scripts/installer/README.txt` | 新增 | 安装版用户文档 |
| `scripts/installer/repoharbor.iss` | 新增 | Inno Setup 安装向导脚本 |
| `scripts/linux/repoharbor.desktop` | 新增 | Linux 桌面文件模板 |
| `scripts/linux/start.sh` | 新增 | Linux 启动脚本模板 |
| `scripts/build-release.ps1` | 重构 | 参数化多制品 Windows 构建脚本 |
| `scripts/build-release.sh` | 重构 | 参数化多制品 Linux 构建脚本 |
| `README.md` | 修改 | 下载安装说明 + 构建指南更新 |
| `README.zh-CN.md` | 修改 | 对应中文内容更新 |

archived-with: 2026-08-28-release-packaging-installer
---

## Task 1: Cargo Profile 体积优化

**Files:**
- Modify: `Cargo.toml`

**Interfaces:**
- Produces: `[profile.release]` 段，使 `cargo build --release` 产出更小二进制

- [x] **Step 1: 记录优化前 release 二进制体积**

Run:
```bash
cargo build --release -p repoharbor-server
```

记录优化前二进制大小（Windows 下为 `target/release/repoharbor-server.exe`）：

```bash
# Windows (PowerShell)
(Get-Item target/release/repoharbor-server.exe).Length / 1MB
```

- [x] **Step 2: 在 Cargo.toml 末尾新增 [profile.release] 段**

在 `Cargo.toml` 文件末尾（`sha2 = "0.10"` 行之后）新增：

```toml

[profile.release]
strip = true
lto = true
opt-level = "z"
codegen-units = 1
```

- [x] **Step 3: 清理并重新编译 release 二进制**

Run:
```bash
cargo clean -p repoharbor-server
cargo build --release -p repoharbor-server
```

Expected: 编译成功，编译时间比之前长 2-3x（正常，因 LTO + codegen-units=1）

- [x] **Step 4: 验证 release 二进制体积减小 ≥ 40%**

Run:
```bash
# Windows (PowerShell)
(Get-Item target/release/repoharbor-server.exe).Length / 1MB
```

Expected: 体积比 Step 1 记录的值减小 ≥ 40%

- [x] **Step 5: 验证 debug 构建不受影响**

Run:
```bash
cargo build -p repoharbor-server
```

Expected: 编译成功，编译速度和二进制大小与优化前一致（`[profile.release]` 不影响 debug 构建）

- [x] **Step 6: 提交**

```bash
git add Cargo.toml
git commit -m "perf: add release profile with strip, LTO, opt-level=z, codegen-units=1"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 2: Windows 安装版支持文件

**Files:**
- Create: `scripts/installer/start.bat`
- Create: `scripts/installer/README.txt`

**Interfaces:**
- Produces: `scripts/installer/start.bat`（安装版启动脚本，被 ISS [Files] 段引用）
- Produces: `scripts/installer/README.txt`（安装版用户文档，被 ISS [Files] 段引用）

- [x] **Step 1: 创建 scripts/installer/ 目录**

Run:
```bash
mkdir -p scripts/installer
```

- [x] **Step 2: 创建安装版 start.bat**

创建文件 `scripts/installer/start.bat`：

```bat
@echo off
title RepoHarbor
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:8080 in your browser.
echo  Press Ctrl+C to stop the server.
echo.
repoharbor-server.exe --port 8080
pause
```

- [x] **Step 3: 创建安装版 README.txt**

创建文件 `scripts/installer/README.txt`：

```text
========================================
  RepoHarbor
  GitHub Repository Mirror Tool
========================================

GETTING STARTED
---------------

1. Use the Start Menu shortcut or Desktop shortcut to launch RepoHarbor.
   (Or run: repoharbor-server.exe --port 8080)

2. Open http://localhost:8080 in your browser.

3. Click "Add Root" to select a local folder for mirroring.

4. Click "Add Sources" and paste GitHub repository URLs.

5. Click "Sync" on an item, review the preview, and confirm.

SYSTEM REQUIREMENTS
-------------------
- Windows 10 or later (64-bit)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: %APPDATA%\repoharbor\repoharbor.db
- Cache:    %APPDATA%\repoharbor\cache\

UNINSTALL
---------
- Use "Uninstall RepoHarbor" from Start Menu or Settings > Apps.
- You will be asked whether to delete user data (database and cache).

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
```

- [x] **Step 4: 提交**

```bash
git add scripts/installer/start.bat scripts/installer/README.txt
git commit -m "feat: add installer support files (start.bat, README.txt)"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 3: Inno Setup 安装向导脚本

**Files:**
- Create: `scripts/installer/repoharbor.iss`

**Interfaces:**
- Consumes: `scripts/installer/start.bat`（Task 2 产出）
- Consumes: `scripts/installer/README.txt`（Task 2 产出）
- Consumes: `target/release/repoharbor-server.exe`（Task 1 产出）
- Produces: `dist/repoharbor-v{version}-windows-x64-setup.exe`（被 build-release.ps1 调用 ISCC 编译产出）

- [x] **Step 1: 创建 Inno Setup 脚本文件**

创建文件 `scripts/installer/repoharbor.iss`：

```pascal
; ─────────────────────────────────────────────────────────────────────
; RepoHarbor Inno Setup Installer Script
;
; Usage:
;   iscc /DVersion="0.2.0" scripts\installer\repoharbor.iss
;
; Output: dist/repoharbor-v{Version}-windows-x64-setup.exe
; ─────────────────────────────────────────────────────────────────────

#ifndef Version
  #define Version "0.1.0"
#endif

[Setup]
AppName=RepoHarbor
AppVersion={#Version}
AppPublisher=RepoHarbor
AppURL=https://github.com/nichuanfang/RepoHarbor
DefaultDirName={autopf}\RepoHarbor
DefaultGroupName=RepoHarbor
PrivilegesRequiredOverridesAllowed=dialog
OutputDir=..\..\dist
OutputBaseFilename=repoharbor-v{#Version}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesInstallIn64BitMode=x64
UninstallDisplayIcon={app}\repoharbor-server.exe

; Code signing (reserved for future use)
; SignTool=signtool
; SignTool=msi_sign

[Files]
Source: "..\..\target\release\repoharbor-server.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "start.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "README.txt"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\RepoHarbor"; Filename: "{app}\start.bat"; IconFilename: "{app}\repoharbor-server.exe"
Name: "{group}\Uninstall RepoHarbor"; Filename: "{uninstallexe}"
Name: "{commondesktop}\RepoHarbor"; Filename: "{app}\start.bat"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "创建桌面快捷方式"; GroupDescription: "附加选项:"
Name: "autostart"; Description: "开机自启动"; GroupDescription: "附加选项:"

[Registry]
; repoharbor:// protocol association
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: ""; ValueData: "URL:RepoHarbor Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\repoharbor"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\repoharbor\DefaultIcon"; ValueType: string; ValueData: "{app}\repoharbor-server.exe,0"
Root: HKCU; Subkey: "Software\Classes\repoharbor\shell\open\command"; ValueType: string; ValueData: "{app}\repoharbor-server.exe ""%1"""

; Autostart (optional, via Tasks)
Root: HKCU; Subkey: "Software\Microsoft\Windows\CurrentVersion\Run"; ValueType: string; ValueName: "RepoHarbor"; ValueData: "{app}\start.bat"; Tasks: autostart; Flags: uninsdeletevalue

[Run]
; Initialize data directory on install
Filename: "{cmd}"; Parameters: "/c if not exist ""%APPDATA%\repoharbor\cache"" mkdir ""%APPDATA%\repoharbor\cache"""; Flags: runhidden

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

- [x] **Step 2: 验证 ISS 文件语法（如 ISCC.exe 可用）**

Run:
```bash
# 检查 ISCC.exe 是否在 PATH
where ISCC.exe 2>nul || echo "ISCC.exe not in PATH"

# 检查常见安装路径
if exist "C:\Program Files (x86)\Inno Setup 6\ISCC.exe" (
  echo "Found ISCC.exe at C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
) else (
  echo "ISCC.exe not found - skip syntax check, will be tested in Task 5"
)
```

如果 ISCC.exe 可用，运行语法检查：
```bash
"C:\Program Files (x86)\Inno Setup 6\ISCC.exe" /Q scripts\installer\repoharbor.iss
```

Expected: 编译成功，在 `dist/` 目录生成 `repoharbor-v0.1.0-windows-x64-setup.exe`。如果 ISCC.exe 不可用，跳过此步，在 Task 5 中集成测试。

- [x] **Step 3: 提交**

```bash
git add scripts/installer/repoharbor.iss
git commit -m "feat: add Inno Setup installer script with shortcuts, protocol association, autostart, data dir init, uninstall cleanup"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 4: Linux 桌面集成文件

**Files:**
- Create: `scripts/linux/repoharbor.desktop`
- Create: `scripts/linux/start.sh`

**Interfaces:**
- Produces: `scripts/linux/repoharbor.desktop`（被 build-release.sh 复制到 .tar.gz 包）
- Produces: `scripts/linux/start.sh`（被 build-release.sh 复制到 .tar.gz 包和 ZIP 包）

- [x] **Step 1: 创建 scripts/linux/ 目录**

Run:
```bash
mkdir -p scripts/linux
```

- [x] **Step 2: 创建 .desktop 文件模板**

创建文件 `scripts/linux/repoharbor.desktop`：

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

- [x] **Step 3: 创建 Linux 启动脚本模板**

创建文件 `scripts/linux/start.sh`：

```bash
#!/bin/bash
cd "$(dirname "$0")"
PORT="${1:-8080}"
echo ""
echo "  RepoHarbor is starting..."
echo "  Open http://localhost:$PORT in your browser."
echo "  Press Ctrl+C to stop the server."
echo ""
./repoharbor-server --port "$PORT"
```

- [x] **Step 4: 设置 start.sh 可执行权限**

Run:
```bash
chmod +x scripts/linux/start.sh
```

- [x] **Step 5: 提交**

```bash
git add scripts/linux/repoharbor.desktop scripts/linux/start.sh
git commit -m "feat: add Linux desktop integration files (.desktop template, start.sh)"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 5: 重构 Windows 构建脚本

**Files:**
- Modify: `scripts/build-release.ps1`（完全重构）

**Interfaces:**
- Consumes: `scripts/installer/repoharbor.iss`（Task 3 产出）
- Consumes: `scripts/installer/start.bat`（Task 2 产出）
- Consumes: `scripts/installer/README.txt`（Task 2 产出）
- Consumes: `target/release/repoharbor-server.exe`（Task 1 产出）
- Produces: `dist/repoharbor-v{version}-windows-x64-portable.exe`
- Produces: `dist/repoharbor-v{version}-windows-x64-portable.zip`
- Produces: `dist/repoharbor-v{version}-windows-x64-setup.exe`（ISCC.exe 可用时）

- [x] **Step 1: 重写 build-release.ps1**

用以下内容完全替换 `scripts/build-release.ps1`：

```powershell
#Requires -Version 5.1
<#
.SYNOPSIS
    Build RepoHarbor release artifacts for Windows.
.DESCRIPTION
    Builds the frontend and Rust server, then produces three artifacts:
    1. Portable exe (renamed binary)
    2. Portable ZIP (binary + start.bat + README.txt)
    3. Setup exe (Inno Setup installer, if ISCC.exe is available)
.PARAMETER Version
    Version string for artifact names. Defaults to "0.1.0".
.PARAMETER Port
    Default port for the launcher script. Defaults to 8080.
.PARAMETER Target
    Rust compilation target (reserved for future cross-compilation).
.PARAMETER SkipInstaller
    Skip Inno Setup compilation even if ISCC.exe is available.
.EXAMPLE
    .\scripts\build-release.ps1
    .\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
    .\scripts\build-release.ps1 -Version "0.2.0" -SkipInstaller
#>
param(
    [string]$Version = "0.1.0",
    [int]$Port = 8080,
    [string]$Target = "x86_64-pc-windows-msvc",
    [switch]$SkipInstaller
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot/.."

Write-Host ""
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "  RepoHarbor Release Build (Windows)" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""

# ── 1. Check prerequisites ──────────────────────────────────────────
Write-Host "[1/8] Checking prerequisites..." -ForegroundColor Yellow

if (-not (Get-Command rustc -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: Rust is not installed." -ForegroundColor Red
    Write-Host "  Install from: https://rustup.rs/" -ForegroundColor Red
    exit 1
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: Node.js is not installed." -ForegroundColor Red
    Write-Host "  Install from: https://nodejs.org/" -ForegroundColor Red
    exit 1
}
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: Git is not installed." -ForegroundColor Red
    Write-Host "  Install from: https://git-scm.com/" -ForegroundColor Red
    exit 1
}

# Detect ISCC.exe
$isccPath = $null
if (-not $SkipInstaller) {
    $isccCmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
    if ($isccCmd) {
        $isccPath = $isccCmd.Source
    } elseif (Test-Path "C:\Program Files (x86)\Inno Setup 6\ISCC.exe") {
        $isccPath = "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
    }
}

Write-Host "  Rust:  $(rustc --version)"
Write-Host "  Node:  $(node --version)"
Write-Host "  Git:   $(git --version)"
if ($isccPath) {
    Write-Host "  ISCC:  $isccPath" -ForegroundColor Green
} else {
    Write-Host "  ISCC:  not found (setup.exe will be skipped)" -ForegroundColor DarkYellow
}
Write-Host ""

# ── 2. Build frontend ───────────────────────────────────────────────
Write-Host "[2/8] Building frontend..." -ForegroundColor Yellow

Push-Location "$root/frontend"
try {
    if (-not (Test-Path "node_modules")) {
        Write-Host "  Installing npm dependencies..."
        npm install --silent
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }
    Write-Host "  Building frontend (tsc + vite)..."
    npm run build
    if ($LASTEXITCODE -ne 0) { throw "npm run build failed" }
    Write-Host "  Frontend built to frontend/dist/" -ForegroundColor Green
} finally {
    Pop-Location
}
Write-Host ""

# ── 3. Build server ──────────────────────────────────────────────────
Write-Host "[3/8] Building Rust server (release)..." -ForegroundColor Yellow

Push-Location $root
try {
    cargo build --release -p repoharbor-server
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
    $binary = "$root/target/release/repoharbor-server.exe"
    if (-not (Test-Path $binary)) { throw "Binary not found: $binary" }
    $size = [math]::Round((Get-Item $binary).Length / 1MB, 1)
    Write-Host "  Server binary: $size MB" -ForegroundColor Green
} finally {
    Pop-Location
}
Write-Host ""

# ── 4. Prepare dist directory ───────────────────────────────────────
Write-Host "[4/8] Preparing dist directory..." -ForegroundColor Yellow

$distDir = "$root/dist"
if (-not (Test-Path $distDir)) { New-Item -ItemType Directory -Path $distDir -Force | Out-Null }

$pkgName = "repoharbor-v$Version-windows-x64-portable"
$pkgDir = "$distDir/$pkgName"
if (Test-Path $pkgDir) { Remove-Item $pkgDir -Recurse -Force }
New-Item -ItemType Directory -Path $pkgDir -Force | Out-Null

Write-Host "  Package directory: $pkgDir" -ForegroundColor Green
Write-Host ""

# ── 5. Create portable exe (renamed binary) ──────────────────────────
Write-Host "[5/8] Creating portable exe..." -ForegroundColor Yellow

$portableExeName = "repoharbor-v$Version-windows-x64-portable.exe"
$portableExePath = "$distDir/$portableExeName"
Copy-Item "$root/target/release/repoharbor-server.exe" $portableExePath -Force
$portableExeSize = [math]::Round((Get-Item $portableExePath).Length / 1MB, 1)
Write-Host "  Portable exe: $portableExePath ($portableExeSize MB)" -ForegroundColor Green
Write-Host ""

# ── 6. Create portable ZIP ───────────────────────────────────────────
Write-Host "[6/8] Creating portable ZIP..." -ForegroundColor Yellow

# Copy binary to package dir
Copy-Item "$root/target/release/repoharbor-server.exe" "$pkgDir/"

# Create launcher script
$launcher = @"
@echo off
title RepoHarbor
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:$Port in your browser.
echo  Press Ctrl+C to stop the server.
echo.
repoharbor-server.exe --port $Port
pause
"@
Set-Content -Path "$pkgDir/start.bat" -Value $launcher -Encoding ASCII

# Create user README
$userReadme = @"
========================================
  RepoHarbor v$Version
  GitHub Repository Mirror Tool
========================================

GETTING STARTED
---------------

1. Double-click start.bat to launch the server.
   (Or run: repoharbor-server.exe --port $Port)

2. Open http://localhost:$Port in your browser.

3. Click "Add Root" to select a local folder for mirroring.

4. Click "Add Sources" and paste GitHub repository URLs.

5. Click "Sync" on an item, review the preview, and confirm.

SYSTEM REQUIREMENTS
-------------------
- Windows 10 or later (64-bit)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: %APPDATA%\repoharbor\repoharbor.db
- Cache:    %APPDATA%\repoharbor\cache\

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
"@
Set-Content -Path "$pkgDir/README.txt" -Value $userReadme -Encoding UTF8

# Create ZIP
$zipPath = "$distDir/$pkgName.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
Compress-Archive -Path "$pkgDir/*" -DestinationPath $zipPath
$zipSize = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
Write-Host "  Portable ZIP: $zipPath ($zipSize MB)" -ForegroundColor Green
Write-Host ""

# ── 7. Create setup exe (Inno Setup) ────────────────────────────────
Write-Host "[7/8] Creating setup exe..." -ForegroundColor Yellow

$setupExeName = "repoharbor-v$Version-windows-x64-setup.exe"
$setupExePath = "$distDir/$setupExeName"

if ($isccPath -and -not $SkipInstaller) {
    Push-Location "$root/scripts/installer"
    try {
        & $isccPath "/DVersion=$Version" "repoharbor.iss" 2>&1 | ForEach-Object { Write-Host "  $_" }
        if ($LASTEXITCODE -ne 0) { throw "ISCC compilation failed" }
        if (Test-Path $setupExePath) {
            $setupSize = [math]::Round((Get-Item $setupExePath).Length / 1MB, 1)
            Write-Host "  Setup exe: $setupExePath ($setupSize MB)" -ForegroundColor Green
        } else {
            Write-Host "  WARNING: Setup exe not found at expected path" -ForegroundColor DarkYellow
        }
    } finally {
        Pop-Location
    }
} else {
    Write-Host "  Skipped: ISCC.exe not available or -SkipInstaller specified" -ForegroundColor DarkYellow
}
Write-Host ""

# ── 8. Done ───────────────────────────────────────────────────────────
Write-Host "[8/8] Build complete!" -ForegroundColor Green
Write-Host ""
Write-Host "  Artifacts in dist/:" -ForegroundColor White
Write-Host "    - $portableExeName ($portableExeSize MB)" -ForegroundColor White
Write-Host "    - $pkgName.zip ($zipSize MB)" -ForegroundColor White
if (Test-Path $setupExePath) {
    $setupSize = [math]::Round((Get-Item $setupExePath).Length / 1MB, 1)
    Write-Host "    - $setupExeName ($setupSize MB)" -ForegroundColor White
}
Write-Host ""
```

- [x] **Step 2: 验证脚本参数帮助**

Run:
```bash
Get-Help .\scripts\build-release.ps1
```

Expected: 显示 SYNOPSIS、DESCRIPTION、PARAMETERS 等帮助信息

- [x] **Step 3: 运行完整构建（带版本号）**

Run:
```bash
.\scripts\build-release.ps1 -Version "0.2.0"
```

Expected: 
- 前端构建成功
- Rust release 编译成功
- `dist/repoharbor-v0.2.0-windows-x64-portable.exe` 生成
- `dist/repoharbor-v0.2.0-windows-x64-portable.zip` 生成
- 如果 ISCC.exe 可用：`dist/repoharbor-v0.2.0-windows-x64-setup.exe` 生成
- 如果 ISCC.exe 不可用：输出跳过警告，其余两制品正常产出

- [x] **Step 4: 验证 ZIP 便携版内部结构**

Run:
```bash
# 解压验证
Expand-Archive -Path "dist/repoharbor-v0.2.0-windows-x64-portable.zip" -DestinationPath "dist/zip-check" -Force
Get-ChildItem "dist/repoharbor-v0.2.0-windows-x64-portable/"
```

Expected: 包含 `repoharbor-server.exe`、`start.bat`、`README.txt`，所有文件位于同一目录层级

- [x] **Step 5: 验证 exe 便携版可直接运行**

Run:
```bash
# 启动 exe 便携版（手动在浏览器打开 http://localhost:8080 验证后 Ctrl+C 停止）
Start-Process "dist/repoharbor-v0.2.0-windows-x64-portable.exe"
```

Expected: 服务正常启动，浏览器可访问 `http://localhost:8080`

- [x] **Step 6: 清理测试文件**

Run:
```bash
Remove-Item -Recurse -Force "dist/zip-check" -ErrorAction SilentlyContinue
```

- [x] **Step 7: 提交**

```bash
git add scripts/build-release.ps1
git commit -m "feat: refactor build-release.ps1 for multi-artifact output (portable exe, portable zip, setup exe)"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 6: 重构 Linux 构建脚本

**Files:**
- Modify: `scripts/build-release.sh`（完全重构）

**Interfaces:**
- Consumes: `scripts/linux/repoharbor.desktop`（Task 4 产出）
- Consumes: `scripts/linux/start.sh`（Task 4 产出）
- Consumes: `target/release/repoharbor-server`（Task 1 产出）
- Produces: `dist/repoharbor-v{version}-linux-x64.tar.gz`
- Produces: `dist/repoharbor-v{version}-linux-x64-portable.zip`

- [x] **Step 1: 重写 build-release.sh**

用以下内容完全替换 `scripts/build-release.sh`：

```bash
#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────────────────────────
# RepoHarbor Release Build Script (Linux)
#
# Produces two artifacts:
# 1. .tar.gz archive (binary + start.sh + .desktop + README.txt)
# 2. Portable ZIP (binary + start.sh + README.txt)
#
# Usage:
#   ./scripts/build-release.sh
#   ./scripts/build-release.sh --version 0.2.0 --port 3000
#   ./scripts/build-release.sh --version 0.2.0 --target x86_64-unknown-linux-gnu
# ─────────────────────────────────────────────────────────────────────

VERSION="0.1.0"
PORT=8080
TARGET=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --version) VERSION="$2"; shift 2 ;;
        --port)    PORT="$2";    shift 2 ;;
        --target)  TARGET="$2";  shift 2 ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PLATFORM="linux"
ARCH="x64"

echo ""
echo "=========================================="
echo "  RepoHarbor Release Build ($PLATFORM-$ARCH)"
echo "=========================================="
echo ""

# ── 1. Check prerequisites ──────────────────────────────────────────
echo "[1/7] Checking prerequisites..."

if ! command -v rustc &>/dev/null; then
    echo "  ERROR: Rust is not installed."
    echo "  Install from: https://rustup.rs/"
    exit 1
fi
if ! command -v node &>/dev/null; then
    echo "  ERROR: Node.js is not installed."
    echo "  Install from: https://nodejs.org/"
    exit 1
fi
if ! command -v git &>/dev/null; then
    echo "  ERROR: Git is not installed."
    exit 1
fi

echo "  Rust:  $(rustc --version)"
echo "  Node:  $(node --version)"
echo "  Git:   $(git --version)"
echo ""

# ── 2. Build frontend ───────────────────────────────────────────────
echo "[2/7] Building frontend..."

cd "$ROOT/frontend"
if [ ! -d "node_modules" ]; then
    echo "  Installing npm dependencies..."
    npm install --silent
fi
echo "  Building frontend (tsc + vite)..."
npm run build
echo "  Frontend built to frontend/dist/"
echo ""

# ── 3. Build server ──────────────────────────────────────────────────
echo "[3/7] Building Rust server (release)..."

cd "$ROOT"
if [ -n "$TARGET" ]; then
    cargo build --release --target "$TARGET" -p repoharbor-server
    BINARY="$ROOT/target/$TARGET/release/repoharbor-server"
else
    cargo build --release -p repoharbor-server
    BINARY="$ROOT/target/release/repoharbor-server"
fi
if [ ! -f "$BINARY" ]; then
    echo "  ERROR: Binary not found: $BINARY"
    exit 1
fi
SIZE=$(du -h "$BINARY" | cut -f1)
echo "  Server binary: $SIZE"
echo ""

# ── 4. Prepare dist directory ───────────────────────────────────────
echo "[4/7] Preparing dist directory..."

DIST_DIR="$ROOT/dist"
mkdir -p "$DIST_DIR"

PKG_NAME="repoharbor-v$VERSION-$PLATFORM-$ARCH"
PKG_DIR="$DIST_DIR/$PKG_NAME"
rm -rf "$PKG_DIR"
mkdir -p "$PKG_DIR"

echo "  Package directory: $PKG_DIR"
echo ""

# ── 5. Create .tar.gz archive ───────────────────────────────────────
echo "[5/7] Creating .tar.gz archive..."

# Copy binary
cp "$BINARY" "$PKG_DIR/"

# Copy start.sh from template
cp "$ROOT/scripts/linux/start.sh" "$PKG_DIR/start.sh"
chmod +x "$PKG_DIR/start.sh"

# Copy .desktop template
cp "$ROOT/scripts/linux/repoharbor.desktop" "$PKG_DIR/"

# Create user README
cat > "$PKG_DIR/README.txt" << USERREADME
========================================
  RepoHarbor v$VERSION
  GitHub Repository Mirror Tool
========================================

GETTING STARTED
---------------

1. Run start.sh to launch the server.
   (Or run: ./repoharbor-server --port $PORT)

2. Open http://localhost:$PORT in your browser.

3. Click "Add Root" to select a local folder for mirroring.

4. Click "Add Sources" and paste GitHub repository URLs.

5. Click "Sync" on an item, review the preview, and confirm.

DESKTOP INTEGRATION
-------------------
- Copy repoharbor.desktop to ~/.local/share/applications/
- Edit the Exec line to point to the actual binary path
- For autostart, copy to ~/.config/autostart/

SYSTEM REQUIREMENTS
-------------------
- Linux ($ARCH)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: ~/.local/share/repoharbor/repoharbor.db
- Cache:    ~/.local/share/repoharbor/cache/

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
USERREADME

# Create .tar.gz
ARCHIVE="$DIST_DIR/$PKG_NAME.tar.gz"
cd "$DIST_DIR"
tar -czf "$ARCHIVE" "$PKG_NAME"
SIZE=$(du -h "$ARCHIVE" | cut -f1)
echo "  Archive: $ARCHIVE ($SIZE)"
echo ""

# ── 6. Create portable ZIP ───────────────────────────────────────────
echo "[6/7] Creating portable ZIP..."

ZIP_PKG_DIR="$DIST_DIR/$PKG_NAME-portable"
rm -rf "$ZIP_PKG_DIR"
mkdir -p "$ZIP_PKG_DIR"

# Copy binary
cp "$BINARY" "$ZIP_PKG_DIR/"

# Copy start.sh from template
cp "$ROOT/scripts/linux/start.sh" "$ZIP_PKG_DIR/start.sh"
chmod +x "$ZIP_PKG_DIR/start.sh"

# Create portable README (without desktop integration section)
cat > "$ZIP_PKG_DIR/README.txt" << PORTABLEREADME
========================================
  RepoHarbor v$VERSION (Portable)
  GitHub Repository Mirror Tool
========================================

GETTING STARTED
---------------

1. Run start.sh to launch the server.
   (Or run: ./repoharbor-server --port $PORT)

2. Open http://localhost:$PORT in your browser.

3. Click "Add Root" to select a local folder for mirroring.

4. Click "Add Sources" and paste GitHub repository URLs.

5. Click "Sync" on an item, review the preview, and confirm.

SYSTEM REQUIREMENTS
-------------------
- Linux ($ARCH)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: ~/.local/share/repoharbor/repoharbor.db
- Cache:    ~/.local/share/repoharbor/cache/

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
PORTABLEREADME

# Create ZIP
ZIP_PATH="$DIST_DIR/$PKG_NAME-portable.zip"
cd "$DIST_DIR"
if command -v zip &>/dev/null; then
    zip -r -q "$ZIP_PATH" "$(basename "$ZIP_PKG_DIR")"
else
    python3 -c "
import zipfile, os
with zipfile.ZipFile('$ZIP_PATH', 'w', zipfile.ZIP_DEFLATED) as zf:
    for root_dir, dirs, files in os.walk('$(basename "$ZIP_PKG_DIR")'):
        for file in files:
            filepath = os.path.join(root_dir, file)
            zf.write(filepath, filepath)
"
fi
rm -rf "$ZIP_PKG_DIR"
SIZE=$(du -h "$ZIP_PATH" | cut -f1)
echo "  Portable ZIP: $ZIP_PATH ($SIZE)"
echo ""

# ── 7. Done ───────────────────────────────────────────────────────────
echo "[7/7] Build complete!"
echo ""
echo "  Artifacts in dist/:"
echo "    - $(basename "$ARCHIVE") ($(du -h "$ARCHIVE" | cut -f1))"
echo "    - $(basename "$ZIP_PATH") ($SIZE)"
echo ""
```

- [x] **Step 2: 设置可执行权限**

Run:
```bash
chmod +x scripts/build-release.sh
```

- [x] **Step 3: 验证脚本参数解析**

Run:
```bash
./scripts/build-release.sh --help 2>&1 || true
```

Expected: 显示 "Unknown option: --help" 并退出（脚本不实现 --help，但参数解析正常工作）

- [x] **Step 4: 运行完整构建（带版本号）**

Run:
```bash
./scripts/build-release.sh --version 0.2.0
```

Expected:
- 前端构建成功
- Rust release 编译成功
- `dist/repoharbor-v0.2.0-linux-x64.tar.gz` 生成
- `dist/repoharbor-v0.2.0-linux-x64-portable.zip` 生成

- [x] **Step 5: 验证 .tar.gz 内部结构**

Run:
```bash
tar -tzf dist/repoharbor-v0.2.0-linux-x64.tar.gz
```

Expected: 包含 `repoharbor-server`、`start.sh`、`repoharbor.desktop`、`README.txt`，所有文件位于 `repoharbor-v0.2.0-linux-x64/` 目录下

- [x] **Step 6: 验证 ZIP 便携版内部结构**

Run:
```bash
unzip -l dist/repoharbor-v0.2.0-linux-x64-portable.zip
```

Expected: 包含 `repoharbor-server`、`start.sh`、`README.txt`

- [x] **Step 7: 提交**

```bash
git add scripts/build-release.sh
git commit -m "feat: refactor build-release.sh for multi-artifact output (.tar.gz + portable zip)"
```

archived-with: 2026-08-28-release-packaging-installer
---

## Task 7: README 文档更新

**Files:**
- Modify: `README.md`
- Modify: `README.zh-CN.md`

**Interfaces:**
- Consumes: 制品命名规范和构建脚本参数（Task 5、Task 6 产出）

- [x] **Step 1: 更新 README.md 下载安装说明**

在 `README.md` 中，找到 `### Quick Install` 部分（约第 87-99 行），替换为：

```markdown
### Quick Install

1. Go to the [Releases page](../../releases) (or run `scripts/build-release.ps1` / `scripts/build-release.sh` to build locally).
2. Download the artifact for your platform:

   **Windows (three variants):**
   - `repoharbor-v0.2.0-windows-x64-setup.exe` — Installer with shortcuts, protocol association, and autostart
   - `repoharbor-v0.2.0-windows-x64-portable.exe` — Single executable, just double-click to run
   - `repoharbor-v0.2.0-windows-x64-portable.zip` — ZIP archive with launcher script

   **Linux (two variants):**
   - `repoharbor-v0.2.0-linux-x64.tar.gz` — Archive with binary, launcher, and .desktop file
   - `repoharbor-v0.2.0-linux-x64-portable.zip` — ZIP archive with binary and launcher

3. **Windows installer:** Run the setup exe and follow the wizard.
   **Windows portable:** Extract ZIP and run `start.bat`, or just run the portable `.exe`.
   **Linux:** Extract the archive and run `./start.sh`.

4. Open `http://localhost:8080` in your browser.

> **Private repositories:** Ensure Git can already authenticate on your machine (SSH keys or credential helper). RepoHarbor does not store any tokens.
```

- [x] **Step 2: 更新 README.md 构建指南**

在 `README.md` 中，找到 `### Build Release Package` 部分（约第 202-222 行），替换为：

```markdown
### Build Release Package

Use the build scripts to create distributable artifacts for end users:

```bash
# Windows (PowerShell) — produces 3 artifacts:
#   1. portable exe (renamed binary)
#   2. portable zip (binary + start.bat + README.txt)
#   3. setup exe (Inno Setup installer, if ISCC.exe is available)
.\scripts\build-release.ps1

# Linux (Bash) — produces 2 artifacts:
#   1. .tar.gz archive (binary + start.sh + .desktop + README.txt)
#   2. portable zip (binary + start.sh + README.txt)
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# Custom version and port:
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# Skip Inno Setup installer (Windows):
.\scripts\build-release.ps1 -SkipInstaller
```

Artifacts are output to `dist/` with naming convention:
`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

**Windows prerequisites for installer:**
- [Inno Setup 6](https://jrsoftware.org/isdl.php) — required for `setup.exe` (optional, script skips if not found)

**Linux prerequisites for ZIP:**
- `zip` command or Python 3 (one of them must be available)
```

- [x] **Step 3: 更新 README.zh-CN.md 下载安装说明**

在 `README.zh-CN.md` 中，找到 `### 快速安装` 部分（约第 87-99 行），替换为：

```markdown
### 快速安装

1. 前往 [Releases 页面](../../releases) 下载（或运行 `scripts/build-release.ps1` / `scripts/build-release.sh` 本地构建）。
2. 下载对应平台的制品：

   **Windows（三种制品）：**
   - `repoharbor-v0.2.0-windows-x64-setup.exe` — 安装向导，含快捷方式、协议关联、开机自启动
   - `repoharbor-v0.2.0-windows-x64-portable.exe` — 单文件可执行，双击即用
   - `repoharbor-v0.2.0-windows-x64-portable.zip` — ZIP 压缩包，含启动脚本

   **Linux（两种制品）：**
   - `repoharbor-v0.2.0-linux-x64.tar.gz` — 压缩包，含二进制、启动脚本和 .desktop 桌面文件
   - `repoharbor-v0.2.0-linux-x64-portable.zip` — ZIP 压缩包，含二进制和启动脚本

3. **Windows 安装版：** 运行 setup.exe 按向导安装。
   **Windows 便携版：** 解压 ZIP 运行 `start.bat`，或直接运行便携版 `.exe`。
   **Linux：** 解压后运行 `./start.sh`。

4. 在浏览器中打开 `http://localhost:8080`。

> **私有仓库：** 确保本机 Git 已能认证（SSH 密钥或凭据助手）。RepoHarbor 不存储任何 token。
```

- [x] **Step 4: 更新 README.zh-CN.md 构建指南**

在 `README.zh-CN.md` 中，找到 `### 构建发行包` 部分（约第 202-222 行），替换为：

```markdown
### 构建发行包

使用构建脚本创建面向终端用户的可分发制品：

```bash
# Windows (PowerShell) — 产出 3 个制品：
#   1. 便携版 exe（重命名的二进制）
#   2. 便携版 ZIP（二进制 + start.bat + README.txt）
#   3. 安装向导 exe（Inno Setup，需 ISCC.exe）
.\scripts\build-release.ps1

# Linux (Bash) — 产出 2 个制品：
#   1. .tar.gz 压缩包（二进制 + start.sh + .desktop + README.txt）
#   2. 便携版 ZIP（二进制 + start.sh + README.txt）
chmod +x scripts/build-release.sh
./scripts/build-release.sh

# 自定义版本号和端口：
.\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
./scripts/build-release.sh --version 0.2.0 --port 3000

# 跳过 Inno Setup 安装向导（Windows）：
.\scripts\build-release.ps1 -SkipInstaller
```

制品输出到 `dist/` 目录，命名规范：
`repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

**安装向导前置条件（Windows）：**
- [Inno Setup 6](https://jrsoftware.org/isdl.php) — 生成 `setup.exe` 所需（可选，脚本检测不到时自动跳过）

**ZIP 前置条件（Linux）：**
- `zip` 命令或 Python 3（两者之一即可）
```

- [x] **Step 5: 验证 README 渲染**

Run:
```bash
# 检查 Markdown 格式无明显错误
grep -c '```' README.md
grep -c '```' README.zh-CN.md
```

Expected: 代码块数量为偶数（开闭配对）

- [x] **Step 6: 提交**

```bash
git add README.md README.zh-CN.md
git commit -m "docs: update README with release packaging artifacts, naming convention, and build guide"
```

archived-with: 2026-08-28-release-packaging-installer
---

## 验证清单

完成所有任务后，执行以下端到端验证：

- [x] **Windows 三制品验证：** 运行 `.\scripts\build-release.ps1 -Version "0.2.0"`，确认 `dist/` 目录包含：
  - `repoharbor-v0.2.0-windows-x64-portable.exe`
  - `repoharbor-v0.2.0-windows-x64-portable.zip`
  - `repoharbor-v0.2.0-windows-x64-setup.exe`（如 ISCC.exe 可用）

- [x] **Linux 两制品验证：** 运行 `./scripts/build-release.sh --version 0.2.0`，确认 `dist/` 目录包含：
  - `repoharbor-v0.2.0-linux-x64.tar.gz`
  - `repoharbor-v0.2.0-linux-x64-portable.zip`

- [x] **制品命名规范验证：** 所有制品文件名符合 `repoharbor-v{version}-{platform}-{arch}-{variant}.{ext}`

- [x] **体积优化验证：** release 二进制体积比优化前减小 ≥ 40%

- [x] **debug 构建验证：** `cargo build -p repoharbor-server` 编译速度和体积与优化前一致

