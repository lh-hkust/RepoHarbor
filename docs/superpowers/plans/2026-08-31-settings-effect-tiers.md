---
change: settings-effect-tiers
design-doc: docs/superpowers/specs/2026-08-31-settings-effect-tiers-design.md
base-ref: 0c98a9241db01441b864186225fd9c95d63cea68
archived-with: 2026-09-01-settings-effect-tiers
---

# settings-effect-tiers 实现计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将设置界面按生效时机重组为三层结构（即时/保存后/需重启），让用户直观了解每项设置的生效方式。

**Architecture:** 在 `SettingsView.tsx` 中新增 `handleInstantSave` 函数处理即时保存逻辑（含失败回滚），拆分现有 `handleSave` 为 `handleProgramSave` 和 `handleAdvancedSave`，删除 `handleAppearanceSave`。将"程序"标签页按 Tier 1/2/3 分组布局，"外观"标签页的 theme/language/font_size 改为 onChange 即时保存。在 `i18n.ts` 中添加层级标题和错误提示文案。

**Tech Stack:** React (TypeScript), 已有 API (`PUT /api/settings`), 已有 `ConfigContext`（setLang / useEffect for data-theme / useEffect for data-font-size）

## Global Constraints

- 后端无变更，API 无变更
- `npm run build` 前端编译必须通过
- `cargo test` 后端 229 测试不回归
- 即时保存首次实现不加 debounce（API 是本地调用，延迟极低）
- 即时保存失败时必须回滚 UI state 并 toast 提示
- 即时保存成功时不弹 toast（避免频繁打扰）
- scheduler toggle 和 cleanup_logs 按钮已有即时执行逻辑，视觉上放在 Tier 2 区域但交互保持不变
- theme/language/font_size 保留在"外观"标签页（D1）

archived-with: 2026-09-01-settings-effect-tiers
---

## 文件结构

| 文件 | 职责 | 操作 |
|------|------|------|
| `frontend/src/components/SettingsView.tsx` | 主要重构：新增 handleInstantSave、拆分 handleSave、重组布局 | 修改 |
| `frontend/src/i18n.ts` | 新增层级标题文案、即时保存失败文案 | 修改 |

archived-with: 2026-09-01-settings-effect-tiers
---

### Task 1: 添加 i18n 文案

**Files:**
- Modify: `frontend/src/i18n.ts:328` (en 区域末尾)
- Modify: `frontend/src/i18n.ts:654` (zh 区域末尾)

**Interfaces:**
- Produces: `tierInstant`, `tierSaveRequired`, `tierRestartRequired`, `instantSaveFailed` 四个 TranslationKey

- [x] **Step 1: 在 en 区域添加文案**

在 `frontend/src/i18n.ts` 的 `en` 对象中，`browse: 'Browse',` 之后添加：

```ts
    // Settings effect tiers
    tierInstant: 'Instant Effect',
    tierSaveRequired: 'Save to Apply',
    tierRestartRequired: 'Restart Required',
    instantSaveFailed: 'Failed to save setting, reverted',
```

- [x] **Step 2: 在 zh 区域添加文案**

在 `frontend/src/i18n.ts` 的 `zh` 对象中，`browse: '浏览',` 之后添加：

```ts
    // Settings effect tiers
    tierInstant: '即时生效',
    tierSaveRequired: '保存后生效',
    tierRestartRequired: '需重启生效',
    instantSaveFailed: '设置保存失败，已恢复原值',
```

- [x] **Step 3: 验证编译通过**

Run: `npm run build`
Expected: 编译成功，无错误

- [x] **Step 4: 提交**

```bash
git add frontend/src/i18n.ts
git commit -m "feat(settings): add tier label and instant save i18n strings"
```

archived-with: 2026-09-01-settings-effect-tiers
---

