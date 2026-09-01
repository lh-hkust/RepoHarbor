---
comet_change: settings-effect-tiers
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-01-settings-effect-tiers
status: final
---

# Design Doc: settings-effect-tiers

## 概述

将 RepoHarbor 设置界面按设置项生效时机（即时/保存后/需重启）重组为三层结构，让用户直观了解每项设置的生效方式。

## 当前状态

`SettingsView.tsx`（629 行）有 4 个标签页：

| 标签页 | 当前内容 | 保存方式 |
|--------|---------|---------|
| 程序 | proxy, cache, pause_timeout, git_path, scheduler, checksum, log_retention, cleanup_logs + auto_start, listen_port, db_path | 底部统一保存按钮 (`handleSave`) |
| 渡口 | Dock 管理 | 各自保存 |
| 外观 | theme, language, font_size | 保存按钮 (`handleAppearanceSave`) |
| 高级 | LLM 设置, 配置导入/导出 | 底部统一保存按钮 (`handleSave`) |

**问题**：`handleSave` 同时提交所有字段（包括 theme/language/font_size），用户不清楚哪些设置需要重启。

## 设计决策

### D1: theme/language/font_size 保留在"外观"标签页

**选择**：保留在"外观"标签页，改为 onChange 即时保存
**替代方案**：移到"程序"标签页统一管理
**理由**：
- 外观设置放在"外观"标签页是直觉位置
- 最小化改动，不影响用户习惯
- "程序"标签页 Tier 1 区域仅 auto_start 也可接受

### D2: 即时保存实现

新增 `handleInstantSave(key, value)` 函数：
1. 记录旧值
2. 更新本地 state（即时应用前端变更）
3. 调用 `PUT /api/settings` 持久化
4. 失败时回滚 UI state 并 toast 提示
5. 成功时无 toast（避免频繁打扰）

theme 即时应用：切换 `data-theme` 属性
language 即时应用：调用 `setLang()` 切换 i18n 实例
font_size 即时应用：切换 `data-font-size` 属性

### D3: "程序"标签页三层布局

```
── 即时生效 ──
  auto_start (toggle, 已有 handleAutoStartToggle)

── 保存后生效 ──
  default_proxy (input)
  cache_ttl_days (number input)
  pause_timeout_hours (number input)
  git_path (input)
  scheduler (toggle, 已有即时保存)
  scheduled_checksum_action (select)
  log_retention_days (number input)
  log_retention_count (number input)
  cleanup_logs (button, 已有即时执行)
  [保存按钮] ← handleProgramSave

── 需重启生效 ──
  listen_port (input + 保存并重启按钮)
  db_path (input + 浏览 + 保存并迁移按钮)
```

注意：scheduler toggle 和 cleanup_logs 按钮已有即时执行逻辑，不归入 Tier 2 保存按钮。它们在视觉上放在 Tier 2 区域，但交互保持不变。

### D4: 拆分 handleSave

当前 `handleSave` (line 165) 提交所有字段。拆分为：

**`handleProgramSave`**：仅提交程序页 Tier 2 字段
```ts
{ default_proxy, cache_ttl_days, pause_timeout_hours, git_path,
  scheduled_checksum_action, log_retention_days, log_retention_count }
```

**`handleAdvancedSave`**：仅提交高级页 LLM 字段
```ts
{ llm_api_format, llm_endpoint, llm_model, llm_api_key }
```

从两个函数中移除 `theme`, `language`, `font_size`（已改为即时保存）。

删除 `handleAppearanceSave` 函数（不再需要）。

### D5: 视觉分层

用 `border-top: 1px solid var(--border)` 分隔线区分三个层级，与 runtime-settings 已有模式一致。每个层级区域前添加小标题（如"即时生效"、"保存后生效"、"需重启生效"）。

## 影响范围

| 文件 | 改动 |
|------|------|
| `frontend/src/components/SettingsView.tsx` | 主要重构：新增 handleInstantSave、拆分 handleSave、重组布局 |
| `frontend/src/i18n.ts` | 新增层级标题文案、即时保存失败文案 |

后端无变更。API 无变更。

## 测试策略

1. `cargo test` — 后端无变更，确保 229 测试不回归
2. `npm run build` — 前端编译通过
3. 手动验证：
   - theme 切换即时生效 + 刷新后保持
   - language 切换即时生效 + 刷新后保持
   - font_size 切换即时生效 + 刷新后保持
   - Tier 2 批量保存正常工作
   - Tier 3 保存并重启正常工作
   - 即时保存失败时 UI 回滚

## 风险

- **onChange 频繁调用**：API 是本地调用，延迟极低，首次实现不加 debounce
- **UI state 不一致**：保存失败时回滚 UI state 到旧值
- **scheduler toggle 归属**：scheduler 已有即时执行逻辑，视觉上放在 Tier 2 区域但交互不变

