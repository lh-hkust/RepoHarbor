# Task 6: Frontend — new "日志管理" tab

## Task Description

Add a new "日志管理" (Log Management) tab to `SettingsView.tsx` with filter UI for log cleanup.
Migrate log retention settings (days/count) from the "程序" (program) tab to this new tab.

## Files

- Modify: `frontend/src/components/SettingsView.tsx` (add new tab, migrate log settings)
- Modify: `frontend/src/i18n.ts` or equivalent i18n file (add Chinese translations)

## Interfaces

- Consumes: `LogCleanupFilter`, modified `cleanupLogs` from Task 5
- Consumes: `Settings` type with `log_auto_cleanup_interval`, `log_retention_days`, `log_retention_count`

## Step 1: Add 'logs' tab type

In `SettingsView.tsx`, change the Tab type:

```typescript
type Tab = 'program' | 'docks' | 'appearance' | 'advanced' | 'logs';
```

Add tab button in the tab bar (follow existing pattern for tab buttons).

## Step 2: Create the logs tab content

Add the logs tab JSX with:
- Dock dropdown selector (load from existing docks API)
- Date range inputs (start_date, end_date)
- Status checkboxes (success, failed, cancelled, interrupted)
- Source dropdown (manual, scheduler)
- Preview cleanup button (calls cleanupLogs with dry_run=true, shows count)
- Confirm cleanup button (calls cleanupLogs with filter)
- Auto cleanup interval input (bound to settings.log_auto_cleanup_interval)
- Log retention days/count inputs (migrated from program tab)

## Step 3: Remove log retention settings from program tab

Remove `log_retention_days` input, `log_retention_count` input, and the cleanup button from the `'program'` tab section.

## Step 4: Add i18n keys

Add Chinese translations for new labels: "日志管理", "渡口", "开始日期", "结束日期", "状态", "来源", "预览清理", "确认清理", "自动清理间隔", "将删除 N 条日志", "已清理 N 条日志".

## Step 5: Build frontend

Run: `cd frontend && npm run build`
Expected: PASS

## Step 6: Commit

```bash
git add frontend/src/components/SettingsView.tsx frontend/src/i18n.ts
git commit -m "feat: add '日志管理' tab with filter UI and migrate log retention settings"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`

## Implementation Notes

- Follow the existing tab pattern in SettingsView.tsx — look at how 'program', 'docks', 'appearance', 'advanced' tabs are structured
- The docks API should already exist — check how docks are loaded elsewhere in the codebase
- For status checkboxes, use a simple multi-select pattern (checkbox group or toggle buttons)
- The preview button should show the count returned by `cleanupLogs({ dry_run: true, ...filter })`
- The confirm button should call `cleanupLogs(filter)` and show the deleted count
- Auto cleanup interval, log retention days, and log retention count should be bound to the Settings state, same as they were in the program tab
- Use Chinese labels for all UI text
