# Sprint 1 — P0 UX Fixes Specification

## §1 Sync Frequency Format Fix

### Current behavior
Frontend `FREQUENCY_PRESETS` in `AddSyncItemModal.tsx` uses cron expressions (`0 * * * *`, `0 */6 * * *`, `0 0 * * *`, `0 0 * * 0`). Backend `parse_frequency()` in `scheduler.rs` does NOT parse cron — it handles named formats ("hourly", "daily", "weekly") and duration strings ("1d", "12h", "30m"). Saving any preset fails with "Invalid sync_frequency value".

Additionally, `BatchEditPropertiesModal.tsx` has `FREQUENCY_CRON_PRESETS` with the same cron values — must be fixed simultaneously. `migrateOldFrequency()` maps old keys TO cron format — will break existing items when editing. Multiple i18n keys reference "Cron" terminology.

### Target behavior
- `FREQUENCY_PRESETS` values changed to backend-compatible named/duration formats:
  - "Every Hour" → `"hourly"`
  - "Every 6 Hours" → `"6h"`
  - "Daily" → `"daily"`
  - "Weekly" → `"weekly"`
- `BatchEditPropertiesModal.tsx` `FREQUENCY_CRON_PRESETS` updated to same values, renamed to `FREQUENCY_PRESETS`
- `migrateOldFrequency()` rewritten to map old keys to backend-compatible formats:
  - `'every-hour'` → `'hourly'`
  - `'every-6-hours'` → `'6h'`
  - `'daily'` → `'daily'` (identity)
  - `'weekly'` → `'weekly'` (identity)
  - Unknown cron strings → `null` (let user re-select)
- Custom cron input replaced with a text field accepting named/duration formats
- Helper text: "hourly, daily, weekly, or duration like 1d, 12h, 30m"
- Placeholder changed from `"0 * * * *"` to `"1d, 12h, 30m, hourly, daily:HH:MM"`
- Inline validation on custom input with error display
- i18n updates (both en and zh):
  - `syncFrequencyCronHint` → describe duration/named formats (remove "Cron" reference)
  - `frequencyCustom` → "Custom Interval" / "自定义间隔"
  - `dockDefaultSyncFrequencyHint` → remove "Cron expression" reference

### Files
- `frontend/src/components/AddSyncItemModal.tsx` — change FREQUENCY_PRESETS, update custom input, update placeholder/helper text
- `frontend/src/components/BatchEditPropertiesModal.tsx` — update FREQUENCY_CRON_PRESETS, rewrite migrateOldFrequency
- `frontend/src/i18n.ts` — update frequency-related i18n keys (both en and zh)

---

## §2 Batch Add Repos UX Fix

### Current behavior
`BatchAddReposModal.tsx` uses `Promise.allSettled` to fire all URLs simultaneously. `addProgress.done` is never incremented during execution. Individual failures are counted but not shown. No concurrency limit. Auto-closes regardless of failures.

### Target behavior
- Replace `Promise.allSettled` with limited-concurrency processing (max 5 concurrent)
- Update `addProgress.done` after each repo completes (success or failure)
- Track per-repo status in `previewRows` via new `addStatus` field: pending / adding / success / failed
- Show failure reason per failed repo (extract from `ApiRequestError.errorCategory`)
- Do not auto-close if any repo failed
- Add "Retry Failed" button that re-attempts only failed repos (reset progress to retry count)
- "Add All" button disabled until preview has been run (FOOL-002)
- Deduplicate URLs before processing, show warning for removed duplicates
- Add "Cancel" button during processing (using AbortController)
- Map `ApiRequestError.errorCategory` to user-friendly messages using existing i18n keys
- Notification severity varies: success (all ok), warning (partial), error (all failed)
- After processing with failures, "Cancel" button renamed to "Close"
- Preview table `TableContainer` gets `maxHeight: 400, overflow: 'auto'` for long lists

### PreviewRow interface update
```typescript
interface PreviewRow {
  url: string;
  name: string;
  targetPath: string;
  conflict: boolean;
  conflictStatus: string;
  addStatus: 'pending' | 'adding' | 'success' | 'failed';
  addError?: string;
  addErrorCategory?: string;
}
```

