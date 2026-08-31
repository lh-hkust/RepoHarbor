# Task 6 Brief: 前端类型与 API

## Context
- **Change:** runtime-settings
- **Branch:** feature/20260831/runtime-settings
- **Base commit:** 8aa8000
- **Plan:** docs/superpowers/plans/2026-08-31-runtime-settings.md (Task 6, lines 1028-1115)

## Files to Modify
1. `frontend/src/domain.ts` (Settings interface at lines 79-89)
2. `frontend/src/api.ts` (Settings section at lines 127-129)
3. `frontend/src/i18n.ts` (English section ends at line 318, Chinese section ends at line 634)

## Current State

### domain.ts (lines 79-89)
```typescript
export interface Settings {
  default_proxy: string | null; cache_ttl_days: number;
  db_path: string | null; pause_timeout_hours: number;
  git_path: string | null; theme: string | null;
  llm_api_key: string; llm_model: string | null;
  llm_endpoint: string | null; llm_api_format: string | null;
  language: string | null; font_size: string | null;
  log_retention_days: number; log_retention_count: number;
  wizard_completed: string | null;
  scheduled_checksum_action: string | null;
}
```

### api.ts (lines 127-129)
```typescript
  // Settings (unchanged)
  getSettings: () => req<Settings>('/settings'),
  updateSettings: (settings: any) => req('/settings', { method: 'PUT', body: JSON.stringify(settings) }),
```

### i18n.ts
- English `en` object: ends at line 318 with `},`
- Last key before closing: `dockSnapshot: 'Dock Config at Task Time',` (line 317)
- Chinese `zh` object: ends at line 634 with `},`
- Last key before closing: `dockSnapshot: '任务时的渡口配置',` (line 633)

## Implementation Steps

### Step 1: Add new fields to Settings interface in domain.ts
After `scheduled_checksum_action: string | null;` add:
```typescript
  listen_port: number | null;
  auto_start: boolean;
```

### Step 2: Add restartServer to api.ts
After the `updateSettings` line (line 129), add:
```typescript
  restartServer: () => req<{ status: string }>('/settings/restart', { method: 'POST' }),
```

### Step 3: Add i18n keys — English
In `frontend/src/i18n.ts`, after line 317 (`dockSnapshot: 'Dock Config at Task Time',`) and before line 318 (`},`), add:
```typescript
    // Runtime settings
    runtimeSettings: 'Runtime Settings',
    listenPort: 'Listen Port',
    autoStart: 'Auto Start',
    dataPath: 'Data Path',
    saveAndRestart: 'Save & Restart',
    restartingIn: 'Restarting in {seconds}s...',
    reconnectHint: 'The service is restarting. You will be reconnected automatically.',
    reconnectFailed: 'Reconnect failed. Please refresh manually.',
    browse: 'Browse',
```

### Step 4: Add i18n keys — Chinese
After line 633 (`dockSnapshot: '任务时的渡口配置',`) and before line 634 (`},`), add:
```typescript
    // Runtime settings
    runtimeSettings: '运行时设置',
    listenPort: '监听端口',
    autoStart: '开机自启',
    dataPath: '数据路径',
    saveAndRestart: '保存并重启',
    restartingIn: '{seconds} 秒后重启...',
    reconnectHint: '服务正在重启，将自动重新连接。',
    reconnectFailed: '重连失败，请手动刷新。',
    browse: '浏览',
```

### Step 5: Verify TypeScript compilation
Run: `cd frontend && npx tsc --noEmit`
Expected: PASS — no type errors

### Step 6: Commit
```bash
git add frontend/src/domain.ts frontend/src/api.ts frontend/src/i18n.ts
git commit -m "feat: add listen_port and auto_start to frontend types and API"
```

## Risk Signal Self-Report
After completing the task, self-report any risk signals:
- **Public API change**: Does this task change API contracts? (YES — new fields in Settings interface, new API method)
- **Diff size**: Is the diff > 200 lines? (Report actual size — should be small)

## Constraints
- Do NOT modify any files other than `frontend/src/domain.ts`, `frontend/src/api.ts`, and `frontend/src/i18n.ts`
- Do NOT modify any Rust code
- Do NOT modify test files
- Use the exact i18n key names specified (camelCase)
- The `restartServer` API method uses `POST` method and returns `{ status: string }`
