# Task 2 Report: 后端 — sync_releases mismatch 检测与 action 处理

## What I Implemented

1. **Made `compute_sha256` and `load_manifest` public** in `crates/core/src/releases.rs` so integration tests and downstream modules can call them directly.
2. **Added `detect_mismatches(dest_dir, manifest) -> Vec<ChecksumMismatch>`** — iterates manifest entries, recomputes SHA-256 for each file on disk, and returns mismatches where the current hash differs from the recorded hash.
3. **Modified `sync_releases` signature** to accept `action: Option<ChecksumAction>`. After each download, when `checksum_protection` is enabled and an old manifest entry exists, the new file hash is compared with the old hash; mismatches are recorded in `result.checksum_mismatches` and tracked in `mismatch_paths`.
4. **Action handling**: `Overwrite`/`None` always updates the manifest entry; `KeepExisting`/`SkipMismatched` skip manifest update for mismatched files (so the old checksum is preserved).
5. **Updated `clean_old_releases`** to accept `mismatch_paths: &HashSet<String>` and skip deletion of mismatched files (protecting them from cleanup).
6. **Fixed the single caller** in `crates/core/src/task_manager.rs:1026` to pass `None` for `action` (manual sync — API route handles mismatch validation separately).

## TDD Evidence

### RED (failing test first)
Wrote two new tests in `crates/core/tests/release_checksum_test.rs`:
- `test_detect_mismatches_finds_checksum_mismatch` — writes a file whose content differs from the manifest's recorded hash, expects a mismatch entry.
- `test_detect_mismatches_returns_empty_when_checksum_matches` — writes a file whose hash matches the manifest, expects empty result.

Ran `cargo test -p repoharbor-core --test release_checksum_test` and confirmed failure:
```
error[E0425]: cannot find function `detect_mismatches`
error[E0603]: function `compute_sha256` is private
error[E0603]: function `load_manifest` is private
```
Failure was for the expected reason (functions missing/private), not typos.

### GREEN (minimal implementation)
- Changed `fn compute_sha256` → `pub fn compute_sha256`
- Changed `fn load_manifest` → `pub fn load_manifest`
- Added `pub fn detect_mismatches` function
- Added `ChecksumMismatch` to the `use crate::models` import

Ran the same test command — all 7 tests PASS:
```
test test_detect_mismatches_finds_checksum_mismatch ... ok
test test_detect_mismatches_returns_empty_when_checksum_matches ... ok
test result: ok. 7 passed; 0 failed
```

### Full suite verification
`cargo test -p repoharbor-core --` → all 32 tests pass (release_checksum_test: 7, sync_test: 13, task_manager_test: 12).
`cargo check -p repoharbor-server` → compiles clean (only pre-existing unused-import warnings).
`cargo clippy -p repoharbor-core --tests` → no new warnings (only pre-existing dead_code in common.rs).

## Files Changed

| File | Change |
|------|--------|
| `crates/core/src/releases.rs` | Made `compute_sha256`/`load_manifest` public; added `detect_mismatches`; rewrote `sync_releases` with `action` param + mismatch detection + action handling; updated `clean_old_releases` with `mismatch_paths` param |
| `crates/core/src/task_manager.rs` | Updated `sync_releases` call to pass `None` for `action` |
| `crates/core/tests/release_checksum_test.rs` | Added `setup_manifest_with_entry` helper + 2 mismatch detection tests |

## Self-Review Findings

- **Signature change is breaking** for `sync_releases` (new required param). Verified only one caller exists in the codebase (`task_manager.rs:1026`) and fixed it. The server route `releases.rs:34` is an HTTP handler, not a direct caller of the core function.
- **`detect_mismatches` is a pure function** — no side effects, easy to reason about. It only reads files and compares hashes.
- **Action handling correctness**: `KeepExisting` and `SkipMismatched` have identical manifest-skip behavior in `sync_releases` (both skip `update_manifest_entry` for mismatched paths). The semantic difference between them will be enforced at the API route layer (Task 3+), not here — this matches the brief's design.
- **`clean_old_releases` mismatch protection**: mismatched files are added to `mismatch_paths` and skipped during cleanup, so they survive the sync cycle (allowing the user/API to decide what to do with them later).
- **No new clippy warnings** introduced by my changes.

## Risk Signal Self-Report

| Signal | Present? | Notes |
|--------|----------|-------|
| Cross-module change | Yes | Modified `task_manager.rs` caller to match new `sync_releases` signature |
| Security | No | Checksum comparison is for integrity protection; no new attack surface |
| Concurrency | No | No new async patterns; `mismatch_paths` is local to the function |
| Data migration | No | Manifest format unchanged |
| API contract | Yes | `sync_releases` signature changed (breaking for external consumers); only one internal caller, fixed |
| Diff > 200 lines | No | 3 files changed, 140 insertions, 31 deletions |
