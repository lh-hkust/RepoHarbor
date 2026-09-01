# Task 1 Report: Add i18n strings

## What I did
Added 4 new i18n translation keys to both en and zh sections in frontend/src/i18n.ts:
- tierInstant: Instant Effect / 即时生效
- tierSaveRequired: Save to Apply / 保存后生效
- tierRestartRequired: Restart Required / 需重启生效
- instantSaveFailed: Failed to save setting, reverted / 设置保存失败，已恢复原值

Keys were inserted after browse in both language sections.

## Build result
npm run build (frontend) - passed (tsc + vite build, 0 errors)

## Concerns
None.
