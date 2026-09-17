# Repo Hygiene Audit Checklist

> Walk through each section sequentially. For every item, mark PASS, FAIL, or N/A.

---

## Section 1: Gitignore & Temporary Files (S1)

- [ ] `.comet/` directory is NOT tracked in git
- [ ] `.superpowers/` directory is NOT tracked in git
- [ ] `.test-data/` directory is NOT tracked in git
- [ ] No `*.log`, `*.log.err` files tracked in git
- [ ] No `*.db`, `*.db-journal` files tracked in git
- [ ] `target/`, `node_modules/`, `dist/` are NOT tracked
- [ ] `.env` files are NOT tracked (except `.env.example`)
- [ ] Test execution reports are NOT committed (test case definitions ARE committed)
- [ ] `openspec/changes/*/.comet/` nested artifacts are NOT tracked
- [ ] `.gitignore` covers all ephemeral patterns

---

## Section 2: Lock Files & Registries (S2)

- [ ] `Cargo.lock` is tracked in git (correct for applications)
- [ ] `Cargo.lock` uses crates.io index (no mirror contamination)
- [ ] `package-lock.json` uses `registry.npmjs.org` (no internal registry URLs)
- [ ] `frontend/.npmrc` contains `registry=https://registry.npmjs.org/`
- [ ] Dockerfile copies `.npmrc` alongside `package*.json`
- [ ] CI uses `npm ci` (not `npm install`) for reproducible builds
- [ ] Documentation references correct package manager (npm, not pnpm/yarn)

---

## Section 3: Root Layout & Unmanaged Files (S3)

- [ ] No developer utility scripts at repo root (e.g., `reset_states.py`)
- [ ] No hardcoded absolute paths in any tracked file (e.g., `C:\Users\...`)
- [ ] No username leakage in tracked files
- [ ] Root directory contains only mainstream files (Cargo.toml, Dockerfile, README, etc.)
- [ ] `mockups/` or similar asset dirs are under `docs/` (not at root)
- [ ] No duplicate functionality between root scripts and server logic

---

## Section 4: Port & Healthcheck (S4)

- [ ] Default port is not a high-conflict port (avoid 8080, 3000, 80)
- [ ] Port is defined as a constant (not hardcoded in 6+ locations)
- [ ] Frontend dev proxy targets the same port as the server default
- [ ] Dockerfile `EXPOSE` matches server default port
- [ ] `docker-compose.yml` port mapping matches server default
- [ ] Installer port check uses the same default port
- [ ] Lightweight health endpoint exists (`/api/health` or similar)
- [ ] Health endpoint returns version information
- [ ] Health endpoint does NOT use heavyweight business API for healthcheck
- [ ] Port is documented in README and contributing docs

---

## Section 5: Commit Conventions (S5)

- [ ] Commit messages follow Conventional Commits format (`type(scope): subject`)
- [ ] All commit messages are in English only (no CJK characters)
- [ ] Commit types are valid: feat, fix, docs, style, refactor, perf, test, build, ci, chore, revert
- [ ] Commit scopes are valid (match project-defined scope list)
- [ ] Subject line is <= 72 characters
- [ ] Subject uses imperative mood
- [ ] No merge commits (use squash merge)
- [ ] `commit-msg` git hook exists and enforces format
- [ ] `pre-commit` git hook runs `cargo fmt --check` and `cargo clippy`
- [ ] CI workflow validates commit messages on PRs
- [ ] Branch protection requires PR (no direct push to main)
- [ ] `AGENTS.md` exists with machine-readable commit rules

---

## Section 6: Build Management (S6)

- [ ] Build script detects tool versions dynamically (no hardcoded paths like "Inno Setup 6")
- [ ] Build script uses registry queries or wildcards for tool detection
- [ ] CI does not duplicate builds (no redundant build steps across workflows)
- [ ] CI test job is NOT `continue-on-error: true`
- [ ] Build jobs depend on test job (`needs: test`)
- [ ] Build script version parameter propagates to `CARGO_PKG_VERSION`
- [ ] SHA256 checksums generated for all release artifacts
- [ ] No hidden console windows in launcher scripts
- [ ] Code signing configured or documented as deferred

---

## Section 7: Version Management (S7)

- [ ] Root `Cargo.toml` has `[workspace.package]` version field
- [ ] All crates use `version.workspace = true`
- [ ] Frontend `package.json` version matches Cargo workspace version
- [ ] CI reads version from `cargo metadata` (not hardcoded fallback)
- [ ] Build script reads version from `cargo metadata` (not hardcoded default)
- [ ] Installer script version matches Cargo workspace version
- [ ] Runtime `env!("CARGO_PKG_VERSION")` reports same version as release tag
- [ ] No version number appears in >3 files without a single source of truth
- [ ] Conventional Commits used (prerequisite for automated version bump tools)

---

## Section 8: Release Process (S8)

- [ ] At least one Git tag exists (`git tag --list` is not empty)
- [ ] Tags follow `vX.Y.Z` format matching Semantic Versioning
- [ ] `CHANGELOG.md` exists at repo root
- [ ] CHANGELOG follows Keep a Changelog format
- [ ] `RELEASING.md` exists documenting the release process
- [ ] CI workflow triggers on `push: tags: v*` for release builds
- [ ] CI enforces `cargo fmt --check` AND `cargo clippy -- -D warnings`
- [ ] PR-level CI workflow exists (runs on every push/PR to main)
- [ ] Release artifacts include SHA256SUMS.txt
- [ ] Health endpoint reports correct version after release
