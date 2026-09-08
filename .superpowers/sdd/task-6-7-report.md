# Task 6+7 Report — Frontend List Components & Storage Dashboard Enhancement

## Summary
Enhanced frontend components to display storage size information, added sorting/filtering capabilities to list views (docks, repositories, sync items), and showed source/release breakdown in the storage dashboard.

## Files Changed
- `frontend/src/utils/format.ts` — NEW FILE: extracted `formatSize` utility and `SIZE_RANGES` constant
- `frontend/src/domain.ts` — Added `DockListItem`, `RepositoryListItem` interfaces; added `storage_size` to `SyncItem`; added source/release fields + `scanned_at` to `StorageStats`; added source/release fields to `DockStorageStats`
- `frontend/src/api.ts` — Updated `listDocks`, `listRepositories`, `listSyncItems` to accept sort/filter params and return list item types; added `DockListItem`, `RepositoryListItem` to imports
- `frontend/src/context/ConfigContext.tsx` — Changed `docks` type from `Dock[]` to `DockListItem[]`, `repositories` from `GitRepository[]` to `RepositoryListItem[]`; updated imports
- `frontend/src/i18n.ts` — Added 12 new i18n keys to both `en` and `zh` sections (sourceSize, releaseSize, sourceCount, releaseCount, scannedAt, sortBySize, sortByName, sortAsc, sortDesc, sizeRange, allSizes)
- `frontend/src/components/StorageStatsView.tsx` — Replaced local `formatSize` with imported utility; added dock sorting (by size/name, asc/desc) and size range filtering via `useMemo`; added source/release breakdown stat cards and `scanned_at` display; added source/release details to dock cards
- `frontend/src/components/RepositoryView.tsx` — Added Size column to repo table; added repo sorting (by size/name, asc/desc) and size range filtering; added sync item sorting and size range filtering; added `formatSize(item.storage_size)` to sync item meta; changed `Dock` type to `DockListItem`

## Implementation Details
- Task 6.4: Updated `domain.ts` with new list item interfaces (`DockListItem`, `RepositoryListItem`), added `storage_size` to `SyncItem`, extended `StorageStats` and `DockStorageStats` with source/release fields and `scanned_at`. Updated `api.ts` function signatures with sort/filter params. Updated `ConfigContext.tsx` to use list item types.
- Task 6.1: Created `frontend/src/utils/format.ts` with `formatSize` and `SIZE_RANGES`. Updated `StorageStatsView.tsx` to import from utils, added `useMemo`-based frontend sorting/filtering on `stats.docks`.
- Task 6.2: Added Size column to repository table, clickable sort controls (by size/name, asc/desc), and size range filter buttons. Frontend sorting/filtering via `sortedFilteredRepos` useMemo.
- Task 6.3: Added `formatSize(item.storage_size)` to sync item meta div. Added sort controls and size range filter for sync items. Frontend sorting/filtering via `sortedFilteredSyncItems` useMemo.
- Task 7.1: Added 5 new stat cards to the global summary: Source Size, Release Size, Source Items, Release Items, and Scanned At.
- Task 7.2: Added source/release breakdown (size + count) to each dock card's `dock-stat-details` div.

## Verification
- `cargo build` — completed successfully with only pre-existing warnings (3 dead_code warnings in `task_manager.rs`)
- TypeScript review: All types are consistent across files. `DockListItem` includes all `Dock` fields plus `total_size`. `RepositoryListItem` includes all `GitRepository` fields plus `total_size`. LSP errors are all from missing `node_modules` (react module not found), which is expected per task constraints.

## Commit
- SHA: 9ff8356abc33f1664ed18812acefa18a9ebaab39
- Message: feat: enhance frontend with size sort/filter and source/release breakdown

## Issues Encountered
- No issues encountered. All edits applied cleanly.