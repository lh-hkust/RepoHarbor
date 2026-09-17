# RepoHarbor Git Conventions

This document defines the Git commit, branch, and code comment conventions for the RepoHarbor project. All rules are mandatory for both human contributors and AI coding agents.

> **Language rule:** All commit messages, code comments, PR titles, and branch names must be in **English**. Code comments use `//` (Rust, TypeScript) or `///` (Rust doc comments). No commented-out code in committed files.

---

## 1. Commit Message Convention

RepoHarbor follows [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/).

### Format

```
<type>(<scope>): <subject>

[optional body]

[optional footer]
```

### Types

| Type | When to use |
|------|-------------|
| `feat` | A new feature or capability |
| `fix` | A bug fix |
| `docs` | Documentation only (README, specs, CONTRIBUTING) |
| `style` | Formatting, whitespace, semicolons — no logic change |
| `refactor` | Code restructuring that neither fixes a bug nor adds a feature |
| `perf` | Performance improvement |
| `test` | Adding or fixing tests |
| `build` | Build system, Cargo.toml, package.json, Vite config |
| `ci` | CI/CD pipeline changes |
| `chore` | Maintenance tasks not modifying `src` or `test` files |
| `revert` | Reverting a previous commit |

### Scopes

Scopes map to the project's crate/module structure:

| Scope | Path | Description |
|-------|------|-------------|
| `core` | `crates/core/` | Sync engine, git ops, config, db, scheduler |
| `server` | `crates/server/` | Axum HTTP server, API routes, embedded frontend |
| `desktop` | `crates/desktop/` | Tauri wrapper (Phase 5) |
| `frontend` | `frontend/src/` | React UI components, hooks, styles |
| `config` | — | Config model, schema, validation, migration |
| `sync` | — | Sync logic (prepare_source, compare_trees, apply_sync) |
| `releases` | — | GitHub Releases sync logic |
| `db` | — | SQLite schema, migrations, queries |
| `api` | — | HTTP API route handlers |
| `docs` | `docs/`, `README*.md` | Documentation |
| `deps` | — | Dependency updates (Cargo.lock, package-lock.json) |
| `ui` | `frontend/src/` | Cross-cutting UI/UX changes |
| `installer` | `scripts/installer/` | Packaging and installer scripts |
| `stats` | `crates/server/src/routes/stats.rs` | Statistics and dashboard routes |
| `workflow` | `.github/`, `.githooks/` | CI/CD and development workflow |

When a commit touches multiple scopes, either:
- Split into multiple commits (preferred), or
- Omit the scope: `feat: add multi-destination sync and release filter`

### Subject Rules

1. **Imperative mood:** "add", "fix", "remove" — not "added", "fixes", "removing"
2. **Lowercase** first letter (unless referencing a proper noun like GitHub)
3. **No trailing period**
4. **Max 72 characters**
5. **No vague subjects:** Avoid "update code", "fix bug", "misc changes". Be specific: "fix sparse-checkout path normalization on Windows"

### Body Rules

1. **Explain WHY, not WHAT** — the diff already shows what changed
2. **Wrap at 100 characters** per line
3. **Blank line** between subject and body
4. **Optional** — omit if the subject is self-explanatory

### Footer Rules

1. **Breaking changes:** Start with `BREAKING CHANGE:` followed by a description
2. **Issue references:** `Closes #123`, `Refs #456`, `Fixes #789`
3. **Blank line** between body and footer

### Examples

```
feat(sync): add sparse-checkout for subdirectory sync

Support GitHub tree/<branch>/<path> URLs by cloning with --sparse
and running sparse-checkout set. Reuses the reference project's
approach with exclude pattern filtering.
```

```
fix(core): normalize Windows backslashes in relative paths

Path::components() on Windows may yield CurDir/ParentDir when
backslashes are mixed with forward slashes. Canonicalize all
incoming paths to forward slashes before parsing.
```

```
feat(server): add POST /api/sync/preview endpoint

Batch preview endpoint accepts an array of item IDs and returns
per-item change lists. Used by the frontend's batch sync flow.
```

