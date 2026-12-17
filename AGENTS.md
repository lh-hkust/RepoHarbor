# AI Agent Guidelines

## Quick Reference

### Build Commands
- Rust: `cargo build --release -p repoharbor-server`
- Frontend: `cd frontend && npm ci && npm run build`
- Frontend tests: `cd frontend && npm test`
- Tests: `cargo test`
- Formatting: `cargo fmt`
- Lint: `cargo clippy -- -D warnings`
- Check all (fmt + frontend + clippy + tests): `./scripts/check.sh`

### Default Port
**8427** (mnemonic: "HARB" on phone keypad). See docs/explanation/design-philosophy.md for rationale.

### Do NOT Commit
- `.comet/` (except `.comet/config.yaml` — shared project config), `.superpowers/`, `.test-data/` — agent/workflow state
- `.claude/`, `.opencode/`, `.codex/`, `.trae/`, `.pi/`, `.openspec/`, `.worktrees/`, `.worktree/`, `.codegraph/`, `.agents/` — agent/tool state
- `*.skill`, `*.skill/` — skill definitions
- `*.log`, `*.log.err` — runtime logs
- `*_stderr.txt`, `*_stdout.txt` — runtime logs
- `CLAUDE.md` — agent config
- `*.db`, `*.db-journal` — SQLite databases
- `target/`, `node_modules/`, `dist/` — build output
- `.env`, `.env.*` — secrets (except `.env.example`)
- Test execution reports — see "Test Artifacts Policy" below

## Worktree & Branch Management

### Rules

| Rule | Detail |
|------|--------|
| **Directory** | All worktrees go under `.worktrees/` (already in .gitignore) |
| **Naming** | Worktree directory name = branch name without `<type>/` prefix, kebab-case |
| **No suffixes** | No date/time/sequence/random suffixes — `.worktrees/sync-engine` ✅ \| `.worktrees/2024-12-10-sync` ❌ \| `.worktrees/tmp-debug` ❌ |
| **Creation** | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` |
| **Parallel isolation** | Multi-session parallel work MUST use worktree isolation — never share the same working directory |

**Naming examples:**
- `feature/sync-engine` → `.worktrees/sync-engine`
- `fix/windows-path` → `.worktrees/windows-path`

### Worktree Lifecycle

| Phase | Action | Checkpoint |
|-------|--------|------------|
| Create | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` | Directory under `.worktrees/`; name matches branch (kebab-case) |
| Develop | Commit in worktree; don't switch branches across worktrees | `git fetch origin` before starting to align base |
| Merge | PR squash-merge to `main` | Squash commit message follows conventional commit format |
| Cleanup | Remove worktree, delete branch, clean build cache | Worktree removed; branches deleted; `target/` cleaned |

### Cleanup Checklist (DoD)

- [ ] PR squash-merged to `main`
- [ ] `git worktree remove .worktrees/<name>`
- [ ] Remote branch deleted: `git push origin --delete <type>/<name>`
- [ ] Local branch deleted: `git branch -d <type>/<name>`
- [ ] Build cache cleaned (Rust `target/` can be several GB for debug builds)

### Rust `target/` Note

Each worktree has its own `target/` directory (Rust build cache), which can consume **several GB** for debug builds. Always clean up worktrees after merge — don't leave them accumulating. `target/` is already in `.gitignore` and should never be committed.

### Prohibitions

| Prohibited | Should do instead |
|------------|-------------------|
| Sharing one working directory across parallel sessions | Use separate worktrees per session |
| Naming worktrees with date/time/sequence/random suffixes | Use branch name (kebab-case): `feature/sync-engine` → `.worktrees/sync-engine` |
| Creating worktrees outside `.worktrees/` | Always place under `.worktrees/` |
| Leaving worktrees after merge | `git worktree remove` + delete branch + clean `target/` immediately after merge |
| `git add .` | `git add <specific files>` |

