# RepoHarbor v0.7.0 UX Audit Reports — Consolidated Analysis

> **Analysis date**: 2026-10-12  
> **Source reports**: 7 audit documents from `docs/audit/`  
> **Coverage**: v0.7.0 Sprint 1–3 fix audits, v0.9.0–v0.11.0 lifecycle audits, methodology analysis, and retrospective  
> **Total audit lifecycle**: 8 rounds, 22 reports, ~2 weeks, 112 initial findings expanding to ~136 items  

---

## Table of Contents

- [1. Audit Scope and Methodology](#1-audit-scope-and-methodology)
- [2. Key Findings](#2-key-findings)
- [3. Fix Verification Patterns](#3-fix-verification-patterns)
- [4. Recurring Problems Across Sprints/Versions](#4-recurring-problems-across-sprintsversions)
- [5. Audit Team Structure and Role Distribution](#5-audit-team-structure-and-role-distribution)
- [6. Metrics and Quality Gates](#6-metrics-and-quality-gates)
- [7. Cross-Report Synthesis](#7-cross-report-synthesis)

---

## 1. Audit Scope and Methodology

### 1.1 Overall Audit Lifecycle

The RepoHarbor v0.7.0 UX optimization audit spanned **8 rounds** across versions v0.9.0 → v0.11.0 → global deep review:

| Round | Baseline Commit | Scope | Items | Fix Rate | Compile | CRITICAL | Verdict |
|-------|-----------------|-------|-------|----------|---------|----------|---------|
| v0.9.0 first audit | `ecc117f7` | P0 (19 items) | 19 | 63% | FAIL | 1 | Not passed |
| v0.9.0 re-review | `afe86867` | P0 (19 items) | 19 | 95% | PASS | 0 | Passed |
| v0.10.0 first audit | `fbc5daac` | P1 (35 items) | 35 | 77% | PASS | 0 | Conditional pass |
| v0.10.0 deep review | `f170de06` | P1 (35 items) | 35 | 94% | PASS | 0 | Passed |
| v0.10.0 supplement | `f170de06` | Installer runtime | 35 | 89% | PASS | 3→0 | Conditional pass |
| v0.11.0 first audit | `f5cac7cc` | P2/P3 (58 items) | 58 | 22% | PASS | 1 | Not passed |
| v0.11.0 deep review | `483fdb33` | P2/P3 (58 items) | 58 | 86% | PASS+246 tests | 0 | Passed (conditional) |
| Global deep review | `ff6cede7` | Full ~136 items | ~136 | ~92% | PASS+266 tests | 0 | Passed |

### 1.2 Methodology Evolution

The audit methodology evolved significantly across rounds:

**Early rounds (Sprint 1–3, v0.7.0)**: Used **3-way parallel subagent cross-audit**:
- Subagent 1: Source code + requirements spec audit
- Subagent 2: Unit test + API test audit
- Subagent 3: Frontend build + i18n + code quality audit

**Later rounds (v0.9.0–v0.11.0)**: Upgraded to **7-way parallel subagent deep cross-audit**:
- Subagents M1–M6: One per functional module
- Subagent 7: Cross-module (i18n, D22 color compliance, dead code, consistency)

**Methodology analysis report** proposed a **six-dimensional framework** (D1–D6):
- D1: Code quality (compile, lint, type safety, dead code)
- D2: Functional correctness (feature completeness, boundary cases, API contracts)
- D3: Experience quality (i18n runtime, responsive, a11y, visual consistency)
- D4: Engineering standards (build scripts, dependency health, logging, Git history)
- D5: Delivery completeness (version numbers, CHANGELOG, test coverage, artifacts)
- D6: Security (XSS, CSRF, injection, sensitive data)

**Depth model** defined 6 layers (L0–L5):
- L0: Compilation pass
- L1: Code existence
- L2: Code correctness (primary audit layer — ~80% of findings)
- L3: Interactive experience (i18n runtime, a11y — **systematic blind spot**)
- L4: Engineering integrity (build scripts, dependencies — **nearly blank**)
- L5: User scenario validation (E2E journeys — **completely missing**)

### 1.3 Per-Report Scope Summary

| Report | Date | Scope | Method |
|--------|------|-------|--------|
| Sprint 1 fix audit | 2026-09-29 | 4 changes, 12 findings | 3-way subagent |
| Sprint 1+2 fix audit | 2026-09-30 | 9 changes, 29 findings | 3-way subagent |
| Sprint 1+2+3 fix audit | 2026-09-30 | 12 changes, 120+ findings | 3-way subagent |
| v0.11.0 delivery review | 2026-10-11 | 58 P2/P3 items + residual | 7-way subagent |
| v0.11.0 deep review | 2026-10-12 | 58 P2/P3 items + NC1 + new defects | 7-way subagent |
| Methodology analysis | 2026-10-12 | Full lifecycle (22 reports) | Retrospective + root cause |
| Retrospective | 2026-10-12 | Full lifecycle (22 reports) | Negative lessons + blind spots |

---

## 2. Key Findings

### 2.1 Defects

#### Critical Defects (across all rounds)

| ID | Round | Description | Root Cause |
|----|-------|-------------|------------|
| D1 | v0.9.0 first | `clear_cache` function referenced in `routes/mod.rs:77` but not implemented in `routes/settings.rs` — compilation FAIL | Developer claimed completion without compiling; 7 subagents never ran `cargo check` |
| NC1 | v0.11.0 first | `ChineseSimplified.isl` (409 lines) — all message strings in English despite being the Chinese language pack | Fix for C1 (local ISL packaging) introduced new defect: file existed but content was wrong |
| C1 | v0.10.0 supplement | `ChineseSimplified.isl` not locally packaged — installer used `compiler:` path dependent on build machine | Source code audit saw `.iss` referencing language file but never verified file existence at runtime |
| C2 | v0.10.0 supplement | Chinese Changelog not included in installer | Same root cause as C1 — `.iss` script reviewed but content not verified |
| C3 | v0.10.0 supplement | Redundant "View Log" checkbox in installer final step | User journey gap — each step correct individually, redundancy only visible end-to-end |
| P0-1 | Sprint 1 | Save All silently discards port/data path changes — `handleSaveAll` clears 'advanced' dirty flag even though port/db_path not saved | `handleSaveAll` calls `handleAdvancedSave()` which doesn't save `listen_port`/`db_path`, but `clearDirty('advanced')` removes the indicator |

#### High-Severity Defects

| ID | Round | Description |
|----|-------|-------------|
| H1–H7 | v0.10.0 supplement | Installer i18n: tray autostart sync, `[Code]` MsgBox i18n, `[Tasks]` descriptions, window title localization, `#1976d2` → `#5e6ad2` color migration, mockup color cleanup, `isValidGitUrl()` dead code |
| N1 | v0.11.0 deep | `CHANGELOG.md` missing v0.11.0 entries, `[Unreleased]` section empty |
| P1-1 (Sprint 1+2) | Sprint 2 | `DockCenterView.tsx:595` string mismatch — checks `'sync in progress'` (spaces) vs backend `'sync_in_progress'` (underscores) |
| P1-1 (Sprint 1+2+3) | Sprint 3 | `SyncItemTableRow.tsx:173` — `moveAnchor` only set to `null`, never to `e.currentTarget`, causing Popover to appear at viewport top-left |

#### Defect Categories

| Category | Count | Examples |
|----------|-------|---------|
| Compilation failures | 2 | `clear_cache` missing, installer runtime error |
| i18n defects | 15+ | ISL file English, Changelog not localized, hardcoded strings, `dock` not translated to `渡口` |
| Dead code | 5+ | `isValidGitUrl()`, `DockDeleteConfirmModal`, `SortableDockList`, `BatchProgressDialog`, `case 'verify'` |
| String mismatch | 3 | Frontend/backend URL validation, `sync_in_progress` formatting, error code matching |
| State management bugs | 4 | Save All silent discard, `moveAnchor` null, `retryCount` never increments, `useEffect` missing cancel flag |
| Test coverage gaps | 8+ | `BatchAddReposModal` (497 lines, 0 tests), `NotificationPage` (232 lines, 0 tests), Sprint 3 zero new tests |

### 2.2 UX Issues

| Module | Issue Count | Key Issues |
|--------|-------------|------------|
| M1 (Sync items & task history) | 9 | Empty state missing action guidance, search hidden for small data, NaN in keepVersions, raw item_type display, batch confirm missing count, repo short name no platform identifier |
| M2 (Dock management & DnD) | 10 | DockBar visibility insufficient, drag handle discoverability low, search by name only, no name uniqueness validation, inconsistent drag activation distance, error silently swallowed |
| M3 (Repository management) | 6 | Drawer title lacks context, batch add column width, URL plain text no interaction, batch operations missing progress, search/filter incomplete, success message wording |
| M4 (Layout, navigation & theme) | 12 | PageContainer missing vertical padding, sidebar collapse crowded, sidebar state not persisted, hamburger button obscures content, no active task badge, ColorModeContext misleading name, error boundary missing icon, retry no count feedback, EmptyState not centered, PageHeader uses h2 not h1, breadcrumbs not unified, settings tabs not scrollable |
| M5 (Installer & desktop) | 10 | Wizard missing install path, "Open Desktop" unimplemented, uninstall doesn't clean old files, wizard shows technical errors, Git detection only in wizard, Linux autostart stub, portable README stale terms, tray 10ms polling, desktop crate placeholder, .desktop Comment English only |
| M6 (Settings & notifications) | 11 | Save behavior inconsistent, search mapping imprecise, log cleanup in "danger zone", emailDigest fake button, notification settings only filter display, notification drawer no scroll limit, FolderPicker no search, config import raw JSON, SizePopover no skeleton, SortableHeader no aria-sort, Toast queue unlimited |

### 2.3 Architecture Concerns

| Concern | Details | Source |
|---------|---------|--------|
| Frontend/backend API contract gaps | `parseRepoName` (frontend) vs `parse_repo_identity` (backend) behavior mismatch; `clear_cache` route registered but handler missing | Methodology analysis |
| Dead component exports | 3 fully implemented components (`DockDeleteConfirmModal`, `SortableDockList`, `BatchProgressDialog`) never imported | Sprint 1 audit |
| Color architecture debt | `#1976d2` hardcoded across codebase — required full-codebase grep scan to resolve | v0.10.0 supplement |
| ColorModeContext naming | Still a `ConfigContext` alias re-export, misleading developers | v0.11.0 deep review (unfixed) |
| Desktop crate placeholder | `crates/desktop/src/main.rs` was 3 lines of comments — eventually removed as design decision | v0.11.0 deep review |
| Linux autostart stub | `LinuxAutostartManager` was stub implementation — eventually fully implemented with `.desktop` file | v0.11.0 deep review |
| Tray polling architecture | 10ms polling loop (later improved to 50ms) instead of event-driven | v0.11.0 deep review |
| Git history | 9 merge commits on feature branch, not squashed before merge | Global deep review |
| Logging standard violations | `tracing::*!()` using format strings instead of structured fields at `main.rs:198,202`, `scheduler_loop.rs:215` | Global deep review |

---

## 3. Fix Verification Patterns

### 3.1 Verification Methods Used

| Method | Description | When Applied |
|--------|-------------|--------------|
| **Compilation gate** | `cargo check` + `npm run build` — hard gate, failure = immediate rejection | v0.9.0+ (became standard after first failure) |
| **Test execution** | `cargo test` + `npm test` (vitest) — verify no regressions | v0.11.0 deep review (246 tests), global deep review (266 tests) |
| **Lint checks** | `cargo clippy -- -D warnings` + `eslint` + `tsc --noEmit` | Sprint 1+ audits onward |
| **i18n key symmetry** | EN/ZH key diff — verify all keys defined in both languages | All rounds |
| **D22 color compliance** | Full-codebase `#1976d2` grep scan — verify zero occurrences | v0.10.0+ |
| **Source code line-level verification** | Cite exact file:line with code snippet proving fix | All rounds |
| **Cross-subagent confirmation** | Two or more subagents independently confirm the same finding | All rounds (3-way or 7-way) |
| **Regression detection** | Check if fixes introduced new defects | All rounds (tracked as "newly introduced defects") |
| **Installer script analysis** | Review `.iss` file structure, `[Code]`/`[Tasks]`/`[Languages]` sections | v0.10.0+ |
| **Dead code scan** | Manual grep + glob for unused exports/components | Sprint 1+ (proposed automation with `ts-prune`/`knip`) |

### 3.2 Verification Gaps Identified

| Gap | Impact | When Exposed |
|-----|--------|--------------|
| **No installer runtime testing** | Installer crashed on first user install despite 7-way audit passing | v0.10.0 supplement (user feedback) |
| **No build script execution** | `ERR_PNPM_NO_LOCKFILE` warning in `build-release.ps1` | Post global deep review (user feedback) |
| **No dependency health check** | Deprecated dependencies undetected | Post global deep review (user feedback) |
| **No a11y scanning** | WCAG violations untested (only `aria-sort` checked incidentally) | Methodology analysis |
| **No test coverage measurement** | Only knew 266 tests passed, not coverage percentage | Methodology analysis |
| **No E2E user journey testing** | Redundant installer steps only found by user | v0.10.0 supplement |

### 3.3 Fix Verification Quality Progression

```
Sprint 1: 3-way cross-audit, build+lint+test, i18n key check
    ↓
Sprint 1+2: Same + regression tracking for prior round defects
    ↓
Sprint 1+2+3: Same + zero new test tracking (identified gap)
    ↓
v0.11.0: 7-way module-level audit + cross-module + D22 color + dead code
    ↓
Global deep: Full regression + new defect detection + Git history + logging standard
    ↓
Proposed: 6-gate fast rejection + 3-phase progressive audit + L3-L5 depth layers
```

---

## 4. Recurring Problems Across Sprints/Versions

### 4.1 "Completion" Claims Not Trustworthy

| Instance | Round | Reality |
|----------|-------|---------|
| Developer claimed P0 fixes complete (`ecc117f7`) | v0.9.0 first | `cargo check` FAIL — `clear_cache` function missing |
| Developer claimed M5-P1-5 "fixed" | v0.10.0 deep | User install crashed — `ChineseSimplified.isl` not packaged |
| Developer claimed v0.11.0 P2/P3 complete (`f5cac7cc`) | v0.11.0 first | Only 22% (13/58) actually fixed; M1 module 0/9 |

**Pattern**: Developer "completion" declarations are unreliable as audit input. The retrospective established the principle: **"Don't trust, only verify."**

### 4.2 Fix-Induced Regressions

| Fix | Introduced | Round |
|-----|-----------|-------|
| Fix M6-P0-2 (cache cleanup) | D1: `clear_cache` function missing + D2: auto-cleanup scheduler missing | v0.9.0 |
| Fix M5-P1-5 (installer i18n) | Claimed "fixed" but runtime test disproved | v0.10.0 |
| Fix NC1 (ChineseSimplified.isl packaging) | New defect: file content all English | v0.11.0 first |
| Fix Sprint 2 error standardization | P1-1: `DockCenterView` string mismatch (spaces vs underscores) | Sprint 1+2 |
| Fix Sprint 3 kebab menu | P1-1: `moveAnchor` only set to null, Popover positioning broken | Sprint 1+2+3 |

**Pattern**: Every fix is a change; every change can introduce new defects. The retrospective established: **"Fix ≠ improvement; each fix requires regression verification."**

### 4.3 i18n Defects Recurring Across Versions

| Defect | First Found | Recurrence |
|--------|-------------|------------|
| `ChineseSimplified.isl` not packaged | v0.10.0 supplement | Fixed in v0.11.0 first, but content was English (NC1 CRITICAL) |
| `dock` not translated to `渡口` in Chinese | Sprint 1+2 audit | Recurred in Sprint 3 as `dockColumn: 'Dock'` |
| Hardcoded English strings | Sprint 1 (`clone` hardcoded) | Found again in v0.11.0 first as `M1-FIND-01` |
| i18n indentation inconsistency | v0.11.0 first (7 locations) | Still 4 remaining in v0.11.0 deep review |
| Changelog not localized | v0.10.0 supplement | `CHANGELOG.zh-CN.md` still missing in v0.11.0 deep review |

**Pattern**: i18n defects are the most persistent category. Source-level `t()` call checking is insufficient — runtime language switching verification is required.

### 4.4 Test Coverage Stagnation

| Round | Frontend Tests | New Tests Added |
|-------|---------------|----------------|
| Sprint 1 audit | 17 files | — |
| Sprint 1+2 audit | 19 files, 246 tests | +484 lines (BatchAddReposModal), +238 lines (AddSyncItemModal), +280 lines (SettingsView) |
| Sprint 1+2+3 audit | 19 files, 246 tests | **+0** (zero new tests for 9 code changes) |
| v0.11.0 deep review | 19 files, 246 tests | **+0** (94 files changed, +8315 lines, zero new tests) |

**Pattern**: Test coverage grows in bursts (Sprint 2) then stagnates. Sprint 3 and v0.11.0 both had massive code changes with zero test additions.

### 4.5 Audit Blind Spot Patterns

The retrospective identified **6 blind spot categories**:

| Category | Blind Spots | Exposure Method |
|----------|-------------|----------------|
| Functional | Installer runtime, i18n end-to-end, Changelog linkage, build script, dependency health, portable build, Linux autostart | User feedback |
| Dimensional | Build scripts, dependency health, logging standards, Git history, test coverage, documentation sync, version consistency, .gitignore coverage | User feedback + global deep review |
| Layer | Source→compile, compile→build, build→test, test→installer, installer→runtime, runtime→i18n, source→file existence, source→resource integrity | Various rounds |
| Tool | Missing: cargo check in subagents, npm build, npm test, installer compiler, real install test, i18n E2E, dependency audit, build script verification, dead code scanner | Retrospective analysis |
| Cognitive | "Source correct = runtime correct", "i18n = t() calls", "complete = compiles", "fix = improvement", "module coverage = global coverage", "feature branch = release ready", "English default = acceptable", "LOW defect = ignorable" | Retrospective analysis |

---

## 5. Audit Team Structure and Role Distribution

### 5.1 Sprint-Level Audits (3-Way)

| Role | Responsibility | Tools |
|------|---------------|-------|
| Subagent 1: Source code + requirements | Line-by-line code review against spec, verify fix completeness, detect new defects | `grep`, `glob`, `read`, CodeSemanticSearch |
| Subagent 2: UT + API tests | Run `vitest` + `cargo test`, analyze coverage, identify missing test scenarios | `npx vitest run`, `cargo test` |
| Subagent 3: Build + i18n + code quality | Build verification, i18n key symmetry, type safety, error handling, cancel patterns | `npm run build`, `tsc --noEmit`, `eslint`, `cargo clippy`, `cargo fmt --check` |

### 5.2 Version-Level Audits (7-Way)

| Role | Module | Focus Areas |
|------|--------|-------------|
| Subagent M1 | Sync items & task history | Empty states, search, input validation, batch operations, status display |
| Subagent M2 | Dock management & DnD | DockBar visibility, drag interactions, search, validation, error handling |
| Subagent M3 | Repository management | RepoLabel, URL interaction, batch operations, search/filter, success messages |
| Subagent M4 | Layout, navigation & theme | PageContainer, sidebar, badges, error boundary, breadcrumbs, tabs, color mode |
| Subagent M5 | Installer & desktop | Setup wizard, installer script, autostart, tray, portable build, .desktop |
| Subagent M6 | Settings & notifications | Save behavior, search, log cleanup, notification settings, FolderPicker, config import, Toast |
| Subagent X (cross-module) | All modules | i18n symmetry, D22 color compliance, dead code, API contract consistency, version numbers |

### 5.3 Proposed 8th Subagent (Not Yet Implemented)

The retrospective proposed adding an **Engineering Dimension subagent** covering:
- Build script verification (`build-release.ps1`)
- Dependency health (`npm audit`, `cargo audit`, `npm outdated`)
- Logging standards (`tracing::` structured fields)
- Git history (merge commits, commit conventions)
- Test coverage quantification
- Documentation sync (CHANGELOG, bilingual docs)
- Version number consistency
- `.gitignore` coverage

### 5.4 Auditor

All audits were conducted by **CodeAgent** (AI agent), serving as:
- UX deep cross-reviewer (7-way parallel subagent)
- Software engineering retrospective analyst
- Source code auditor + compilation verifier + i18n scanner

---

## 6. Metrics and Quality Gates

### 6.1 Quality Gates Used

| Gate | Criterion | Enforcement |
|------|-----------|-------------|
| Compilation gate | `cargo check` + `npm run build` pass with 0 errors 0 warnings | Hard gate (post v0.9.0 failure) |
| Lint gate | `cargo clippy -- -D warnings` + `eslint` + `tsc --noEmit` pass | Hard gate |
| Format gate | `cargo fmt --check` pass | Hard gate |
| Test gate | `cargo test` + `npm test` all pass | Hard gate (v0.11.0+; 246–266 tests) |
| i18n symmetry | All keys defined in both EN and ZH | Soft gate (tracked but not blocking) |
| D22 color compliance | Zero `#1976d2` occurrences in codebase | Hard gate (v0.10.0+) |
| Version number | `Cargo.toml` and `package.json` version matches target | Soft gate (tracked) |
| Fix rate | Percentage of items fully fixed | Reporting metric |
| CRITICAL count | Zero new CRITICAL defects | Hard gate |
| Dead code | No unused exports/components | Soft gate (manual) |

### 6.2 Accuracy Metrics

| Round | Total Items | Correctly Detected | False Positive | False Negative | FP Rate | FN Rate | Accuracy | Grade |
|-------|-------------|-------------------|----------------|----------------|---------|---------|----------|-------|
| v0.9.0 first | 19 | 12 | 0 | 0 | 0% | 0% | 63% | C |
| v0.10.0 first | 35 | 27 | 0 | 0 | 0% | 0% | 77% | C |
| v0.10.0 deep | 35 | 33 | 0 | 0 | 0% | 0% | 94% | A |
| v0.10.0 supplement | 35 | 31 | 0 | 4 | 0% | 11% | 89% | **D** |
| v0.11.0 first | 58 | 13 | 0 | 0 | 0% | 0% | 22% | D |
| v0.11.0 deep | 58 | 50 | 0 | 0 | 0% | 0% | 86% | B |
| Global deep | 136 | 125 | 0 | 5 | 0% | 3.7% | 92% | B |

**Credibility grading scale**:
- A (high): FN < 2%, FP < 5%
- B (medium): FN < 5%, FP < 10%
- C (low): FN < 10%, FP < 15%
- D (not credible): FN ≥ 10% or FP ≥ 15%

**Key finding**: v0.10.0 supplement audit had 11% false negative rate (M5-P1-5 and M5-P1-6 marked "fixed" but runtime test proved otherwise), directly exposing the L3 systematic blind spot.

### 6.3 Coverage Metrics

| Dimension | Sub-items | Executed | Coverage |
|-----------|-----------|----------|----------|
| D1 Code quality | 8 | 3 | 37.5% |
| D2 Functional correctness | 7 | 5 | 71.4% |
| D3 Experience quality | 8 | 3 | 37.5% |
| D4 Engineering standards | 7 | 1 | 14.3% |
| D5 Delivery completeness | 6 | 4 | 66.7% |
| D6 Security | 6 | 0 | 0% |
| **Total** | **42** | **16** | **38.1%** |

### 6.4 Module-Level Fix Rates (v0.11.0 Deep Review)

| Module | Total | Fixed | Partial | Unfixed | Rate |
|--------|-------|-------|---------|---------|------|
| M1 | 9 | 8 | 1 | 0 | 89% |
| M2 | 10 | 10 | 0 | 0 | 100% |
| M3 | 6 | 4 | 2 | 0 | 67% |
| M4 | 12 | 9 | 2 | 1 | 75% |
| M5 | 10 | 8 | 1 | 1 | 80% |
| M6 | 11 | 11 | 0 | 0 | 100% |
| **Total** | **58** | **50** | **6** | **2** | **86%** |

### 6.5 Proposed Fast-Rejection Gates (Not Yet Implemented)

```
Gate 1: cargo check passes?         → NO = immediate reject
Gate 2: npm run build passes?        → NO = immediate reject
Gate 3: npm test all pass?           → NO = immediate reject
Gate 4: Version number upgraded?     → NO = flag, continue with downgraded verdict
Gate 5: CHANGELOG updated?           → NO = flag, continue with downgraded verdict
Gate 6: build-release.ps1 passes?    → NO = flag, continue with downgraded verdict
```

**Estimated efficiency gain**: 40% reduction in wasted audit cycles (based on v0.9.0 first audit spending ~2 hours on full audit when Gate 1 would have rejected in 15 minutes).

---

## 7. Cross-Report Synthesis

### 7.1 Audit Evolution Timeline

```
v0.7.0 Sprint 1 (Sep 29)
  ├── 3-way subagent, 4 changes, 12 findings
  ├── Found: Save All silent discard (P0-1 CRITICAL)
  └── Lesson: Cross-audit catches what single-pass misses

v0.7.0 Sprint 1+2 (Sep 30)
  ├── 9 changes, 29 findings
  ├── Sprint 1 P0-1 fixed, but Sprint 2 introduced string mismatch
  └── Lesson: Fixes introduce new defects

v0.7.0 Sprint 1+2+3 (Sep 30)
  ├── 12 changes, 120+ findings
  ├── All prior issues fixed, but Sprint 3 introduced Popover bug
  ├── Sprint 3: ZERO new tests for 9 code changes
  └── Lesson: Test coverage stagnation is a recurring pattern

v0.9.0 (Oct)
  ├── First audit: compilation FAIL, 63% fix rate
  ├── Re-review: 95% fix rate, passed
  └── Lesson: "Completion" claims ≠ compilation passes

v0.10.0 (Oct)
  ├── First: 77%, Deep: 94% (passed)
  ├── Supplement: User install crashed → 3 CRITICAL + 7 HIGH found
  └── Lesson: Source code audit ≠ runtime verification

v0.11.0 (Oct)
  ├── First: 22% fix rate (NOT PASSED) — developer only did v0.10.0 supplement fixes
  ├── Deep: 86% fix rate (passed conditional)
  └── Lesson: Developer self-verification completely unreliable

Global deep review (Oct 12)
  ├── ~92% fix rate, 19 new LOW defects
  ├── User feedback exposed 6 more blind spots post-audit
  └── Lesson: Audit marginal utility diminishing but never zero
```

### 7.2 Key Lessons (from Retrospective)

| # | Lesson | Source |
|---|--------|--------|
| L1 | Compilation pass is the minimum threshold, not the endpoint | v0.9.0 first audit |
| L2 | Source code audit ≠ real machine verification (for installers/builders) | v0.10.0 supplement |
| L3 | i18n audit must cover end-to-end language switching, not just `t()` calls | v0.10.0 supplement |
| L4 | Developer "completion" claims cannot be trusted as audit input | v0.11.0 first audit |
| L5 | Audit marginal utility diminishes but never reaches zero | Global deep review |
| L6 | Audit "global" must cover the full user chain: source → compile → build → install → run → dependencies | Post-global user feedback |
| L7 | Every fix is a change; every change needs regression verification | Multiple rounds |

### 7.3 Proposed Audit 2.0 Architecture

The retrospective proposed a **four-layer defense-in-depth system**:

1. **Layer 1: CI automated gates** (every push) — compile, test, lint, compliance scan, dependency audit, build chain
2. **Layer 2: Subagent parallel audit** (every release) — module + engineering dimension + cross-module + fix-regression
3. **Layer 3: Real-machine verification** (every release) — installer compile, clean install, i18n E2E, uninstall, build chain
4. **Layer 4: User feedback loop** (continuous) — feedback collection → blind spot mapping → checklist update → CI automation

### 7.4 Automation Maturity Assessment

| Automation | Current State | Target State |
|------------|--------------|-------------|
| Compilation gate | Pre-commit hook exists | CI pipeline enforced |
| Test gate | Manual execution | CI pipeline enforced |
| Lint gate | Pre-commit hook exists | CI pipeline enforced |
| D22 color scan | Manual grep | CI automated |
| i18n key symmetry | Manual check | CI automated |
| Dead code scan | Manual check | CI automated (`ts-prune` + `cargo clippy`) |
| Dependency audit | Not executed | CI pipeline |
| Build chain verification | Not executed | CI pipeline |
| Installer compilation | Not executed | CI pipeline |
| i18n screenshot comparison | Not executed | CI pipeline |
| Regression testing | Not executed | Every push |

### 7.5 Final Assessment

The RepoHarbor v0.7.0 UX optimization audit lifecycle demonstrates a maturing audit practice that evolved from **source-code-only review** (Sprint 1–3) through **module-level parallel deep audit** (v0.9.0–v0.11.0) to **systematic methodology analysis** (retrospective). Key achievements:

- **112 initial findings** expanded to **~136 items** through supplementary audits
- **~92% final fix rate** (125/136 fully fixed)
- **Zero CRITICAL defects** at final global deep review
- **266 tests passing** (up from initial 17 test files)
- **D22 color compliance** achieved (zero `#1976d2`)
- **i18n EN/ZH symmetry** maintained throughout

Key remaining gaps:
- **L3–L5 depth layers** (runtime, engineering, user journeys) still not systematically covered
- **38.1% dimension coverage** (16/42 sub-items) — D4 (engineering) and D6 (security) nearly blank
- **No automated CI gates** — all checks still manual or pre-commit only
- **6 user-reported issues** survived all 8 audit rounds — exposing systematic blind spots

The retrospective's core conclusion: **"Audit is not a one-time activity but a continuously evolving defense system. Every blind spot exposed is an improvement opportunity; every user feedback is audit checklist input."**

---

> **Consolidated by**: CodeAgent  
> **Analysis date**: 2026-10-12  
> **Source files**: 7 audit reports from `docs/audit/`  
> **Full lifecycle data**: 22 reports, 8 rounds, ~2 weeks, ~136 items tracked to ~92% resolution
