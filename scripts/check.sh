#!/usr/bin/env bash
#
# One-shot repository check script.
#
# Runs every check required by AGENTS.md (Pre-commit Checklist) and
# .github/workflows/build-release.yml in a fixed order, plus frontend lint.
# Stops at the first failing step and exits with that step's exit code.
#
# The script can be invoked from any working directory; it resolves the
# repository root from its own location. It does not change build artifacts
# (no CARGO_TARGET_DIR / RUSTFLAGS / NODE_OPTIONS) and does not install any
# tools. On Windows, when CARGO_BUILD_JOBS is unset, cargo parallelism
# defaults to 4 to stay within the virtual-memory commit limit.

set -euo pipefail

# Resolve the repository root from this script's location.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR/.."

usage() {
    cat <<'EOF'
Usage: ./scripts/check.sh [--frontend-only | --rust-only | -h | --help]

Run all repository checks in a fixed order, stopping at the first failure.

  (no args)         run all checks: fmt, frontend deps/build/test/lint,
                    clippy, cargo test
  --frontend-only   run only the frontend checks: deps, build, test, lint
  --rust-only       run only the Rust checks: fmt, clippy, cargo test
  -h, --help        print this help and exit

Exit codes: 0 when all checks pass; the failing step's exit code (or 1)
on failure; 2 for a usage error (an unknown argument, more than one
argument, or --frontend-only combined with --rust-only).

On Windows, cargo parallelism defaults to 4 when CARGO_BUILD_JOBS is unset.
The script does not modify build artifacts.
EOF
}

# usage_error <message>
# Reports a usage error on stderr and exits with 2.
usage_error() {
    echo "Error: $1" >&2
    usage >&2
    exit 2
}

# At most one mode argument is accepted. --frontend-only and --rust-only
# are mutually exclusive modes, so passing both is rejected here as well.
if [ "$#" -gt 1 ]; then
    usage_error "expected at most one argument, got $#: $*"
fi

case "${1:-}" in
    "")
        steps=(fmt deps build frontend-test lint clippy cargo-test)
        ;;
    --frontend-only)
        steps=(deps build frontend-test lint)
        ;;
    --rust-only)
        steps=(fmt clippy cargo-test)
        ;;
    -h|--help)
        usage
        exit 0
        ;;
    *)
        usage_error "unknown argument: $1"
        ;;
esac

# On Windows the default cargo parallelism (one job per logical core) can
# exceed the virtual-memory commit limit while linking test binaries
# (os error 1455) and corrupt the shared build cache. Cap it unless the
# caller chose a value.
if [[ "${OS:-}" == "Windows_NT" && -z "${CARGO_BUILD_JOBS:-}" ]]; then
    export CARGO_BUILD_JOBS=4
    echo "    note: CARGO_BUILD_JOBS is unset on Windows; using 4"
fi

N=${#steps[@]}
current=0

# run_step <name> <dir> <command...>
# Runs <command> inside <dir>, reports timing, and exits on failure.
run_step() {
    local name="$1"
    local dir="$2"
    shift 2
    current=$((current + 1))
    echo "==> [$current/$N] $name: $*"
    local start=$SECONDS
    if (cd "$dir" && "$@"); then
        local elapsed=$((SECONDS - start))
        echo "    ok (${elapsed}s)"
    else
        local code=$?
        echo "    FAILED: $name (exit $code)"
        echo "Check failed at step $current/$N"
        if [ "$code" -eq 0 ]; then
            code=1
        fi
        exit "$code"
    fi
}

for step in "${steps[@]}"; do
    case "$step" in
        fmt)
            run_step "fmt" "." cargo fmt --all --check
            ;;
        deps)
            if [ -d "frontend/node_modules" ]; then
                # Count the skipped step so the final line stays "N/N".
                current=$((current + 1))
                echo "==> [$current/$N] deps: npm ci (frontend/node_modules exists, skipping)"
                echo "    ok (skipped)"
            else
                run_step "deps" "frontend" npm ci
            fi
            ;;
        build)
            run_step "build" "frontend" npm run build
            ;;
        frontend-test)
            run_step "frontend-test" "frontend" npm test
            ;;
        lint)
            run_step "lint" "frontend" npm run lint
            ;;
        clippy)
            run_step "clippy" "." cargo clippy --workspace --all-targets -- -D warnings
            ;;
        cargo-test)
            run_step "cargo-test" "." cargo test --workspace
            ;;
        *)
            echo "Error: unknown step '$step'" >&2
            exit 2
            ;;
    esac
done

echo "All checks passed ($N/$N)"
