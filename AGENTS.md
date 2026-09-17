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
- `.claude/`, `.opencode/`, `.codex/`, `.trae/`, `.pi/`, `.openspec/`, `.worktrees/` — agent/tool state
- `*.log`, `*.log.err` — runtime logs
- `*.db`, `*.db-journal` — SQLite databases
- `target/`, `node_modules/`, `dist/` — build output
- `.env`, `.env.*` — secrets (except `.env.example`)
- Test execution reports — see "Test Artifacts Policy" below

## Commit Message Rules

Format: `<type>(<scope>): <subject>`
- Types: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
- Scopes: core, server, desktop, frontend, config, sync, releases, db, api, docs, deps, ui, installer, stats, workflow, scripts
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

## Pre-commit Checklist

1. Run `cargo fmt --check && cargo clippy -- -D warnings` (enforced by pre-commit hook)
2. Run `cargo test` (manual — run before PR)
3. Verify commit message is in English (enforced by commit-msg hook)
4. Stage specific files only: `git add <file1> <file2>` — never `git add .`
5. Check `git diff --staged` for secrets, debug statements, commented-out code
6. No `console.log` / `dbg!` / `println!` debug statements
