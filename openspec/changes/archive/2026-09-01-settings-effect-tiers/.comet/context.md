# Comet Design Handoff

- Change: settings-effect-tiers
- Phase: design
- Mode: compact
- Context hash: be84bc89e15090321f7c3c1fe0f2d1501606110e158a60c2b6d76f2d7dc3a3b7

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/settings-effect-tiers/proposal.md

- Source: openspec/changes/settings-effect-tiers/proposal.md
- Lines: 1-30
- SHA256: fca4b1ce67e52b0c0cde48d49ee8933bacdcda669e4dbb16cdad27eb5c14ef4d

```md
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

```

## openspec/changes/settings-effect-tiers/design.md

- Source: openspec/changes/settings-effect-tiers/design.md
- Lines: 1-65
- SHA256: cab266a705ebf6ff0cee007a2b551d5bcf5aa4fb06a6d895d025fdaa645c87c4

```md
## Context

RepoHarbor 的 `SettingsView.tsx` 有 4 个标签页（程序、渡口、外观、高级）。"程序"标签页有一个统一的"保存"按钮，所有设置项共用此按钮。"外观"标签页的 theme/language/font_size 也通过"高级"标签页的保存按钮保存。

不同设置项的生效时机不同：
- 即时生效（theme/language/font_size/auto_start）：前端切换即可，后端只做持久化
- 保存后生效（proxy/cache_ttl/git_path/llm_*/log_retention_*等）：写入 DB 后下次操作时生效
- 需重启生效（listen_port/db_path）：端口绑定和数据库连接在启动时完成

统一保存按钮无法反映这种差异，用户不清楚哪些设置需要重启。

`runtime-settings` change 已实现 Tier 3（需重启生效）的 UI 和逻辑。本 change 在此基础上重组 Tier 1 和 Tier 2 的交互。

## Goals / Non-Goals

**Goals:**
- theme/language/font_size 改为 onChange 即时保存，无需点击保存按钮
- "程序"标签页按生效层级分组显示设置项
- 用视觉分隔（分隔线/卡片）区分三个层级
- 即时生效项修改后显示成功/失败反馈

**Non-Goals:**
- 不改变后端 API（`PUT /api/settings` 仍接受部分字段更新）
- 不新增设置项
- 不改变设置存储方式（SQLite key-value）
- 不修改配置导入/导出 JSON 格式
- 不实现 Linux 的 systemd 自启管理

## Decisions

### D1: theme/language/font_size 改为 onChange 即时保存

**选择**：用户修改后立即调用 `PUT /api/settings` 保存，前端即时应用变更
**替代方案**：保留保存按钮，仅重组布局
**理由**：
- theme/language/font_size 是纯前端变更（CSS 类、i18n 实例、CSS 变量），即时保存无副作用
- 消除"外观"标签页和"高级"标签页之间的保存按钮耦合
- 与 auto_start 的 onChange 行为一致

### D2: theme/language/font_size 位置在 design 阶段决定

**选择**：保留在"外观"标签页还是移到"程序"标签页的"即时生效"区域，在 Superpowers Design Doc 阶段决定
**替代方案**：现在固定位置
**理由**：两种方案各有优劣（外观设置放"外观"标签页更直觉，但放"程序"标签页可以统一管理所有即时生效项），需要更详细的 UX 分析

### D3: Tier 2 项共用一个保存按钮

**选择**：所有 Tier 2 项共用一个"保存"按钮，点击后批量提交
**替代方案**：每项各自有保存按钮
**理由**：
- Tier 2 项通常一起修改（如配置代理和缓存）
- 批量提交减少 API 调用
- 与当前行为一致，减少迁移成本

### D4: 视觉分层用分隔线

**选择**：用 `border-top` 分隔线将三个层级分开
**替代方案**：用卡片（Card）组件包裹
**理由**：分隔线更轻量，与现有 UI 风格一致（runtime-settings 已用此模式）

## Risks / Trade-offs

- **[风险] onChange 频繁调用 API** → 用户快速切换 theme 时会多次调用 `PUT /api/settings`。缓解：可加 debounce，但首次实现不加（API 是本地调用，延迟极低）
- **[风险] 即时保存失败时 UI 状态不一致** → 前端已切换但后端保存失败。缓解：保存失败时回滚 UI 状态并显示错误提示
- **[权衡] 重组布局可能影响用户习惯** → 现有用户习惯了统一保存按钮。缓解：保留 Tier 2 的保存按钮行为不变，仅新增 Tier 1 的即时保存

```

