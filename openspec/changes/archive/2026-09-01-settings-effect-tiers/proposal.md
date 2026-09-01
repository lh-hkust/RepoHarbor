## Why

RepoHarbor 的设置界面使用统一的"保存"按钮处理所有设置项，但不同设置项的生效时机不同（即时生效、下次操作生效、需重启生效）。统一保存按钮无法反映这种差异，用户不清楚哪些设置需要重启才能生效，哪些修改后立即生效。需要按生效层级重组设置界面，让用户直观了解每项设置的生效时机。

## What Changes

- 将 `theme`、`language`、`font_size` 从"保存后生效"改为 **onChange 即时保存**：用户修改后立即调用 `PUT /api/settings`，无需点击保存按钮
- 将"程序"标签页的设置项按生效层级分组：即时生效区、保存后生效区、需重启生效区
- 即时生效区：`auto_start`（已实现）、`theme`、`language`、`font_size` — 无保存按钮
- 保存后生效区：`default_proxy`、`cache_ttl_days`、`pause_timeout_hours`、`git_path`、`llm_*`、`log_retention_*`、`scheduled_checksum_action` — 共享一个保存按钮
- 需重启生效区：`listen_port`、`db_path`（已实现）— 各自有"保存并重启"按钮
- 用分隔线或卡片将三个层级视觉分开
- 不改变后端 API（`PUT /api/settings` 仍接受部分字段更新）

## Capabilities

### New Capabilities

（无新增能力 — 纯 UI 交互重构）

### Modified Capabilities

- `config-management`: 设置项的生效机制从"统一保存"改为按层级分组生效（Tier 1 即时保存、Tier 2 保存后生效、Tier 3 需重启生效）

## Impact

- **代码**：`frontend/src/components/SettingsView.tsx`（主要重构）、`frontend/src/i18n.ts`（新增层级标题文案）
- **API**：无变更（`PUT /api/settings` 仍接受部分字段更新）
- **依赖**：无新增依赖
- **用户体验**：设置修改后的生效行为更加直观，减少用户困惑
