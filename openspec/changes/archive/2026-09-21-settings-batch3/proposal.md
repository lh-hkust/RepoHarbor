## Why

设置页面标签页结构混乱（5-10个文件需要结构性重组）、日志配置不足（无级别控制、无文件路径配置、无轮转）、无 Webhook 通知功能、通知系统 SSE 端到端需完善（SSE 端点已存在但通知历史和抽屉 UI 需增强）。这些问题需要在前两批修复基础上开展，因为标签页重构依赖 LLM 置灰完成，日志配置建议在标签页重构后进行。

> **注**：SSE 基础设施已存在（`crates/server/src/routes/events.rs` 已实现 `/api/events/stream` 端点，`NotificationContext.tsx` 已通过 `EventSource` 连接）。本批次不新增 SSE 端点，而是完善通知历史持久化和抽屉 UI。与 `file-logging` OpenSpec 变更存在重叠（文件日志 + tracing-appender），建议合并或明确分工。

## What Changes

### 标签页重构（C10）

- 设置页面标签页结构重组 — 当前 `SettingsView.tsx:20` 定义 `TabName = 'general' | 'sync' | 'docks' | 'advanced'`，需重新分组
- 合并相关设置到逻辑分组
- 减少标签页数量，改善导航
- 影响文件：`SettingsView.tsx`（主文件）、`SetupWizard.tsx`（向导引用设置组件）、`i18n.ts`（分区标题）、可能的子组件拆分（如 `GeneralTab.tsx`、`SyncTab.tsx` 等新文件）

### 日志配置增强（合并组6）

> **内部依赖**：C10（标签页重构）完成后才能开始，因为日志配置 UI 需要放置在重构后的标签页结构中。

- 日志级别可配置（debug/info/warn/error）— 需重构 `main.rs:54` 的 `tracing_subscriber::fmt().init()` 为 `reload::Layer`，支持运行时动态修改
- 日志文件路径配置
- 日志轮转（按大小/时间）— 需在 `Cargo.toml` 添加 `tracing-appender = "0.3"` 依赖
- 与 `file-logging` 变更协调：`file-logging` 已覆盖文件日志基础设施，本项侧重用户可配置的日志级别和路径

### Webhook 通知（F6）

- Webhook URL 配置
- 事件触发 Webhook 推送 — 需 `tokio::spawn` 异步分发，避免阻塞任务管理器
- 支持自定义 payload 模板（简单 JSON 替换：`{event_type}`、`{timestamp}`、`{data}`）
- 重试策略：3次指数退避，10秒超时
- Webhook URL 存储安全（URL 可能含 auth token，应使用 Batch1 的安全存储）
- `reqwest` 已在 `Cargo.toml` 中，无需新增依赖

### 通知系统端到端完善（U03）

> **注**：SSE 端点已存在于 `routes/events.rs`，`NotificationContext.tsx` 已连接。本项是完善而非新建。

- 通知历史持久化（当前 `NotificationContext` 仅内存存储，需新增 DB 表或日志机制）
- `frontend/src/components/NotificationDrawer.tsx`（249行，已存在）UI 完善
- 确保 Batch2 的 C5（EventBroadcaster 调用接通）完成后，事件能通过现有 SSE 管道流转

## Capabilities

### Modified Capabilities

- `runtime-settings`: 新增标签页结构、日志配置、Webhook 通知、通知历史持久化

## Impact

- **前端**：`SettingsView.tsx`（标签页重构 + 日志配置 UI + Webhook 配置）、`NotificationDrawer.tsx`（UI 完善）、`NotificationContext.tsx`（通知历史处理）、`i18n.ts`（新分区标题）
  > SettingsView.tsx 在全部4个批次中均被修改。本批次负责：标签页重构 + 日志配置 UI + Webhook 配置区域。
- **后端**：`crates/server/src/routes/settings.rs`（日志配置 + Webhook 配置）、`crates/server/src/routes/events.rs`（完善 SSE 端点）、`crates/server/src/routes/mod.rs`（新路由注册）、`crates/server/src/event_broadcaster.rs`（新事件类型广播方法）、`crates/core/src/task_manager.rs`（新事件广播调用）、`crates/server/src/main.rs`（tracing 初始化重构为 reload::Layer）、`crates/core/src/models.rs`（新增 `log_level`、`log_file_path`、`webhook_url` 等字段）
- **新增**：Webhook 推送模块（`tokio::spawn` + `reqwest` 异步分发）、通知历史持久化模块
- **依赖**：`Cargo.toml` 添加 `tracing-appender = "0.3"`
- **测试**：标签页结构测试、日志级别切换测试、Webhook 推送测试（重试/超时/payload 模板）、SSE 事件流测试、通知历史持久化测试

## Dependencies

- **依赖第一批**：合并组1（LLM 置灰后标签页重构）、合并组9（术语统一后标签页标题）
- **依赖第二批**：C5（通知系统接通后 SSE 端到端完善）、EventBroadcaster 架构变更
- **内部序列化**：C10（标签页重构）必须先完成，合并组6（日志配置）才能开始
- **与 `file-logging` 变更协调**：文件日志基础设施由 `file-logging` 负责，本批次侧重用户可配置项

## Downstream Dependencies

- **Batch 4** 依赖本批次的 C10（标签页重构完成后视觉打磨）

## Estimated Effort

~9 人天（可3人并行，约3天完成）

> 注：C10→合并组6 内部序列化降低有效并行度，实际可能需要4天。
