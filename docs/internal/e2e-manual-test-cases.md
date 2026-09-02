# RepoHarbor E2E Manual Test Cases

**Date:** 2026-08-20  
**Scope:** Scenarios that could not be automated via browser testing tools  
**Prerequisite:** Server running at `http://localhost:8080` with at least 2 docks and 1 repository with sync items

---

## Functional Scope

These test cases cover features implemented in Issues 10-13 that require human interaction patterns not supported by browser automation:

| Area | Why Manual | Issues Covered |
|------|-----------|----------------|
| ESC key closing modals/drawer | Keyboard events not reliably dispatched | Issue 11 |
| Native `<select>` dropdown | Browser automation can't interact with OS-native dropdown | Issue 13 |
| HTML5 drag-and-drop | `dragstart`/`drop` events not supported by automation tool | Issue 12 |
| Toast auto-dismiss timing | Toast may dismiss before automation captures it | Issues 10, 13 |
| Move menu radio buttons | Custom radio interaction outside `<select>` | Issue 10 |
| Outside-click closing menus | `mousedown` on correct element not triggered | Issue 11 |

---

## Test Cases

### TC-E2E-01: ESC Key Closes Add Repository Modal

**Precondition:** Repository list view is open  
**Steps:**
1. Click **+ 仓库** button — modal appears
2. Press `ESC` key
**Expected:** Modal closes immediately  
**Actual:** ______

---

### TC-E2E-02: ESC Key Closes Add Sync Item Modal

**Precondition:** A repository is selected, sync items panel visible  
**Steps:**
1. Click **+ 同步项** button — modal appears
2. Press `ESC` key
**Expected:** Modal closes immediately  
**Actual:** ______

---

### TC-E2E-03: ESC Key Closes Folder Picker Modal

**Precondition:** Add Sync Item modal is open, user clicked the folder browse button  
**Steps:**
1. Open Folder Picker Modal (click browse button in Add Sync Item)
2. Press `ESC` key
**Expected:** Folder Picker Modal closes, returns to Add Sync Item modal  
**Actual:** ______

---

### TC-E2E-04: ESC Key Closes Repository Drawer

**Precondition:** A repository row is expanded (drawer open)  
**Steps:**
1. Click a repository row to open the drawer
2. Press `ESC` key
**Expected:** Drawer slides closed  
**Actual:** ______

---

### TC-E2E-05: Drawer Backdrop Click Closes Drawer

**Precondition:** Repository drawer is open  
**Steps:**
1. Click on the semi-transparent dark backdrop area (outside the drawer content)
**Expected:** Drawer closes  
**Actual:** ______

---

### TC-E2E-06: Move Menu — "Item Only" Radio Selection

**Precondition:** A sync item exists in a repository  
**Steps:**
1. Click the **⋯** (more) button on a sync item row
2. Click **移动到渡口**
3. Verify two radio options appear: "仅移动同步项" and "同时移动本地文件"
4. Select "仅移动同步项"
5. Click a target dock
**Expected:** 
- Only the sync item configuration moves to the new dock
- Local files remain in original location
- Toast shows "已移动" confirmation
- Sync item list refreshes  
**Actual:** ______

---

### TC-E2E-07: Move Menu — "With Files" Radio Selection

**Precondition:** A sync item exists with synced local files  
**Steps:**
1. Click **⋯** on a sync item row → **移动到渡口**
2. Select "同时移动本地文件"
3. Click a target dock
**Expected:**
- Sync item config moves to new dock
- Local files are relocated to the new dock's path
- Toast shows "已移动" confirmation  
**Actual:** ______

---

### TC-E2E-08: Move Menu Outside-Click Closes

**Precondition:** Move menu is open (clicked **⋯** → **移动到渡口**)  
**Steps:**
1. Click anywhere outside the move menu (e.g., on the table background)
**Expected:** Move menu closes without action  
**Actual:** ______

---

### TC-E2E-09: Theme Selection in Appearance Tab

**Precondition:** Settings page is open, **Appearance** tab selected  
**Steps:**
1. Click the Theme `<select>` dropdown
2. Select "Dark"
3. Click **Save**
**Expected:**
- UI immediately switches to dark theme
- Toast shows "设置已保存"
- Theme persists after page reload  
**Actual:** ______

---

### TC-E2E-10: Language Selection in Appearance Tab

**Precondition:** Settings page is open, **Appearance** tab selected  
**Steps:**
1. Click the Language `<select>` dropdown
2. Select "中文" (or "English")
3. Click **Save**
**Expected:**
- UI language switches immediately
- Toast shows translated "设置已保存"
- Language persists after page reload  
**Actual:** ______

---

### TC-E2E-11: Font Size Selection in Appearance Tab

