# Repo Hygiene Audit Report Template

> Copy this template for each audit. Fill in findings, severities, and fix group assignments.

---

## Header

```
**Date:** YYYY-MM-DD
**Method:** N parallel subagent analyses with cross-review
**Scope:** Gitignore, lock files, file layout, port/healthcheck, commit conventions, i18n, build management, version management, release process
```

---

## Executive Summary

| # | Area | Severity | Key Finding |
|---|------|----------|-------------|
| 1 | | | |
| 2 | | | |

---

## Detailed Findings

### Section 1: Gitignore & Temporary Files

| Check | Status | Notes |
|-------|--------|-------|
| `.comet/` not tracked | PASS/FAIL | |
| `.superpowers/` not tracked | PASS/FAIL | |
| `.test-data/` not tracked | PASS/FAIL | |
| No `*.log` tracked | PASS/FAIL | |
| No `*.db` tracked | PASS/FAIL | |
| `target/` not tracked | PASS/FAIL | |
| `.env` not tracked | PASS/FAIL | |
| Test reports not committed | PASS/FAIL | |
| Nested `.comet/` not tracked | PASS/FAIL | |
| `.gitignore` complete | PASS/FAIL | |

### Section 2: Lock Files & Registries

| Check | Status | Notes |
|-------|--------|-------|
| `Cargo.lock` tracked | PASS/FAIL | |
| `Cargo.lock` clean registry | PASS/FAIL | |
| `package-lock.json` clean registry | PASS/FAIL | |
| `.npmrc` has registry line | PASS/FAIL | |
| Dockerfile copies `.npmrc` | PASS/FAIL | |
| CI uses `npm ci` | PASS/FAIL | |
| Docs reference correct PM | PASS/FAIL | |

### Section 3: Root Layout & Unmanaged Files

| Check | Status | Notes |
|-------|--------|-------|
| No stray scripts at root | PASS/FAIL | |
| No hardcoded paths | PASS/FAIL | |
| No username leakage | PASS/FAIL | |
| Root files are mainstream | PASS/FAIL | |
| Asset dirs under `docs/` | PASS/FAIL | |
| No duplicate functionality | PASS/FAIL | |

### Section 4: Port & Healthcheck

| Check | Status | Notes |
|-------|--------|-------|
| Port is low-conflict | PASS/FAIL | |
| Port centralized as constant | PASS/FAIL | |
| Frontend proxy matches | PASS/FAIL | |
| Dockerfile EXPOSE matches | PASS/FAIL | |
| docker-compose matches | PASS/FAIL | |
| Installer port check matches | PASS/FAIL | |
| Health endpoint exists | PASS/FAIL | |
| Health returns version | PASS/FAIL | |
| Health is lightweight | PASS/FAIL | |

### Section 5: Commit Conventions

| Check | Status | Notes |
|-------|--------|-------|
| Conventional Commits format | PASS/FAIL | |
| English-only | PASS/FAIL | |
| Valid types | PASS/FAIL | |
| Valid scopes | PASS/FAIL | |
| Subject <= 72 chars | PASS/FAIL | |
| Imperative mood | PASS/FAIL | |
| No merge commits | PASS/FAIL | |
| `commit-msg` hook exists | PASS/FAIL | |
| `pre-commit` hook exists | PASS/FAIL | |
| CI commit lint | PASS/FAIL | |
| Branch protection | PASS/FAIL | |
| `AGENTS.md` exists | PASS/FAIL | |

### Section 6: Build Management

| Check | Status | Notes |
|-------|--------|-------|
| Dynamic tool version detection | PASS/FAIL | |
| Registry/wildcard tool detection | PASS/FAIL | |
| No CI duplicate builds | PASS/FAIL | |
| Test job not `continue-on-error` | PASS/FAIL | |
| Build jobs `needs: test` | PASS/FAIL | |
| Version propagates to `CARGO_PKG_VERSION` | PASS/FAIL | |
| SHA256 checksums generated | PASS/FAIL | |
| No hidden console windows | PASS/FAIL | |
| Code signing configured/documented | PASS/FAIL | |

### Section 7: Version Management

| Check | Status | Notes |
|-------|--------|-------|
| `[workspace.package]` version exists | PASS/FAIL | |
| All crates `version.workspace = true` | PASS/FAIL | |
| Frontend version matches Cargo | PASS/FAIL | |
| CI reads from `cargo metadata` | PASS/FAIL | |
| Build script reads from `cargo metadata` | PASS/FAIL | |
| Installer version matches | PASS/FAIL | |
| `CARGO_PKG_VERSION` reports correct version | PASS/FAIL | |
| No version in >3 files without SSOT | PASS/FAIL | |
| Conventional Commits used | PASS/FAIL | |

### Section 8: Release Process

| Check | Status | Notes |
|-------|--------|-------|
| Git tags exist | PASS/FAIL | |
| Tags follow `vX.Y.Z` format | PASS/FAIL | |
| `CHANGELOG.md` exists | PASS/FAIL | |
| CHANGELOG follows Keep a Changelog | PASS/FAIL | |
| `RELEASING.md` exists | PASS/FAIL | |
| CI triggers on `push: tags: v*` | PASS/FAIL | |
| CI enforces fmt + clippy | PASS/FAIL | |
| PR-level CI workflow exists | PASS/FAIL | |
| SHA256SUMS.txt in artifacts | PASS/FAIL | |
| Health reports correct version | PASS/FAIL | |

---

## Severity Summary

| Severity | Count |
|----------|-------|
| Critical | |
| High | |
| Medium | |
| Low | |

---

## Fix Group Assignment

| Group | Domain | Findings | Subagent |
|-------|--------|----------|----------|
| A | Gitignore | | |
| B | Lock files | | |
| C | Root layout | | |
| D | Port & health | | |
| E | Commit conventions | | |
| F | i18n | | |
| G | Test dirs | | |
| H | Version management | | |
| I | CI pipeline | | |
| J | Release docs | | |
| K | Build scripts | | |

---

## Consolidated Action Plan

### P0 — Critical (do first)

| # | Action | Area |
|---|--------|------|
| | | |

### P1 — High priority

| # | Action | Area |
|---|--------|------|
| | | |

### P2 — Medium priority

| # | Action | Area |
|---|--------|------|
| | | |

---

## Common Severity Assignments for Build/Version/Release

| Finding | Severity | Rationale |
|---------|----------|-----------|
| `package-lock.json` registry contamination | Critical | Breaks builds outside corporate network |
| No git tags ever pushed | High | No releases can be produced; release pipeline untested |
| `continue-on-error: true` on test job | High | Tests silently fail; broken code ships |
| Build jobs don't depend on test | High | Untested code gets packaged |
| Version in 6+ files with no SSOT | High | Silent version drift; releases report wrong version |
| No PR-level CI workflow | High | No quality gate on PRs |
| CI doesn't enforce fmt/clippy | High | Code quality not enforced in CI |
| Hardcoded tool version in build script | Medium | Breaks on machines with different tool versions |
| Missing SHA256SUMS.txt | Medium | No artifact integrity verification |
| Missing CHANGELOG.md | Medium | No release history tracking |
| Missing RELEASING.md | Medium | No documented release process |
| Frontend version mismatch | Medium | Inconsistent version reporting |
| Missing code signing | Low | Deferred security improvement |
| CHANGELOG format issues | Low | Cosmetic documentation issue |
