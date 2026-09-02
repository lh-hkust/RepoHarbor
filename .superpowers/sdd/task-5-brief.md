# Task 5: Frontend API + domain types

## Task Description

Add `LogCleanupFilter` TypeScript interface to `domain.ts`, add `log_auto_cleanup_interval` to the `Settings` interface, and modify `cleanupLogs()` in `api.ts` to accept an optional filter parameter.

## Files

- Modify: `frontend/src/domain.ts` (add `LogCleanupFilter` interface, add `log_auto_cleanup_interval` to `Settings`)
- Modify: `frontend/src/api.ts` (modify `cleanupLogs` to accept filter)

## Interfaces

- Produces: `LogCleanupFilter` type, modified `cleanupLogs` function

## Step 1: Add LogCleanupFilter interface to domain.ts

In `frontend/src/domain.ts`, add:

```typescript
export interface LogCleanupFilter {
  dock_id?: string;
  start_date?: string;
  end_date?: string;
  status?: string[];
  source?: string;
  dry_run?: boolean;
}
```

Add `log_auto_cleanup_interval: number;` to the `Settings` interface.

## Step 2: Modify cleanupLogs in api.ts

In `frontend/src/api.ts`, replace the existing `cleanupLogs` line:

```typescript
cleanupLogs: (filter?: LogCleanupFilter) =>
  req<{ deleted?: number; would_delete?: number }>('/logs/cleanup', {
    method: 'POST',
    body: filter ? JSON.stringify(filter) : undefined,
  }),
```

Add the import: `import type { LogCleanupFilter } from './domain';` (or adjust existing import).

## Step 3: Build frontend to verify

Run: `cd frontend && npm run build`
Expected: PASS (or type check passes)

## Step 4: Commit

```bash
git add frontend/src/domain.ts frontend/src/api.ts
git commit -m "feat: add LogCleanupFilter type and modify cleanupLogs API"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`
