#Requires -Version 5.1
<#
.SYNOPSIS
    Build RepoHarbor release package for Windows.
.DESCRIPTION
    Builds the frontend and Rust server, then packages them into a
    zip archive ready for end-user distribution.
.PARAMETER Version
    Version string for the package name. Defaults to "0.1.0".
.PARAMETER Port
    Default port the launcher script will use. Defaults to 8080.
.EXAMPLE
    .\scripts\build-release.ps1
    .\scripts\build-release.ps1 -Version "0.2.0" -Port 3000
#>
param(
    [string]$Version = "0.1.0",
    [int]$Port = 8080
)

$ErrorActionPreference = "Stop"
$root = Resolve-Path "$PSScriptRoot/.."

Write-Host ""
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "  RepoHarbor Release Build (Windows)" -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan
Write-Host ""

# ── 1. Check prerequisites ──────────────────────────────────────────
Write-Host "[1/6] Checking prerequisites..." -ForegroundColor Yellow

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

$rustVer = (rustc --version)
$nodeVer = (node --version)
Write-Host "  Rust: $rustVer"
Write-Host "  Node: $nodeVer"
Write-Host "  Git:  $(git --version)"
Write-Host ""

# ── 2. Build frontend ───────────────────────────────────────────────
Write-Host "[2/6] Building frontend..." -ForegroundColor Yellow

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
Write-Host "[3/6] Building Rust server (release)..." -ForegroundColor Yellow

Push-Location $root
try {
    cargo build --release -p repomirror-server
    if ($LASTEXITCODE -ne 0) { throw "cargo build failed" }
    $binary = "$root/target/release/repomirror-server.exe"
    if (-not (Test-Path $binary)) { throw "Binary not found: $binary" }
    $size = [math]::Round((Get-Item $binary).Length / 1MB, 1)
    Write-Host "  Server binary: $size MB" -ForegroundColor Green
} finally {
    Pop-Location
}
Write-Host ""

# ── 4. Prepare package directory ─────────────────────────────────────
Write-Host "[4/6] Preparing package directory..." -ForegroundColor Yellow

$pkgName = "repomirror-$Version-windows-x64"
$pkgDir = "$root/dist/$pkgName"

if (Test-Path $pkgDir) { Remove-Item $pkgDir -Recurse -Force }
New-Item -ItemType Directory -Path $pkgDir -Force | Out-Null

# Copy binary
Copy-Item "$root/target/release/repomirror-server.exe" "$pkgDir/"

# Create launcher script
$launcher = @"
@echo off
title RepoHarbor
echo.
echo  RepoHarbor is starting...
echo  Open http://localhost:$Port in your browser.
echo  Press Ctrl+C to stop the server.
echo.
repomirror-server.exe --port $Port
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
   (Or run: repomirror-server.exe --port $Port)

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
- Database: %APPDATA%\repomirror\repomirror.db
- Cache:    %APPDATA%\repomirror\cache\

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
"@
Set-Content -Path "$pkgDir/README.txt" -Value $userReadme -Encoding UTF8

Write-Host "  Package directory: $pkgDir" -ForegroundColor Green
Write-Host ""

# ── 5. Create archive ────────────────────────────────────────────────
Write-Host "[5/6] Creating zip archive..." -ForegroundColor Yellow

$zipPath = "$root/dist/$pkgName.zip"
if (Test-Path $zipPath) { Remove-Item $zipPath -Force }

Compress-Archive -Path "$pkgDir/*" -DestinationPath $zipPath
$zipSize = [math]::Round((Get-Item $zipPath).Length / 1MB, 1)
Write-Host "  Archive: $zipPath ($zipSize MB)" -ForegroundColor Green
Write-Host ""

# ── 6. Done ───────────────────────────────────────────────────────────
Write-Host "[6/6] Build complete!" -ForegroundColor Green
Write-Host ""
Write-Host "  Release package: $zipPath" -ForegroundColor White
Write-Host "  Package contents:" -ForegroundColor White
Write-Host "    - repomirror-server.exe  (server binary with embedded UI)" -ForegroundColor White
Write-Host "    - start.bat              (launcher script)" -ForegroundColor White
Write-Host "    - README.txt             (user guide)" -ForegroundColor White
Write-Host ""
Write-Host "  Users only need:" -ForegroundColor White
Write-Host "    1. Extract the zip" -ForegroundColor White
Write-Host "    2. Run start.bat" -ForegroundColor White
Write-Host "    3. Open the browser URL" -ForegroundColor White
Write-Host ""
