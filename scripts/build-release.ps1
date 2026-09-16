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
    Default port for the launcher script. Defaults to 8427.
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
    [int]$Port = 8427,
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
    } elseif (Test-Path "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe") {
        $isccPath = "$env:LOCALAPPDATA\Programs\Inno Setup 6\ISCC.exe"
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
