# Build, Version & Release Anti-Patterns

## Anti-Patterns

### 1. Silent Version Drift
**Symptom**: Version appears in 6+ files with different values, none ever bumped.
**Fix**: `[workspace.package]` version in root Cargo.toml; all other locations read from it.

### 2. Phantom Release Pipeline
**Symptom**: CI has tag-triggered release workflow, but no tag was ever pushed.
**Fix**: Create first Git tag; add release checklist to RELEASING.md.

### 3. CI Test Bypass
**Symptom**: `continue-on-error: true` on test job; build jobs don't depend on test.
**Fix**: Remove `continue-on-error`; add `needs: test` to all build jobs.

### 4. Binary Version Mismatch
**Symptom**: Health endpoint reports different version than installer.
**Fix**: Set version in Cargo.toml before building; use `env!("CARGO_PKG_VERSION")`.

### 5. Tool Detection Hardcoding
**Symptom**: Build script can't find ISCC.exe on machines with newer Inno Setup version.
**Fix**: Use registry query or wildcard `Inno Setup *`.

### 6. Hook-Only Quality Enforcement
**Symptom**: Pre-commit hook enforces fmt/clippy, but CI doesn't.
**Fix**: Add `cargo fmt --check` and `cargo clippy -- -D warnings` to CI workflow.

### 7. Missing PR-Level CI
**Symptom**: Only release-triggered CI exists; no CI on PRs.
**Fix**: Add `ci.yml` triggered on `push` and `pull_request` to main.

## Rust + Frontend Desktop App Specific Checks

| Check | Why it matters |
|-------|---------------|
| `cargo metadata` version extraction | Ensures CI uses real version |
| `version.workspace = true` in all crates | Single source of truth |
| Frontend `package.json` version sync | Frontend version visible in build output |
| `CARGO_PKG_VERSION` propagation | Runtime health endpoint reports correct version |
| Inno Setup registry-based detection | Works across Inno Setup 5/6/7+ |
| SHA256SUMS.txt generation | Release artifact integrity verification |
| `needs: test` on build jobs | Tests must pass before building artifacts |
