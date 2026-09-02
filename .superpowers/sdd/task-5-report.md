# Task 5 Report: Frontend API + domain types

## Task Status: DONE

## Commit
- **Hash**: `1057f59`
- **Message**: `feat: add LogCleanupFilter type and modify cleanupLogs API`

## What was implemented

1. **`frontend/src/domain.ts`** — Added `LogCleanupFilter` interface and `log_auto_cleanup_interval` field to `Settings`:
   - `LogCleanupFilter` with optional fields: `dock_id`, `start_date`, `end_date`, `status` (string[]), `source`, `dry_run`
   - `log_auto_cleanup_interval: number` added to `Settings` interface

2. **`frontend/src/api.ts`** — Modified `cleanupLogs` function:
   - Added `LogCleanupFilter` to the `import type { ... }` statement
   - Changed signature from `cleanupLogs: ()` to `cleanupLogs: (filter?: LogCleanupFilter)`
   - Return type changed from `{ deleted: number }` to `{ deleted?: number; would_delete?: number }` to support dry_run
   - Body sent as `JSON.stringify(filter)` when filter provided, `undefined` otherwise (backward compatible)

## TDD Evidence

### RED
Created `frontend/src/__task5_typecheck.ts` with type assertions for all new types and the modified API.
Ran `npx tsc --noEmit` — got 5 expected errors:
1. `TS2305: Module '"./domain"' has no exported member 'LogCleanupFilter'`
2. `TS2554: Expected 0 arguments, but got 1` (cleanupLogs with filter)
3. `TS2554: Expected 0 arguments, but got 1` (cleanupLogs with partial filter)
4. `TS2554: Expected 0 arguments, but got 1` (cleanupLogs with empty object)
5. `TS2353: 'log_auto_cleanup_interval' does not exist in type 'Settings'`

### GREEN
Implemented the changes. Ran `npx tsc --noEmit` — zero errors.
Ran `npm run build` (tsc + vite build) — succeeded, built in 797ms.
Cleaned up the temporary test file.

## Files Changed
- `frontend/src/domain.ts` (+10 lines: LogCleanupFilter interface + log_auto_cleanup_interval field)
- `frontend/src/api.ts` (+6/-2 lines: import addition + cleanupLogs modification)

## Self-Review
- `LogCleanupFilter` fields match the backend `TaskCleanupFilter` struct from Task 1/4
- `cleanupLogs` remains backward compatible — calling without args sends no body (POST with undefined body)
- Return type uses optional fields (`deleted?`, `would_delete?`) to handle both normal and dry_run responses
- `status` is `string[]` as required by global constraints
- Import uses `import type` consistent with existing pattern

## Risk Signals

| Risk Signal | Detected | Details |
|---|---|---|
| Public API contract change | YES | `cleanupLogs` signature changed (optional param added, return type widened) — backward compatible |
| Security-sensitive | NO | No SQL, no auth, no crypto in frontend changes |
| Concurrency | NO | Frontend only |
| Diff > 200 lines | NO | 16 insertions, 2 deletions |

## Concerns
None. The changes are purely additive to the type system and backward compatible at the API call level.
