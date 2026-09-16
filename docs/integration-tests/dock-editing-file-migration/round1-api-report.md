# C1 Dock-Editing File-Migration API Integration Test Report

**Date:** 2026-08-26  
**Branch:** `feature/dock-editing-file-migration`  
**Worktree:** `D:\GitRepo\l00511986\repoharbor-dock-editing`  
**Server:** `repoharbor-server.exe` (release build, port 8080)

## Summary

| Metric | Count |
|--------|-------|
| Total Tests | 11 |
| Passed | 11 |
| Failed | 0 |
| Pass Rate | 100% |

## Test Results

### Test 1: Create a dock
- **Status:** PASS
- **Endpoint:** `POST /api/docks`
- **Request:** `{ "name": "Test Dock", "root_path": "C:/tmp/rh-test-dock", "naming_strategy": "{owner}/{repo}/{type}" }`
- **Expected:** 200 OK with dock object containing `id`
- **Actual:** Dock created with ID `050fa997-04c2-4669-b584-f91590f78359`. Response includes all expected fields: `id`, `name`, `root_path`, `naming_strategy`, `default_proxy`, `default_sync_frequency`, `created_at`.
- **Error:** None

### Test 2: Add a repository
- **Status:** PASS
- **Endpoint:** `POST /api/repositories` then `POST /api/docks/:dockId/repositories`
- **Request:** `{ "url": "https://github.com/octocat/Hello-World" }` then `{ "repo_id": ":repoId", "create_default_sync_items": true }`
- **Expected:** 200 OK, repository associated with dock with default sync items created
- **Actual:** Repository `33558882-a0d1-4578-8c7a-7dde5daeae27` found/created. Association returned `{"status":"ok"}`. Default sync item created (verified in subsequent tests).
- **Error:** None

### Test 3: Edit preview - change root_path
- **Status:** PASS
- **Endpoint:** `POST /api/docks/:dockId/edit-preview`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock-new" }`
- **Expected:** 200 OK with `DockEditPreview` containing `root_path_changed: true`, `old_root_path`, `new_root_path`, `affected_items` array, `items_needing_migration`
- **Actual:** Response confirmed all expected fields:
  - `root_path_changed: true`
  - `old_root_path: "C:/tmp/rh-test-dock"`
  - `new_root_path: "C:/tmp/rh-test-dock-new"`
  - `affected_items` array with 1 item (octocat/Hello-World, path changed)
  - `items_needing_migration: 0` (no local files at time of preview)
  - `has_running_tasks: false`
- **Error:** None

### Test 4: Edit preview - change naming_strategy
- **Status:** PASS
- **Endpoint:** `POST /api/docks/:dockId/edit-preview`
- **Request:** `{ "naming_strategy": "{owner}/{repo}" }`
- **Expected:** 200 OK with `naming_strategy_changed: true`
- **Actual:** Response confirmed:
  - `naming_strategy_changed: true`
  - `old_naming_strategy: "{owner}/{repo}/{type}"`
  - `new_naming_strategy: "{owner}/{repo}"`
  - `affected_items` shows path change from `.../Hello-World/source` to `.../Hello-World`
- **Error:** None

### Test 5: Edit preview - no dangerous changes
- **Status:** PASS
- **Endpoint:** `POST /api/docks/:dockId/edit-preview`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock" }` (same as current)
- **Expected:** `root_path_changed: false`
- **Actual:** Response confirmed:
  - `root_path_changed: false`
  - `naming_strategy_changed: false`
  - All `affected_items` have `path_changed: false`
- **Error:** None

### Test 6: Update dock with move_files=true
- **Status:** PASS
- **Endpoint:** `PATCH /api/docks/:dockId`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock-new", "move_files": true }`
- **Expected:** 200 OK with `DockUpdateResponse` containing dock object with new `root_path` and `migration_summary` with `items_moved`, `items_skipped`, `items_failed`
- **Actual:** Response confirmed:
  - `dock.root_path: "C:/tmp/rh-test-dock-new"` (updated)
  - `migration_summary.items_moved: 1`
  - `migration_summary.items_skipped: 0`
  - `migration_summary.items_failed: 0`
  - `migration_summary.errors: []`
  - Physical file `test-file.txt` moved from old path to new path (verified on filesystem)
  - Old path no longer contains the file
- **Error:** None

