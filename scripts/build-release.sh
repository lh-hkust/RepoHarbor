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
#   ./scripts/build-release.sh --version 0.6.0 --port 3000
#   ./scripts/build-release.sh --version 0.6.0 --target x86_64-unknown-linux-gnu
# ─────────────────────────────────────────────────────────────────────

VERSION=""
PORT=8427
TARGET=""
PKG_MGR=""

while [[ $# -gt 0 ]]; do
    case "$1" in
        --version) VERSION="$2"; shift 2 ;;
        --port)    PORT="$2";    shift 2 ;;
        --target)  TARGET="$2";  shift 2 ;;
        --pkg-mgr) PKG_MGR="$2"; shift 2 ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

# Read version from Cargo.toml if not explicitly provided
if [[ -z "$VERSION" ]]; then
    DEFAULT_VERSION=$(cargo metadata --no-deps --format-version 1 2>/dev/null | jq -r '.packages[] | select(.name == "repoharbor-server") | .version' 2>/dev/null || true)
    VERSION="${DEFAULT_VERSION:-0.6.0}"
fi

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

# Select package manager (pnpm preferred, fallback to npm)
if [[ -z "$PKG_MGR" ]]; then
    if command -v pnpm &>/dev/null; then
        PKG_MGR="pnpm"
    elif command -v npm &>/dev/null; then
        PKG_MGR="npm"
    else
        echo "  ERROR: Neither pnpm nor npm is installed."
        exit 1
    fi
fi

echo "  Rust:   $(rustc --version)"
echo "  Node:   $(node --version)"
echo "  Git:    $(git --version)"
echo "  PkgMgr: $PKG_MGR"
echo ""

# ── 2. Build frontend ───────────────────────────────────────────────
echo "[2/7] Building frontend..."

cd "$ROOT/frontend"
if [[ "$PKG_MGR" == "pnpm" ]]; then
    echo "  Installing dependencies via pnpm (clean)..."
    if [[ -f pnpm-lock.yaml ]]; then
        PNPM_INSTALL_ARGS="--frozen-lockfile"
    else
        PNPM_INSTALL_ARGS=""
    fi
    if ! pnpm install $PNPM_INSTALL_ARGS 2>&1; then
        echo "  pnpm install failed, falling back to npm..."
        rm -rf node_modules
        npm ci --silent
    fi
else
    echo "  Installing dependencies via npm (clean)..."
    npm ci --silent
fi
echo "  Building frontend (tsc + vite)..."
if [[ "$PKG_MGR" == "pnpm" && -d "node_modules/.pnpm" ]]; then
    pnpm run build
else
    npm run build
fi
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
  Git Repository Mirror & Sync Tool
  Git 仓库镜像与同步工具
========================================

GETTING STARTED / 快速开始
---------------------------

1. Run start.sh to launch the server.
   (Or run: ./repoharbor-server --port $PORT)
   运行 start.sh 启动服务器。
   （或运行：./repoharbor-server --port $PORT）

2. Open http://localhost:$PORT in your browser.
   在浏览器中打开 http://localhost:$PORT。

3. Click "Add Dock" to create a local dock for mirroring.
   点击"添加渡口"创建用于镜像的本地渡口。

4. Click "Add Repository" and paste Git repository URLs.
   点击"添加仓库"并粘贴 Git 仓库 URL。

5. Click "Sync" on an item, review the preview, and confirm.
   点击项目的"同步"，预览变更后确认。

DESKTOP INTEGRATION / 桌面集成
-------------------------------
- Copy repoharbor.desktop to ~/.local/share/applications/
  将 repoharbor.desktop 复制到 ~/.local/share/applications/
- Edit the Exec line to point to the actual binary path
  编辑 Exec 行以指向实际的二进制文件路径
- For autostart, copy to ~/.config/autostart/
  如需开机自启，复制到 ~/.config/autostart/

SYSTEM REQUIREMENTS / 系统要求
------------------------------
- Linux ($ARCH) / Linux ($ARCH)
- Git must be installed (https://git-scm.com/)
  必须安装 Git（https://git-scm.com/）
  Private repositories require existing Git authentication.
  私有仓库需要现有的 Git 身份验证。

DATA LOCATION / 数据位置
-----------------------
- Database: ~/.local/share/repoharbor/repoharbor.db
  数据库：~/.local/share/repoharbor/repoharbor.db
- Cache:    ~/.local/share/repoharbor/cache/
  缓存：   ~/.local/share/repoharbor/cache/

SUPPORT / 支持
--------------
- Documentation: https://github.com/nichuanfang/RepoHarbor
  文档：https://github.com/nichuanfang/RepoHarbor
- License: MIT
  许可证：MIT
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
  Git Repository Mirror & Sync Tool
  Git 仓库镜像与同步工具
========================================

GETTING STARTED / 快速开始
---------------------------

1. Run start.sh to launch the server.
   (Or run: ./repoharbor-server --port $PORT)
   运行 start.sh 启动服务器。
   （或运行：./repoharbor-server --port $PORT）

2. Open http://localhost:$PORT in your browser.
   在浏览器中打开 http://localhost:$PORT。

3. Click "Add Dock" to create a local dock for mirroring.
   点击"添加渡口"创建用于镜像的本地渡口。

4. Click "Add Repository" and paste Git repository URLs.
   点击"添加仓库"并粘贴 Git 仓库 URL。

5. Click "Sync" on an item, review the preview, and confirm.
   点击项目的"同步"，预览变更后确认。

SYSTEM REQUIREMENTS / 系统要求
------------------------------
- Linux ($ARCH) / Linux ($ARCH)
- Git must be installed (https://git-scm.com/)
  必须安装 Git（https://git-scm.com/）
  Private repositories require existing Git authentication.
  私有仓库需要现有的 Git 身份验证。

DATA LOCATION / 数据位置
-----------------------
- Database: ~/.local/share/repoharbor/repoharbor.db
  数据库：~/.local/share/repoharbor/repoharbor.db
- Cache:    ~/.local/share/repoharbor/cache/
  缓存：   ~/.local/share/repoharbor/cache/

SUPPORT / 支持
--------------
- Documentation: https://github.com/nichuanfang/RepoHarbor
  文档：https://github.com/nichuanfang/RepoHarbor
- License: MIT
  许可证：MIT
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

# Generate SHA256 checksums
cd "$DIST_DIR"
rm -f SHA256SUMS.txt
sha256sum * > SHA256SUMS.txt
echo "  Generated SHA256 checksums"
echo ""

echo "  Artifacts in dist/:"
echo "    - $(basename "$ARCHIVE") ($(du -h "$ARCHIVE" | cut -f1))"
echo "    - $(basename "$ZIP_PATH") ($SIZE)"
echo ""
