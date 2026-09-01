# Task 2 Report: Add handleInstantSave, remove handleAppearanceSave, instant-save appearance fields

## Status: DONE

## Commit
`32233a3ce7d62d103de1383425244040c633fd94`

## Changes Made
1. **Added `handleInstantSave` function** after `handleDataPathSaveAndRestart` — optimistically updates local state and DOM attributes, calls `api.updateSettings` with single key, rolls back on failure.
2. **Removed `theme`, `language`, `font_size`** from `handleSave`'s `api.updateSettings` call.
3. **Deleted `handleAppearanceSave` function** entirely.
4. **Changed appearance tab** — each select's `onChange` now calls `handleInstantSave` instead of `setSettings`; removed the save button row.
5. **Removed unused `lang` destructuring** from `useConfig()` (was only read in deleted `handleAppearanceSave`).

## Build Verification
`npm run build` — TypeScript compilation + Vite build passed with no errors.

## Test Summary
Build compilation verified; no runtime tests exist for this component.

## Concerns
None. The `lang` variable removal was an unavoidable consequence of deleting `handleAppearanceSave` — it was the only consumer.