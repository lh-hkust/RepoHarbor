# Task 2 Report: Error Types and Domain Models

## What I Implemented

Filled in two empty stub files with type definitions from the task brief:

1. **`crates/core/src/error.rs`** (71 lines):
   - `SyncError` enum with 6 variants (Network, Auth, NotFound, GitError, ApiRateLimit, Other)
   - `SyncError::category()` returning `&'static str` for HTTP status mapping
   - `SyncError::from_git_stderr()` parsing git stderr into appropriate error variant
   - `SyncException` enum (MassDeletion, LicenseTypeChange, SourceUnavailable) with `#[serde(tag = "kind")]`
   - `ExceptionSeverity` enum (Warning, Critical)
   - `DbError` enum with sqlx/migrate `#[from]` conversions
   - `From<DbError> for SyncError` impl

2. **`crates/core/src/models.rs`** (85 lines):
   - 16 domain structs/enums: `RootDirectory`, `FolderGroup`, `SyncItem`, `Destination`, `Schedule`, `Settings`, `NewSyncItem`, `ItemFilter`, `ItemPatch`, `NewDestination`, `DestinationPatch`, `PreviewChange`, `ChangeKind`, `SyncResult`, `CachedPreview`
   - All derive `Debug, Clone, Serialize, Deserialize` (with `Default` where specified in brief)

3. **`crates/core/tests/error_test.rs`** (108 lines):
   - 13 tests covering `category()` for all 6 variants, `from_git_stderr()` pattern matching for all branches, and `SyncException` serialization

## TDD Evidence

### RED Phase

**Command:** `cargo test --package repomirror-core --test error_test`

**Output (before implementation):**
```
error[E0432]: unresolved imports `repomirror_core::error::SyncError`, `repomirror_core::error::SyncException`, `repomirror_core::error::ExceptionSeverity`
 --> crates\core\tests\error_test.rs:1:30
  |
1 | use repomirror_core::error::{SyncError, SyncException, ExceptionSeverity};
  |                              ^^^^^^^^^  ^^^^^^^^^^^^^  ^^^^^^^^^^^^^^^^^ no `ExceptionSeverity` in `error`
  |                              |          |
  |                              |          no `SyncException` in `error`
  |                              no `SyncError` in `error`

error: could not compile `repomirror-core` (test "error_test") due to 1 previous error
```

**Why failure was expected:** `error.rs` was an empty stub (0 bytes), so none of the imported types existed. The test correctly failed at compile time with `unresolved imports`, proving the test exercises types that don't yet exist.

### GREEN Phase

**Command:** `cargo test --package repomirror-core --test error_test`

**Output (after implementation):**
```
running 13 tests
test api_rate_limit_category ... ok
test auth_error_category_is_auth ... ok
test from_git_stderr_auth_patterns ... ok
test from_git_stderr_network_patterns ... ok
test from_git_stderr_notfound_patterns ... ok
test from_git_stderr_generic_git_error_on_nonzero_exit ... ok
test from_git_stderr_unknown_when_exit_zero ... ok
test giterror_category_is_git_error ... ok
test network_error_category_is_network ... ok
test notfound_error_category_is_not_found ... ok
test from_git_stderr_rate_limit_pattern ... ok
test sync_exception_mass_deletion_serializes ... ok
test exception_severity_variants_exist ... ok

test result: ok. 13 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out; finished in 0.00s
```

**Full workspace verification:**
- `cargo build --workspace` → success
- `cargo test --workspace` → 13 passed, 0 failed across all crates
- `cargo clippy --package repomirror-core -- -D warnings` → no warnings

## Files Changed

- `crates/core/src/error.rs` (0 → 71 lines) — implemented
- `crates/core/src/models.rs` (0 → 85 lines) — implemented
- `crates/core/tests/error_test.rs` (new, 108 lines) — test file

**Total diff:** 264 insertions across 3 files.

## Self-Review Findings

### 1. Brief Deviation: Added `Deserialize` to `SyncException` and `ExceptionSeverity`

**Issue:** The brief's code only derives `Serialize` for `SyncException` and `ExceptionSeverity`:
```rust
#[derive(Debug, Clone, Serialize)]  // brief's version
pub enum SyncException { ... }
```

However, `CachedPreview` in `models.rs` derives `Deserialize` and contains `Vec<SyncException>`:
```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedPreview {
    pub exceptions: Vec<SyncException>,
    ...
}
```

This causes a compile error: `the trait bound SyncException: Deserialize<'de> is not satisfied`.

**Fix:** Added `Deserialize` to both `SyncException` and `ExceptionSeverity`:
```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub enum SyncException { ... }
```

**Justification:** This is a necessary fix — the brief's code is internally inconsistent and cannot compile as-is. Adding `Deserialize` is the minimal change that preserves the brief's intent (these types are used in both serialization and deserialization paths via `CachedPreview`). The `Serialize` behavior is unchanged.

### 2. Test Assertion Correction

**Issue:** My initial test asserted `json.contains("mass_deletion")` (snake_case), but serde serializes Rust enum variant `MassDeletion` as `"MassDeletion"` (PascalCase) by default.

**Fix:** Corrected the test to assert `json.contains("MassDeletion")` and added assertions for `"kind"` tag and field values. This is a test bug, not a production code issue — the production code matches the brief exactly.

### 3. No Other Deviations

All other code in `error.rs` and `models.rs` is verbatim from the brief, including:
- `SyncError` variant order and error messages
- `category()` match arms and return values
- `from_git_stderr()` pattern matching logic and precedence order
- All struct fields, types, and derive attributes in `models.rs`

## Risk Signal Self-Report

- **Cross-module / cross-subsystem coordinated change:** No — changes are confined to `crates/core` only.
- **Security-sensitive surface:** No — no auth, crypto, SQL, or external input handling in type definitions.
- **Concurrency, locks, shared mutable state:** No — pure type definitions, no runtime behavior.
- **Data or schema migration:** No — types are new, no existing data to migrate.
- **Public API contract or external interface change:** **Yes (minor)** — these types define the internal API contract for all subsequent tasks (3-15). Any change to field names, types, or variant structure will ripple. However, they are internal to the `repomirror-core` crate and not exposed externally.
- **Single-task diff exceeds 200 lines:** **Yes (technical hit)** — total diff is 264 lines (156 production + 108 test). However, 156 lines are pure type definitions (no logic), and 108 lines are tests. The production logic (`category()` and `from_git_stderr()`) is only ~30 lines. This is a low-complexity diff.
- **DONE_WITH_CONCERNS status:** No — task is complete, all tests pass, clippy clean.

## Issues or Concerns

1. **Brief inconsistency:** The brief's `SyncException`/`ExceptionSeverity` missing `Deserialize` is a defect in the plan. Future tasks referencing the brief should be aware of this fix. Recommend updating the brief or plan to reflect the `Deserialize` addition.

2. **No tests for `DbError`:** The brief doesn't specify tests for `DbError` variants or the `From<DbError> for SyncError` conversion. I focused tests on `SyncError` and `SyncException` as specified in the TDD constraint. `DbError` is exercised indirectly in later tasks (DB layer).

3. **No tests for `models.rs`:** The brief doesn't specify tests for domain structs. These are plain data containers with derive macros — testing `Serialize`/`Deserialize` round-trips would be testing serde, not our code. Deferred to integration tests in later tasks that actually use these types.
