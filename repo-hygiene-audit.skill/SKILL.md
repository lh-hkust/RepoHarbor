# Repo Hygiene Audit

> **Trigger:** "audit repo", "repo hygiene", "cleanliness audit", "repo health check", "hygiene scan"
>
> **Scope:** Git hygiene, file layout, lock files, commit conventions, i18n docs, build management, version management, release process

## What This Skill Does

Performs a comprehensive repository hygiene audit across 8 domains, identifies issues, and produces a prioritized fix plan suitable for parallel subagent dispatch.

## Audit Domains

| # | Domain | Key Checks | Reference |
|---|--------|------------|-----------|
| 1 | Gitignore & temp files | `.comet/`, `.superpowers/`, `.test-data/` tracked; test reports committed; agent state in git | `audit-checklist.md` S1 |
| 2 | Lock files & registries | `package-lock.json` registry contamination; `Cargo.lock` tracked; `.npmrc` completeness; Dockerfile copies `.npmrc` | `audit-checklist.md` S2 |
| 3 | Root layout & unmanaged files | Stray scripts at root; hardcoded paths; username leakage; directory naming | `audit-checklist.md` S3 |
| 4 | Port & healthcheck | Hardcoded port in 6+ locations; port conflict risk; health endpoint exists; port centralization | `audit-checklist.md` S4 |
| 5 | Commit conventions | Conventional Commits format; English-only; scope validity; hook enforcement; CI lint | `audit-checklist.md` S5 |
| 6 | Build management | Inno Setup version detection (registry/wildcard, not hardcoded); CI duplicate builds; CI test gating (`continue-on-error`); build job `needs: test`; version propagation to `CARGO_PKG_VERSION`; SHA256 checksums; hidden console windows; code signing | `audit-checklist.md` S6 |
| 7 | Version management | `[workspace.package]` version in root `Cargo.toml`; all crates use `version.workspace = true`; frontend `package.json` version matches Cargo; CI reads version from `cargo metadata` (not hardcoded); build script reads from `cargo metadata`; installer version matches; `env!("CARGO_PKG_VERSION")` reports correct version; no version in >3 files without single source of truth; Conventional Commits for automated bump | `audit-checklist.md` S7 |
| 8 | Release process | Git tags exist (`vX.Y.Z`); `CHANGELOG.md` follows Keep a Changelog; `RELEASING.md` exists; CI triggers on `push: tags: v*`; CI enforces `cargo fmt --check` AND `cargo clippy -- -D warnings`; PR-level CI workflow exists; SHA256SUMS.txt in release artifacts; health endpoint reports correct version | `audit-checklist.md` S8 |

## Workflow

### Phase 1: Scan (automated)
Run `scripts/scan-repo.ps1` for automated detection of common issues across all 8 domains.

### Phase 2: Manual Review
Use `references/audit-checklist.md` as a systematic checklist. Walk through each section (S1-S8) and verify every item.

### Phase 3: Report
Use `references/report-template.md` to produce a structured audit report with severity assignments.

### Phase 4: Fix Plan
Use `references/fix-playbook.md` to group findings into parallel-fixable groups (A through K) for subagent dispatch.

### Phase 5: i18n Considerations
Consult `references/i18n-strategies.md` when audit findings touch bilingual documentation.

### Phase 6: Build/Version/Release Patterns
Consult `references/build-version-release-patterns.md` for anti-patterns and fixes specific to Rust + frontend desktop apps.

## Severity Levels

| Level | Definition |
|-------|------------|
| **Critical** | Breaks builds or external contributor access; security risk |
| **High** | Significant tech debt; violates convention; no enforcement |
| **Medium** | Code smell; inconsistency; minor DX friction |
| **Low** | Cosmetic; documentation gap; nice-to-have |

## Common Severity Assignments

| Finding | Typical Severity |
|---------|-----------------|
| Registry contamination in lock files | Critical |
| No git tags ever pushed | High |
| `continue-on-error: true` on CI test job | High |
| Version in 6+ files with no single source | High |
| No PR-level CI workflow | High |
| CI doesn't enforce fmt/clippy | High |
| Hardcoded tool version in build script | Medium |
| Missing SHA256SUMS.txt | Medium |
| Missing CHANGELOG.md or RELEASING.md | Medium |
| Frontend version mismatch with Cargo | Medium |
| Missing code signing | Low (deferred) |
| CHANGELOG format minor issues | Low |

## References

- `references/audit-checklist.md` — Full 8-section checklist (S1-S8)
- `references/fix-playbook.md` — Parallel fix groups A-K for subagent dispatch
- `references/i18n-strategies.md` — Bilingual documentation audit strategies
- `references/report-template.md` — Audit report structure and severity guide
- `references/build-version-release-patterns.md` — Anti-patterns for build, version, and release
- `scripts/scan-repo.ps1` — Automated scanner for all 8 domains
