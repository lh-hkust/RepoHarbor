# RepoHarbor E2E Manual Test Cases

**Date:** 2026-08-20  
**Context:** Scenarios that cannot be fully verified by automated API/UI tests due to network dependencies, git operations, or feature gaps.

---

## E2E-001: Full Git Repository Sync

**Feature:** Core sync engine (repo-type sync item)  
**Why Manual:** Requires actual git clone/pull from github.com, file system verification

### Steps
1. Open http://localhost:8080
2. Click "+ 渡口", create dock: name="E2E Test", root_path="C:\temp\e2e-test", naming_strategy="{owner}/{repo}"
3. Click "+ 仓库", add URL: `https://github.com/octocat/Hello-World`
4. Select the dock → select the repository
5. Verify sync item appears with item_type="repo", branch="main"
6. Click "Sync Now" on the sync item
7. Wait for sync to complete

### Expected Results
- Toast "Sync completed" appears
- Sync item status changes from "Not synced" to "success"
- Directory `C:\temp\e2e-test\octocat\Hello-World` exists on disk
- Directory contains cloned repo files (README, etc.)
- Task history shows a successful task entry

### Cleanup
- Delete the sync item
- Remove repo from dock
- Delete the dock
- Delete the repository
- Remove `C:\temp\e2e-test` directory

---

## E2E-002: Git Repository Sync with Mirror Mode

**Feature:** Mirror mode (delete files not in source)  
**Why Manual:** Requires two sync cycles to verify file deletion behavior

### Steps
1. Create dock with root_path="C:\temp\e2e-mirror"
2. Add repo `https://github.com/octocat/Hello-World`
3. Sync the item (first sync - clones the repo)
4. Manually create a test file `C:\temp\e2e-mirror\octocat\Hello-World\test-extra.txt`
5. Toggle mirror mode on (PATCH sync item with `mirror: true`)
6. Sync again (second sync - should delete the extra file)

### Expected Results
- After first sync: repo files exist, including the manually created test file
- After second sync with mirror: `test-extra.txt` is deleted
- `.git`, `.DS_Store`, `node_modules` are never deleted (even in mirror mode)

---

## E2E-003: GitHub Releases Sync

**Feature:** Release artifact download  
**Why Manual:** Requires actual GitHub API calls and binary file downloads

### Steps
1. Create dock with root_path="C:\temp\e2e-releases"
2. Add repo `https://github.com/octocat/Hello-World`
3. Create a release-type sync item: `POST /api/sync-items` with `item_type: "release"`
4. Click "Sync Now" on the release item (or call `POST /api/releases/sync`)

### Expected Results
- Sync completes successfully
- Release assets are downloaded to the destination directory
- Task history shows successful task

---

## E2E-004: Sync Preview with Exceptions

**Feature:** Exception detection (mass deletion, license change)  
**Why Manual:** Requires specific repo state to trigger exceptions

### Steps
1. Create dock and add a repo with multiple files
2. Sync the repo (first sync)
3. Manually add many extra files to the destination (more than 50% of original file count)
4. Enable mirror mode
5. Trigger sync preview again

### Expected Results
- Preview response includes `exceptions` array with `MassDeletion` kind
- Sync pauses (does not auto-execute)
- Toast shows "Sync paused: exceptions detected"
- Force sync with `force: true` overrides the pause

---

## E2E-005: Config Import (v3 Migration)

**Feature:** Config import with v3→v4 migration  
**Why Manual:** Requires a valid v3 config JSON file

### Steps
1. Prepare a v3 config JSON:
```json
{
  "schemaVersion": 3,
  "settings": { "defaultProxy": null, "cacheTtlDays": 7 },
  "rootDirectories": [{ "id": "root-1", "path": "C:/temp/e2e-config" }],
  "items": [{
    "sourceUrl": "https://github.com/octocat/Hello-World",
    "repoUrl": "https://github.com/octocat/Hello-World",
    "branch": "master", "sourcePath": "", "type": "repo",
    "mirror": false, "proxy": null, "excludePatterns": [],
    "releaseFilter": null,
    "destinations": [{ "rootId": "root-1", "folderGroup": "", "destinationName": "hello", "mode": "direct" }]
  }]
}
```
2. Open Settings → Import Config
3. Select the v3 JSON file
4. Verify migration succeeds

### Expected Results
- Toast "Config imported successfully" appears
- Dock is created from root-1 (migrated from root_directories)
- Repository is created from the item's repoUrl
- Sync item is created and linked to the dock and repository
- `llm.apiKey` is dropped during migration (security)

---

## E2E-006: Multi-Dock Repository Move

**Feature:** Sync item move between docks  
**Why Manual:** Requires multiple docks with real data to verify file moving

### Steps
1. Create Dock A with root_path="C:\temp\e2e-dock-a"
2. Create Dock B with root_path="C:\temp\e2e-dock-b"
3. Add repo `https://github.com/octocat/Hello-World` to Dock A
4. Sync the item (files land in Dock A's path)
5. Call move: `POST /api/sync-items/:id/move` with `target_dock_id: dockB.id, move_files: true`

### Expected Results
- Sync item's dock_id changes to Dock B
- Files are moved from Dock A path to Dock B path
- Repository association is updated

---

## E2E-007: Per-Item Proxy Configuration

**Feature:** Per-item HTTP proxy  
**Why Manual:** Requires proxy server to verify routing

### Steps
1. Start a local proxy server (e.g., on port 7890)
2. Create dock and add repo
3. Update sync item with `proxy: "http://127.0.0.1:7890"`
4. Trigger sync

### Expected Results
- Git operations route through the specified proxy
- Other sync items are unaffected (use global proxy or none)

---

## E2E-008: Glob Pattern Exclude Rules

**Feature:** Exclude patterns during sync  
**Why Manual:** Requires sync to complete and file verification

### Steps
1. Create dock and add repo with various file types
2. Update sync item with `exclude_patterns: ["*.md", "*.txt", ".git/*"]`
3. Sync the item

### Expected Results
- Files matching exclude patterns are not synced to destination
- `.git` directory is never synced regardless of patterns

---

## Feature Gap Analysis

### Features Not Yet Implemented (Phase 3+)

| Feature | Phase | Status | Notes |
|---------|-------|--------|-------|
| Scheduled sync (cron) | 3 | Not implemented | No scheduler in backend, no frequency UI |
| Run logging with filtering | 3 | Partial | SyncTask records exist but no log viewer UI |
| LLM safety checks | 4 | Not implemented | API key field exists in settings, no LLM integration |
| Desktop app (Tauri) | 5 | Not implemented | Desktop crate is a stub |
| Browser extension | 6 | Not implemented | Not started |

### UI Features Missing from New Design

| Feature | Old Component | New Status | Notes |
|---------|---------------|------------|-------|
| Drag-and-drop move | Old Sidebar | Not in new UI | Move via API only (`POST /sync-items/:id/move`) |
| Batch sync (Sync All) | Old ItemList | Not in new UI | Must sync items one by one |
| Release filter UI | Old ReleaseFilterModal | Not in new UI | Filter via API only (`PATCH /sync-items/:id`) |
| Multi-destination UI | Old DetailPanel | Not in new UI | Destinations via API only |
| Item delete button | Old DetailPanel | Not in new UI | Delete via API only (`DELETE /sync-items/:id`) |
| Item update (branch/proxy/exclude) | Old DetailPanel | Not in new UI | Update via API only (`PATCH /sync-items/:id`) |