### Logging Standard
**Quick reference** (see docs/contributing/logging-standard.md for full spec):
- **Structured fields always**: `tracing::warn!(error = %e, task_id = %task_id, "message")` — never `"msg: {}", e`
- **Lowercase past-tense + module prefix**: `"scheduler: failed to list items"`
- **Levels**: `error!` (unrecoverable) > `warn!` (recovered) > `info!` (lifecycle only) > `debug!` (diagnostics) > `trace!` (I/O detail)
- **Entity IDs required**: every error/warn in task context must include `task_id`/`item_id` as structured fields
- **No secrets**: run URLs through `redact_credentials()` before logging; panic handler must filter
- **tokio::spawn**: must handle panics — log `error!` with IDs, mark DB status failed
- **Frontend**: use `logger` utility (`frontend/src/utils/logger.ts`), not raw `console.*`
- See: docs/contributing/logging-standard.md for full spec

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
| Test execution reports | **No** | `docs/integration-tests/**/*-report*.md`, `round*.md`, `test-report*.md` |
| Test utility scripts | Yes | `docs/internal/sit/*.ps1` |
| Test runtime logs | **No** | `*.log`, `*.log.err`, `*.csv` |
| Internal test reports | **No** | `docs/internal/test-report-*.md`, `docs/internal/test-reports/`, `docs/internal/sit/**/*report*.md` |

## Pre-commit Checklist

1. Run `cargo fmt --check && cargo clippy -- -D warnings` (enforced by pre-commit hook)
2. Run `cargo test` (manual — run before PR)
3. Run `cd frontend && npm ci && npm run build` (manual — if frontend changed)
4. Verify commit message format and English-only rule — conventional format + no CJK + no trailing period (enforced by commit-msg hook)
5. Stage specific files only: `git add <file1> <file2>` — never `git add .`
6. Check `git diff --staged` for secrets, debug statements, commented-out code, `console.log` / `dbg!` / `println!` / `eprintln!`
7. Verify no stray worktrees: `git worktree list` should show only intentional worktrees

See: docs/contributing/contributing.md#pre-commit-checklist for the canonical version.

## Release Protocol

- Version bumps are release-time actions governed by [docs/contributing/versioning.md](docs/contributing/versioning.md) — feature commits must never touch version-bearing files
- An agent may cut a release autonomously ONLY when every gate in the protocol holds: `./scripts/check.sh` 7/7 green (re-run at release time), both CHANGELOG `[Unreleased]` sections non-empty, no in-flight tasks or active changes, local `main` == `origin/main`, target tag absent
- Any gate failure or ambiguous MAJOR/MINOR/PATCH call: stop and ask the maintainer instead of publishing
- Use `node scripts/release-bump.mjs --dry-run` / `--verify` to check the 15 version-bearing positions before and after a bump

<comet-ambient-resume>
<!-- Managed by Comet. Edits inside this block may be replaced by comet init/update. -->
<!-- Contract: comet.resume_probe.v2 -->

## Comet Ambient Resume

在这个仓库中，开始处理需要改动或调查的任务前，如果可能存在活跃 Comet workflow，把当前用户请求传入只读探针：`comet resume-probe . --stdin --json`。

- 如果用户通过宿主明确调用任意 Comet Skill（例如 `@comet`、`/comet`、`@comet-native` 或 `/comet-hotfix`），显式调用优先于本恢复协议；不要运行 resume probe，直接进入被调用的 Skill。
- 如果用户通过宿主明确调用的是非 Comet 的 Skill 或斜杠命令，任务意图已由该调用明确：不要运行 resume probe，直接执行该 Skill。
- 如果你正在 Comet 流程内（包括正在等待用户回复你在流程中提出的问题），不要运行 resume probe；把这类回复（例如方案/选项选择）当作当前 change 的继续，直接按用户的选择推进。
- 只信任返回的 `workflow`、`skill` 和 `entrySource`；它们只由项目配置或无配置兼容回退决定。不得扫描或切换另一套 workflow。
- 如果 probe 返回 `auto_resume`，简短说明选中的 active change，并进入 `nextCommand` 指向的永久入口。不要把状态命令当作恢复入口直接推进。
- 如果 probe 返回 `ask_user`，只问一个简短问题并等待用户回复。
- 如果当前请求未明确调用 Comet Skill，且 probe 返回 `out_of_scope` 或 `none`，不要进入 Comet workflow。
- `out_of_scope` 或 `none` 只表示不要因为这个新请求进入 Comet workflow；它绝不表示要暂停或退出一个已在进行的 Comet 流程。
- 如果配置或状态无效且没有 `nextCommand`，停止并报告原因；不要猜测另一个 workflow。
- 不能只因为存在 active change 就把无关任务挂到该 change。Native 的未提交改动由 Native 入口检查，不由探针自动归因。
</comet-ambient-resume>
