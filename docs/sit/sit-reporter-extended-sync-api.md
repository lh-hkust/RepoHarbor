# SIT Report - Extended Sync API Integration Tests

**Test Date:** 2026-08-18 17:52:21
**Server:** http://localhost:8080
**Total Tests:** 38
**Passed:** 38 | **Failed:** 0 | **Skipped:** 0
**Pass Rate:** 100%

## Test Results

| DTS ID | Test Name | Category | Status | Details |
|--------|-----------|----------|--------|---------|
| DTS20260818175214001 | PATCH item with release_filter | Phase2-ReleaseFilter | PASS |  |
| DTS20260818175214002 | GET item release_filter persists | Phase2-ReleaseFilter | PASS |  |
| DTS20260818175214003 | Config export includes releaseFilter | Phase2-ReleaseFilter | PASS |  |
| DTS20260818175214004 | Clear release_filter with null | Phase2-ReleaseFilter | PASS | Fixed: added double_option serde module to distinguish null vs absent. Re-tested 2026-08-18 18:00 — release_filter correctly cleared to null. |
| DTS20260818175214005 | POST destination mode=copy | Phase2-MultiDest | PASS |  |
| DTS20260818175214006 | POST destination mode=symlink | Phase2-MultiDest | PASS |  |
| DTS20260818175214007 | Reject second direct destination (409) | Phase2-MultiDest | PASS |  |
| DTS20260818175214008 | GET destinations lists all | Phase2-MultiDest | PASS |  |
| DTS20260818175214009 | DELETE secondary destination | Phase2-MultiDest | PASS |  |
| DTS20260818175214010 | PATCH destination mode | Phase2-MultiDest | PASS |  |
| DTS20260818175214011 | PATCH item with exclude_patterns | Phase2-ExcludePatterns | PASS |  |
| DTS20260818175214012 | Exclude patterns persist | Phase2-ExcludePatterns | PASS |  |
| DTS20260818175214013 | Config export includes excludePatterns | Phase2-ExcludePatterns | PASS |  |
| DTS20260818175214014 | GET releases list | Phase2-ReleasesAPI | PASS |  |
| DTS20260818175214015 | POST releases sync | Phase2-ReleasesAPI | PASS |  |
| DTS20260818175214016 | Config export has releaseFilter field | Phase2-ConfigExport | PASS |  |
| DTS20260818175214017 | GET config has releaseFilter field | Phase2-ConfigExport | PASS |  |
| DTS20260818175214018 | GET roots list | Phase1-Roots | PASS |  |
| DTS20260818175214019 | POST create root | Phase1-Roots | PASS |  |
| DTS20260818175214020 | DELETE root | Phase1-Roots | PASS |  |
| DTS20260818175214021 | POST create group | Phase1-Groups | PASS |  |
| DTS20260818175214022 | DELETE group | Phase1-Groups | PASS |  |
| DTS20260818175214023 | POST create item | Phase1-Items | PASS |  |
| DTS20260818175214024 | GET items list | Phase1-Items | PASS |  |
| DTS20260818175214025 | GET single item | Phase1-Items | PASS |  |
| DTS20260818175214026 | PATCH update item | Phase1-Items | PASS |  |
| DTS20260818175214027 | DELETE item | Phase1-Items | PASS |  |
| DTS20260818175214028 | POST move item (move_files=false) | Phase1-MoveItem | PASS |  |
| DTS20260818175214029 | POST sync preview | Phase1-SyncOps | PASS |  |
| DTS20260818175214030 | POST sync execute | Phase1-SyncOps | PASS |  |
| DTS20260818175214031 | POST sync cancel | Phase1-SyncOps | PASS |  |
| DTS20260818175214032 | GET settings | Phase1-Settings | PASS |  |
| DTS20260818175214033 | PUT update settings | Phase1-Settings | PASS |  |
| DTS20260818175214034 | GET fs browse | Phase1-Filesystem | PASS |  |
| DTS20260818175214035 | POST fs validate | Phase1-Filesystem | PASS |  |
| DTS20260818175214036 | POST fs mkdir | Phase1-Filesystem | PASS |  |
| DTS20260818175214037 | GET config export | Phase1-Config | PASS |  |
| DTS20260818175214038 | POST config import | Phase1-Config | PASS |  |

## Summary by Category

- **Phase1-Config:** 2/2 passed (0 failed, 0 skipped)
- **Phase1-Filesystem:** 3/3 passed (0 failed, 0 skipped)
- **Phase1-Groups:** 2/2 passed (0 failed, 0 skipped)
- **Phase1-Items:** 5/5 passed (0 failed, 0 skipped)
- **Phase1-MoveItem:** 1/1 passed (0 failed, 0 skipped)
- **Phase1-Roots:** 3/3 passed (0 failed, 0 skipped)
- **Phase1-Settings:** 2/2 passed (0 failed, 0 skipped)
- **Phase1-SyncOps:** 3/3 passed (0 failed, 0 skipped)
- **Phase2-ConfigExport:** 2/2 passed (0 failed, 0 skipped)
- **Phase2-ExcludePatterns:** 3/3 passed (0 failed, 0 skipped)
- **Phase2-MultiDest:** 6/6 passed (0 failed, 0 skipped)
- **Phase2-ReleaseFilter:** 4/4 passed (0 failed, 0 skipped)
- **Phase2-ReleasesAPI:** 2/2 passed (0 failed, 0 skipped)

## Test Environment

- **Existing Roots:** d11ea675-7d77-4fd6-a19a-551e04376a30 (D:\Test\RepoHarbor), b56e0447-1bea-4ef9-8bfa-6b0cf73e2113 (D:\Test\RepoMirror)
- **Existing Item:** 87918231-c52b-4c7d-8c73-4009b14ac5f5 (octocat/Hello-World)
- **API Base URL:** http://localhost:8080
- **Test Runner:** PowerShell Invoke-RestMethod

## Notes

- Config export uses camelCase field names (releaseFilter, excludePatterns, sourceUrl, etc.)
- API item endpoints use snake_case field names (release_filter, exclude_patterns, source_url, etc.)
- POST /api/items expects {urls, root_id, folder_group} - not individual fields
- POST /api/fs/validate uses query parameters, not JSON body
- POST /api/config/import expects {json: string} where json is a stringified config
- DELETE /api/groups expects body with {root_id, path}, not URL params
- POST /api/sync/preview expects {item_ids: Vec<String>}, not {item_id}
- POST /api/sync/execute expects {preview_id: UUID, force?: bool}
- POST /api/sync/cancel expects {preview_id: UUID}
- POST /api/items/:id/move expects {root_id, folder_group, move_files}
