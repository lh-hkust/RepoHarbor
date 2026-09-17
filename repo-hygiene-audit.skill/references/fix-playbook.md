# Fix Playbook — Parallel Subagent Dispatch Groups

> Group findings into these fix groups for parallel subagent dispatch. Each group is independent and can be worked on simultaneously.

---

## Group A: Gitignore & Untracking (S1)

**Scope:** `.gitignore`, `git rm --cached` operations
**Files affected:** `.gitignore`, any tracked ephemeral files
**Typical fixes:**
- Expand `.gitignore` patterns for `.comet/`, `.superpowers/`, `.test-data/`
- `git rm -r --cached` for already-tracked ephemeral files
- Add `openspec/changes/*/.comet/` pattern
- Add test report artifact patterns

---

## Group B: Lock Files & Registries (S2)

**Scope:** `package-lock.json`, `.npmrc`, `Cargo.lock`, Dockerfile
**Files affected:** `frontend/package-lock.json`, `frontend/.npmrc`, `Dockerfile`
**Typical fixes:**
- Regenerate `package-lock.json` with public registry
- Add `registry=` line to `.npmrc`
- Copy `.npmrc` in Dockerfile
- Switch CI from `npm install` to `npm ci`

---

## Group C: Root Layout Cleanup (S3)

**Scope:** Stray files at root, hardcoded paths
**Files affected:** Root-level scripts, `docs/troubleshooting.md`
**Typical fixes:**
- Remove or relocate `reset_states.py` and similar dev utilities
- Remove hardcoded `C:\Users\...` paths
- Move `mockups/` to `docs/mockups/`
- Document manual recovery procedures in troubleshooting docs

---

## Group D: Port Centralization & Health Endpoint (S4)

**Scope:** Port constant, health endpoint, all port references
**Files affected:** `crates/server/src/main.rs`, `Dockerfile`, `docker-compose.yml`, `frontend/vite.config.ts`, `scripts/installer/*.iss`, `README.md`
**Typical fixes:**
- Define `DEFAULT_PORT` constant in Rust
- Update all hardcoded port references
- Fix frontend proxy mismatch
- Add `/api/health` endpoint
- Update Dockerfile `EXPOSE` and `CMD`

---

## Group E: Commit Convention Enforcement (S5)

**Scope:** Git hooks, CI commit lint, AGENTS.md, branch protection
**Files affected:** `.githooks/commit-msg`, `.githooks/pre-commit`, `.github/workflows/commit-lint.yml`, `AGENTS.md`, `docs/contributing/contributing.md`
**Typical fixes:**
- Create `.githooks/commit-msg` with format validation
- Create `.githooks/pre-commit` with fmt/clippy
- Add commit-lint CI workflow
- Expand scope list in contributing docs
- Document hooks as mandatory (not optional)

---

## Group F: i18n Documentation (i18n)

**Scope:** Bilingual documentation consistency
**Files affected:** `README.md`, `README.zh-CN.md`, `docs/**/*.md`, `docs/**/*.zh-CN.md`
**Typical fixes:**
- Ensure every English doc has a Chinese counterpart
- Ensure every Chinese doc has an English counterpart
- Verify README links point to correct language version
- Update both language versions when content changes

---

## Group G: Test Directory Consolidation (S1 extension)

**Scope:** Test report directories, test utility scripts
**Files affected:** `tests/`, `testing/`, `integration-tests/`, `docs/integration-tests/`
**Typical fixes:**
- Move `.md` test reports to `docs/integration-tests/<feature>/`
- Move test utility scripts to `scripts/`
- Remove empty test directories
- Update documentation references

---

## Group H: Version Management (S7)

**Scope:** Cargo.toml workspace version, package.json, CI version extraction, build scripts, installer
**Files affected:** `Cargo.toml`, `crates/*/Cargo.toml`, `frontend/package.json`, `.github/workflows/*.yml`, `scripts/build-release.ps1`, `scripts/build-release.sh`, `scripts/installer/*.iss`
**Typical fixes:**
- Add `[workspace.package]` version field to root `Cargo.toml`
- Set `version.workspace = true` in all crate `Cargo.toml` files
- Sync `frontend/package.json` version with Cargo workspace
- Replace hardcoded version fallbacks with `cargo metadata` extraction
- Pass version to installer via `/DVersion` parameter
- Verify `env!("CARGO_PKG_VERSION")` reports correct version at runtime

---

## Group I: CI Pipeline (S6, S8)

**Scope:** GitHub Actions workflow files
**Files affected:** `.github/workflows/*.yml`
**Typical fixes:**
- Remove `continue-on-error: true` from test jobs
- Add `needs: test` to all build jobs
- Add `cargo fmt --check` and `cargo clippy -- -D warnings` to CI
- Add PR-level CI workflow (`ci.yml` triggered on push/PR to main)
- Ensure release workflow triggers on `push: tags: v*`
- Eliminate duplicate build steps across workflows

---

## Group J: Release Documentation (S8)

**Scope:** Release process docs, changelog, contributing
**Files affected:** `CHANGELOG.md`, `RELEASING.md`, `docs/contributing/contributing.md`
**Typical fixes:**
- Create `CHANGELOG.md` following Keep a Changelog format
- Create `RELEASING.md` documenting release steps
- Add release checklist to RELEASING.md
- Document version bump procedure
- Reference Conventional Commits as prerequisite for automation

---

## Group K: Build Scripts (S6)

**Scope:** Build scripts, installer scripts, launcher scripts
**Files affected:** `scripts/build-release.ps1`, `scripts/build-release.sh`, `scripts/installer/*.iss`, `scripts/linux/start.sh`
**Typical fixes:**
- Replace hardcoded "Inno Setup 6" with registry query or wildcard `Inno Setup *`
- Add SHA256SUMS.txt generation to all build scripts
- Remove hidden console windows from launcher scripts (use `start /b` or `wscript`)
- Pass version parameter through to `CARGO_PKG_VERSION`
- Document code signing as deferred or configure signing tool