### Files
- `frontend/src/components/BatchAddReposModal.tsx` — full rewrite of handleAddAll, add per-repo status, retry, cancel, dedup
- `frontend/src/i18n.ts` — add new keys: batchAddStatusPending, batchAddStatusAdding, batchAddCancelProcessing, batchAddCloseAfterComplete, batchAddDuplicateRemoved, batchAddPartialFailure, batchAddAllFailed (both en and zh)

---

## §3 Settings Unsaved Changes Tracking Fix

### Current behavior
`SettingsView.tsx` line 125: `unsavedChanges` initialized to `false`, only ever set to `false`. Navigation guard dialog never triggers. 11 separate save handlers with no unified save. ~30+ fields need dirty tracking.

### Target behavior
- Use per-tab dirty tracking: `const [dirtyTabs, setDirtyTabs] = useState<Set<string>>(new Set())`
- Create `markDirty(tabName)` helper that adds tab to dirtyTabs and sets `unsavedChanges = true`
- Call `markDirty()` in all ~30 manual-save field `onChange` handlers
- After each save (individual or Save All), remove saved tab from dirtyTabs, set `unsavedChanges = false` if empty
- Auto-save fields (theme, language, font_size, default_landing_page, auto_start) excluded from dirty tracking
- Sticky "Save All" button bar (`AppBar position="sticky"`) at bottom, shown when `unsavedChanges = true`
- "Save All" saves all dirty tabs EXCEPT port and data path (destructive — require server restart)
- Show warning in Save All bar: "Port and data path changes require separate Save & Restart"
- Individual save buttons de-emphasized (variant="outlined") when Save All is available
- Tab unsaved indicator: dot/asterisk on tabs with unsaved changes
- Saving mutex via `useRef<boolean>` — disable all save buttons while any save in progress
- Navigation guard dialog enhanced: "Save All & Leave" option added
- Ctrl+S triggers "Save All" as primary action
- Import/Reset/Factory Reset clear dirtyTabs

### Save handler inventory (11 handlers)
| Handler | Tab | Destructive | Include in Save All |
|---------|-----|-------------|---------------------|
| handleProgramSave | sync | No | Yes |
| handlePerformanceSave | sync | No | Yes |
| handleDockDefaultsSave | docks | No | Yes |
| handleAdvancedSave | advanced | No | Yes |
| handleLogSettingsSave | advanced | No | Yes |
| handleThemeColorSave | general | No | Yes |
| handleThemeColorReset | general | No | Yes |
| handlePortSaveAndRestart | sync | YES | No (separate button) |
| handleDataPathSaveAndRestart | sync | YES | No (separate button) |
| handleInstantSave | general | No | N/A (auto-save) |
| handleAutoStartToggle | general | No | N/A (auto-save) |

### Files
- `frontend/src/components/SettingsView.tsx` — add markDirty calls, dirtyTabs state, sticky Save All bar, saving mutex, enhanced navigation guard
- `frontend/src/i18n.ts` — add keys: saveAll, saveAllSuccess, saveAllFailed, unsavedChangesSaveAll, unsavedIndicator, saveAllExcludeWarning (both en and zh)

---

## §4 Repo URL Validation Fix

### Current behavior
- Backend `create_repository` in `repositories.rs` accepts any string as URL — no validation
- `RepositoryModal.tsx` placeholder contains Chinese character "或" (line 69), not using i18n
- `list_branches` returns `{ error: true }` on any failure — no error category or message
- `parse_url_parts` cannot handle SSH (`git@`) URLs — owner/repo/platform all become "unknown"
- `find_by_url` does exact string match — no URL normalization

### Target behavior
- Backend validates URL format: must start with `https://` or `http://` only
- SSH (`git@`) URLs rejected with message "SSH URLs are not yet supported. Please use HTTPS URLs."
- `git://` protocol URLs also rejected
- Invalid URLs return 400 via `ApiError::BadRequest("Invalid repository URL format")`
- Empty/whitespace URLs rejected
- URL length limit: 2048 characters max
- Frontend placeholder moved to i18n key `repositoryUrlPlaceholder`:
  - EN: `"https://github.com/owner/repo or https://gitlab.com/owner/repo"`
  - ZH: `"https://github.com/owner/repo 或 https://gitlab.com/owner/repo"`
- `list_branches` returns structured error using existing errorMapping.ts categories:
  - `{ error: true, error_category: "auth" | "not_found" | "rate_limit" | "network" | "unknown", error_message: "..." }`
  - Maps from existing `SyncError` variants (not new categories)
  - "repo not in DB" and "platform not registered" get `error_category: "unknown"` with specific message