## openspec/changes/settings-effect-tiers/tasks.md

- Source: openspec/changes/settings-effect-tiers/tasks.md
- Lines: 1-30
- SHA256: c0632ff278c3852befc19e2cbc8c520c93cc2da5faa7c495029fc02bff40cdd5

```md
## 1. Tier 1 即时保存 — theme/language/font_size

- [ ] 1.1 为 theme/language/font_size 添加 onChange 即时保存逻辑：修改后立即调用 `PUT /api/settings` 持久化，前端即时应用变更
- [ ] 1.2 移除 theme/language/font_size 对"高级"标签页保存按钮的依赖
- [ ] 1.3 添加即时保存成功/失败的 UI 反馈（成功不弹 toast，失败回滚 UI 状态并显示错误提示）
- [ ] 1.4 验证 theme 切换即时生效且已持久化（刷新页面后保持选择）
- [ ] 1.5 验证 language 切换即时生效且已持久化
- [ ] 1.6 验证 font_size 切换即时生效且已持久化

## 2. 设置界面三层分组布局

- [ ] 2.1 在"程序"标签页中按 Tier 1/Tier 2/Tier 3 分组展示设置项
- [ ] 2.2 用 `border-top` 分隔线区分三个层级区域
- [ ] 2.3 Tier 1 区域（auto_start、theme、language、font_size）不显示保存按钮
- [ ] 2.4 Tier 2 区域显示一个共享的保存按钮（保留现有 handleSave 逻辑）
- [ ] 2.5 Tier 3 区域（listen_port、db_path）保留各自的"保存并重启"/"保存并迁移"按钮
- [ ] 2.6 验证三个层级视觉分隔清晰，布局不溢出

## 3. i18n 文案

- [ ] 3.1 在 i18n.ts 中添加三个层级的标题文案（zh-CN 和 en-US）
- [ ] 3.2 添加即时保存失败时的错误提示文案
- [ ] 3.3 验证中英文切换后层级标题正确显示

## 4. 构建与测试

- [ ] 4.1 `npm run build` 前端构建通过
- [ ] 4.2 `cargo build --release` 后端构建通过
- [ ] 4.3 `cargo test` 全部测试通过
- [ ] 4.4 手动验证：theme/language/font_size 即时保存、Tier 2 批量保存、Tier 3 重启生效均正常工作

```

## openspec/changes/settings-effect-tiers/specs/config-management/spec.md

- Source: openspec/changes/settings-effect-tiers/specs/config-management/spec.md
- Lines: 1-91
- SHA256: 38c481ffddc3fa5fd9d4e4fe84226fe0bf53dd4e3e1fd48e796e6b966e18af99

[TRUNCATED]

