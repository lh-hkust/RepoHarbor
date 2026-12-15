# Release Guide

This document describes how to cut a release of RepoHarbor. Who may release, and under which gates, is governed by the release protocol in [docs/contributing/versioning.md](docs/contributing/versioning.md).

## Prerequisites

- Rust toolchain (stable)
- Node.js 20+ and npm
- Inno Setup 6 (Windows builds only)
- Git
- `jq` (used by CI for version extraction; locally, `node scripts/release-bump.mjs --verify` is the jq-free equivalent)

## Release Process

### 0. Pre-Release Gate

Re-run `./scripts/check.sh` at release time and require `All checks passed (7/7)` — a green run from an earlier moment does not count. Archive the full output outside the repository (`*.log` files must not be committed). If the gate is red, stop: no tag, no push; discard the uncommitted bump changes with `git restore .` and fix the cause first. See [docs/contributing/versioning.md](docs/contributing/versioning.md) §5.

### 1. Bump Version

Determine the new version number based on [Semantic Versioning](https://semver.org/):

- **MAJOR**: Breaking API changes
- **MINOR**: New features (backward compatible)
- **PATCH**: Bug fixes (backward compatible)

The version is managed centrally in the workspace `Cargo.toml` under `[workspace.package]`. All crates inherit from it via `version.workspace = true`.

The derivation rules — the priority order, the bilingual `[Unreleased]` scan, and the Removed-is-not-automatically-MAJOR triage — are specified in [docs/contributing/versioning.md](docs/contributing/versioning.md) §3, and the 15 explicit version-bearing positions are listed in §4 of the same document. The recommended way to update all 15 positions at once is the bump tool:

```bash
node scripts/release-bump.mjs X.Y.Z <previous> YYYY-MM-DD --dry-run   # preview
node scripts/release-bump.mjs X.Y.Z <previous> YYYY-MM-DD            # apply
```

The manual alternative:

```bash
# Edit the version in the root Cargo.toml:
# [workspace.package]
# version = "0.3.0"  ← change this line

# Then regenerate Cargo.lock:
# It carries three workspace entries (generate-mock-trend,
# repoharbor-core, repoharbor-server):
cargo build --release

# Update frontend version to match:
# Edit frontend/package.json "version" field

# Verify version consistency:
cargo metadata --no-deps --format-version 1 | jq '.packages[].version'
```

> **Important:** Version bumps are release-time actions governed by the release protocol in [docs/contributing/versioning.md](docs/contributing/versioning.md). Feature commits must not touch version-bearing files. When every protocol gate holds (all checks green, non-empty `[Unreleased]`, no in-flight work, `main` in sync with `origin/main`, target tag absent), an agent may execute the release sequence autonomously; otherwise it must stop and ask the maintainer.

### 2. Update the CHANGELOGs

Both bilingual files must be updated: `CHANGELOG.md` and `CHANGELOG.zh-CN.md`. In each file, move the entries from the `[Unreleased]` section to a new `[X.Y.Z] - YYYY-MM-DD` section, keep a fresh empty `[Unreleased]` shell, and update the link region at the bottom (move the `[Unreleased]` comparison link forward, add the `[X.Y.Z]` link). Ensure all entries use proper Keep a Changelog categories: Added, Changed, Deprecated, Removed, Fixed, Security. Drop stale duplicate `[Unreleased]` link lines — the Chinese file has the historical precedent. `node scripts/release-bump.mjs` performs these edits; `--dry-run` previews them.

### 3. Commit the Release

```bash
git add Cargo.toml Cargo.lock frontend/package.json frontend/package-lock.json CHANGELOG.md CHANGELOG.zh-CN.md README.md README.zh-CN.md
git commit -m "chore(releases): bump version to X.Y.Z for <summary>"
```

Eight files: the workspace manifest, the lockfile, the two frontend package files, both CHANGELOGs, and both READMEs (badge + version line). Never `git add .`.

### 4. Create Git Tag

```bash
git tag -a vX.Y.Z -m "vX.Y.Z: <theme>"
git push origin main
git push origin vX.Y.Z
```

The tag is an **annotated** tag — first line `vX.Y.Z: <theme>`, optionally followed by a few bullet lines (the v1.2.0 precedent: one subject line plus three bullets). Push `main` first so the tag's target commit is reachable on the remote, then push the tag; the split matters in the failure scenarios of [docs/contributing/versioning.md](docs/contributing/versioning.md) §8.

### 5. CI Auto-Build

Pushing a tag `vX.Y.Z` triggers the `Build Release Artifacts` workflow (`.github/workflows/build-release.yml`):

1. **Test** (Ubuntu + Windows): `cargo fmt --check`, `cargo clippy -- -D warnings`, `cargo test`, `npm ci`, `npm test`
2. **Build Windows** (windows-latest):
   - Installs Inno Setup via Chocolatey
   - Runs `scripts/build-release.ps1 -Version X.Y.Z`
   - Produces portable ZIP + Inno Setup installer EXE
   - Generates SHA256SUMS.txt for its artifacts
3. **Build Linux** (ubuntu-latest):
   - Runs `scripts/build-release.sh --version X.Y.Z`
   - Produces tar.gz + zip archives
   - Generates SHA256SUMS.txt for its artifacts
4. **Release** (ubuntu-latest, only on tag push):
   - Downloads all artifacts (including SHA256SUMS.txt from each build job)
   - Creates a GitHub Release with auto-generated release notes

### 6. Verify Release

Automatic checks first (local mechanical verification — mandatory, see [docs/contributing/versioning.md](docs/contributing/versioning.md) §7):

```bash
node scripts/release-bump.mjs --verify
cargo metadata --no-deps --format-version 1 | jq '.packages[].version'
git rev-parse vX.Y.Z^{}
git rev-parse origin/main
```

All three crates must report X.Y.Z, and the last two outputs must be equal (the tag points at the pushed `origin/main` HEAD).

Manual checklist:

- [ ] Both CHANGELOGs: `[X.Y.Z]` section present, fresh empty `[Unreleased]` shell kept, link region updated, no duplicate `[Unreleased]` link lines
- [ ] Check the GitHub Release page for all artifacts (Windows + Linux) *(CI platform verification — conditional; while the platform is unconfirmed, skip with a note, per versioning.md §7)*
- [ ] Verify `SHA256SUMS.txt` is present and correct *(CI platform verification — conditional, as above)*
- [ ] Download and test the installer on a clean Windows machine
- [ ] Download and test the Linux archive on a clean Linux machine
- [ ] Verify the health endpoint reports the correct version:
  ```bash
  curl http://localhost:8427/api/health
  ```

## Version Numbering

RepoHarbor follows [Semantic Versioning](https://semver.org/):

- `0.x.x`: Initial development — anything may change at any time
- `1.0.0+`: First stable release (API stability guarantee)
- Format: `MAJOR.MINOR.PATCH`

## Release Cadence

- **Feature releases**: As needed when new features are ready
- **Bug fix releases**: As needed for critical bugs
- No fixed schedule — releases are driven by feature completeness and stability

## Conventional Commits

The project uses [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, etc.). See `docs/contributing/contributing.md` for the full convention.

Future automation via `release-plz` or `release-please` can auto-bump versions and generate CHANGELOG entries from commit history.
