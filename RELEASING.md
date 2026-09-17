# Release Guide

This document describes how to cut a release of RepoHarbor.

## Prerequisites

- Rust toolchain (stable)
- Node.js 20+ and npm
- Inno Setup 6 (Windows builds only)
- Git
- `jq` (used by CI for version extraction)

## Release Process

### 1. Bump Version

Determine the new version number based on [Semantic Versioning](https://semver.org/):

- **MAJOR**: Breaking API changes
- **MINOR**: New features (backward compatible)
- **PATCH**: Bug fixes (backward compatible)

The version is managed centrally in the workspace `Cargo.toml` under `[workspace.package]`. All crates inherit from it via `version.workspace = true`.

```bash
# Edit the version in the root Cargo.toml:
# [workspace.package]
# version = "0.3.0"  ← change this line

# Then regenerate Cargo.lock:
cargo build --release

# Update frontend version to match:
# Edit frontend/package.json "version" field

# Verify version consistency:
cargo metadata --no-deps --format-version 1 | jq '.packages[].version'
```

> **Important:** Coding agents should NOT bump versions when implementing features. Version bumps are a release-time activity performed by the release manager.

### 2. Update CHANGELOG.md

Move entries from the `[Unreleased]` section to a new `[X.Y.Z] - YYYY-MM-DD` section. Ensure all entries use proper Keep a Changelog categories: Added, Changed, Deprecated, Removed, Fixed, Security.

### 3. Commit the Release

```bash
git add Cargo.toml Cargo.lock frontend/package.json CHANGELOG.md
git commit -m "release: vX.Y.Z"
```

### 4. Create Git Tag

```bash
git tag vX.Y.Z
git push origin main --tags
```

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

- [ ] Check the GitHub Release page for all artifacts (Windows + Linux)
- [ ] Verify `SHA256SUMS.txt` is present and correct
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
