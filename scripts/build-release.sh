#!/usr/bin/env bash
set -euo pipefail

# ─────────────────────────────────────────────────────────────────────
# RepoHarbor Release Build Script (Linux / macOS)
#
# Usage:
#   ./scripts/build-release.sh
#   ./scripts/build-release.sh --version 0.2.0 --port 3000
# ─────────────────────────────────────────────────────────────────────

VERSION="0.1.0"
PORT=8080

while [[ $# -gt 0 ]]; do
    case "$1" in
        --version) VERSION="$2"; shift 2 ;;
        --port)    PORT="$2";    shift 2 ;;
        *) echo "Unknown option: $1"; exit 1 ;;
    esac
done

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OS="$(uname -s)"
ARCH="$(uname -m)"

# Normalize platform name
case "$OS" in
    Linux*)  PLATFORM="linux" ;;
    Darwin*) PLATFORM="macos" ;;
    *) echo "Unsupported OS: $OS"; exit 1 ;;
esac

case "$ARCH" in
    x86_64|amd64) ARCH="x64" ;;
    arm64|aarch64) ARCH="arm64" ;;
    *) echo "Unsupported arch: $ARCH"; exit 1 ;;
esac

echo ""
echo "=========================================="
echo "  RepoHarbor Release Build ($PLATFORM-$ARCH)"
echo "=========================================="
echo ""

# ── 1. Check prerequisites ──────────────────────────────────────────
echo "[1/6] Checking prerequisites..."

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
echo "[2/6] Building frontend..."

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
echo "[3/6] Building Rust server (release)..."

cd "$ROOT"
cargo build --release -p repoharbor-server
BINARY="$ROOT/target/release/repoharbor-server"
if [ ! -f "$BINARY" ]; then
    echo "  ERROR: Binary not found: $BINARY"
    exit 1
fi
SIZE=$(du -h "$BINARY" | cut -f1)
echo "  Server binary: $SIZE"
echo ""

# ── 4. Prepare package directory ─────────────────────────────────────
echo "[4/6] Preparing package directory..."

PKG_NAME="repoharbor-$VERSION-$PLATFORM-$ARCH"
PKG_DIR="$ROOT/dist/$PKG_NAME"
rm -rf "$PKG_DIR"
mkdir -p "$PKG_DIR"

# Copy binary
cp "$BINARY" "$PKG_DIR/"

# Create launcher script
cat > "$PKG_DIR/start.sh" << LAUNCHER
#!/usr/bin/env bash
cd "\$(dirname "\$0")"
echo ""
echo "  RepoHarbor is starting..."
echo "  Open http://localhost:$PORT in your browser."
echo "  Press Ctrl+C to stop the server."
echo ""
./repoharbor-server --port $PORT
LAUNCHER
chmod +x "$PKG_DIR/start.sh"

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

SYSTEM REQUIREMENTS
-------------------
- $PLATFORM ($ARCH)
- Git must be installed (https://git-scm.com/)
  Private repositories require existing Git authentication.

DATA LOCATION
-------------
- Database: ~/.local/share/repoharbor/repoharbor.db  (Linux)
             ~/Library/Application Support/repoharbor/repoharbor.db  (macOS)
- Cache:    ~/.local/share/repoharbor/cache/  (Linux)
             ~/Library/Application Support/repoharbor/cache/  (macOS)

SUPPORT
-------
- Documentation: https://github.com/nichuanfang/RepoHarbor
- License: MIT
USERREADME

echo "  Package directory: $PKG_DIR"
echo ""

# ── 5. Create archive ────────────────────────────────────────────────
echo "[5/6] Creating archive..."

ARCHIVE="$ROOT/dist/$PKG_NAME.tar.gz"
cd "$ROOT/dist"
tar -czf "$ARCHIVE" "$PKG_NAME"
SIZE=$(du -h "$ARCHIVE" | cut -f1)
echo "  Archive: $ARCHIVE ($SIZE)"
echo ""

# ── 6. Done ───────────────────────────────────────────────────────────
echo "[6/6] Build complete!"
echo ""
echo "  Release package: $ARCHIVE"
echo "  Package contents:"
echo "    - repoharbor-server  (server binary with embedded UI)"
echo "    - start.sh           (launcher script)"
echo "    - README.txt         (user guide)"
echo ""
echo "  Users only need:"
echo "    1. Extract the archive"
echo "    2. Run start.sh"
echo "    3. Open the browser URL"
echo ""