### Task 2: 新增 handleInstantSave 函数并改造外观标签页

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx:165-211` (handleSave / handleAppearanceSave 区域)
- Modify: `frontend/src/components/SettingsView.tsx:498-527` (外观标签页 JSX)

**Interfaces:**
- Consumes: `api.updateSettings` (已有), `setLang` (来自 useConfig), `t` (来自 useConfig), `onToast` (props)
- Produces: `handleInstantSave(key: string, value: any): Promise<void>` — 即时保存函数，后续 Task 3 不直接使用但逻辑上被 handleProgramSave/handleAdvancedSave 拆分依赖

- [x] **Step 1: 新增 handleInstantSave 函数**

在 `SettingsView.tsx` 中，`handleDataPathSaveAndRestart` 函数之后（约 line 163），`handleSave` 之前，添加：

```ts
  const handleInstantSave = async (key: string, value: any) => {
    if (!settings) return;
    const oldValue = (settings as any)[key];
    const updated = { ...settings, [key]: value };
    setSettings(updated);
    if (key === 'theme') {
      document.documentElement.setAttribute('data-theme', value || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
    }
    if (key === 'language') {
      setLang(value as 'en' | 'zh');
    }
    if (key === 'font_size') {
      document.documentElement.setAttribute('data-font-size', value || 'medium');
    }
    try {
      await api.updateSettings({ [key]: value || undefined });
    } catch {
      setSettings({ ...settings, [key]: oldValue });
      if (key === 'theme') {
        document.documentElement.setAttribute('data-theme', oldValue || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
      }
      if (key === 'language') {
        setLang(oldValue as 'en' | 'zh');
      }
      if (key === 'font_size') {
        document.documentElement.setAttribute('data-font-size', oldValue || 'medium');
      }
      onToast({ message: t('instantSaveFailed'), type: 'error' });
    }
  };
```

- [x] **Step 2: 从 handleSave 中移除 theme/language/font_size 字段**

将 `handleSave` 函数（line 165-191）中的 `theme`, `language`, `font_size` 三个字段从 `api.updateSettings` 调用中删除。修改后的 `handleSave`：

```ts
  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({
        default_proxy: settings.default_proxy || undefined,
        cache_ttl_days: settings.cache_ttl_days,
        pause_timeout_hours: settings.pause_timeout_hours,
        git_path: settings.git_path || undefined,
        llm_api_key: settings.llm_api_key || undefined,
        llm_model: settings.llm_model || undefined,
        llm_endpoint: settings.llm_endpoint || undefined,
        llm_api_format: settings.llm_api_format || undefined,
        log_retention_days: settings.log_retention_days,
        log_retention_count: settings.log_retention_count,
        scheduled_checksum_action: settings.scheduled_checksum_action || undefined,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };
```

- [x] **Step 3: 删除 handleAppearanceSave 函数**

删除整个 `handleAppearanceSave` 函数（line 193-211），因为 theme/language/font_size 已改为即时保存，不再需要批量保存。

- [x] **Step 4: 改造外观标签页 JSX — 即时保存**

将外观标签页（line 498-527）的三个 select 的 `onChange` 改为调用 `handleInstantSave`，并移除底部的保存按钮。替换整个外观标签页内容：

```tsx
          {tab === 'appearance' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              <div className="form-row">
                <label className="form-label">{t('theme')}</label>
                <select className="select" value={settings.theme || ''} onChange={e => handleInstantSave('theme', e.target.value || null)}>
                  <option value="">{t('themeSystem')}</option>
                  <option value="light">{t('themeLight')}</option>
                  <option value="dark">{t('themeDark')}</option>
                </select>
              </div>
              <div className="form-row">
                <label className="form-label">{t('language')}</label>
                <select className="select" value={settings.language || 'en'} onChange={e => handleInstantSave('language', e.target.value)}>
                  <option value="en">{t('english')}</option>
                  <option value="zh">{t('chinese')}</option>
                </select>
              </div>
              <div className="form-row">
                <label className="form-label">{t('fontSize')}</label>
                <select className="select" value={settings.font_size || 'medium'} onChange={e => handleInstantSave('font_size', e.target.value)}>
                  <option value="small">{t('fontSizeSmall')}</option>
                  <option value="medium">{t('fontSizeMedium')}</option>
                  <option value="large">{t('fontSizeLarge')}</option>
                </select>
              </div>
            </div>
          )}
```

- [x] **Step 5: 验证编译通过**

Run: `npm run build`
Expected: 编译成功

- [x] **Step 6: 提交**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat(settings): add handleInstantSave, remove handleAppearanceSave, instant-save theme/language/font_size"
```

archived-with: 2026-09-01-settings-effect-tiers
---

### Task 3: 拆分 handleSave 为 handleProgramSave 和 handleAdvancedSave

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx` (handleSave 函数 → 两个新函数)

**Interfaces:**
- Consumes: `api.updateSettings`, `refresh`, `onToast`, `t`, `settings`
- Produces: `handleProgramSave(): Promise<void>` — 仅提交程序页 Tier 2 字段; `handleAdvancedSave(): Promise<void>` — 仅提交高级页 LLM 字段

- [x] **Step 1: 将 handleSave 拆分为 handleProgramSave**

将现有 `handleSave` 函数替换为 `handleProgramSave`，仅包含程序页 Tier 2 字段：

```ts
  const handleProgramSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({
        default_proxy: settings.default_proxy || undefined,
        cache_ttl_days: settings.cache_ttl_days,
        pause_timeout_hours: settings.pause_timeout_hours,
        git_path: settings.git_path || undefined,
        scheduled_checksum_action: settings.scheduled_checksum_action || undefined,
        log_retention_days: settings.log_retention_days,
        log_retention_count: settings.log_retention_count,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };
```

- [x] **Step 2: 新增 handleAdvancedSave 函数**

在 `handleProgramSave` 之后添加：

```ts
  const handleAdvancedSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      await api.updateSettings({
        llm_api_format: settings.llm_api_format || undefined,
        llm_endpoint: settings.llm_endpoint || undefined,
        llm_model: settings.llm_model || undefined,
        llm_api_key: settings.llm_api_key || undefined,
      });
      await refresh();
      onToast({ message: t('settingsSaved'), type: 'success' });
    } catch (e) {
      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
    }
    setSaving(false);
  };
```

- [x] **Step 3: 更新程序标签页保存按钮引用**

在程序标签页的保存按钮（约 line 414）中，将 `onClick={handleSave}` 改为 `onClick={handleProgramSave}`：

```tsx
              <div className="form-actions">
                <button className="btn btn-primary" onClick={handleProgramSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
              </div>
```

- [x] **Step 4: 更新高级标签页保存按钮引用**

在高级标签页的保存按钮（约 line 568）中，将 `onClick={handleSave}` 改为 `onClick={handleAdvancedSave}`：

```tsx
              <div className="form-actions">
                <button className="btn btn-primary" onClick={handleAdvancedSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
              </div>
```

- [x] **Step 5: 删除旧的 handleSave 函数**

确认 `handleSave` 函数已不存在（已在 Step 1 中被替换为 `handleProgramSave`）。如果仍有残留的 `handleSave` 定义，删除它。

- [x] **Step 6: 验证编译通过**

Run: `npm run build`
Expected: 编译成功

- [x] **Step 7: 提交**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat(settings): split handleSave into handleProgramSave and handleAdvancedSave"
```

archived-with: 2026-09-01-settings-effect-tiers
---

### Task 4: 程序标签页三层分组布局

**Files:**
- Modify: `frontend/src/components/SettingsView.tsx:328-417` (程序标签页 JSX)

**Interfaces:**
- Consumes: `t('tierInstant')`, `t('tierSaveRequired')`, `t('tierRestartRequired')` (Task 1 产出); `handleProgramSave`, `handleAutoStartToggle`, `handlePortSaveAndRestart`, `handleDataPathSaveAndRestart` (已有); `schedulerStatus`, `refreshScheduler`, `cleaningUp` (已有)
- Produces: 无新接口，仅 UI 布局变更

- [x] **Step 1: 重构程序标签页 JSX 为三层布局**

将程序标签页（`{tab === 'program' && (` 到对应的 `)}`）的整个内容替换为以下三层布局：

```tsx
          {tab === 'program' && (
            <div className="flex-col" style={{ gap: 'var(--space-4)' }}>
              {/* Tier 1: 即时生效 */}
              <div>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierInstant')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('autoStart')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={settings.auto_start} onChange={handleAutoStartToggle} />
                    <span className="toggle-slider" />
                  </label>
                </div>
              </div>

              {/* Tier 2: 保存后生效 */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierSaveRequired')}</h4>
                <div className="form-row">
                  <label className="form-label">{t('defaultProxy')}</label>
                  <input className="input" placeholder="http://127.0.0.1:7890" value={settings.default_proxy || ''} onChange={e => setSettings({ ...settings, default_proxy: e.target.value })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('cacheTtl')}</label>
                  <input className="input" type="number" value={settings.cache_ttl_days} onChange={e => setSettings({ ...settings, cache_ttl_days: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('pauseTimeout')}</label>
                  <input className="input" type="number" value={settings.pause_timeout_hours} onChange={e => setSettings({ ...settings, pause_timeout_hours: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('gitPath')}</label>
                  <input className="input" placeholder="(use PATH)" value={settings.git_path || ''} onChange={e => setSettings({ ...settings, git_path: e.target.value })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('schedulerRunning')}</label>
                  <label className="toggle-switch">
                    <input type="checkbox" checked={schedulerStatus?.enabled ?? false} onChange={async () => {
                      if (schedulerStatus) {
                        await api.toggleScheduler(!schedulerStatus.enabled);
                        await refreshScheduler();
                      }
                    }} />
                    <span className="toggle-slider" />
                  </label>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('scheduledChecksumAction')}</label>
                  <select className="select" value={settings.scheduled_checksum_action || 'skip_mismatched'} onChange={e => setSettings({ ...settings, scheduled_checksum_action: e.target.value })}>
                    <option value="skip_mismatched">{t('skipMismatched')}</option>
                    <option value="overwrite">{t('overwriteFiles')}</option>
                    <option value="keep_existing">{t('keepExisting')}</option>
                  </select>
                  <span className="form-hint">{t('scheduledChecksumActionHint')}</span>
                </div>
                <div className="form-row">
                  <label className="form-label">{t('logRetentionDays')}</label>
                  <input className="input" type="number" value={settings.log_retention_days ?? 30} onChange={e => setSettings({ ...settings, log_retention_days: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('logRetentionCount')}</label>
                  <input className="input" type="number" value={settings.log_retention_count ?? 1000} onChange={e => setSettings({ ...settings, log_retention_count: Number(e.target.value) })} />
                </div>
                <div className="form-row">
                  <label className="form-label">{t('cleanupLogs')}</label>
                  <button className="btn" disabled={cleaningUp} onClick={async () => {
                    setCleaningUp(true);
                    try {
                      const res = await api.cleanupLogs();
                      onToast({ message: t('logsCleaned').replace('{count}', String(res.deleted)), type: 'success' });
                    } catch (e) {
                      onToast({ message: `${e instanceof Error ? e.message : String(e)}`, type: 'error' });
                    }
                    setCleaningUp(false);
                  }}>{cleaningUp ? t('saving') : t('cleanupLogs')}</button>
                </div>
                <div className="form-actions">
                  <button className="btn btn-primary" onClick={handleProgramSave} disabled={saving}>{saving ? t('saving') : t('save')}</button>
                </div>
              </div>

              {/* Tier 3: 需重启生效 */}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 'var(--space-4)' }}>
                <h4 className="mb-4" style={{ fontSize: 'var(--font-size-sm)', fontWeight: 600, color: 'var(--text-secondary)' }}>{t('tierRestartRequired')}</h4>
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
            </div>
          )}
```

- [x] **Step 2: 验证编译通过**

Run: `npm run build`
Expected: 编译成功

- [x] **Step 3: 提交**

```bash
git add frontend/src/components/SettingsView.tsx
git commit -m "feat(settings): restructure program tab into three effect tiers"
```

archived-with: 2026-09-01-settings-effect-tiers
---

### Task 5: 构建与回归验证

**Files:**
- 无新文件修改

**Interfaces:**
- Consumes: 所有前序 Task 的产出

- [x] **Step 1: 前端构建验证**

Run: `npm run build`
Expected: 编译成功，无错误

- [x] **Step 2: 后端构建验证**

Run: `cargo build --release`
Expected: 编译成功

- [x] **Step 3: 后端测试验证**

Run: `cargo test`
Expected: 全部测试通过，无回归

- [x] **Step 4: 提交**

如果发现任何需要修复的问题，修复后提交。如果全部通过，无需额外提交。
