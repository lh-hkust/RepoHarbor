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

### Logging Standard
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

<comet-ambient-resume>
<!-- Managed by Comet. Edits inside this block may be replaced by comet init/update. -->
<!-- Contract: comet.resume_probe.v2 -->

## Comet Ambient Resume

In this repository, before starting work that may need code changes or investigation, pass the current user request to the read-only probe when a Comet workflow may already be active: `comet resume-probe . --stdin --json`.

- If the user explicitly invokes any Comet Skill through the host (for example, `@comet`, `/comet`, `@comet-native`, or `/comet-hotfix`), that explicit invocation takes precedence over this resume protocol; do not run the resume probe, and enter the invoked Skill directly.
- If the user explicitly invokes a non-Comet skill or slash command through the host, the task intent is already explicit in that invocation: do not run the resume probe, and execute the invoked skill directly.
- If you are already inside a Comet flow (including while waiting for the user to answer a question you asked in that flow), do not run the resume probe; treat replies such as option picks as continuation of the current change and proceed directly with the chosen option.
- Trust only the returned `workflow`, `skill`, and `entrySource`; project configuration or the no-config compatibility fallback alone selects them. Do not scan or switch to the other workflow.
- If the probe returns `auto_resume`, briefly state the selected active change and enter the permanent entry in `nextCommand`. Do not treat a state command as the resume entry or advance it blindly.
- If the probe returns `ask_user`, ask one short question and wait.
- If the current request did not explicitly invoke a Comet Skill and the probe returns `out_of_scope` or `none`, do not enter the Comet workflow.
- An `out_of_scope` or `none` result only means do not enter the Comet workflow for this new request; it never pauses or exits a Comet flow that is already in progress.
- If configuration or state is invalid and `nextCommand` is absent, stop and report the reason; do not guess another workflow.
- Never attach unrelated work merely because an active change exists. The Native entry inspects uncommitted work; the probe does not attribute it automatically.
</comet-ambient-resume>
