# Task 12 Report: Static File Embedding and SPA Fallback

## 1. Status

✅ Complete

## 2. Commit

`3950a75` — `feat: add rust-embed static file serving with SPA fallback`

## 3. Changed Files

| File | Action |
|------|--------|
| `crates/server/src/embed.rs` | Written (rust-embed static file serving with SPA fallback) |
| `crates/server/src/routes/mod.rs` | Modified (added `.fallback(crate::embed::serve_static)` before `.with_state(state)`) |
| `frontend/dist/.gitkeep` | Created |
| `frontend/dist/index.html` | Created (placeholder) |

## 4. Build Result

`cargo build` — ✅ Compiles successfully (5.78s)

## 5. Tests Result

`cargo test --workspace` — ✅ All 46 tests pass (0 failed)

- config_test: 7 passed
- db_test: 5 passed
- error_test: 13 passed
- license_test: 12 passed
- sync_test: 9 passed

## 6. Risk Signals

- **Path deviation**: The brief specified `#[folder = "frontend/dist/"]` but rust-embed resolves the folder path relative to the crate root (`crates/server/`), not the workspace root. Changed to `#[folder = "../../frontend/dist/"]` to correctly point to the workspace-level `frontend/dist/` directory.
- **Gitignore conflict**: `frontend/dist/` matches the `dist/` pattern in `.gitignore`. Used `git add -f` to force-track the placeholder files, which are required at compile time for rust-embed.
- **Pre-existing LSP error**: `crates/server/src/state.rs:23` has a `no method named get_all found for struct SqliteRepository` error — this is pre-existing and unrelated to this task.

## 7. Deviations

1. **`#[folder]` path**: Changed from `"frontend/dist/"` to `"../../frontend/dist/"` because rust-embed resolves relative to the crate's `Cargo.toml` directory (`crates/server/`), not the workspace root. Without this change, compilation fails with "folder does not exist."
2. **Force-add**: Used `git add -f` for `frontend/dist/` files because `.gitignore` line 8 (`dist/`) excludes them. The placeholder `index.html` must be tracked in version control so that rust-embed can find it at compile time on any machine.

## 8. Concerns

- The `.gitignore` `dist/` rule is a broad pattern. If a real frontend build outputs to `frontend/dist/`, those build artifacts would also need force-adding or the `.gitignore` should be refined with an exception like `!frontend/dist/`. For now, only the placeholder files are tracked.
- The pre-existing `state.rs` LSP error (`get_all` not found) should be addressed in a separate task.
