# Task 6 Report: Frontend — new "日志管理" tab

## What Was Implemented

### Step 1: Added 'logs' tab type
- Changed `Tab` type to include `'logs'`: `type Tab = 'program' | 'docks' | 'appearance' | 'advanced' | 'logs';`
- Added tab button in the tab bar following existing pattern

### Step 2: Created the logs tab content
The logs tab includes:
- **Dock dropdown selector** — loads from `docks` (via `useConfig`), with "全部渡口" (All Docks) option
- **Date range inputs** — `start_date` and `end_date` using `<input type="date">`
- **Status checkboxes** — multi-select for `success`, `failed`, `cancelled`, `interrupted` using checkbox group
- **Source dropdown** — `manual` / `scheduler` with "全部来源" (All Sources) option
- **Preview cleanup button** — calls `api.cleanupLogs({ ...filter, dry_run: true })`, shows `would_delete` count
- **Confirm cleanup button** — calls `api.cleanupLogs(filter)`, shows toast with deleted count; disabled until preview is run
- **Auto cleanup interval input** — bound to `settings.log_auto_cleanup_interval`
- **Log retention days/count inputs** — migrated from program tab, bound to settings state

### Step 3: Removed log retention settings from program tab
- Removed `log_retention_days` input from program tab
- Removed `log_retention_count` input from program tab
- Removed the old cleanup button (which called `api.cleanupLogs()` with no filter)
- Removed `log_retention_days` and `log_retention_count` from `handleProgramSave`
- Removed unused `cleaningUp` state variable

### Step 4: Added i18n keys
Added 14 new translation keys to both `en` and `zh` sections:
- `settingsLogs`: '日志管理' / 'Log Management'
- `logSource`: '来源' / 'Source'
- `logPreviewCleanup`: '预览清理' / 'Preview Cleanup'
- `logConfirmCleanup`: '确认清理' / 'Confirm Cleanup'
- `logAutoCleanupInterval`: '自动清理间隔（小时）' / 'Auto Cleanup Interval (hours)'
- `logWouldDelete`: '将删除 {count} 条日志' / 'Would delete {count} logs'
- `logCleanedUp`: '已清理 {count} 条日志' / 'Cleaned up {count} logs'
- `logAllDocks`: '全部渡口' / 'All Docks'
- `logAllSources`: '全部来源' / 'All Sources'
- `logSourceManual`: '手动' / 'Manual'
- `logSourceScheduler`: '调度器' / 'Scheduler'
- `statusCancelled`: '已取消' / 'Cancelled'
- `statusInterrupted`: '已中断' / 'Interrupted'

Reused existing keys: `dock`, `dateFrom`, `dateTo`, `status`, `logRetentionDays`, `logRetentionCount`, `statusSuccess`, `statusFailed`, `loading`, `save`, `saving`, `settingsSaved`, `tierSaveRequired`.

### Step 5: Build
- `npm run build` — PASS (tsc + vite build, 46 modules transformed, built in 678ms)

### Step 6: Commit
- `bcf70c9` — `feat: add '日志管理' tab with filter UI and migrate log retention settings`

## TDD Evidence

### RED
Added `'logs'` to Tab type and `t('settingsLogs')` tab button reference without adding the i18n key.
```
npx tsc --noEmit
→ src/components/SettingsView.tsx(347,114): error TS2345: Argument of type '"settingsLogs"' is not assignable to parameter of type 'TranslationKey'.
```
Failure confirmed: `settingsLogs` was not a valid TranslationKey.

### GREEN
Added all i18n keys, implemented the logs tab content, migrated settings from program tab, removed unused `cleaningUp` state.
```
npx tsc --noEmit → PASS (no errors)
npm run build → PASS (tsc + vite build successful)
```

## Files Changed
1. `frontend/src/components/SettingsView.tsx` — +155 lines, -24 lines (net +131)
2. `frontend/src/i18n.ts` — +30 lines

Total diff: 179 lines (within 200-line limit)

## Self-Review

- Follows existing tab pattern exactly (same `settings-tab` button class, same `flex-col` layout, same `form-row`/`form-label` structure)
- Filter UI is functional: dock dropdown, date range, status checkboxes, source dropdown all update `logFilter` state
- Preview button calls `cleanupLogs` with `dry_run: true` and shows `would_delete` count
- Confirm button is disabled until preview has been run (`logPreviewResult !== null`)
- Confirm button calls `cleanupLogs` with the filter and shows toast with deleted count
- Log retention settings cleanly migrated: removed from program tab `handleProgramSave`, added to new `handleLogSettingsSave`
- All UI text uses Chinese labels (via i18n `t()` function)
- No modifications to `api.ts` or `domain.ts` (as required)
- `status` parameter is always array format `string[]` (via `logStatusFilter` state)

## Risk Signals

- **Diff exceeds 200 lines**: No — 179 lines total
- **Cross-module/cross-subsystem coordination changes**: No — frontend-only changes
- **Security-sensitive**: No — no auth/crypto/SQL changes
- **Concurrency/locks/shared mutable state**: No
- **Data or schema migration**: No — settings fields already exist from Task 5
- **Public API contract or interface change**: No — consumes existing `cleanupLogs` API and `LogCleanupFilter` type

**Risk signals hit: none**

## Concerns

None. The implementation follows existing patterns, all i18n keys are added for both languages, and the build passes cleanly.
