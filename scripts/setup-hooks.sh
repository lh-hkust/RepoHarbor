#!/bin/sh
# Configures git to use the shared .githooks/ directory
set -e

REPO_ROOT=$(git rev-parse --show-toplevel)
HOOKS_DIR="$REPO_ROOT/.githooks"

if [ ! -d "$HOOKS_DIR" ]; then
    echo "ERROR: .githooks/ directory not found at $HOOKS_DIR" >&2
    exit 1
fi

git config core.hooksPath "$HOOKS_DIR"
chmod +x "$HOOKS_DIR"/* 2>/dev/null || true

echo "Git hooks configured: $HOOKS_DIR"
echo "Active hooks:"
ls -1 "$HOOKS_DIR" | sed 's/^/  - /'
