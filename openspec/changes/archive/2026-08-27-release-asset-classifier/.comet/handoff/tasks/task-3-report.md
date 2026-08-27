# Task 3 Report: matches_platform and matches_architecture Enhancement

## What I Implemented

### 1. `ReleaseFilter.architectures` field (models.rs)
- Added `#[serde(default)] pub architectures: Vec<String>` after `platforms` field
- Added `architectures: Vec::new()` to `Default` impl
- `#[serde(default)]` ensures backward compatibility with existing serialized filters that don't have the field

### 2. `matches_platform` rewrite (releases.rs)
- Replaced naive `lower.contains()` substring matching with `classifier::classify_asset()` rule engine
- Now uses `classification.os == Some(classifier::Os::Windows/Linux/MacOS)` for precise OS detection
- Eliminates false positives like "twin-viewer.zip" matching "win" (word-boundary aware)
- Unknown platform strings now return `false` instead of falling back to substring match

### 3. `matches_architecture` function (releases.rs)
- New function that uses `classifier::classify_asset()` to check `classification.arch`
- Supports aliases: `x64`/`amd64` → `Arch::X64`, `arm64`/`aarch64` → `Arch::Arm64`, `x86`/`i386`/`i686` → `Arch::X86`
- Empty architectures list passes all (consistent with `matches_platform` pattern)

### 4. `filter_releases` update (releases.rs)
- Added `.filter(|a| matches_architecture(&a.name, &filter.architectures))` after `matches_platform` filter

### 5. Integration tests (matches_platform_test.rs)
- 14 comprehensive tests covering all required scenarios

## TDD Evidence

### RED Phase
```
error[E0560]: struct `ReleaseFilter` has no field named `architectures`
  --> crates/core/tests/matches_platform_test.rs:76:9
   |
76 |         architectures: vec!["x64".to_string()],
   |         ^^^^^^^^^^^^^ `ReleaseFilter` does not have this field
```
6 compilation errors — all due to missing `architectures` field. Tests failed for the correct reason (feature missing).

### GREEN Phase
```
running 14 tests
test test_architecture_alias_aarch64 ... ok
test test_architecture_alias_amd64 ... ok
test test_architecture_filter_arm64 ... ok
test test_architecture_filter_x64 ... ok
test test_backward_compat_darwin_keyword ... ok
test test_empty_architectures_passes_all ... ok
test test_unclassifiable_asset_not_matched ... ok
test test_backward_compat_win_keyword ... ok
test test_empty_platforms_passes_all ... ok
test test_match_linux_by_keyword ... ok
test test_match_macos_by_dmg_extension ... ok
test test_match_windows_by_exe_extension ... ok
test test_os_identified_arch_unknown_still_matches ... ok
test test_word_boundary_twin_not_matched_by_win ... ok

test result: ok. 14 passed; 0 failed; 0 ignored; 0 measured; 0 filtered out
```

### No Regression
Full `cargo test -p repoharbor-core`: **173 tests passed, 0 failed** (31 unit + 142 integration across all test files).

## Files Changed

| File | Action | Lines Changed |
|------|--------|---------------|
| `crates/core/src/models.rs` | MODIFY | +3 (architectures field + Default) |
| `crates/core/src/releases.rs` | MODIFY | +19/-7 (matches_platform rewrite + matches_architecture + filter call) |
| `crates/core/tests/matches_platform_test.rs` | CREATE | +193 (14 test cases) |

Total diff: ~25 lines of production code, ~193 lines of test code.

## Self-Review Findings

1. **Behavioral change in `matches_platform`**: The old `_ => lower.contains(&p)` fallback is replaced with `_ => false`. This means unknown platform strings (e.g., `"android"`) will no longer match by substring. This is intentional — the classifier rule engine is the single source of truth. If new platforms are needed, they should be added to the classifier, not handled ad-hoc.

2. **Word boundary correctness**: The old code matched "win" anywhere in the string (including "twin", "windmill", "darwin"). The new code uses `classifier::contains_keyword` which enforces word boundaries via `is_separator`. This fixes the false positive on "twin-viewer.zip" and "darwin" matching "win".

3. **`#[serde(default)]` on architectures**: Ensures existing serialized `ReleaseFilter` JSON without `architectures` field deserializes correctly to an empty vec.

4. **Enum variant confirmed**: `Os::MacOS` (not `MacOs`) — verified in `classifier.rs:8`.

5. **No comments added**: Per code style guidelines.

## Risk Signal Self-Report

| Risk Signal | Hit? | Details |
|-------------|------|---------|
| Cross-module change | Yes | Modified `models.rs` (struct) + `releases.rs` (logic) + new test file. 3 files, but tightly coupled within the same crate. |
| Security-sensitive | No | No auth, crypto, or network changes. |
| Concurrency | No | No async or threading changes. |
| Data migration | No | `#[serde(default)]` ensures backward-compatible deserialization. |
| Public API change | Yes (minor) | `ReleaseFilter` gains a new public field. `#[serde(default)]` makes it backward compatible. `matches_platform` behavior changes (more precise, fewer false positives). |
| DONE_WITH_CONCERNS | No | All tests pass, behavior is strictly improved. |
| Diff > 200 lines | No | Production code diff is ~25 lines. Test file is 193 lines but is new, not a modification. |

**Overall risk: LOW.** The change is a behavioral improvement (fewer false positives) with full backward compatibility via `#[serde(default)]`.

---

## Reviewer Finding Fixes (Round 2)

### Fix 1: Misleading test name

**Problem**: The test `test_os_identified_arch_unknown_still_matches` was named to test requirement 3 (OS identified but arch unknown should still match), but actually tested that the architecture filter excludes an asset without arch info.

**Fix**: 
- Renamed the existing test to `test_arch_filter_excludes_asset_without_arch` (accurately describes what it tests)
- Added a NEW `test_os_identified_arch_unknown_still_matches` test that correctly tests requirement 3: an asset with OS identified (macOS via .dmg) but arch unknown (None) should still match when only the platform filter is set (no architecture filter)

### Fix 2: Document .tar.gz backward-compat narrowing

**Problem**: The old `matches_platform` matched ANY .tar.gz file as Linux (when not darwin). The new rule engine only matches .tar.gz as Linux if it contains a Linux keyword or has a Linux-specific extension. This intentional behavioral change was undocumented.

**Fix**: Added a 4-line comment above `matches_platform` in `releases.rs` documenting the narrowing and rationale.

### Test Results

```
cargo test -p repoharbor-core --test matches_platform_test
→ 15 passed; 0 failed

cargo test -p repoharbor-core
→ 174 passed; 0 failed (31 unit + 143 integration)
```

### Files Changed

| File | Action |
|------|--------|
| `crates/core/tests/matches_platform_test.rs` | Renamed misleading test, added correct test |
| `crates/core/src/releases.rs` | Added .tar.gz narrowing documentation comment |
