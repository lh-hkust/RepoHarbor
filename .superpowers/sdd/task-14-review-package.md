# Task 14 Per-Task Review Package

## Commit
`0fe2288` — feat: implement core React UI components

## Diff Stats
- 358 insertions, 9 deletions across 11 files
- 10 new files + 1 modified file (ConfigContext.tsx)

## Risk Signals
- diff > 200 lines (358)
- cross-module (ConfigContext.tsx modified)

## Focus Areas

### 1. ConfigContext.tsx — backward-compatible type widening
Changed `refreshItems` filter from `{ status?: string }` to `{ root_id?: string; folder_group?: string; status?: string }`.
- Is this truly backward compatible? (Existing callers passing `{ status?: string }` should still work)
- Does `api.listItems()` accept this wider type? (Yes — it already accepts `{ root_id?, folder_group?, status? }`)

### 2. Error handling in async handlers
Several components have async handlers that don't catch errors:
- `Sidebar.tsx`: `onSelect` callback calls `api.createRoot(path)` without try/catch
- `ItemList.tsx`: `handleSync` calls `api.preview()`, `api.execute()`, `api.cancel()` without try/catch
- `DetailPanel.tsx`: `toggleMirror` calls `api.updateItem()` without try/catch
- `AddSourcesModal.tsx`: `handleAdd` calls `api.createItems()` without try/catch
- `App.tsx`: `toggleTheme` calls `api.updateSettings()` without try/catch
- `FolderTree.tsx`: `onDrop` calls `api.moveItem()` without try/catch (fire-and-forget)

Are these acceptable for a Phase 1 MVP? The `api.ts` `req()` helper throws on non-OK responses, but these components don't catch the thrown errors.

### 3. useEffect dependencies
- `FolderPickerModal.tsx`: `useEffect(() => { loadDir(path); }, [])` — empty deps, uses `path` in `loadDir`. This is intentional (load initial dir on mount), but `loadDir` is not in deps (could cause stale closure if `loadDir` changes — though it won't since it's defined in the component body with state setters that are stable).
- `App.tsx`: `useEffect(() => { ... }, [settings?.theme])` — depends on `settings?.theme` which can be null. When settings load, this effect re-runs and sets the theme. OK.

### 4. State management
- `ItemList.tsx` has local `selectedId` for row highlighting AND `onSelectItem` callback for parent. Both are updated on click. This is correct.
- `App.tsx` passes `setSelectedItem` to `ItemList` as `onSelectItem`. `setSelectedItem` from `useState` is stable, so no unnecessary re-renders.

### 5. FolderPickerModal path handling
- Default path is `'C:\\'` (Windows-specific). On other platforms this would fail. The `api.browse()` call would return an error, setting `valid=false`.
- Path concatenation: `path.endsWith('\\') || path.endsWith('/') ? path + e.name : path + '/' + e.name` — handles both Windows and Unix separators.

### 6. FolderTree drag-and-drop
- `onDrop` calls `api.moveItem(itemId, root.id, '', true)` — fire-and-forget, no error handling, no UI feedback.
- No `onDragOver` visual feedback (the CSS has `.tree-node.drag-over` but no code adds the class).

## Full Diff
See `git diff 49cd021..0fe2288 -- frontend/`
