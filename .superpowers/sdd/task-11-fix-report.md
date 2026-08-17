# Task 11 Review Fix Report

1. **Status**: FIXED
2. **Commit**: a1b25d0cbf61568b20b5ea6a78699765dddae309
3. **Issues fixed**:
   - **Fix 1 — `create_items` orphaned items on partial failure** (`items.rs`): Added compensating cleanup. If `dest_db.create()` fails after `item_db.create()` succeeds, the item is deleted via `item_db.delete(&item.id)` before returning the error.
   - **Fix 2 — `execute` didn't set status "failed" on `apply_sync` error** (`sync.rs`): Replaced the `?` operator with a `match` on `apply_sync`. On error, `item_db.update_status("failed", None)` is called before propagating the error.
   - **Fix 3 — `preview` leaked cache entries on partial failure** (`sync.rs`): Extracted the loop body into `process_preview_item`. The `preview` function tracks inserted `preview_id`s in a `Vec` and removes them from the cache if any subsequent item fails.
   - **Fix 4 — `update_destination` bypassed direct uniqueness check** (`destinations.rs`): Added a `count_direct` check when `patch.mode` is `Some("direct")`, returning `Conflict` if an item already has a direct destination.
4. **Build**: SUCCESS — `cargo build` finished with no errors.
5. **Tests**: SUCCESS — `cargo test --workspace` — 46 tests passed, 0 failed.
