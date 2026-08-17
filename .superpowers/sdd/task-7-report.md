# Task 7 Report: Git CLI Wrapper

## Status
DONE

## Summary
Created `crates/core/src/git.rs` with the `GitCommand` struct providing:
- `clone_shallow()` — shallow + sparse clone with optional proxy, returns HEAD commit hash
- `sparse_checkout_set()` — sets sparse-checkout path with `--no-cone`
- `rev_parse_head()` — returns current HEAD commit hash

All commands set `GIT_TERMINAL_PROMPT=0` to prevent interactive credential prompts. Errors are classified via `SyncError::from_git_stderr()`.

## Verification
- `cargo build` — succeeded, no errors
- `cargo test -p repomirror-core` — 37/37 tests pass (7 config + 5 db + 13 error + 12 license)

## Commit
`0299701` — feat: add git CLI wrapper with shallow clone and sparse checkout

## Risk Signals
- **Public API contract change:** New public struct `GitCommand` with public methods `new()`, `clone_shallow()`, `sparse_checkout_set()`, `rev_parse_head()`. This is expected — it's the task's deliverable.
- No other risk signals hit.

## Concerns
none
