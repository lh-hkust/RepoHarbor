# Task 1 Report: 数据模型 — ChecksumMismatch、ChecksumAction 与 SyncResult 扩展

## What I Implemented

1. **`ChecksumMismatch` struct** (`crates/core/src/models.rs`):
   - Fields: `path: String`, `old_checksum: String`, `new_checksum: String`
   - Derives: `Debug, Clone, Serialize, Deserialize`

2. **`ChecksumAction` enum** (`crates/core/src/models.rs`):
   - Variants: `Overwrite` (default), `KeepExisting`, `SkipMismatched`
   - Derives: `Debug, Clone, Serialize, Deserialize, Default`
   - `#[serde(rename_all = "snake_case")]` for snake_case serialization
   - `#[default]` attribute on `Overwrite`

3. **`SyncResult` extension** (`crates/core/src/models.rs`):
   - Added `#[serde(default)] pub checksum_mismatches: Vec<ChecksumMismatch>` field
   - Backward-compatible due to `#[serde(default)]`

4. **`ReleaseFilter::default()` change** (`crates/core/src/models.rs`):
   - Changed `checksum_protection: false` → `checksum_protection: true`

5. **Fixed existing `SyncResult` constructors**:
   - `crates/core/src/releases.rs:241` — added `checksum_mismatches: Vec::new()`
   - `crates/core/src/sync.rs:119` — added `checksum_mismatches: Vec::new()`

6. **Test file** `crates/core/tests/release_checksum_test.rs` with 5 tests.

## TDD Evidence

### RED
**Command:** `cargo test -p repoharbor-core --test release_checksum_test`

**Failing output (before implementation):**
```
error[E0422]: cannot find struct, variant or union type `ChecksumMismatch` in this scope
error[E0433]: failed to resolve: use of undeclared type `ChecksumAction`
error[E0609]: no field `checksum_mismatches` on type `repoharbor_core::models::SyncResult`
error: could not compile `repoharbor-core` (test "release_checksum_test") due to 11 previous errors
```
**Why expected:** Types `ChecksumMismatch` and `ChecksumAction` don't exist yet; `SyncResult` lacks the `checksum_mismatches` field. This is the correct failure — feature is missing.

### GREEN
**Command:** `cargo test -p repoharbor-core --test release_checksum_test`

**Passing output (after implementation):**
```
running 5 tests
test test_checksum_action_default_is_overwrite ... ok
test test_checksum_mismatch_serialize_deserialize ... ok
test test_checksum_action_serde_snake_case ... ok
test test_release_filter_default_checksum_protection_true ... ok
test test_sync_result_has_checksum_mismatches ... ok

test result: ok. 5 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

## Full Test Suite Results

**Command:** `cargo test -p repoharbor-core`

All tests pass: 5 (release_checksum) + 13 (sync) + 12 (task_manager) + other test files = all green, 0 failures.

Also verified `cargo check -p repoharbor-server` compiles cleanly (only pre-existing warnings).

## Files Changed

- `crates/core/src/models.rs` — Added `ChecksumMismatch`, `ChecksumAction` types; extended `SyncResult`; changed `ReleaseFilter::default()`
- `crates/core/src/releases.rs` — Fixed `SyncResult` constructor (line 241)
- `crates/core/src/sync.rs` — Fixed `SyncResult` constructor (line 119)
- `crates/core/tests/release_checksum_test.rs` — New test file with 5 tests

## Self-Review Findings

- **Completeness:** All spec requirements implemented. No missing items.
- **Quality:** Names match spec exactly. Follows existing code patterns in models.rs.
- **Discipline:** No overbuilding. Only what was requested was implemented.
- **Testing:** Tests verify real behavior (serde round-trip, default values, field presence). TDD followed strictly.
- **Output:** Pristine — only pre-existing warnings about unused `commit_file` in common.rs.

## Risk Signal Self-Report

- **Cross-module change:** Yes — modified models.rs, releases.rs, sync.rs. But changes are minimal and foundational.
- **API contract change:** `SyncResult` gains a new field, but `#[serde(default)]` ensures backward compatibility for deserialization.
- **Data migration:** No — no database schema changes.
- **Security-sensitive:** No.
- **Concurrency:** No.
- **Diff size:** ~73 insertions, 3 deletions — well under 200 lines.
- **Overall risk:** LOW.
