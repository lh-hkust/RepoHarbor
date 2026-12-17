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
| `mui` | `frontend/src/` | Material UI component changes |
| `installer` | `scripts/installer/` | Packaging and installer scripts |
| `stats` | `crates/server/src/routes/stats.rs` | Statistics and dashboard routes |
| `workflow` | `.github/`, `.githooks/` | CI/CD and development workflow |
| `scripts` | `scripts/` | Utility and helper scripts |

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
- **No release branches** — use Git tags (`v0.1.0`, `v0.2.0`, `v0.3.0`, `v0.4.0`, `v0.5.0`) for releases.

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
1. Create worktree:  git worktree add .worktrees/<name> -b feat/<description> origin/main
2. Develop:          commit incrementally with conventional commit messages
3. Verify:           run pre-commit checks (see Section 4)
4. Push:             git push -u origin feat/<description>
5. PR:               create PR with conventional commit title
6. Review:           address feedback with new commits (don't amend)
7. Merge:            squash-merge to main (PR title becomes the squash commit message)
8. Cleanup:          git worktree remove .worktrees/<name> + delete branches + clean target/
```

### Worktree Management

#### Worktree Rules

| Rule | Detail |
|------|--------|
| Directory | `.worktrees/` — never create worktrees in other paths |
| Naming | Same as branch name without `<type>/` prefix, kebab-case |
| No suffixes | No date, time, sequence, or random suffixes |
| Creation | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` |
| Parallel isolation | Multi-session parallel work MUST use worktree isolation |

#### Worktree Naming Examples

| Branch | Worktree path | Correct? |
|--------|---------------|----------|
| `feature/sync-engine` | `.worktrees/sync-engine` | ✅ |
| `fix/windows-path` | `.worktrees/windows-path` | ✅ |
| `feature/sync-engine` | `.worktrees/2024-12-10-sync` | ❌ date suffix |
| `fix/windows-path` | `.worktrees/tmp-debug` | ❌ random name |
| `feature/sync-engine` | `.worktrees/sync-engine-v2` | ❌ version suffix |

#### Worktree Lifecycle

| Phase | Action | Checkpoint |
|-------|--------|------------|
| **Create** | `git worktree add .worktrees/<name> -b <type>/<name> origin/main` | Directory under `.worktrees/`; name matches branch (kebab-case) |
| **Develop** | Commit in worktree; `git fetch origin` before starting | Don't switch branches across worktrees |
| **Merge** | PR squash-merge to `main` | Squash commit follows conventional commit format |
| **Cleanup** | Remove worktree + delete branches + clean build cache | See DoD checklist below |

#### Worktree Cleanup DoD (Definition of Done)

After squash merge, verify ALL items before closing the worktree:

- [ ] PR squash-merged to `main`
- [ ] `git worktree remove .worktrees/<name>`
- [ ] Remote branch deleted: `git push origin --delete <type>/<name>`
- [ ] Local branch deleted: `git branch -d <type>/<name>`
- [ ] Rust build cache cleaned: `target/` directory removed (can be several GB for debug builds)

```bash
# ── Create ──
git worktree add .worktrees/sync-engine -b feature/sync-engine origin/main
cd .worktrees/sync-engine

# ── Develop ──
git fetch origin
# ... develop, commit ...
git push -u origin feature/sync-engine

# ── After squash merge, cleanup ──
cd /path/to/main-repo
git worktree remove .worktrees/sync-engine
git push origin --delete feature/sync-engine
git branch -d feature/sync-engine
# target/ is removed automatically by git worktree remove,
# but verify no large directories remain
```

#### Rust Build Cache Note

Each worktree has its own `target/` directory. For debug builds, this can consume **several GB** per worktree. Accumulating abandoned worktrees will quickly exhaust disk space. Always clean up immediately after merge.

### Merge Strategy

- **Squash merge** — combines all branch commits into one clean commit on `main`
- The squash commit message = the PR title (must follow conventional commit format)
- Delete the feature branch after merge
- Never rebase or force-push to `main`

### Release Process

Releases are managed via Git tags and CI automation. See [RELEASING.md](../../RELEASING.md) for the full guide.

**Key rules:**

1. **Versions are managed centrally** in the workspace `Cargo.toml` under `[workspace.package]` — all crates inherit via `version.workspace = true`
2. **Version bumps are release-time actions** governed by the release protocol in [versioning.md](versioning.md) — feature commits must not touch version-bearing files, and an agent may execute a release autonomously only when every protocol gate holds
3. **Git tags** (`vX.Y.Z`) trigger the CI release pipeline (`.github/workflows/build-release.yml`) which builds Windows + Linux artifacts, generates SHA256 checksums, and creates a GitHub Release
4. **Both CHANGELOG files must be updated** when releasing — move entries from `[Unreleased]` to a new `[X.Y.Z] - YYYY-MM-DD` section in `CHANGELOG.md` and `CHANGELOG.zh-CN.md`, following the [Keep a Changelog](https://keepachangelog.com/) format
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

- [ ] Run all checks at once: `./scripts/check.sh` (fmt, frontend build/test/lint, clippy, tests; on Windows, the script caps cargo parallelism at 4 if `CARGO_BUILD_JOBS` is unset)
- [ ] `cargo test`
- [ ] `npm ci && npm run build` (if frontend changed)
- [ ] Review `git diff --staged` for secrets, debug statements, commented-out code

**Windows — vitest parallelism:** On Windows, `frontend/vitest.config.ts` caps vitest at 4 workers (`maxWorkers`) by default. Without the cap vitest starts a worker for every logical core but one (27 on the project's 28-core dev machines), and on such a many-core machine the heavy UI test files (`BatchAddReposModal`, `SettingsView`, `RepositoryModal`, `RemoveFromDockDialog`, `AddSyncItemModal`) hit the 5000 ms default test timeout whenever the machine is under other load, so a full run fails on a different set of files each time while every file passes on its own. To change the cap, set `VITEST_MAX_WORKERS` (vitest reads it itself and it overrides the config file); Linux and CI keep vitest's default. If `check.sh` fails on an unrelated test timeout, re-run that one file first (`cd frontend && npx vitest run src/__tests__/<file>`) and judge from the re-run — a file that passes alone indicates machine load, not a regression.

---

## 5. AI Coding Agent Guidelines

See [AGENTS.md](../../AGENTS.md) for the complete AI agent guidelines, including build commands, port configuration, do-not-commit list, logging standard, commit message rules, i18n policy, and test artifacts policy.

---

## 6. Git Configuration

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

See [.gitignore](../../.gitignore) for the complete list of ignored files.

---

## 7. Feature Flag Development Guidelines

When adding a new feature, determine its classification using the [Feature Admission Checklist](#feature-admission-checklist) below. See the [Design Philosophy](../explanation/design-philosophy.md#feature-classification) for the four-level classification system.

### Feature Admission Checklist

Answer these questions in order when proposing a new feature:

1. **Can the app start without it?** → If no: **Level 0** (core infrastructure, always-on)
2. **Does it constitute core value?** (sync, preview, platform, scheduling) → If yes: **Level 1** (core feature, always compiled, UI hideable)
3. **Does disabling it save clear resources?** Is it for a specific user subset? → If yes: **Level 2** (optional, runtime toggleable)
4. **Is it a nice-to-have with minimal impact?** → **Level 3** (enhancement, build-time optional, UI hideable)

### Resource Impact Assessment

| Dimension | Threshold for Level 2+ |
|-----------|----------------------|
| Memory (RSS) | >5MB new resident memory |
| CPU | New background thread/timer |
| Database | New table or high-frequency writes |
| Network | New persistent outbound requests |
| Bundle size | >100KB new frontend dependency |
| Binary size | >1MB new Rust dependency |

RepoHarbor's hard constraint: total RSS must stay within 15-25MB (30MB max). Any feature pushing Level 2+3 beyond 7MB **must** be Level 2.

### Trait Abstraction Guidelines

RepoHarbor has 15 existing traits for DI (see [Architecture](../explanation/architecture.md#dependency-injection-architecture)). Follow these rules:

**Abstract when:**
- Multiple implementations exist or are planned (e.g., `GitPlatform` → GitHub + GitLab)
- The abstraction enables feature toggling (conditionally register in `AppState`)
- A `PlatformRegistry`-style dynamic registration pattern is needed

**Do NOT abstract when:**
- Only a single implementation exists with no plans for a second (e.g., `SyncEngine`)
- Free functions are already testable (e.g., `disk_space.rs` pure functions)
- The trait would add indirection without eliminating duplication

**Rule of thumb:** "Abstract at the third implementation, not the first."

### PlatformRegistry Consistency

When adding a new `GitPlatform` implementation:
1. Implement the `GitPlatform` trait in `crates/core/src/platform/`
2. Register it in `AppState::new()` via `platform_registry.register(Box::new(...))`
3. **Never** call `create_platform()` directly — always use `state.platform_registry.get()`
4. Platform-specific logic (e.g., token injection) belongs in the trait implementation, not in `if platform == "gitlab"` conditionals

### Frontend Feature Gating

When adding a Level 2 feature:
1. Add a `feature_<name>: Option<bool>` field to the `Settings` struct in `crates/core/src/models.rs`
2. Expose it in `SettingsResponse` in `crates/server/src/routes/settings.rs`
3. Gate the backend behavior: conditionally start background tasks, return 404 from API routes
4. Gate the frontend: filter nav items in `Sidebar.tsx`, wrap routes in a `FeatureRoute` component
5. Use `React.lazy()` for any heavy dependencies (e.g., recharts) so disabled features don't load

### Feature Toggle Granularity

- **Maximum 8 user-facing toggles** (5 main + 3 sub-toggles)
- Group related toggles under a parent (e.g., trend charts under storage stats)
- Provide presets (Minimal / Standard / Full / Silent) to reduce cognitive burden
- Each toggle must have a one-line impact description and expandable details

See the [product decisions summary](../explanation/product-decisions.md) for the complete feature toggle design.

---

## 8. Documentation Guidelines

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
| `docs/mockups/` | HTML mockup files for UI design |
| `docs/superpowers/` | Historical design specs and implementation plans |
| `docs/comet/` | Comet workflow specifications and archives |
| `docs/integration-tests/` | SIT and E2E test case definitions |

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
7. **Exception:** Links to internal (non-user-facing) docs in `docs/internal/` may use unsuffixed paths, as these docs do not have bilingual versions.

### README Bilingual Sync

When updating README.md (English) or README.zh-CN.md (Chinese):

- Ensure both files have the same structure (same sections, same number of links)
- English README links to English docs (no suffix)
- Chinese README links to Chinese docs (.zh-CN.md suffix)

---

## 9. Quick Reference

See [AGENTS.md](../../AGENTS.md) for the full quick reference, including build commands, default port, do-not-commit list, logging standard, commit message rules, i18n policy, test artifacts policy, and pre-commit checklist.

Note: Internal test case definitions may reside in `docs/internal/` (e.g., `e2e-test-cases.md`, `e2e-manual-test-cases.md`) in addition to the standard `docs/integration-tests/` location.
