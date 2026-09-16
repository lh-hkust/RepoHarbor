# Round 1: API Integration Test Report — filesystem-path-guard

**Date:** 2026-09-05
**Branch:** `comet/filesystem-path-guard`
**Server:** `repoharbor-server.exe` (release build, port 8080)

## Summary

| Metric | Count |
|--------|-------|
| Total Tests | 28 |
| Passed | 28 |
| Failed | 0 |
| Pass Rate | 100% |

## Test Results

### Part A: Dock-Scoped Filesystem Endpoints

| # | Test Name | Endpoint | Expected | Actual | Status |
|---|-----------|----------|----------|--------|--------|
| A1 | Browse within dock | GET /api/fs/browse?path=C:/tmp/rh-itest-dock&dock_id=... | 200, array of entries | `[{"name":"subdir1","is_dir":true}]` | PASS |
| A2 | Browse outside dock | GET /api/fs/browse?path=C:/Windows&dock_id=... | 403 Forbidden | `{"error":"Path is outside dock root","category":"forbidden"}` | PASS |
| A3 | Browse subdirectory | GET /api/fs/browse?path=C:/tmp/rh-itest-dock/subdir1&dock_id=... | 200, array of entries | `[{"name":"subdir2","is_dir":true}]` | PASS |
| A4 | Validate within dock | POST /api/fs/validate | `{exists:true, is_dir:true, is_readable:true}` | `{"exists":true,"is_dir":true,"is_readable":true}` | PASS |
| A5 | Validate outside dock | POST /api/fs/validate | 403 Forbidden | `{"error":"Path is outside dock root","category":"forbidden"}` | PASS |
| A6 | Mkdir within dock | POST /api/fs/mkdir | `{status:"created"}` | `{"status":"created"}` | PASS |
| A7 | Mkdir outside dock | POST /api/fs/mkdir | 403 Forbidden | `{"error":"Path is outside dock root","category":"forbidden"}` | PASS |
| A8 | Canonical within dock | GET /api/fs/canonical?path=...&dock_id=... | `{path:"C:\\tmp\\rh-itest-dock\\subdir1"}` | `{"path":"C:\\tmp\\rh-itest-dock\\subdir1"}` | PASS |
| A9 | Canonical outside dock | GET /api/fs/canonical?path=C:/Windows&dock_id=... | 403 Forbidden | `{"error":"Path is outside dock root","category":"forbidden"}` | PASS |
| A10 | Empty path | GET /api/fs/browse?path=&dock_id=... | 400 Validation error | `{"error":"Path cannot be empty","category":"validation"}` | PASS |
| A11 | Relative path | GET /api/fs/browse?path=../etc&dock_id=... | 400 Validation error | `{"error":"Path must be absolute","category":"validation"}` | PASS |
| A12 | Non-existent dock_id | GET /api/fs/browse?path=...&dock_id=0000... | 404 Not found | `{"error":"Dock 00000000-0000-0000-0000-000000000000 not found","category":"not_found"}` | PASS |

### Part B: System Filesystem Endpoints

| # | Test Name | Endpoint | Expected | Actual | Status |
|---|-----------|----------|----------|--------|--------|
| B1 | System browse C:\ | GET /api/fs/system-browse?path=C:\ | 200, array of dir entries | Array with 33 entries (Windows, Users, Program Files, etc.) | PASS |
| B2 | System browse non-existent | GET /api/fs/system-browse?path=C:/nonexistent-path-xyz | 400 Validation error | `{"error":"Path does not exist or is not a directory","category":"validation"}` | PASS |
| B3 | System browse relative | GET /api/fs/system-browse?path=../etc | 400 Validation error | `{"error":"Path must be absolute","category":"validation"}` | PASS |
| B4 | System validate C:\Windows | POST /api/fs/system-validate | `{exists:true, is_dir:true, is_readable:true}` | `{"exists":true,"is_dir":true,"is_readable":true}` | PASS |
| B5 | System validate non-existent | POST /api/fs/system-validate | `{exists:false, is_dir:false, is_readable:false}` | `{"exists":false,"is_dir":false,"is_readable":false}` | PASS |
| B6 | System mkdir | POST /api/fs/system-mkdir | `{status:"created"}` | `{"status":"created"}` | PASS |
| B7 | System mkdir existing | POST /api/fs/system-mkdir | `{status:"exists"}` | `{"status":"exists"}` | PASS |
| B8 | System canonical C:\Windows | GET /api/fs/system-canonical?path=C:/Windows | `{path:"C:\\Windows"}` (no verbatim prefix) | `{"path":"C:\\Windows"}` | PASS |
| B9 | System canonical non-existent | GET /api/fs/system-canonical?path=C:/nonexistent-path-xyz | `{path:"C:\\nonexistent-path-xyz"}` | `{"path":"C:\\nonexistent-path-xyz"}` | PASS |

### Part C: Regression Testing

| # | Test Name | Endpoint | Expected | Actual | Status |
|---|-----------|----------|----------|--------|--------|
| C1 | List docks | GET /api/docks | 200, array | Array with 2 dock objects | PASS |
| C2 | Create dock | POST /api/docks | 200, dock object with id | `{"id":"43725f7f-...","name":"regression-test-dock",...}` | PASS |
| C3 | Get dock | GET /api/docks/:id | 200, dock object | `{"id":"6e1d91df-...","name":"itest-dock-updated",...}` | PASS |
| C4 | Update dock name | PATCH /api/docks/:id | 200, updated dock | `{"dock":{"name":"itest-dock-updated",...}}` | PASS |
| C5 | Delete dock | DELETE /api/docks/:id | 200, status ok | `{"deleted_items":0,"deleted_tasks":0,"status":"ok"}` | PASS |
| C6 | List repositories | GET /api/repositories | 200, array | `[]` | PASS |
| C7 | Get settings | GET /api/settings | 200, settings object | Object with all settings fields | PASS |
| C8 | Update settings | PUT /api/settings | 200, status ok | `{"status":"ok"}` | PASS |
| C9 | List sync items | GET /api/sync-items | 200, array | `[]` | PASS |

## Failed Tests Detail

None — all 28 tests passed.

## Issues Found

No issues found. All endpoints behave as specified:
- Dock-scoped endpoints correctly enforce path boundary (403 for paths outside dock root)
- Dock-scoped endpoints correctly validate dock existence (404 for non-existent dock_id)
- Input validation works (400 for empty/relative paths)
- System filesystem endpoints work without dock validation
- System mkdir correctly distinguishes "created" vs "exists"
- System canonical strips verbatim prefix (`\\?\`) as expected
- All existing regression endpoints continue to function correctly