```
docs: add RepoHarbor design document

Covers project structure, data model, sync engine, API design,
frontend architecture, scheduling, logging, LLM integration,
and 6-phase implementation plan.
```

```
feat(config)!: change schemaVersion to 4 with multi-destination

BREAKING CHANGE: Config schemaVersion 3 is no longer accepted on
import. v3 configs are auto-migrated: single destination becomes
a one-element destinations array, type inferred from sourcePath.
```

---

## 2. Branch Management

### Branch Model

RepoHarbor uses **trunk-based development** (simplified GitHub Flow):

- **`main`** — the stable branch. Always builds, always passes tests. Protected: no direct pushes, only via PR.
- **Feature branches** — created from `main`, merged back via squash-merge PR.
- **No `develop` branch** — unnecessary for a small team + AI agent workflow.
- **No release branches** — use Git tags (`v0.1.0`, `v0.2.0`, `v0.3.0`) for releases.

### Branch Naming

```
<type>/<short-kebab-case-description>
```

| Pattern | Example |
|---------|---------|
| `feat/<description>` | `feat/release-sync-engine` |
| `fix/<description>` | `fix/sparse-checkout-windows-path` |
| `docs/<description>` | `docs/api-reference` |
| `refactor/<description>` | `refactor/extract-git-ops-module` |
| `test/<description>` | `test/sync-engine-integration` |
| `chore/<description>` | `chore/update-rust-toolchain` |
| `perf/<description>` | `perf/parallel-file-comparison` |
| `build/<description>` | `build/embed-frontend-assets` |

**Rules:**
1. Lowercase, kebab-case only
2. Max 50 characters total
3. Must start with a valid type prefix
4. No issue numbers in branch name (put them in the PR/commit)
5. One branch per logical change — don't combine unrelated features

### Branch Lifecycle

```
1. Create:   git checkout -b feat/release-sync-engine
2. Develop:  commit incrementally with conventional commit messages
3. Verify:   run pre-commit checks (see Section 4)
4. Push:     git push -u origin feat/release-sync-engine
5. PR:       create PR with conventional commit title
6. Review:   address feedback with new commits (don't amend)
7. Merge:    squash-merge to main (PR title becomes the squash commit message)
8. Cleanup:  delete the feature branch (local and remote)
```

### Merge Strategy

- **Squash merge** — combines all branch commits into one clean commit on `main`
- The squash commit message = the PR title (must follow conventional commit format)
- Delete the feature branch after merge
- Never rebase or force-push to `main`

### Release Process

Releases are managed via Git tags and CI automation. See [RELEASING.md](../../RELEASING.md) for the full guide.

**Key rules:**

