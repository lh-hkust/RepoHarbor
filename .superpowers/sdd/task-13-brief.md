# Task 13: React Frontend — Domain Types, API Client, Config Context

## Context

You are working in a Cargo workspace at `D:\GitRepo\l00511986\RepoMirror\.worktrees\feature-20260817-core-sync-engine`.

The backend (core + server crates) is complete with all API routes. The frontend is a Vite + React 18 + TypeScript project in `frontend/`. This task creates the TypeScript domain types, API client, and config context.

## Files

- **Create**: `frontend/src/domain.ts`
- **Create**: `frontend/src/api.ts`
- **Create**: `frontend/src/context/ConfigContext.tsx`

## Implementation

Read the plan file at `docs/superpowers/plans/2026-08-17-core-sync-engine.md` lines 2644-2828 for the complete code.

### Step 1: Write `frontend/src/domain.ts`

TypeScript interfaces mirroring Rust types: RootDirectory, FolderGroup, Destination, SyncItem, Settings, ChangeKind, PreviewChange, SyncException, PreviewResponse, SyncResult, ExecuteResponse, DirEntry, ValidateResponse.

### Step 2: Write `frontend/src/api.ts`

Fetch client with all REST endpoint methods. Uses a `req<T>` helper function and exports an `api` object with methods for config, roots, groups, items, destinations, sync, settings, and filesystem endpoints.

### Step 3: Write `frontend/src/context/ConfigContext.tsx`

React context with `ConfigProvider` and `useConfig()` hook. Manages roots, groups, items, and settings state.

### Step 4: Verify TypeScript compiles

Run: `cd frontend && npx tsc --noEmit`
Expected: No errors

### Step 5: Commit

```bash
git add frontend/src/domain.ts frontend/src/api.ts frontend/src/context/
git commit -m "feat: add frontend domain types, API client, and config context"
```

## Key Notes

1. The frontend project already exists with Vite + React 18 + TypeScript configured
2. Create the `frontend/src/context/` directory if it doesn't exist
3. Do NOT add any comments to the code
4. After committing, run `cargo test --workspace` to verify backend tests still pass

## Risk Signal Self-Report

After completing the task, report which risk signals apply.
