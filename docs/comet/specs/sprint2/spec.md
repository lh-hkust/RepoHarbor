# Sprint 2 Implementation Spec

## Coordination Note

Changes 5 and 6 both modify `SetupWizard.tsx` and `i18n.ts`. They MUST be handled by the same subagent (or sequentially). Recommended subagent assignment:
- **Subagent A**: SetupWizard.tsx + DashboardView.tsx + i18n.ts (Changes 5 + 6 frontend parts)
- **Subagent B**: Backend Rust files (Change 7) + installer files (Change 6 backend parts)
- **Subagent C**: ConnectionBanner.tsx (Change 8)
- **Subagent D**: api.ts + AddSyncItemModal.tsx + domain.ts + i18n.ts destination keys (Change 9)

**i18n.ts serialization**: Subagent A adds ALL i18n keys (wizard, error, AND destination keys from §9). Subagent D does NOT touch `i18n.ts` — it only creates the `api.ts` methods, `AddSyncItemModal.tsx` UI, and `domain.ts` type. This avoids merge conflicts since `i18n.ts` is a single large object literal where any insertion shifts all subsequent lines. Subagent A must complete and commit `i18n.ts` before Subagent D begins implementation (Subagent D can start on `api.ts` and `domain.ts` in parallel, but must wait for A's commit before referencing new i18n keys in `AddSyncItemModal.tsx`).

---

## §5 — Fix onboarding wizard safety (Change 5)

### Findings: ONB-016, FOOL-019, ONB-011, ONB-007, ONB-012

### Files
- `frontend/src/components/SetupWizard.tsx`
- `frontend/src/components/DashboardView.tsx`
- `frontend/src/i18n.ts`

### Implementation

#### 5.1 Wizard close confirmation (A1)
- In `SetupWizard.tsx`, modify `handleClose` to show a confirmation dialog when `step < 3` (not on final step)
- Add state: `const [showCloseConfirm, setShowCloseConfirm] = useState(false)`
- `handleClose`: if `step < 3`, set `showCloseConfirm = true` instead of directly completing
- Add a `<Dialog>` for confirmation with `wizardCloseConfirm` title and `wizardCloseConfirmDesc` body
- Use existing i18n keys `cancel` and `close` for buttons (already at i18n.ts:54 and :204)
- Confirmation dialog allows backdrop click to cancel (equivalent to clicking "Cancel")
- Only call `api.updateSettings({ wizard_completed: 'true' })` and `onComplete()` after user confirms
- On step 3 (final), close directly without confirmation
- Also handle Escape key: MUI Dialog's `onClose` fires with `reason === 'escapeKeyDown'`. In the existing `onClose` handler at line 215, intercept: if `step < 3` AND (`reason === 'escapeKeyDown'` or Close button clicked), show confirmation. On step 3, close directly. The confirmation dialog itself uses standard `onClose` — pressing Escape on it only closes the confirmation (returns to wizard), no recursive trigger.

#### 5.2 Skip banner navigation fix (A2)
- In `DashboardView.tsx` line 288-293, change the banner text to match the `/docks` navigation
- Current i18n key `wizardSkippedBanner`:
  - EN (line 390): `'You skipped some setup steps. Configure them in Settings.'`
  - ZH (line 1770): `'您跳过了部分设置步骤。可在设置中完成配置。'`
- New text:
  - EN: `'You skipped some setup steps. Create a dock to get started.'`
  - ZH: `'您跳过了部分设置步骤。请先创建一个 dock。'`
- Keep the button navigating to `/docks` (already correct)

#### 5.3 Checklist items clickable (A3)
- In `DashboardView.tsx` lines 318-333, replace `ListItem` with `<ListItem disablePadding>` wrapping `<ListItemButton>` for incomplete items (matching the recent tasks pattern at line 481)
- Preserve the existing `aria-label` attribute on the ListItem
- Add `onClick` handlers that navigate to:
  - "Create a dock" -> `navigate('/docks')`
  - "Add a repository" -> `navigate('/repositories')`
  - "Create a sync item" -> `navigate('/sync-items')`
  - "Run your first sync" -> `navigate('/tasks')`
- Completed items remain as `ListItem` (non-clickable, with checkmark and `aria-label`)
- `ListItemButton` already has pointer cursor — do not add `cursor: pointer` styling

#### 5.4 Empty state conditional on workflow stage (A4)
- In `DashboardView.tsx`, change `isEmpty` logic to a staged approach:
  - **Stage 0** (`docks.length === 0`): Show full-screen empty state with "Create Dock" CTA -> `/docks`. Hide the Getting Started checklist card (redundant with empty state).
  - **Stage 1** (`repositories.length === 0`): Show normal dashboard with a prominent inline Alert/CTA card guiding "Add Repository" -> `/repositories`. Keep Getting Started checklist visible.
  - **Stage 2** (`allSyncItems.length === 0`): Show normal dashboard with inline Alert "Create Sync Item" -> `/sync-items`. Keep checklist.
  - **Stage 3** (`data.status_counts.total === 0`): Show normal dashboard with inline Alert "Run Your First Sync" -> `/tasks`. Keep checklist.
  - **Stage 4** (all done): Show normal dashboard, hide empty state and checklist.
- Implementation: Replace the current `isEmpty ? <EmptyState> : <Dashboard>` with a function that determines the onboarding stage and renders accordingly.
- Only stage 0 gets the full-screen `EmptyState` component. Stages 1-3 get an inline `Alert` with `action` button.
- The existing checklist visibility condition at `DashboardView.tsx:306` (`!(docks.length > 0 && repositories.length > 0 && allSyncItems.length > 0 && data.status_counts.total > 0)`) should be replaced by the stage logic: show checklist only in stages 1-3, hide in stage 0 (redundant with EmptyState) and stage 4 (all complete).

#### 5.5 Remove 3-second delay (A5)
- In `SetupWizard.tsx` line 166-168, remove the `setTimeout(() => { onComplete(); }, 3000)`
- Call `onComplete()` immediately after the success toast is dispatched
- Keep `setCreating(true)` during the API call to prevent double-submission, reset in `finally`
- The toast is rendered at App level (App.tsx:288), so it remains visible after the wizard Dialog unmounts

### i18n keys needed
- `wizardCloseConfirm`: "Close wizard?" / "关闭向导？"
- `wizardCloseConfirmDesc`: "You haven't completed the setup. Are you sure you want to close?" / "您尚未完成设置。确定要关闭吗？"
- Reuse existing `cancel` (line 54) and `close` (line 204) for button labels
- Update `wizardSkippedBanner` text (see §5.2)

### Tests
- `SetupWizard.test.tsx`: Test close confirmation dialog appears on step 0-2, doesn't appear on step 3; test Escape key shows confirmation; test no 3-second delay
- `DashboardView.test.tsx`: Test staged empty state — stage 0 shows full empty state, stages 1-3 show inline alert, stage 4 shows normal dashboard; test checklist items are clickable and navigate

---

## §6 — Fix installer/uninstaller (Change 6)

### Findings: ONB-001, ONB-002, ONB-003, ONB-004, ONB-009, ONB-018, ONB-019
### Not issues: ONB-015 (tray icon exists), ONB-004 (server auto-opens browser on first run)

### Files
- `frontend/src/components/SetupWizard.tsx`
- `scripts/installer/repoharbor.iss`
- `scripts/installer/start.bat`
- `scripts/installer/README.txt`
- `crates/server/src/routes/settings.rs`
- `crates/server/src/routes/mod.rs`
- `frontend/src/i18n.ts`

### Implementation

#### 6.1 Change RepoMirror to RepoHarbor (A6)
- In `SetupWizard.tsx` line 18: `C:\\RepoMirror` -> `C:\\RepoHarbor`
- In `SetupWizard.tsx` line 23: `C:\\RepoMirror\\default` -> `C:\\RepoHarbor\\default`
- Also update the non-Windows paths: `~/RepoMirror` -> `~/RepoHarbor`

#### 6.2 Update README.txt (A7)
- Line 3: "GitHub Repository Mirror Tool" -> "Git Repository Mirror & Sync Tool"
- Line 14: "Click 'Add Root'" -> "Click 'Add Dock'"
- Line 15: "Click 'Add Sources'" -> "Click 'Add Repository'"
- Review entire file for any other outdated references

#### 6.3 Uninstaller kills service (A8)
- In `repoharbor.iss`, modify `InitializeUninstall` to kill `repoharbor-server.exe` before uninstall:
  ```pascal
  function InitializeUninstall(): Boolean;
  var
    ResultCode: Integer;
  begin
    // Kill running server before uninstall — ignore errors (process may not exist or may be running under different privileges)
    Exec(ExpandConstant('{cmd}'), '/c taskkill /F /IM repoharbor-server.exe',
         '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
    Result := True;
  end;
  ```
- Use `Exec` (not `ShellExecute`) — `Exec` is the standard Inno Setup function used elsewhere in this file (lines 160, 203)
- Use `ewWaitUntilTerminated` to ensure process is fully killed before file deletion
- The existing `CurUninstallStepChanged` (lines 234-243) already handles data cleanup with a user prompt — no changes needed there

#### 6.4 Version fallback (A9)
- In `repoharbor.iss` line 11: Change `#define Version "0.6.2"` to `#define Version "0.7.0"`
- Also update the comment on line 5: `iscc /DVersion="0.6.2"` -> `iscc /DVersion="0.7.0"`
- This hardcoded fallback matches the current `Cargo.toml` version. The build system should pass `/DVersion` to override, but the fallback is now correct.

#### 6.5 Git installation check (A10)
- **Backend**: Add endpoint `GET /api/settings/git-check` in `crates/server/src/routes/settings.rs`:
  ```rust
  #[derive(Serialize)]
  pub struct GitCheckResponse {
      pub available: bool,
      pub version: Option<String>,
  }

  pub async fn git_check(...) -> Json<GitCheckResponse> {
      let git_bin = state.settings.read().unwrap_or_else(|e| e.into_inner())
          .git_path.clone().unwrap_or_else(|| "git".to_string());
      match tokio::process::Command::new(&git_bin).arg("--version").output().await {
          Ok(output) if output.status.success() => {
              let version = String::from_utf8_lossy(&output.stdout)
                  .lines().next().map(|s| s.to_string());
              Json(GitCheckResponse { available: true, version })
          }
          _ => Json(GitCheckResponse { available: false, version: None }),
      }
  }
  ```
  - Use `git_path` setting first, fall back to `"git"` on PATH
  - Never return 500 for missing git — always return `available: false`
  - Register route in `routes/mod.rs` alongside existing `/api/settings` routes
  - Add `tracing::debug!` log with git_bin path

- **Frontend**: In `SetupWizard.tsx`, add Git check on the welcome step (step 0):
  - Add state: `const [gitCheck, setGitCheck] = useState<{ available: boolean; version: string | null } | null>(null)`
  - On mount (step 0), call `api.gitCheck()` (new API method)
  - If `available: false`, show warning `Alert` with link to https://git-scm.com/downloads
  - If `available: true`, show success info "Git {version} detected"
  - Still allow proceeding (don't block wizard)

#### 6.6 start.bat text update (A11)
- "Use the tray icon to quit." is accurate (tray icon exists in `tray.rs`)
- Add: "or press Ctrl+C in this window." for completeness
- Keep existing text, just add the Ctrl+C option

### i18n keys needed
- `wizardGitCheckWarning`: "Git is not installed. RepoHarbor requires Git for syncing. Download from https://git-scm.com/downloads" / "未检测到 Git。RepoHarbor 同步需要 Git。请从 https://git-scm.com/downloads 下载"
- `wizardGitCheckSuccess`: "Git {version} detected" / "已检测到 Git {version}"

### Tests
- Backend: Test `git_check` endpoint returns `{ available: true, version: Some(...) }` when git is on PATH; returns `{ available: false, version: None }` when git binary not found
- Frontend: Test wizard shows warning when `available: false`, shows success when `available: true`

---

## §7 — Fix backend error messages (Change 7)

### Findings: ERR-001, ERR-009, ERR-016, ERR-020

### Files
- `crates/server/src/routes/sync.rs`
- `crates/server/src/routes/releases.rs`
- `crates/core/src/error.rs`
- `crates/core/src/sync.rs`
- `crates/core/src/task_manager.rs`
- `frontend/src/hooks/useSyncItemOperations.ts`
- `frontend/src/i18n.ts`

### Implementation

#### 7.1 Replace Chinese "正在同步中" with error code (A12)
- In `sync.rs` lines 32, 42, 86, 107: Replace `"正在同步中".to_string()` with `"sync_in_progress".to_string()`
- In `releases.rs` lines 82, 89, 119, 145: Same replacement
- The `ApiError::Conflict` variant already has `error_category: "conflict"` in the response
- The error message becomes a machine-readable code that the frontend can map

#### 7.2 Cache cleanup error includes item ID (A13)
- In `crates/core/src/sync.rs` lines 37-46:
  - `params.item.id` is already available in `PrepareSourceParams` — no signature change needed
  - Add `item_id` to the `tracing::warn!` call: `item_id = %params.item.id`
  - Change the error to include item_id: `SyncError::Other(anyhow::anyhow!("cache dir cleanup failed for item {}: {}", params.item.id, e))`
  - Do NOT use string matching on error messages for type detection (fragile, locale-dependent)
  - If further error distinction is needed in the future, use `e.kind()` from `std::io::Error`

#### 7.3 Panic errors user-friendly (A14)
- In `crates/core/src/task_manager.rs` line 459:
  - Change `format!("panic: {:?}", panic)` to `"An unexpected internal error occurred".to_string()`
  - Keep the `tracing::error!` call with full panic details (line 444-449 already has `panic = %panic` with `task_id`/`item_id`)
  - The error_category stays as `"panic"` so the frontend can still identify it

#### 7.4 Disk space error human-readable (A15)
- In `crates/core/src/error.rs`:
  - Add a free function `format_bytes` in the same file:
    ```rust
    fn format_bytes(bytes: u64) -> String {
        if bytes == 0 { return "0 B".to_string(); }
        const KB: u64 = 1024;
        const MB: u64 = 1024 * 1024;
        const GB: u64 = 1024 * 1024 * 1024;
        if bytes >= GB { format!("{:.1} GB", bytes as f64 / GB as f64) }
        else if bytes >= MB { format!("{:.1} MB", bytes as f64 / MB as f64) }
        else if bytes >= KB { format!("{:.1} KB", bytes as f64 / KB as f64) }
        else { format!("{} B", bytes) }
    }
    ```
  - **IMPORTANT**: thiserror `#[error("...")]` attributes CANNOT call functions like `format_bytes()`. They only support `{field_name}` references. Therefore, manually implement `Display` for the `DiskSpace` variant:
    ```rust
    DiskSpace { required_space: u64, available_space: u64 },
    ```
    And in the `Display` impl (or `fmt::Display` if using manual impl), format with `format_bytes`:
    ```rust
    // If error.rs uses thiserror derive, remove #[error(...)] from DiskSpace variant
    // and implement Display manually for the entire enum, OR use a helper:
    // Store formatted strings at construction time:
    // DiskSpace { required_space: u64, available_space: u64 }
    // -> change to store formatted: DiskSpace { required: String, available: String }
    // OR simplest: keep the variant as-is, remove #[error(...)] from it,
    // and add a manual Display impl for the SyncError::DiskSpace variant.
    ```
    **Recommended approach**: Keep `DiskSpace { required_space: u64, available_space: u64 }` fields, remove the `#[error(...)]` attribute from that variant, and implement `Display` for `SyncError` manually (or use `#[error(transparent)]` on a wrapper). The simplest option that preserves the existing enum structure is to convert `DiskSpace` to store pre-formatted strings:
    ```rust
    #[error("disk space insufficient: {} required, {} available", self.required, self.available)]
    DiskSpace { required: String, available: String },
    ```
    And update all construction sites to call `format_bytes()` before creating the error.
  - **Existing test**: `error.rs:220-228` has `test_disk_space_display` asserting `msg.contains("1000")` and `msg.contains("500")`. With `format_bytes(1000)` returning `"1000 B"`, the substring `"1000"` is still present, so the test won't break. But update the test assertions to check for human-readable format (e.g., `msg.contains("1000 B")` and `msg.contains("500 B")`).
  - Add unit test for `format_bytes`: test 0, 500, 1048576, 1073741824

#### 7.5 Frontend error mapping update (A16)
- In `frontend/src/hooks/useSyncItemOperations.ts` line 157-159:
  - The catch block uses variable `e`, NOT `err`. The `errorCategory` property is only available on `ApiRequestError` (defined in `api.ts:21-30`), not on plain `Error`.
  - **Correct implementation**:
    ```typescript
    import { ApiRequestError } from '../api';
    // ... in catch block:
    const e = ...; // existing catch variable
    const msg = e instanceof Error ? e.message : String(e);
    const isConflict = e instanceof ApiRequestError && e.errorCategory === 'conflict';
    if (isConflict || msg.includes('sync_in_progress') || msg.includes('正在同步中') || msg.includes('already running')) {
      // show localized "sync in progress" message
    }
    ```
  - Replace `msg.includes('正在同步中')` with `isConflict` as primary check
  - Also check `msg.includes('sync_in_progress')` for the new error code
  - Keep `msg.includes('正在同步中')` as fallback for old DB records that may still have the Chinese string
  - Also check `msg.includes('already running')` for another existing variant
  - The `ApiRequestError` class is already imported in some files — check if it needs to be imported in `useSyncItemOperations.ts`
- The i18n key `syncInProgress` already exists at i18n.ts:699 (EN) and :2079 (ZH):
  - EN: `'Sync in progress, please wait'`
  - ZH: `'同步进行中，请稍候'`
  - Reuse this existing key — do not create a new one

### i18n keys needed
- Reuse existing `syncInProgress` (line 699/2079) — no new key needed
- `errorCacheCleanupFailed`: "Cache cleanup failed for item {itemId}" / "清理缓存失败（项目 {itemId}）"
- `errorUnexpected`: "An unexpected internal error occurred" / "发生意外的内部错误"

### Tests
- Backend: Test `format_bytes(0)` returns `"0 B"`, `format_bytes(1073741824)` returns `"1.0 GB"`
- Backend: Update existing `test_disk_space_display` at error.rs:220-228 to assert human-readable format (e.g., `msg.contains("1000 B")` instead of `msg.contains("1000")`)
- Backend: Test `DiskSpace` error Display shows human-readable units
- Frontend: Test `useSyncItemOperations` maps `ApiRequestError` with `errorCategory === 'conflict'` to localized message — mock `ApiRequestError` using its constructor (api.ts:21-29)

---

## §8 — Fix ConnectionBanner layout shift (Change 8)

### Findings: VIS-003

### Files
- `frontend/src/components/ConnectionBanner.tsx`
- `frontend/src/App.tsx`

### Implementation

#### 8.1 Eliminate layout shift (A17, A18)
**Committed approach: Always render + translateY transition + reserved height slot**

- In `ConnectionBanner.tsx`, change ALL states (including `connected` and `paused`) to always render the banner — remove the early `return null` for `connected` at line 35 and the early return for `paused` at line 37:
  - When connected: `transform: 'translateY(-100%)', opacity: 0, pointerEvents: 'none'`
  - When not connected (lost, reconnecting, paused): `transform: 'translateY(0)', opacity: 1`
  - Use `position: 'fixed'` for all non-collapsed states: `top: 0, left: 0, right: 0, zIndex: 1300`
  - Set `minHeight: 48` on the banner Alert
  - Add `transition: 'transform 0.3s ease, opacity 0.3s ease'`

- The collapsed reconnecting state (lines 50-73) stays at `position: fixed, bottom: 0` — do NOT move it to the top. It is a minimized indicator that belongs at the bottom. If DockBar is active (bottom: 0, height: 100px), offset the collapsed banner: `bottom: useDockBar ? 100 : 0`. Access `useDockBar` from `useConfig()` hook (same as App.tsx line 91).

- In `App.tsx`, add a reserved-height slot before the main content:
  ```tsx
  <Box sx={{
    height: connectionState === 'connected' ? 0 : 48,
    transition: 'height 0.3s ease',
    flexShrink: 0,
  }} />
  ```
  This ensures the main content area never shifts when the banner appears/disappears.

- Add ARIA roles:
  - `role="alert"` on the `lost` state Alert
  - `role="status"` on the `reconnecting` and `paused` state Alerts

- **Existing test**: `ConnectionBanner.test.tsx` has a test at line 38-41 asserting `screen.queryByText(/Reconnecting/)).not.toBeInTheDocument()` when `state="connected"`. This test MUST be updated — with always-render, the banner is in the DOM but visually hidden (translateY -100%). Update the test to check for the hidden state instead (e.g., `expect(banner).toHaveStyle('transform: translateY(-100%)')` or check `opacity: 0`).

#### 8.2 Transition behavior
- `connected` -> any other: Banner slides down from top (translateY 0), opacity 0 -> 1
- Any non-connected -> `connected`: Banner slides up (translateY -100%), opacity 1 -> 0
- `paused` state: Same as other non-connected states (translateY(0), opacity: 1)
- `reconnecting` expanded -> collapsed: Removes top banner, shows bottom indicator (no transition between these two separate elements)

### Tests
- `ConnectionBanner.test.tsx`: Update existing test at line 38-41 that asserts banner is NOT in document when connected — change to assert banner IS in DOM but visually hidden (translateY -100%, opacity 0). Test banner is always rendered (no null return); test `position: fixed` is applied; test ARIA roles present; test translateY classes applied based on state

---

## §9 — Expose destination/multi-path feature (Change 9)

### Findings: IAM-004, IAM-018

### Files
- `frontend/src/api.ts`
- `frontend/src/components/AddSyncItemModal.tsx`
- `frontend/src/domain.ts`
- `frontend/src/i18n.ts`

### Implementation

#### 9.1 API client methods (A19)
- In `frontend/src/api.ts`, add destination API methods following existing patterns (arrow functions, `req<T>()`, no `/api` prefix since `BASE = '/api'`):
  ```typescript
  listDestinations: (itemId: string) =>
    req<Destination[]>(`/items/${itemId}/destinations`),

  createDestination: (itemId: string, data: NewDestination) =>
    req<Destination>(`/items/${itemId}/destinations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  updateDestination: (itemId: string, destId: string, data: Partial<Destination>) =>
    req<Destination>(`/items/${itemId}/destinations/${destId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),

  deleteDestination: (itemId: string, destId: string) =>
    req<void>(`/items/${itemId}/destinations/${destId}`, {
      method: 'DELETE',
    }),
  ```

- In `frontend/src/domain.ts`, add `NewDestination` type:
  ```typescript
  export type NewDestination = Omit<Destination, 'id' | 'item_id'>;
  ```

#### 9.2 AddSyncItemModal destinations section (A20, A21)
- In `AddSyncItemModal.tsx`, add a collapsible "Additional Destinations" section:
  - Place it after the main sync item fields, before the form actions
  - Use `Collapse` component with a toggle `Button` that has `aria-expanded` and `aria-controls` attributes
  - **Show in both creation and edit modes**:
    - In creation mode: Show a disabled section with text "Save the sync item first to add destinations."
    - After `createSyncItem` succeeds (item now has an ID): The modal stays open and transitions to edit mode — store the new item ID in state, enable the destination section. Show a toast: "Sync item created. You can now add destinations."
    - In edit mode: Fetch destinations on mount via `api.listDestinations(editItem.id)`
  - Add state: `const [destinations, setDestinations] = useState<Destination[]>([])`
  - Add `const [destLoading, setDestLoading] = useState(false)` and `const [destError, setDestError] = useState<string | null>(null)`
  - Add `const [destSubmitting, setDestSubmitting] = useState(false)` — disable action buttons during pending operations

- **Loading state**: Show `CircularProgress` while fetching destinations
- **Error state**: If fetch fails, show `Alert severity="error"` with retry button
- **Empty state**: Show "No destinations configured" text with "Add Destination" button

- **Add Destination** form (inline expansion):
  - `destination_name`: `TextField` (required)
  - `mode`: `Select` with options "symlink" (`destinationModeSymlink`) and "copy" (`destinationModeCopy`) — verify these match backend-accepted values by checking `crates/db/src/models/destination.rs` or backend route handler
  - `root_id`: `Select` from available docks (reuse existing `docks` prop). The `docks` prop is already passed to AddSyncItemModal. The selected dock's `id` maps to the backend's `root_id` field — the backend resolves the dock ID to the root directory path. Label the field "Target Dock" for clarity.
  - `folder_group`: `TextField` (optional)
  - Submit creates a destination via `api.createDestination(itemId, data)`
  - Show inline success/error toast
  - Disable submit button while `destSubmitting` is true

- **Edit** interaction: Clicking edit expands the destination form inline with pre-filled values. Save and Cancel buttons replace the edit/delete buttons during editing. Use a bordered Box with different background to visually distinguish the edit form from the list.

- **Delete**: Show confirmation dialog before deletion (matching the pattern in DashboardView.tsx:523-532 for destructive actions). After confirmation, call `api.deleteDestination(itemId, destId)`. Disable delete button while `destSubmitting` is true.

- **Duplicate name validation**: Check if `destination_name` already exists for this sync item before allowing submission. Show inline error on the `destination_name` TextField (not just a toast).

- **Dialog scroll**: AddSyncItemModal already has extensive fields. Adding destinations makes it taller. The DialogContent already has `maxWidth="md"` — ensure it doesn't exceed viewport by adding `sx={{ maxHeight: '70vh' }}` on DialogContent if not already present.

#### 9.3 i18n keys (A22)
All keys use `destination*` prefix for consistency:
- `destinationAdditional`: "Additional Destinations" / "额外目标路径"
- `destinationAdd`: "Add Destination" / "添加目标路径"
- `destinationName`: "Destination Name" / "目标名称"
- `destinationMode`: "Mode" / "模式"
- `destinationModeSymlink`: "Symlink" / "符号链接"
- `destinationModeCopy`: "Copy" / "复制"
- `destinationFolderGroup`: "Folder Group" / "文件夹组"
- `destinationDeleted`: "Destination deleted" / "目标路径已删除"
- `destinationCreated`: "Destination created" / "目标路径已创建"
- `destinationUpdated`: "Destination updated" / "目标路径已更新"
- `destinationEmpty`: "No destinations configured" / "未配置目标路径"
- `destinationSaveFirst`: "Save the sync item first to add destinations." / "请先保存同步项，然后添加目标路径。"
- `destinationDeleteConfirm`: "Delete this destination?" / "删除此目标路径？"
- `destinationDuplicateName`: "A destination with this name already exists" / "同名目标路径已存在"
- `destinationFetchError`: "Failed to load destinations" / "加载目标路径失败"

### Backend reference
The backend already has full CRUD at:
- `GET /api/items/:id/destinations` - list_destinations
- `POST /api/items/:id/destinations` - create_destination
- `PATCH /api/items/:id/destinations/:dest_id` - update_destination
- `DELETE /api/items/:id/destinations/:dest_id` - delete_destination

Models: `Destination` (id, item_id, root_id, folder_group, destination_name, mode)

### Tests
- `api.test.ts`: Test destination CRUD methods call correct endpoints with correct method/body
- `AddSyncItemModal.test.tsx`: Test destinations section is disabled in creation mode before save; test destinations load in edit mode; test add/create/delete flows; test duplicate name validation; test delete confirmation dialog
