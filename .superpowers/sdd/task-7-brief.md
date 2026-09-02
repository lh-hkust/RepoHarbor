# Task 7: Build + test verification

## Task Description

Run full build and test verification to ensure all changes from Tasks 1-6 compile and pass tests.

## Files

- No file changes — verification only

## Step 1: Run cargo build

Run: `cargo build`
Expected: PASS (no new warnings beyond pre-existing)

## Step 2: Run cargo test

Run: `cargo test`
Expected: All tests PASS (existing + new)

## Step 3: Run frontend build

Run: `cd frontend && npm run build`
Expected: PASS

## Step 4: Commit any remaining changes

```bash
git add -A
git commit -m "test: verify build and test pass for task-log-management"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`
