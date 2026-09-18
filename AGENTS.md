# AI Agent Guidelines

## Quick Reference

### Build Commands
- Rust: `cargo build --release -p repoharbor-server`
- Frontend: `cd frontend && npm ci && npm run build`
- Frontend tests: `cd frontend && npm test`
- Tests: `cargo test`
- Formatting: `cargo fmt`
- Lint: `cargo clippy -- -D warnings`

### Default Port
**8427** (mnemonic: "HARB" on phone keypad). See docs/explanation/design-philosophy.md for rationale.

### Do NOT Commit
- `.comet/`, `.superpowers/`, `.test-data/` — agent/workflow state
- `.claude/`, `.opencode/`, `.codex/`, `.trae/`, `.pi/`, `.openspec/`, `.worktrees/`, `.codegraph/` — agent/tool state
- `*.skill`, `*.skill/` — skill definitions
- `*.log`, `*.log.err` — runtime logs
- `*.db`, `*.db-journal` — SQLite databases
- `target/`, `node_modules/`, `dist/` — build output
- `.env`, `.env.*` — secrets (except `.env.example`)
- Test execution reports — see "Test Artifacts Policy" below

## Commit Message Rules

Format: `<type>(<scope>): <subject>`
- Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
- Scopes: core, server, desktop, frontend, config, sync, releases, db, api, docs, deps, ui, mui, installer, stats, workflow, scripts
- English ONLY, imperative mood, lowercase first letter, max 72 chars, no trailing period
- No merge commits. Use squash merge via PR.
- See: docs/contributing/contributing.md for full rules.

## i18n Policy

RepoHarbor uses **bilingual documentation** (English + Chinese):
- **English** (default): no suffix — e.g., `getting-started.md`
- **Chinese**: `.zh-CN.md` suffix — e.g., `getting-started.zh-CN.md`
- When updating docs, update BOTH language versions
- README.md (English) links to English docs; README.zh-CN.md links to Chinese docs
- See: docs/contributing/contributing.md#internationalization for details

## Test Artifacts Policy

| Artifact Type | Committed? | Location |
|---------------|-----------|----------|
| Test case definitions | Yes | `docs/integration-tests/**/sit-cases-*.md`, `e2e-test-cases.md` |
| Test execution reports | **No** | `docs/integration-tests/**/*-report*.md`, `round*.md`, `test-report.md` |
| Test utility scripts | Yes | `docs/internal/sit/*.ps1` |
| Test runtime logs | **No** | `*.log`, `*.log.err`, `*.csv` |
| Internal test reports | **No** | `docs/internal/test-report-*.md`, `docs/internal/test-reports/`, `docs/internal/sit/sit-reporter-*.md` |

## Pre-commit Checklist

1. Run `cargo fmt --check && cargo clippy -- -D warnings` (enforced by pre-commit hook)
2. Run `cargo test` (manual — run before PR)
3. Run `cd frontend && npm run build` (manual — if frontend changed)
4. Verify commit message is in English (enforced by commit-msg hook)
5. Stage specific files only: `git add <file1> <file2>` — never `git add .`
6. Check `git diff --staged` for secrets, debug statements, commented-out code, `console.log` / `dbg!` / `println!`
