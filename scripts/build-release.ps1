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
    Version string for artifact names. Defaults to version from Cargo.toml.
.PARAMETER Port
    Default port for the launcher script. Defaults to 8427.
.PARAMETER Target
    Rust compilation target (reserved for future cross-compilation).
.PARAMETER SkipInstaller
    Skip Inno Setup compilation even if ISCC.exe is available.
.PARAMETER SkipBuild
    Skip frontend and cargo build steps (use when builds were done separately).
.PARAMETER IsccPath
    Explicit path to ISCC.exe (Inno Setup Compiler). If not provided, the script
    will try to detect it via PATH, registry, and common install paths.
.PARAMETER AutoInstallIscc
    Automatically install Inno Setup via winget if not found, without prompting.
.PARAMETER PackageManager
    Package manager to use: 'pnpm' (default) or 'npm'. If the selected manager
    is not available, falls back to the other.
.EXAMPLE
    .\scripts\build-release.ps1
    .\scripts\build-release.ps1 -Version "0.6.2" -Port 3000
    .\scripts\build-release.ps1 -Version "0.6.2" -SkipInstaller
    .\scripts\build-release.ps1 -SkipBuild
    .\scripts\build-release.ps1 -IsccPath "C:\Program Files (x86)\Inno Setup 6\ISCC.exe"
    .\scripts\build-release.ps1 -AutoInstallIscc
    .\scripts\build-release.ps1 -PackageManager npm
