# AI Agent Guidelines

## Commit Message Rules (MANDATORY)

Before creating any commit, you MUST follow these rules:

1. **Format:** `<type>(<scope>): <subject>`
2. **Types:** feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
3. **Scopes:** core, server, desktop, frontend, config, sync, releases, db, api, docs, deps, ui, installer, stats, workflow
   - If none match, OMIT the scope: `fix: <subject>`
4. **Language:** English ONLY. No Chinese, Japanese, or other CJK characters.
5. **Subject:** Imperative mood, lowercase first letter, max 72 chars, no trailing period
6. **No merge commits.** Use squash merge via PR.
7. **No "checkoff" type.** Use `chore` for task tracking.

### Pre-commit checklist:
- [ ] Run `cargo fmt --check && cargo clippy -- -D warnings`
- [ ] Verify commit message is in English
- [ ] Verify type and scope are from the allowed lists
- [ ] Verify subject is imperative mood, <=72 chars

### Common mistakes to avoid:
- `fix(mui): ...` — "mui" is not a valid scope. Use `fix(frontend): ...` or `fix(ui): ...`
- `checkoff(8.1): ...` — "checkoff" is not a valid type. Use `chore(frontend): ...`
- `merge: ...` — "merge" is not a valid type. Use squash merge via PR instead.
- Chinese in subject — Always write in English, even if the conversation is in Chinese.

See: docs/contributing/contributing.md for full rules.

## Do NOT Commit

These files/directories must never be committed to git:
- `.comet/` — Comet workflow state
- `.superpowers/` — Superpowers SDD state
- `.test-data/` — Test runtime logs
- `openspec/changes/*/.comet/` — Nested comet artifacts
- `reset_states.py` — Developer utility script
- `*.log`, `*.log.err` — Runtime logs
- `*.db`, `*.db-journal` — SQLite databases
- `target/` — Rust build output
- `node_modules/` — npm dependencies
- `dist/` — Build output
- `.env`, `.env.*` — Environment secrets (except `.env.example`)
- Test report `.md` files — belong in `docs/integration-tests/`, not in test code dirs

## Before Committing

1. Run `git status` and verify no agent state files are staged
2. Always stage specific files with `git add <file1> <file2>` — never `git add .`
3. Run `git diff --staged` to review what will be committed
4. Ensure no secrets, API keys, or credentials in the diff
5. No `console.log` / `dbg!` / `println!` debug statements
6. No commented-out code

## Default Port

The default port for RepoHarbor is **8427** (mnemonic: "HARB" on phone keypad).
Do not use 8080 or 8090 in any new code or configuration.

## Build Commands

- Rust: `cargo build --release -p repoharbor-server`
- Frontend: `cd frontend && npm ci && npm run build`
- Tests: `cargo test`
- Formatting: `cargo fmt`
- Lint: `cargo clippy -- -D warnings`