```md
## MODIFIED Requirements

### Requirement: Extended settings

系统 SHALL 支持以下扩展设置项：`theme`（界面主题，默认 system）、`language`（界面语言，默认 zh-CN）、`font_size`（字体大小，默认 medium）、`cache_ttl_days`（缓存保留天数，默认 7）、`db_path`（数据库路径，默认平台数据目录）、`pause_timeout_hours`（异常暂停超时小时数，默认 24）、`listen_port`（监听端口，默认 8080）、`auto_start`（开机自启，默认 false）、`default_proxy`（默认代理地址）、`git_path`（Git 可执行文件路径）、`llm_api_url`（LLM API 地址）、`llm_api_key`（LLM API 密钥）、`llm_model`（LLM 模型名称）、`log_retention_days`（日志保留天数）、`scheduled_checksum_action`（定时校验动作）。系统 SHALL 按生效层级将设置项分为三层：Tier 1 即时生效（`theme`、`language`、`font_size`、`auto_start`）、Tier 2 保存后生效（`default_proxy`、`cache_ttl_days`、`pause_timeout_hours`、`git_path`、`llm_api_url`、`llm_api_key`、`llm_model`、`log_retention_days`、`scheduled_checksum_action`）、Tier 3 需重启生效（`listen_port`、`db_path`）。修改 `db_path` 时系统 SHALL 自动复制现有数据到新路径。修改 `listen_port` 时系统 SHALL 触发优雅重启。修改 `auto_start` 时系统 SHALL 动态修改注册表自启项。Tier 1 设置项修改后系统 SHALL 立即通过 `PUT /api/settings` 持久化，无需用户点击保存按钮。Tier 2 设置项修改后系统 SHALL 在用户点击保存按钮后批量持久化。

#### Scenario: Default data directory

- **WHEN** 系统首次启动且 db_path 未设置
- **THEN** 系统使用平台数据目录作为数据存储路径
- **AND** Windows 上为 %APPDATA%/repomirror/
- **AND** macOS 上为 ~/Library/Application Support/repomirror/
- **AND** Linux 上为 ~/.local/share/repomirror/

#### Scenario: Custom database path with data migration

- **WHEN** 用户在设置中修改 db_path 为自定义路径
- **THEN** 系统将数据库文件和缓存目录复制到新路径
- **AND** 更新 db_path 设置
- **AND** 在新路径重新打开数据库
- **AND** 提示用户需要重启服务

#### Scenario: Listen port configuration

- **WHEN** 用户修改 listen_port 设置
- **THEN** 系统触发优雅重启流程，在新端口上重新启动

#### Scenario: Auto-start toggle

- **WHEN** 用户修改 auto_start 设置
- **THEN** 系统动态添加或删除注册表自启项

#### Scenario: Cache TTL configuration

- **WHEN** 用户修改 cache_ttl_days 设置
- **THEN** 系统在下次缓存清理周期使用新的 TTL 值
- **AND** 已存在的缓存条目按新 TTL 重新计算过期时间

#### Scenario: Pause timeout configuration

- **WHEN** 用户修改 pause_timeout_hours 设置
- **THEN** 系统在下次暂停超时检查周期使用新的超时值
- **AND** 已存在的暂停状态按新超时重新计算

#### Scenario: Tier 1 instant save

- **WHEN** 用户修改 theme、language、font_size 或 auto_start 设置项
- **THEN** 前端立即调用 `PUT /api/settings` 持久化该设置项
- **AND** 前端即时应用变更（切换 CSS 类、切换 i18n 实例、调整 CSS 变量）
- **AND** 无需用户点击保存按钮
- **AND** 前端显示保存成功或失败的反馈

#### Scenario: Tier 1 save failure rollback

- **WHEN** Tier 1 设置项即时保存失败（如 API 返回错误）
- **THEN** 前端回滚 UI 状态到修改前的值
- **AND** 显示错误提示告知用户保存失败

#### Scenario: Tier 2 batch save

- **WHEN** 用户修改 Tier 2 设置项后点击保存按钮
- **THEN** 前端批量提交所有已修改的 Tier 2 设置项到 `PUT /api/settings`
- **AND** 保存成功后显示成功反馈
- **AND** 保存失败时保留用户修改并显示错误提示

## ADDED Requirements

### Requirement: Settings effect tier UI model

系统 SHALL 在设置界面中按生效层级（Tier 1 即时生效、Tier 2 保存后生效、Tier 3 需重启生效）分组展示设置项。每个层级 SHALL 用视觉分隔（分隔线）区分。Tier 1 区域 SHALL 不显示保存按钮。Tier 2 区域 SHALL 显示一个共享的保存按钮。Tier 3 区域的每个设置项 SHALL 各自显示"保存并重启"或"保存并迁移"按钮。

#### Scenario: Tier 1 area display

- **WHEN** 用户打开设置界面
- **THEN** Tier 1 设置项（theme、language、font_size、auto_start）显示在即时生效区域
- **AND** 该区域不显示保存按钮
- **AND** 该区域与其他层级用分隔线分开

#### Scenario: Tier 2 area display


```

Full source: openspec/changes/settings-effect-tiers/specs/config-management/spec.md