1. **Versions are managed centrally** in the workspace `Cargo.toml` under `[workspace.package]` — all crates inherit via `version.workspace = true`
2. **Coding agents should NOT bump versions** when implementing features — version bumps are a release-time activity performed by the release manager
3. **Git tags** (`vX.Y.Z`) trigger the CI release pipeline (`.github/workflows/build-release.yml`) which builds Windows + Linux artifacts, generates SHA256 checksums, and creates a GitHub Release
4. **CHANGELOG.md must be updated** when releasing — move entries from `[Unreleased]` to a new `[X.Y.Z] - YYYY-MM-DD` section following the [Keep a Changelog](https://keepachangelog.com/) format
5. **Semantic Versioning** is followed — `0.x.x` for initial development, `1.0.0+` for first stable release

---

## 3. Code Comment Convention

### Language

All code comments, doc comments, and inline comments must be in **English**.

### Rust

```rust
/// Computes the relative path from source to destination for comparison.
///
/// Returns a BTreeMap of relative paths to absolute paths, excluding
/// `.git`, `node_modules`, and `.DS_Store` directories.
fn collect_files(root: &Path) -> Result<BTreeMap<PathBuf, PathBuf>, String> {
    // Walk the directory tree without following symlinks to avoid cycles.
    let walker = WalkDir::new(root).follow_links(false);
    // ...
}
```

- Use `///` for public API documentation (rustdoc)
- Use `//` for implementation notes
- Comments explain **why**, not **what** the code does
- No commented-out code in committed files

### TypeScript / React

```typescript
/**
 * Parses a GitHub URL into a SyncItem, extracting owner, repo, branch,
 * and source path from tree/<branch>/<path> URLs.
 */
function parseSource(url: string, rootId: string): SyncItem {
  // URL constructor throws on invalid input — caller must handle.
  const parsed = new URL(url.trim());
  // ...
}
```

- Use `/** */` JSDoc for exported functions and components
- Use `//` for inline notes
- Comments explain **why**, not **what**

### What NOT to Comment

- Obvious code: `let x = x + 1; // increment x` — remove the comment
- Type information that the type system already expresses
- Code that was removed (no commented-out code)
- Personal notes or TODOs without context (use issue tracker instead)

---

## 4. Pre-commit Checklist

Before creating any commit, verify:

**Automated (enforced by hooks):**

- [x] `cargo fmt --check` (pre-commit hook)
- [x] `cargo clippy -- -D warnings` (pre-commit hook)
- [x] Commit message format (commit-msg hook)

**Manual (run before PR):**

- [ ] `cargo test`
- [ ] `npm ci && npm run build` (if frontend changed)
- [ ] Review `git diff --staged` for secrets, debug statements, commented-out code

---

## 5. AI Coding Agent Guidelines

This section provides additional rules for AI coding agents (e.g., CodeAgent, Claude Code, Codex).

### When to Commit

- Commit after each logical unit of work is complete and passes checks
- One commit per feature, fix, or refactor — don't bundle unrelated changes
- Do NOT commit work-in-progress that doesn't compile or pass tests
- Do NOT commit unless explicitly asked by the user

### What to Commit

- Stage specific files with `git add <file1> <file2>` — never `git add .` blindly
- Always check `git status` and `git diff --staged` before committing
- Exclude generated files: `target/`, `node_modules/`, `dist/`, `.env`
- Exclude lock file changes that are unrelated to the current task

### Commit Message Generation

When writing commit messages:

1. Determine the **type** from the change category (feat, fix, docs, etc.)
2. Determine the **scope** from the affected path (core, server, frontend, etc.)
3. Write the **subject** in imperative mood, lowercase, max 72 chars
4. Write the **body** only if the "why" is not obvious from the subject
5. Add `BREAKING CHANGE:` footer only if the change breaks backward compatibility
6. Add issue references (`Closes #N`) only if issues exist

### Branch Creation

When creating a branch:

1. Determine the type prefix from the change category
2. Write a short kebab-case description (max 50 chars total)
3. Create from `main`: `git checkout main && git pull && git checkout -b <branch>`
4. Push with `-u`: `git push -u origin <branch>`

### What NOT to Do

- **Never** amend a commit that has been pushed to remote
- **Never** force-push to `main`
- **Never** rebase `main`
- **Never** commit secrets, tokens, or credentials
- **Never** use `--no-verify` to skip hooks unless explicitly asked
- **Never** use `git add .` or `git add -A` — stage files explicitly
- **Never** mix unrelated changes in a single commit
- **Never** use merge commits — use squash merge via PR
- **Never** write commit messages or code comments in languages other than English

### PR Creation

When creating a PR:

1. PR title must follow conventional commit format (it becomes the squash commit message)
2. PR body must include:
   - **Summary:** 1-3 bullet points describing what changed
   - **Testing:** how to verify the changes
3. Request review if the change is non-trivial
4. Address review feedback with new commits, not amendments

### Conflict Resolution

When resolving merge conflicts:

1. Pull latest `main`: `git fetch origin && git rebase origin/main`
2. Resolve conflicts manually, preserving both sides' intent
3. Run pre-commit checks after resolution
4. `git rebase --continue` to finish
5. Force-push the feature branch (allowed for feature branches, never for `main`)

---

## 6. Git Configuration

### .gitignore (essential entries)

```gitignore
# Rust
target/
**/*.rs.bk

# Node.js / Frontend
node_modules/
dist/
*.local

# Environment
.env
.env.*
!.env.example

# IDE
.idea/
.vscode/
*.swp
*.swo

# OS
.DS_Store
Thumbs.db

# Database
*.db
*.db-journal
```

### Git Hooks (mandatory)

Set up hooks using the shared `.githooks/` directory:

```bash
# After cloning, run once:
sh scripts/setup-hooks.sh
```

This configures `git config core.hooksPath .githooks` and activates:

- **pre-commit:** `cargo fmt --check && cargo clippy -- -D warnings`
- **commit-msg:** validates conventional commit format with a regex:
  ```
  ^(feat|fix|docs|style|refactor|perf|test|build|ci|chore|revert)(\(.+\))?: .{1,72}
  ```
  Also rejects CJK (non-English) characters in commit messages.

---

## 7. Documentation Guidelines

### Diátaxis Framework

RepoHarbor documentation follows the [Diátaxis](https://diataxis.fr/) framework — four quadrants organized by user intent:

| Quadrant | Path | Intent | Tone |
|----------|------|--------|------|
| **Tutorials** | `docs/tutorials/` | Learning (how to use) | Guided, beginner-friendly |
| **How-to Guides** | `docs/how-to/` | Tasks (how to do X) | Practical, problem-oriented |
| **Reference** | `docs/reference/` | Information (API, schema) | Precise, exhaustive |
| **Explanation** | `docs/explanation/` | Understanding (why) | Discursive, conceptual |

Additional directories outside Diátaxis:

| Directory | Purpose |
|-----------|---------|
| `docs/contributing/` | Build instructions and this guide |
| `docs/roadmap/` | Project roadmap and changelog |
| `docs/internal/` | Internal docs (analysis, test reports, SIT) — not user-facing |

### Rules

1. **Place new docs in the correct quadrant** — see the table above
2. **README is an entry point**, not a reference — keep it concise, link to docs for details
3. **Bilingual** — all user-facing docs have both English (default, no suffix) and Chinese (`.zh-CN.md` suffix) versions; see [Internationalization (i18n)](#internationalization-i18n) below
4. **No duplication** — each piece of information lives in exactly one place; link instead of repeating
5. **Safety-critical info in README** — security and safety declarations belong in README, not buried in how-to guides

### Internationalization (i18n)

RepoHarbor uses **bilingual documentation** (English + Chinese):

- **English** (default): files have no suffix — e.g., `getting-started.md`
- **Chinese**: files have `.zh-CN.md` suffix — e.g., `getting-started.zh-CN.md`

This follows the same pattern as the README files: `README.md` (English) and `README.zh-CN.md` (Chinese).

#### Rules for documentation updates:

1. When creating or updating any documentation file, update **both** language versions
2. English version is the default (no suffix) — this is what international users see
3. Chinese version has `.zh-CN.md` suffix — this is what Chinese-speaking users see
4. Internal links in English docs point to English docs (no suffix)
5. Internal links in Chinese docs point to Chinese docs (.zh-CN.md suffix)
6. Code blocks, CLI commands, file paths, and technical content must be identical between versions

### README Bilingual Sync

When updating README.md (English) or README.zh-CN.md (Chinese):

- Ensure both files have the same structure (same sections, same number of links)
- English README links to English docs (no suffix)
- Chinese README links to Chinese docs (.zh-CN.md suffix)

---

## 8. Quick Reference

### Commit Message Template

```
<type>(<scope>): <imperative subject, lowercase, max 72 chars>

<body explaining why, wrapped at 100 chars>

<footer: BREAKING CHANGE: or Closes #N>
```

### Branch Name Template

```
<type>/<kebab-case-description-max-50-chars>
```

### Decision Tree: Which Type?

```
Is it a new feature?                    → feat
Is it a bug fix?                        → fix
Is it only documentation?               → docs
Is it only formatting/whitespace?       → style
Is it code restructuring (no new feat)? → refactor
Is it a performance improvement?        → perf
Is it adding/fixing tests?              → test
Is it build/deps/config?                → build
Is it CI pipeline?                      → ci
Is it routine maintenance?             → chore
Is it reverting a commit?               → revert
```
