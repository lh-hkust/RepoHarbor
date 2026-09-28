# Design: FolderPickerModal Fix — Remove Native Picker

## Date
2026-09-28

## Problem
FolderPickerModal has two issues reported after Sprint 1 verification:
1. **C盘锁死**: User selects a folder on a non-C drive via the browser's native folder picker, but the software reports "invalid path" and falls back to showing a default C:\ path in the custom modal.
2. **浏览器权限弹窗**: The native folder picker triggers a browser permission popup ("是否允许此网站访问"), creating a disjointed UX with the custom modal underneath.

## Root Cause
- `tryNativePicker()` function (lines 132-161) calls `window.showDirectoryPicker()` (Chromium File System Access API)
- `showDirectoryPicker()` only returns `{ name: string }` — the folder name, NOT the full path (browser security restriction)
- Code then prepends `getDefaultBrowsePath()` (hardcoded `C:\` on Windows) to the folder name, constructing a wrong path for any non-C drive selection
- The browser permission popup appears because `showDirectoryPicker()` requests file system write access, which is unnecessary for path selection

## Design Decision
**Remove native picker entirely. Use pure custom modal.**

### Rationale
- The custom modal already provides full functionality: drive selection dropdown (from `GET /api/fs/drives`), breadcrumb navigation, directory list click-to-enter, parent directory button, manual path input TextField, and folder creation
- The native picker adds complexity without benefit — it cannot return full paths
- The browser permission popup creates a confusing dual-UI experience
- The custom modal with drives API provides a better, more integrated UX

## Changes

### Remove
1. `tryNativePicker()` function (lines 132-161) — entire function deleted
2. `nativePickerAttempted` ref (line 65) — no longer needed
3. `showManualInput` state (line 64) — placeholder hint not useful; drives error already shows a message box
4. `setShowManualInput(true)` in `loadDrives()` catch block (line 127)
5. `showManualInput` ternary in TextField placeholder (line 319)

### Simplify
- `useEffect` (lines 163-170): Remove `tryNativePicker().then(...)` chain, directly call `loadDrives()` then `loadDir(path)`

### Keep (no changes)
- Drive selection dropdown (lines 266-288) — uses `GET /api/fs/drives`
- Breadcrumb navigation (lines 299-312)
- Directory list click-to-enter (lines 339-348)
- Parent directory button (lines 291-298)
- Manual path input TextField (lines 314-320)
- Create folder functionality (lines 331-337)
- `loadDrives()` function (lines 118-130)
- `getDefaultBrowsePath()` function — still used for initial path state
- All path manipulation utilities (`normalizePath`, `canonicalizePath`, `getPathSegments`, `getParentPath`)

## Impact on Comet Change Specs

### Sprint 2 brief.md
- **A12**: Update from "优先使用 showDirectoryPicker" to "移除原生 picker，纯用自建 modal"
- **D5**: Update from "showDirectoryPicker() 优先 + 降级 modal" to "移除 showDirectoryPicker()，纯用自建 modal + drives API"
- **S2 source coverage**: Update description
- **S6 source coverage**: Update description
- **Verification expectations**: Update FolderPickerModal line

### Sprint 2 folder-picker-modal spec.md
- **§1**: Rewrite from "原生目录选择器优先" (3 scenarios about showDirectoryPicker) to "纯自建 modal 模式" (1 scenario about modal-only approach)
- **§3**: Adjust title from "降级 modal 改进" to "modal 改进" (no longer a "fallback" — it's the only mode)

### Sprint 1 brief.md
- Add post-verification fix note documenting that FolderPickerModal native picker was removed after Sprint 1 verification, outside the formal Sprint 1 or Sprint 2 change scope

## Verification
- Frontend build passes: `cd frontend && npm run build`
- FolderPickerModal opens directly in custom modal mode (no browser permission popup)
- User can select folders on any drive via the drive dropdown
- No `showDirectoryPicker` calls remain in the codebase
