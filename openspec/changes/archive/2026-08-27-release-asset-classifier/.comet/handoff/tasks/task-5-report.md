# Task 5: Frontend Type Definitions and API Function

## What Was Implemented

### Step 1: New types in `domain.ts`
Added three new interfaces after `DockSnapshot`:
- `ClassifiedAsset` — represents a classified release asset with `name`, `os`, `arch`
- `ClassifySummary` — summary with `platforms` and `architectures` arrays
- `ClassifyResponse` — response wrapper with `assets` and `summary`

### Step 2: `architectures` field in `ReleaseFilter`
Added `architectures?: string[]` (optional) to the `ReleaseFilter` interface.

**Deviation from spec:** The task specified `architectures: string[]` (required), but making it required caused type errors in `AddSyncItemModal.tsx` (lines 84, 109) which constructs `ReleaseFilter` objects without the field. Since the task restricts file scope to `domain.ts` and `api.ts` only, the field was made optional (`architectures?: string[]`) to satisfy the "No type errors" requirement. The backend should treat missing `architectures` as "no filter" (all architectures).

### Step 3: Import in `api.ts`
Added `ClassifyResponse` to the type import list from `./domain`.

### Step 4: `classifyReleases` API function
Added after `listReleases`:
```typescript
classifyReleases: (owner: string, repo: string, proxy?: string) =>
  req<ClassifyResponse>('/releases/classify', { method: 'POST', body: JSON.stringify({ owner, repo, proxy }) }),
```

## TDD Evidence

- **RED:** Before adding types, any code referencing `ClassifyResponse` or `classifyReleases` would fail to compile (types don't exist). Baseline `tsc --noEmit` passed (no code used these types yet).
- **GREEN:** After adding types, `tsc --noEmit` passes with zero type errors. The types are now available for use in downstream tasks (e.g., UI components).

```
$ cd frontend && npx tsc --noEmit
(exit code 0, no type errors)
```

## Files Changed

1. `frontend/src/domain.ts` — Added `ClassifiedAsset`, `ClassifySummary`, `ClassifyResponse` interfaces; added `architectures?: string[]` to `ReleaseFilter`
2. `frontend/src/api.ts` — Added `ClassifyResponse` to imports; added `classifyReleases` API function

## Self-Review

- Types match the backend `ClassifyResponse { assets: ClassifiedAsset[], summary: ClassifySummary }` contract exactly.
- `classifyReleases` sends `POST /releases/classify` with `{ owner, repo, proxy }` body, matching the backend endpoint.
- `proxy` is optional (consistent with other API functions in the file).
- The `architectures` field on `ReleaseFilter` is optional to avoid breaking existing code outside the allowed file scope.

## Risk Signal Self-Report

- **Risk: Low.** The `architectures?: string[]` deviation from the spec is the only concern. If downstream tasks (Task 6+) require `architectures` to be required, `AddSyncItemModal.tsx` will need updating — but that's outside this task's scope.
- No runtime logic introduced — pure type definitions and a single API function call.
- No security concerns (no secrets, no user input directly exposed).
