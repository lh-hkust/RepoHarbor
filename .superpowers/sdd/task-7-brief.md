# Task 7 Brief: 前端运行时设置 UI

## Context
- **Change:** runtime-settings
- **Branch:** feature/20260831/runtime-settings
- **Base commit:** a1559f7
- **Plan:** docs/superpowers/plans/2026-08-31-runtime-settings.md (Task 7, lines 1119-1305)

## File to Modify
- `frontend/src/components/SettingsView.tsx` (currently 496 lines)

## Current Structure of SettingsView.tsx
- Line 1-7: Imports (useState, useEffect, api, Settings, FolderPickerModal, etc.)
- Line 11: `export function SettingsView({ onToast })`
- Line 12: `const { t, refresh, docks, lang, setLang, schedulerStatus, refreshScheduler } = useConfig();`
- Line 13: `const [tab, setTab] = useState<Tab>('program');`
- Line 14: `const [settings, setSettings] = useState<Settings | null>(null);`
- Line 15: `const [saving, setSaving] = useState(false);`
- Line 16: `const [showFolderPicker, setShowFolderPicker] = useState(false);`
- Line 17: `const [cleaningUp, setCleaningUp] = useState(false);`
- Line 84: `const handleSave = async () => {`
- Line 247: `{tab === 'program' && (`
- Line 295-306: Clean Up Logs section
- Line 307-309: `<div className="form-actions">` with Save button
- Line 469-474: `{showFolderPicker && (<FolderPickerModal .../>)}`
- Line 494: `</>` (end of return JSX)

## Insertion Points

### Step 1: Add state variables (after line 17)
After `const [cleaningUp, setCleaningUp] = useState(false);` add:
```tsx
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);
  const [showDataPathPicker, setShowDataPathPicker] = useState(false);
```

### Step 2: Add helper functions (before line 84, before `handleSave`)
Insert these functions before `const handleSave = async () => {`:
```tsx
  const pollForRestart = (url: string) => {
    let attempts = 0;
    const interval = setInterval(async () => {
      attempts++;
      if (attempts > 30) {
        clearInterval(interval);
        setRestartCountdown(null);
        onToast({ message: t('reconnectFailed'), type: 'error' });
        return;
      }
      try {
        await fetch(`${url}/api/settings`);
        clearInterval(interval);
        window.location.href = url;
      } catch {
        // Still down, keep polling
      }
    }, 1000);
  };

  const startRestartFlow = async (newPort?: number) => {
    setRestartCountdown(5);
    const timer = setInterval(() => {
      setRestartCountdown(prev => {
        if (prev === null) return null;
        if (prev <= 1) {
          clearInterval(timer);
          api.restartServer().then(() => {
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          }).catch(() => {
            const url = newPort ? `http://localhost:${newPort}` : window.location.origin;
            pollForRestart(url);
          });
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
  };

  const handlePortSaveAndRestart = async () => {
    if (!settings) return;
    const newPort = settings.listen_port || 8080;
    setSaving(true);
    try {
      await api.updateSettings({ listen_port: newPort });
      await startRestartFlow(newPort);
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };

  const handleAutoStartToggle = async () => {
    if (!settings) return;
    const newValue = !settings.auto_start;
    setSettings({ ...settings, auto_start: newValue });
    try {
      await api.updateSettings({ auto_start: newValue });
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
      setSettings({ ...settings, auto_start: !newValue });
    }
  };

  const handleDataPathSaveAndRestart = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({ db_path: settings.db_path || undefined });
      await startRestartFlow();
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };
```

### Step 3: Add runtime settings section (after line 306, before line 307)
After the Clean Up Logs `</div>` (line 306) and before `<div className="form-actions">` (line 307), insert:
```tsx
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)', marginTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('runtimeSettings')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('autoStart')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={settings.auto_start} onChange={handleAutoStartToggle} />
                    <span className="toggle-slider" />
                  </label>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('listenPort')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" type="number" min={1} max={65535} value={settings.listen_port ?? 8080} onChange={e => setSettings({ ...settings, listen_port: Number(e.target.value) })} style={{ width: '120px' }} />
                    <button className="btn btn-primary" onClick={handlePortSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('dataPath')}</label>
                  <div className="flex-row" style={{ gap: 'var(--space-2)' }}>
                    <input className="input" value={settings.db_path || ''} onChange={e => setSettings({ ...settings, db_path: e.target.value })} placeholder="(default)" />
                    <button className="btn" onClick={() => setShowDataPathPicker(true)}>{t('browse')}</button>
                    <button className="btn btn-primary" onClick={handleDataPathSaveAndRestart} disabled={saving || restartCountdown !== null}>{saving ? t('saving') : t('saveAndRestart')}</button>
                  </div>
                </div>
              </div>
```

**IMPORTANT**: This section must be INSIDE the `tab === 'program'` block, and it must use `settings!` or check `settings` is not null. The plan code uses `settings.auto_start` directly — you need to ensure `settings` is not null at this point. Check how the existing code handles this (it likely already has a `settings &&` guard or uses optional chaining).

### Step 4: Add countdown overlay (before line 469)
Before `{showFolderPicker && (` (line 469), insert:
```tsx
      {restartCountdown !== null && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(0, 0, 0, 0.7)', display: 'flex',
          alignItems: 'center', justifyContent: 'center', zIndex: 9999,
        }}>
          <div style={{
            background: 'var(--surface-1)', padding: 'var(--space-6)',
            borderRadius: '8px', textAlign: 'center', maxWidth: '400px',
          }}>
            <p style={{ fontSize: 'var(--font-size-lg)', fontWeight: 600, marginBottom: 'var(--space-2)' }}>
              {t('restartingIn').replace('{seconds}', String(restartCountdown))}
            </p>
            <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--font-size-sm)' }}>
              {t('reconnectHint')}
            </p>
          </div>
        </div>
      )}
```

### Step 5: Add data path folder picker modal (after line 474)
After the `showFolderPicker` block ends (line 474, after `}`), insert:
```tsx
      {showDataPathPicker && (
        <FolderPickerModal
          onSelect={(path) => { setSettings({ ...settings, db_path: path }); setShowDataPathPicker(false); }}
          onClose={() => setShowDataPathPicker(false)}
        />
      )}
```

### Step 6: Verify frontend builds
Run: `cd frontend && npm run build`
Expected: PASS — builds without errors

### Step 7: Commit
```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat: add runtime settings UI with port, autostart, and data path controls"
```

## Risk Signal Self-Report
After completing the task, self-report any risk signals:
- **Public API change**: Does this task change API contracts? (NO — consumes existing API)
- **Diff size**: Is the diff > 200 lines? (Report actual size — likely around 100+ lines)
- **UI safety**: Are there any null safety issues? (Check settings null handling)

## Constraints
- Do NOT modify any files other than `frontend/src/components/SettingsView.tsx`
- Do NOT modify any Rust code
- Do NOT modify test files
- `FolderPickerModal` is already imported (line 5) — do NOT add another import
- Use the i18n keys from Task 6: `runtimeSettings`, `listenPort`, `autoStart`, `dataPath`, `saveAndRestart`, `restartingIn`, `reconnectHint`, `reconnectFailed`, `browse`
- Use `settings` with proper null checks (the existing code likely has `settings &&` or uses optional chaining)
- The `t()` function comes from `useConfig()` — already available
- The `api` object is already imported — use `api.updateSettings()`, `api.restartServer()`