- Frontend `AddSyncItemModal` branch fetching uses `error_category` to show differentiated guidance:
  - `auth`: "No token configured for {platform}. Add one in Settings."
  - `not_found`: "Repository not found on {platform}."
  - `rate_limit`: "Rate limited by {platform}. Try again later."
  - `network`: "Network error fetching branches."
  - `unknown`: "Unable to fetch branches. Type manually."
- Branch input remains `freeSolo` — manual typing always available

### Error category mapping from SyncError
| SyncError variant | error_category | User message |
|-------------------|---------------|-------------|
| `NotFound(m)` | `not_found` | m |
| `Auth(m)` | `auth` | m |
| `Network(m)` | `network` | m |
| `ApiRateLimit { .. }` | `rate_limit` | e.to_string() |
| Other | `unknown` | e.to_string() |

### Files
- `crates/server/src/routes/repositories.rs` — add URL validation in create_repository, structured error in list_branches
- `crates/server/src/routes/error.rs` — verify BadRequest variant exists (or add it)
- `frontend/src/components/RepositoryModal.tsx` — use i18n key for placeholder, update validateUrl to reject git@
- `frontend/src/components/AddSyncItemModal.tsx` — handle structured branch errors, show category-specific messages
- `frontend/src/domain.ts` — update BranchInfo interface with optional error_category/error_message
- `frontend/src/i18n.ts` — add keys: repositoryUrlPlaceholder, urlInvalidSsh, branchErrorAuth, branchErrorNotFound, branchErrorRateLimit, branchErrorNetwork, branchErrorUnknown (both en and zh)

---

## Acceptance Scenarios

Scenario: A1 — Frontend frequency presets use backend-compatible formats
When the user selects "Every Hour" preset in AddSyncItemModal
Then the saved sync_frequency value is "hourly" (not "0 * * * *")
And the backend parse_frequency("hourly") returns Some(Duration::hours(1))

Scenario: A2 — Frequency presets save successfully
When the user selects any frequency preset (hourly / 6h / daily / weekly) and saves
Then the save succeeds without "Invalid sync_frequency value" error
And the scheduler correctly calculates the next sync time from the saved frequency

Scenario: A3 — Custom frequency input with validation
When the user selects custom frequency input
Then the helper text explains accepted formats (hourly, daily, weekly, 1d, 12h, 30m)
And entering an invalid format shows an inline error

Scenario: A4 — Batch add progress bar updates in real-time
When the user batch-adds 10 repository URLs
Then the progress bar increments after each repo completes (1/10, 2/10, ...)
And the progress bar never stays stuck at 0%

Scenario: A5 — Batch add shows per-repo failure status
When some repos fail during batch add
Then the preview table shows success/failed status per row with failure reason
And the modal does not auto-close

Scenario: A6 — Batch add has concurrency limit
When the user batch-adds 50+ repos
Then no more than 5 API requests run concurrently
And the system does not fail due to API rate limiting

Scenario: A7 — Batch add retry failed repos
When some repos fail during batch add
Then a "Retry Failed" button appears
And clicking it retries only the failed repos

Scenario: A8 — Settings unsaved changes tracking
When the user modifies any field in SettingsView
Then unsavedChanges becomes true
And switching tabs triggers the unsaved changes confirmation dialog

Scenario: A9 — Settings save resets unsaved state
When the user clicks Save (individual or Save All)
Then unsavedChanges resets to false
And the navigation guard no longer blocks tab switching

Scenario: A10 — Settings Save All button
When the user modifies multiple settings sections
Then a sticky "Save All" button appears
And clicking it saves all modified sections except port and data path (which require separate Save & Restart)

Scenario: A11 — Backend URL format validation
When the API receives a repository URL not starting with https:// or http://
Then it returns 400 with "Invalid repository URL format"
And no repository record is created

Scenario: A12 — RepositoryModal placeholder fixed
When the user opens the Add Repository modal
Then the placeholder uses an i18n key (no hardcoded Chinese character in English UI)
And the English placeholder says "or" instead of "或"

Scenario: A13 — Structured branch fetch errors
When branch list fetching fails (auth, not found, rate limit, network)
Then the response includes error_category and error_message
And the frontend shows category-specific guidance to the user