**Precondition:** Settings page is open, **Appearance** tab selected  
**Steps:**
1. Click the Font Size `<select>` dropdown
2. Select "Large"
3. Click **Save**
**Expected:**
- All text in the UI becomes larger
- Font size persists after page reload
4. Select "Small" → Save
**Expected:** All text becomes smaller  
**Actual:** ______

---

### TC-E2E-12: Drag Repository to Another Dock

**Precondition:** At least 2 docks exist, a repository is listed in the repository table  
**Steps:**
1. Press and hold mouse on a repository row
2. Drag it to the dock list in the left sidebar (a drop zone should highlight)
3. Release mouse over the target dock
**Expected:**
- Drop zone highlights with blue border during drag-over
- All sync items for that repository move to the target dock (item-only, no file move)
- Repository list refreshes
- Toast or visual feedback confirms the move  
**Actual:** ______

---

### TC-E2E-13: Drag Repository — Cancel by Releasing Outside Drop Zone

**Precondition:** Same as TC-E2E-12  
**Steps:**
1. Start dragging a repository row
2. Release mouse over an area that is NOT a dock drop zone
**Expected:**
- No move occurs
- Drag styling (opacity, cursor) returns to normal  
**Actual:** ______

---

### TC-E2E-14: Settings — Four Tab Navigation

**Precondition:** Settings page is open  
**Steps:**
1. Verify four tabs are visible: **Program**, **Docks**, **Appearance**, **Advanced**
2. Click each tab and verify content:
   - **Program:** proxy, cache TTL, pause timeout, git path fields
   - **Docks:** dock list with create/edit/delete
   - **Appearance:** theme, language, font size selectors + Save button
   - **Advanced:** LLM config (API key, model, endpoint, format) + Import/Export config
**Expected:** Each tab shows correct content, switching is instant  
**Actual:** ______

---

### TC-E2E-15: Partial Status Shows Yellow Dot

**Precondition:** A repository with multiple sync items where some succeeded and some failed  
**Steps:**
1. Look at the repository row in the table
2. Check the status dot color for "Partial" status
**Expected:** Yellow dot (not red) with "部分同步" label  
**Actual:** ______

---

### TC-E2E-16: Toast on Settings Save (Program Tab)

**Precondition:** Settings page, **Program** tab  
**Steps:**
1. Change any field (e.g., cache TTL from 7 to 14)
2. Click **Save**
**Expected:** Toast notification appears with "设置已保存" and disappears after ~3 seconds  
**Actual:** ______

---

### TC-E2E-17: Config Export/Import Round-Trip

**Precondition:** At least 1 dock, 1 repo, 1 sync item configured  
**Steps:**
1. Go to Settings → **Advanced** tab
2. Click **Export Config** — JSON downloads
3. Copy the JSON text
4. Click **Import Config**, paste the JSON
5. Click **Import**
**Expected:**
- Import succeeds without validation errors
- All docks, repos, and sync items are preserved
- `llm_api_key` is NOT in the exported JSON  
**Actual:** ______

---

### TC-E2E-18: Move Nonexistent Item Returns 404

**Precondition:** Browser dev tools open (Network tab)  
**Steps:**
1. Open browser console
2. Run: `fetch('/api/sync-items/nonexistent-id/move', { method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({ target_dock_id: 'any', move_files: false }) }).then(r => r.json()).then(console.log)`
**Expected:** Response is `{ "error": "Item nonexistent-id not found", "category": "not_found" }` with HTTP 404  
**Actual:** ______

---

## Summary

| ID | Feature Area | Issue | Priority |
|----|-------------|-------|----------|
| TC-E2E-01 | ESC closes Add Repo modal | 11 | High |
| TC-E2E-02 | ESC closes Add Sync Item modal | 11 | High |
| TC-E2E-03 | ESC closes Folder Picker modal | 11 | High |
| TC-E2E-04 | ESC closes drawer | 11 | High |
| TC-E2E-05 | Backdrop click closes drawer | 11 | High |
| TC-E2E-06 | Move — item only | 10 | High |
| TC-E2E-07 | Move — with files | 10 | High |
| TC-E2E-08 | Move menu outside-click | 11 | Medium |
| TC-E2E-09 | Theme selection | 13 | High |
| TC-E2E-10 | Language selection | 13 | High |
| TC-E2E-11 | Font size selection | 13 | High |
| TC-E2E-12 | Drag repo to dock | 12 | High |
| TC-E2E-13 | Drag cancel | 12 | Medium |
| TC-E2E-14 | Settings four-tab nav | 13 | High |
| TC-E2E-15 | Partial status yellow dot | Bug #3 | Medium |
| TC-E2E-16 | Toast on Program save | 13 | Low |
| TC-E2E-17 | Config export/import round-trip | Bug #2 | High |
| TC-E2E-18 | Move nonexistent returns 404 | Bug #1 | Medium |