#>
param(
    [string]$Version,
    [int]$Port = 8427,
    [string]$Target = "x86_64-pc-windows-msvc",
    [string]$IsccPath,
    [switch]$SkipInstaller,
    [switch]$SkipBuild,
    [switch]$AutoInstallIscc,
    [ValidateSet('pnpm','npm')]
    [string]$PackageManager = 'pnpm'
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot/.."

# Read version from Cargo.toml if not explicitly provided
if (-not $Version) {
    try {
        $defaultVersion = (cargo metadata --no-deps --format-version 1 2>$null | ConvertFrom-Json).packages | Where-Object { $_.name -eq "repoharbor-server" } | Select-Object -ExpandProperty version
    } catch { $defaultVersion = $null }
    if (-not $defaultVersion) { $defaultVersion = "0.6.2" }
    [string]$Version = $defaultVersion
}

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

# Select package manager (pnpm preferred, fallback to npm)
$usePnpm = $false
if ($PackageManager -eq 'pnpm') {
    if (Get-Command pnpm -ErrorAction SilentlyContinue) {
        $usePnpm = $true
    } else {
        Write-Host "  pnpm not found, falling back to npm" -ForegroundColor DarkYellow
        $PackageManager = 'npm'
    }
}
if ($PackageManager -eq 'npm' -and -not (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "  ERROR: Neither pnpm nor npm is available." -ForegroundColor Red
    exit 1
}

# Detect ISCC.exe
if (-not $SkipInstaller) {
    if (-not $IsccPath) {
        # a) Check if ISCC.exe is on PATH
        $isccCmd = Get-Command ISCC.exe -ErrorAction SilentlyContinue
        if ($isccCmd) {
            $IsccPath = $isccCmd.Source
        }

        # b) Check registry for any Inno Setup version (5, 6, 7, etc.)
        if (-not $IsccPath) {
            $regRoots = @(
                "HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
                "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
                "HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
            )
            foreach ($regRoot in $regRoots) {
                $innoKeys = Get-ChildItem $regRoot -ErrorAction SilentlyContinue | Where-Object { $_.Name -match "Inno Setup" }
                foreach ($key in $innoKeys) {
                    $installPath = (Get-ItemProperty -Path $key.PSPath -ErrorAction SilentlyContinue).InstallLocation
                    if ($installPath) {
                        $candidate = Join-Path $installPath "ISCC.exe"
                        if (Test-Path $candidate) {
                            $IsccPath = $candidate
                            break
                        }
                    }
                }
                if ($IsccPath) { break }
            }
        }

        # c) Search common install paths with wildcard for any version (5.x, 6.x, 7.x)
        if (-not $IsccPath) {
            $searchPatterns = @(
                "${env:ProgramFiles(x86)}\Inno Setup *\ISCC.exe",
                "$env:ProgramFiles\Inno Setup *\ISCC.exe",
                "$env:LOCALAPPDATA\Programs\Inno Setup *\ISCC.exe",
                "$env:ProgramData\chocolatey\bin\ISCC.exe"
            )
            foreach ($pattern in $searchPatterns) {
                $found = Get-Item $pattern -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
                if ($found) {
                    $IsccPath = $found.FullName
                    break
                }
            }
        }

        # d) Search via winget list
        if (-not $IsccPath -and (Get-Command winget -ErrorAction SilentlyContinue)) {
            $wingetResult = winget list --id JRSoftware.InnoSetup --accept-source-agreements 2>$null
            if ($LASTEXITCODE -eq 0 -and $wingetResult -match "Inno Setup") {
                # winget installed but we still need to find ISCC.exe path
                # Re-check common paths after winget install
                foreach ($pattern in $searchPatterns) {
                    $found = Get-Item $pattern -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
                    if ($found) {
                        $IsccPath = $found.FullName
                        break
                    }
                }
            }
        }

        # e) Interactive prompt or auto-install
        if (-not $IsccPath) {
            if ($AutoInstallIscc) {
                Write-Host "  Inno Setup not found. Auto-installing via winget..." -ForegroundColor Yellow
                $installResult = Install-InnoSetup
                if ($installResult) {
                    $IsccPath = $installResult
                }
            } elseif (-not $SkipInstaller) {
                Write-Host ""
                Write-Host "  Inno Setup (ISCC.exe) was not found on this system." -ForegroundColor DarkYellow
                Write-Host "  The setup.exe installer artifact will be skipped." -ForegroundColor DarkYellow
                Write-Host ""
                Write-Host "  Options:" -ForegroundColor White
                Write-Host "    [1] Install Inno Setup now via winget (recommended)" -ForegroundColor White
                Write-Host "    [2] Specify ISCC.exe path manually" -ForegroundColor White
                Write-Host "    [3] Skip installer and continue with portable build only" -ForegroundColor White
                Write-Host "    [4] Cancel build" -ForegroundColor White
                Write-Host ""
                $choice = Read-Host "  Select option [1-4] (default: 3)"

                switch ($choice) {
                    "1" {
                        $installResult = Install-InnoSetup
                        if ($installResult) {
                            $IsccPath = $installResult
                        } else {
                            Write-Host "  Inno Setup installation failed. Continuing without installer." -ForegroundColor DarkYellow
                        }
                    }
                    "2" {
                        $manualPath = Read-Host "  Enter full path to ISCC.exe"
                        if ($manualPath -and (Test-Path $manualPath)) {
                            $IsccPath = $manualPath
                        } else {
                            Write-Host "  Path not valid: $manualPath" -ForegroundColor Red
                            Write-Host "  Continuing without installer." -ForegroundColor DarkYellow
                        }
                    }
                    "4" {
                        Write-Host "  Build cancelled by user." -ForegroundColor Red
                        exit 1
                    }
                    default {
                        Write-Host "  Skipping installer." -ForegroundColor DarkYellow
                    }
                }
            }
        }
    }
}

Write-Host "  Rust:   $(rustc --version)"
Write-Host "  Node:   $(node --version)"
Write-Host "  Git:    $(git --version)"
Write-Host "  PkgMgr: $PackageManager" -ForegroundColor Green
if ($IsccPath) {
    Write-Host "  ISCC:   $IsccPath" -ForegroundColor Green
} else {
    Write-Host "  ISCC:   not found (setup.exe will be skipped)" -ForegroundColor DarkYellow
}
Write-Host ""

# ── 2. Build frontend ───────────────────────────────────────────────
if ($SkipBuild) {
    Write-Host "[2/8] Skipping frontend build (-SkipBuild)" -ForegroundColor DarkYellow
} else {
    Write-Host "[2/8] Building frontend..." -ForegroundColor Yellow

    Push-Location "$root/frontend"
    try {
        if ($usePnpm) {
            Write-Host "  Installing dependencies via pnpm (clean)..."
            if (Test-Path "pnpm-lock.yaml") {
                pnpm install --frozen-lockfile
            } else {
                pnpm install
            }
            if ($LASTEXITCODE -ne 0) {
                Write-Host "  pnpm install failed (EBUSY symlink issue on Windows?), falling back to npm..." -ForegroundColor DarkYellow
                Remove-Item node_modules -Recurse -Force -ErrorAction SilentlyContinue
                npm ci --silent
                if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
            }
        } else {
            Write-Host "  Installing dependencies via npm (clean)..."
            npm ci --silent
            if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
        }
        Write-Host "  Building frontend (tsc + vite)..."
        if ($usePnpm -and (Test-Path "node_modules/.pnpm")) {
            pnpm run build
        } else {
            npm run build
        }
        if ($LASTEXITCODE -ne 0) { throw "frontend build failed" }
        Write-Host "  Frontend built to frontend/dist/" -ForegroundColor Green
    } finally {
        Pop-Location
    }
}
Write-Host ""

# ── 3. Build server ──────────────────────────────────────────────────
if ($SkipBuild) {
    Write-Host "[3/8] Skipping Rust server build (-SkipBuild)" -ForegroundColor DarkYellow
    $binary = "$root/target/release/repoharbor-server.exe"
    if (-not (Test-Path $binary)) { throw "Binary not found: $binary (build it first or remove -SkipBuild)" }
} else {
    Write-Host "[3/8] Building Rust server (release)..." -ForegroundColor Yellow

    Push-Location $root
    try {
        cargo build --release -p repoharbor-server
        if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
        $binary = "$root/target/release/repoharbor-server.exe"
        if (-not (Test-Path $binary)) { throw "Binary not found: $binary" }
    } finally {
        Pop-Location
    }
}
$size = [math]::Round((Get-Item $binary).Length / 1MB, 1)
Write-Host "  Server binary: $size MB" -ForegroundColor Green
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

# Copy icon resources
Copy-Item "$root/scripts/installer/repoharbor.ico" "$pkgDir/" -ErrorAction SilentlyContinue
Copy-Item "$root/scripts/installer/repoharbor-syncing.ico" "$pkgDir/" -ErrorAction SilentlyContinue
Copy-Item "$root/scripts/installer/repoharbor-error.ico" "$pkgDir/" -ErrorAction SilentlyContinue
Copy-Item "$root/scripts/installer/repoharbor-paused.ico" "$pkgDir/" -ErrorAction SilentlyContinue

# Create launcher script
$launcher = @"
@echo off
title RepoHarbor
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:$Port in your browser.
echo.
start /b repoharbor-server.exe --port $Port
"@
Set-Content -Path "$pkgDir/start.bat" -Value $launcher -Encoding ASCII

# Create user README
$userReadme = @"
========================================
  RepoHarbor v$Version
  Git Repository Mirror & Sync Tool
  Git 仓库镜像与同步工具
========================================

GETTING STARTED / 快速开始
---------------------------

1. Double-click start.bat to launch the server.
   (Or run: repoharbor-server.exe --port $Port)
   双击 start.bat 启动服务器。
   （或运行：repoharbor-server.exe --port $Port）

2. Open http://localhost:$Port in your browser.
   在浏览器中打开 http://localhost:$Port。

3. Click "Add Dock" to create a local dock for mirroring.
   点击"添加渡口"创建用于镜像的本地渡口。

4. Click "Add Repository" and paste Git repository URLs.
   点击"添加仓库"并粘贴 Git 仓库 URL。

5. Click "Sync" on an item, review the preview, and confirm.
   点击项目的"同步"，预览变更后确认。

SYSTEM REQUIREMENTS / 系统要求
------------------------------
- Windows 10 or later (64-bit) / Windows 10 或更高版本（64 位）
- Git must be installed (https://git-scm.com/)
  必须安装 Git（https://git-scm.com/）
  Private repositories require existing Git authentication.
  私有仓库需要现有的 Git 身份验证。

DATA LOCATION / 数据位置
-----------------------
- Database: %APPDATA%\repoharbor\repoharbor.db
  数据库：%APPDATA%\repoharbor\repoharbor.db
- Cache:    %APPDATA%\repoharbor\cache\
  缓存：   %APPDATA%\repoharbor\cache\

SUPPORT / 支持
--------------
- Documentation: https://github.com/nichuanfang/RepoHarbor
  文档：https://github.com/nichuanfang/RepoHarbor
- License: MIT
  许可证：MIT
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

if ($IsccPath -and -not $SkipInstaller) {
    Push-Location "$root/scripts/installer"
    try {
        & $IsccPath "/DVersion=$Version" "repoharbor.iss" 2>&1 | ForEach-Object { Write-Host "  $_" }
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

# Generate SHA256 checksums
$checksumsFile = Join-Path $distDir "SHA256SUMS.txt"
if (Test-Path $checksumsFile) { Remove-Item $checksumsFile -Force }
Get-ChildItem $distDir -File | ForEach-Object {
    $hash = (Get-FileHash $_.FullName -Algorithm SHA256).Hash
    "$hash  $($_.Name)" | Add-Content $checksumsFile
}
Write-Host "  Generated SHA256 checksums: $checksumsFile" -ForegroundColor Green
Write-Host ""

Write-Host "  Artifacts in dist/:" -ForegroundColor White
Write-Host "    - $portableExeName ($portableExeSize MB)" -ForegroundColor White
Write-Host "    - $pkgName.zip ($zipSize MB)" -ForegroundColor White
if (Test-Path $setupExePath) {
    $setupSize = [math]::Round((Get-Item $setupExePath).Length / 1MB, 1)
    Write-Host "    - $setupExeName ($setupSize MB)" -ForegroundColor White
}
Write-Host ""


# ── Helper: Install Inno Setup ───────────────────────────────────────
function Install-InnoSetup {
    <#
    .SYNOPSIS
    Installs Inno Setup via winget and returns the path to ISCC.exe.
    #>
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Write-Host "  winget is not available. Please install Inno Setup manually:" -ForegroundColor Red
        Write-Host "    https://jrsoftware.org/isdl.php" -ForegroundColor Red
        return $null
    }

    Write-Host "  Installing Inno Setup via winget..." -ForegroundColor Yellow
    winget install --id JRSoftware.InnoSetup --accept-package-agreements --accept-source-agreements 2>&1 | ForEach-Object { Write-Host "  $_" }
    if ($LASTEXITCODE -ne 0) {
        Write-Host "  winget install failed. Please install Inno Setup manually:" -ForegroundColor Red
        Write-Host "    https://jrsoftware.org/isdl.php" -ForegroundColor Red
        return $null
    }

    # Refresh PATH and search for ISCC.exe
    $env:PATH = [System.Environment]::GetEnvironmentVariable("PATH", "Machine") + ";" + [System.Environment]::GetEnvironmentVariable("PATH", "User")

    $searchPatterns = @(
        "${env:ProgramFiles(x86)}\Inno Setup *\ISCC.exe",
        "$env:ProgramFiles\Inno Setup *\ISCC.exe",
        "$env:LOCALAPPDATA\Programs\Inno Setup *\ISCC.exe"
    )
    foreach ($pattern in $searchPatterns) {
        $found = Get-Item $pattern -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1
        if ($found) {
            Write-Host "  Inno Setup installed: $($found.FullName)" -ForegroundColor Green
            return $found.FullName
        }
    }

    Write-Host "  Inno Setup installed but ISCC.exe not found in expected locations." -ForegroundColor Red
    return $null
}