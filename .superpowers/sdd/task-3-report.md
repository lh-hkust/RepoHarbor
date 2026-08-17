# Task 3 Report: Paths and License Identification

## What I Implemented

### `crates/core/src/paths.rs` (36 lines)
Platform-specific data directory resolution:
- `default_data_dir()` — returns `repomirror` subdirectory under platform data dir (Windows/macOS/Linux), with fallbacks
- `resolve_db_path(&Settings)` — joins `repomirror.db` under data dir (or custom `db_path` from settings)
- `resolve_cache_dir(&Settings)` — joins `cache` under data dir (or custom `db_path` from settings)

### `crates/core/src/license.rs` (96 lines)
License type identification and change detection:
- `LicenseType` enum — 12 variants (Mit, Apache2, GplV2, GplV3, Lgpl, Agpl, Bsd2Clause, Bsd3Clause, Mpl, Unlicense, Proprietary, Unknown) with `Display` impl
- `identify_license(&str)` — parses content header to identify license type via keyword matching (AGPL/LGPL/GPL checked before GPL to avoid false positives)
- `is_license_file(&Path)` — checks if filename matches known license file names (LICENSE, COPYING, NOTICE, UNLICENSE, etc.)
- `detect_license_change(&[PreviewChange], &Path, &Path)` — detects license file changes: Add→Warning, Modify with type change→Critical / same type→Warning, Delete→Critical

### `crates/core/tests/license_test.rs` (36 lines)
12 tests covering all license type identification paths.

## What I Tested and Test Results

- **Build**: `cargo build --package repomirror-core` — success
- **License tests**: `cargo test --package repomirror-core --test license_test` — 12/12 passed
- **Full suite**: `cargo test --package repomirror-core` — 25/25 passed (13 error + 12 license), 0 regressions

## TDD Evidence

### RED
**Command**: `cargo test --package repomirror-core --test license_test`
**Result**: Compilation error — `unresolved imports 'repomirror_core::license::identify_license', 'repomirror_core::license::LicenseType'`
**Why expected**: `license.rs` was an empty stub (created in Task 1). The `LicenseType` enum and `identify_license` function did not exist, so the test could not compile. This proves the test exercises functionality that doesn't exist yet.

### GREEN
**Command**: `cargo test --package repomirror-core --test license_test`
**Result**: `12 passed; 0 failed; 0 ignored` — all tests pass after writing `paths.rs` and `license.rs` with the exact code from the brief.

## Files Changed
- `crates/core/src/paths.rs` — filled empty stub (0→36 lines)
- `crates/core/src/license.rs` — filled empty stub (0→96 lines)
- `crates/core/tests/license_test.rs` — new test file (36 lines)
- Total: 168 insertions

## Self-Review Findings
- Code matches the brief verbatim — no deviations
- All 12 license types have dedicated tests
- `identify_license` ordering is correct: AGPL and LGPL checked before GPL (since AGPL/LGPL contain "general public license")
- `detect_license_change` severity logic matches design doc: type change→Critical, same-type content modification→Warning, deletion→Critical, addition→Warning
- No comments added (per codebase convention)
- No regressions in existing error tests

## Risk Signal Self-Report
- Cross-module / cross-subsystem coordinated change: **No** — self-contained within core crate, depends only on Task 2's already-merged error types and models
- Security-sensitive surface: **No** — path resolution and license parsing are not security-sensitive
- Concurrency, locks, shared mutable state: **No**
- Data or schema migration: **No**
- Public API contract or external interface change: **No** — these are new additive APIs in a new project, no existing contract changed
- Single-task diff exceeds 200 lines: **No** — 168 lines
- DONE_WITH_CONCERNS: **No**

**No risk signals hit.**

## Issues or Concerns
None. Implementation is complete and all tests pass.