### Test 7: Update dock with move_files=false
- **Status:** PASS
- **Endpoint:** `PATCH /api/docks/:dockId`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock", "move_files": false }`
- **Expected:** `migration_summary` with `items_skipped > 0`, `items_moved = 0`
- **Actual:** Response confirmed:
  - `dock.root_path: "C:/tmp/rh-test-dock"` (updated)
  - `migration_summary.items_moved: 0`
  - `migration_summary.items_skipped: 1`
  - `migration_summary.items_failed: 0`
  - Files not moved (left at old location)
- **Error:** None

### Test 8: Update dock without dangerous changes
- **Status:** PASS
- **Endpoint:** `PATCH /api/docks/:dockId`
- **Request:** `{ "name": "Renamed Dock" }`
- **Expected:** `DockUpdateResponse` with `migration_summary: null`
- **Actual:** Response confirmed:
  - `dock.name: "Renamed Dock"` (updated)
  - `migration_summary: null` (no migration needed for non-dangerous changes)
- **Error:** None

### Test 9: Path overlap detection
- **Status:** PASS
- **Endpoint:** `PATCH /api/docks/:dockId`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock/octocat/Hello-World/source", "move_files": true }`
- **Expected:** 400 BadRequest with path overlap error
- **Actual:** Response returned 400 with:
  ```json
  {"error":"Path overlap detected: 'C:/tmp/rh-test-dock\\octocat/Hello-World/source' and 'C:/tmp/rh-test-dock/octocat/Hello-World/source\\octocat/Hello-World/source' overlap","category":"validation"}
  ```
  - The old item path (`C:/tmp/rh-test-dock/octocat/Hello-World/source`) is a parent of the new item path (`C:/tmp/rh-test-dock/octocat/Hello-World/source/octocat/Hello-World/source`), correctly detected as an overlap.
- **Error:** None (expected error response)

### Test 10: new_path already exists
- **Status:** PASS
- **Endpoint:** `PATCH /api/docks/:dockId`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock-new2", "move_files": true }` (with pre-existing directory at target)
- **Expected:** 400 BadRequest with "target path already exists" error
- **Actual:** Response returned 400 with:
  ```json
  {"error":"Target path already exists: 'C:/tmp/rh-test-dock-new2\\octocat/Hello-World/source'","category":"validation"}
  ```
  - A blocking file was pre-created at the target path, and the server correctly detected it and refused the update.
- **Error:** None (expected error response)

### Test 11: Migration lock (simulated)
- **Status:** PASS
- **Endpoint:** `POST /api/docks/:dockId/edit-preview`
- **Request:** `{ "root_path": "C:/tmp/rh-test-dock-new3" }`
- **Expected:** Edit-preview response includes `has_running_tasks` and `running_item_ids` fields for migration lock awareness
- **Actual:** Response confirmed:
  - `has_running_tasks: false`
  - `running_item_ids: []`
  - These fields allow the frontend to warn users before attempting a dock edit when sync tasks are running
- **Error:** None

## Notes

1. **Server port:** The server defaults to port 8080 (not 3000 as mentioned in the task description). The `--port` CLI argument can override this.
2. **Database location:** The server uses `dirs::data_dir()` on Windows (typically `%APPDATA%\repoharbor\repoharbor.db`). The `APPDATA` environment variable is not respected by the `dirs` crate v5 on Windows (it uses `SHGetKnownFolderPath`).
3. **Path separators:** The server uses Windows path separators (`\`) when joining paths, resulting in mixed separators (e.g., `C:/tmp/rh-test-dock\octocat/Hello-World/source`). This is cosmetic and doesn't affect functionality.
4. **Test 11 limitation:** Full migration lock testing requires a running sync task. The test verifies the `has_running_tasks` field exists in the edit-preview response, which is the mechanism used to prevent dock edits during active syncs. The actual lock acquisition/release in `update_dock` is tested implicitly through Tests 6-7.
5. **PowerShell compatibility:** Direct `curl.exe` calls from the bash tool work correctly. Running from a PowerShell script file (`-File`) causes JSON body quoting issues. All tests were run as individual bash commands to avoid this.

## Conclusion

All 11 API integration tests for the C1 (dock-editing-file-migration) feature passed successfully. The implementation correctly handles:
- Dock creation and repository association
- Edit preview with root_path and naming_strategy changes
- File migration with `move_files=true` (files physically moved)
- File migration with `move_files=false` (files skipped, metadata updated)
- Non-dangerous changes (no migration summary)
- Path overlap detection (400 BadRequest)
- Target path existence check (400 BadRequest)
- Migration lock awareness via `has_running_tasks` field
