# Task 8 Brief: 编译验证与测试

## Context
- **Change:** runtime-settings
- **Branch:** feature/20260831/runtime-settings
- **Base commit:** e062b63
- **Plan:** docs/superpowers/plans/2026-08-31-runtime-settings.md (Task 8, lines 1304-1356)

## Task Type
Verification only — no file changes.

## Automated Steps (Steps 1-3)

### Step 1: Run cargo build --release
Run: `cargo build --release -p repoharbor-server`
Expected: PASS — compiles without errors

### Step 2: Run cargo test
Run: `cargo test`
Expected: PASS — all tests pass (including new tests for port resolution, autostart, location file, migration)

### Step 3: Run frontend build
Run: `cd frontend && npm run build`
Expected: PASS — builds without errors

## Manual Steps (Steps 4-6) — Deferred to Verify Phase

These steps require a running server and manual UI interaction. They will be deferred to the verify phase.

- Step 4: Manual test — port modification
- Step 5: Manual test — autostart toggle
- Step 6: Manual test — data path migration

## Risk Signal Self-Report
- **No risk signals** — this is a verification-only task

## Constraints
- Do NOT modify any files
- Run all three automated verification commands
- Report results
