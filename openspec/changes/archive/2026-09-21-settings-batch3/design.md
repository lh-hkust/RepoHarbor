---
comet_change: settings-batch3
role: technical-design
canonical_spec: openspec
---

## Context

当前设置页面有 4 个标签页（`general | sync | docks | advanced`），其中通知设置已置灰、LLM 设置已置灰。日志仅输出到控制台（`main.rs:54-60` 使用 `tracing_subscriber::fmt().with_env_filter(EnvFilter::from_default_env().add_directive(...)).init()`），无文件日志、无级别控制、无轮转。EventBroadcaster 已有 12 个广播方法 + 通用 `broadcast()` + `subscribe()`，SSE 端点 `/api/events/stream` 已存在，前端 `NotificationContext` 已连接 SSE 但通知仅存内存（localStorage 最多 50 条，无服务端持久化）。无 Webhook 推送功能。Settings struct 当前有 34 个字段。

前两批已完成：Batch1（LLM 置灰、OS 密钥库、运行时设置接线）、Batch2（通知系统接通、配置导入导出、工厂重置）。

## Goals / Non-Goals

**Goals:**
- 重组设置页面标签页结构，保持 4 个标签但重新分组，改善导航
- 实现日志级别运行时动态可配置（无需重启）
- 实现日志文件路径配置与轮转
- 实现 Webhook 通知配置与异步推送（含重试、SSRF 防护）
- 实现通知历史服务端持久化，重启后可恢复

**Non-Goals:**
- 不新增 SSE 端点（已有 `/api/events/stream`）
- 不负责文件日志基础设施的底层实现（由 `file-logging` 变更负责 tracing-appender 集成），本批次侧重用户可配置项
- 不做视觉打磨（Batch 4）
- 不做配置架构深层修复（Batch 4）
- 不实现邮件摘要通知（`notif_email_digest` 保持置灰）

## Decisions

### D1: 标签页重组方案 — 4→4 保持但重新分组

**决策**: 保持 4 个标签页，但重新分组内容。

**方案**:
```
general    → 通用（主题、语言、字体、默认入口、开机自启）
sync       → 同步（调度间隔、并发、超时、重试、缓存TTL、暂停超时、Git路径、代理、磁盘阈值）
docks      → Dock 管理（不变）
advanced   → 高级（端口、数据路径、日志配置、Webhook配置、LLM置灰区、配置导入导出、日志预览、工厂重置）
```

通知设置从 `general` 移到通知抽屉的设置面板中（已在 `NotificationDrawer` 中实现），`general` 标签不再显示通知开关。

**理由**: 减少标签页数量到 3 个会导致单个标签页过长；保持 4 个但重新分组更合理。通知设置已在抽屉中有独立面板，无需在设置页重复。

**备选方案**: 合并为 3 个标签页（`general | sync | advanced`，docks 合入 sync）。否决原因：Dock 管理是独立功能域，合并后标签页过长。

### D2: 日志级别动态修改 — tracing reload::Layer

**决策**: 使用 `tracing_subscriber::reload::Layer` 包装 `EnvFilter`，存储 `Handle` 在 `AppState` 中，设置变更时通过 Handle 动态修改日志级别。

**前置条件**: 需要在 workspace `Cargo.toml` 中为 `tracing-subscriber` 启用 `reload` feature（当前仅启用 `env-filter`）。

**当前状态**: `main.rs:54-60` 的 tracing 初始化代码为：
```rust
tracing_subscriber::fmt()
    .with_env_filter(
        EnvFilter::from_default_env()
            .add_directive("repoharbor_server=debug".parse().unwrap())
            .add_directive("tower_http=debug".parse().unwrap())
    )
    .init();
```

**架构**:
```
main.rs 初始化:
  1. 构建 EnvFilter，保留现有 per-crate 指令 (repoharbor_server, tower_http)
     并叠加用户配置的 log_level:
     EnvFilter::new(format!("repoharbor_server=debug,tower_http=debug,{}", user_level))
  2. 用 reload::Layer::new(filter) 包装
  3. 存储 reload::Handle 到 AppState (新增字段: pub log_filter_handle: Option<Handle<...>>)
  4. subscriber.with(reload_layer).init()

设置变更时:
  1. settings.rs update_settings 接收到 log_level 变更
  2. 构建 new EnvFilter (保留 per-crate 指令 + 新 log_level)
  3. 通过 state.log_filter_handle.reload(new_filter) 动态切换
  4. 如 reload() 失败，返回 HTTP 500，保持原级别不变
  5. 成功后广播 SSE settings_changed 事件
```

**理由**: `reload::Layer` 是 tracing-subscriber 官方支持的运行时切换方案，无需自定义 trait 实现。

**备选方案**: 重启服务生效。否决原因：用户体验差，且 spec 要求"无需重启"。

### D3: 日志文件路径与轮转 — 与 file-logging 协调

**决策**: 本批次在 `settings.rs` 和 `SettingsView.tsx` 中增加 `log_file_path`、`log_rotation_size_mb` 和 `log_rotation_count` 配置项。实际文件写入基础设施由 `file-logging` 变更的 `tracing-appender` 集成负责。本批次仅提供用户可配置的 UI 和 API 入口。

**分工**:
- `file-logging`: 添加 `tracing-appender` 依赖、实现 `RollingFileAppender` 集成、底层日志写入
- `settings-batch3`（本批次）: `log_level` 配置 UI + API、`log_file_path` 配置 UI + API、`log_rotation_size_mb` 配置 UI + API、`log_rotation_count` 配置 UI + API

**运行时行为**: 如 `file-logging` 未合并，`log_file_path` 设置存在但无实际效果。UI 不禁用该字段，但 API 保存值并在 `file-logging` 合并后生效。

**理由**: 避免两个变更重复实现文件日志基础设施。`file-logging` 已在 OpenSpec 中注册，有 9 个任务。

### D4: Webhook 推送 — 独立异步模块 + EventBroadcaster 订阅者

**决策**: 新建 `crates/server/src/webhook.rs` 模块，实现异步 Webhook 推送。参考现有 `event_bridge.rs` 模块作为架构先例（该模块将 task_manager 事件推入 broadcaster）。

**架构**:
```
EventBroadcaster.broadcast_*() 
  → broadcast::Sender::send() 
  → WebhookDispatcher (新模块, 持有 broadcast::Receiver)
  → tokio::spawn 异步推送
  → reqwest::Client POST (Content-Type: application/json)
  → 重试: 3次指数退避 (1s, 2s, 4s), 超时10s
```

**WebhookDispatcher 结构**:
```rust
pub struct WebhookDispatcher {
    client: reqwest::Client,
    // 持有 Arc<RwLock<Settings>> 引用，每次推送时读取最新 webhook_url
    settings: Arc<RwLock<Settings>>,
}
```

**webhook_url 更新机制**: WebhookDispatcher 持有 `Arc<RwLock<Settings>>` 引用，每次收到事件时从 Settings 读取最新 `webhook_url`。无需额外的 watch channel 或轮询机制。

**事件触发**: WebhookDispatcher 通过 `EventBroadcaster::subscribe()` 获取 `broadcast::Receiver`，在独立 `tokio::spawn` 任务中循环接收事件并异步推送。不阻塞 EventBroadcaster 的发送方。

**payload 模板**: 默认 JSON 格式 `{ "event_type": "{event_type}", "timestamp": "{timestamp}", "data": {data} }`。用户可通过 `webhook_payload_template` 设置项自定义模板（简单字符串替换）。模板存储在 Settings 中。

**SSRF 防护**: 保存 webhook_url 时验证：
- 仅允许 `http://` 或 `https://` 协议
- 解析 URL 的 host，拒绝指向私有 IP 地址段（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、127.0.0.0/8、169.254.0.0/16）
- 拒绝 `localhost` 主机名

**安全存储**: `webhook_url` 可能含 auth token，使用 Batch1 已实现的 keyring 安全存储。GET /api/settings 响应中仅返回 `webhook_configured: bool`，不返回完整 URL。

**URL 脱敏**: 推送失败日志中 URL 的 query string 脱敏（替换为 `?key=***`）。

**备选方案**: 在每个 `broadcast_*` 方法中直接调用 Webhook。否决原因：耦合 EventBroadcaster 与 Webhook 逻辑，违反单一职责。

### D5: 通知历史持久化 — 新增 DB 表 + API 端点 + 订阅者模式

**决策**: 新增 `notifications` 表存储通知历史，新增 API 端点供前端 CRUD 操作，使用订阅者模式持久化通知（而非修改 `EventBroadcaster::broadcast()` 方法）。

**DB Schema** (sea-orm migration):
- 迁移文件: `crates/core/src/db/migration/m20260917_notifications.rs`
- 在 `crates/core/src/db/migration/mod.rs` 的 `Migrator::migrations()` 中注册
- 使用 sea-orm 的 `Table::create()` API，不使用 raw SQL

```sql
CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,           -- UUID, 用于去重
    event_type TEXT NOT NULL,      -- sync_completed, disk_warning, etc.
    severity TEXT NOT NULL,        -- success, error, info, warning
    title TEXT NOT NULL,
    message TEXT NOT NULL,
    timestamp TEXT NOT NULL,       -- ISO 8601
    read INTEGER DEFAULT 0,        -- 0=unread, 1=read
    action_label TEXT,             -- optional
    action_route TEXT              -- optional
);
CREATE INDEX IF NOT EXISTS idx_notifications_timestamp ON notifications(timestamp DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_read ON notifications(read);
```

**通知持久化机制**: 创建 `NotificationPersistenceService`，通过 `EventBroadcaster::subscribe()` 获取 `broadcast::Receiver`，在独立 `tokio::spawn` 任务中循环接收事件并异步写入 DB。不修改 `EventBroadcaster::broadcast_*()` 方法。与 `WebhookDispatcher` 使用相同的订阅者模式。

**去重机制**: 通知 `id` 为 UUID，由 `EventBroadcaster` 生成。DB 表 `id` 为 PRIMARY KEY，INSERT OR IGNORE 防止重复。前端收到 SSE 事件时用 `id` 去重。

**通知保留策略**: 当通知数量超过 10000 条时，自动删除最旧的通知。清理在每次插入新通知后异步执行。

**API 端点**:
| Method | Route | Description | Success | Error |
|--------|-------|-------------|---------|-------|
| GET | `/api/notifications` | 获取通知历史（分页，支持 unread 过滤） | 200 | 400 (invalid params) |
| POST | `/api/notifications/:id/read` | 标记单条已读 | 200 | 404 (not found) |
| POST | `/api/notifications/read-all` | 标记全部已读 | 200 | 500 (DB error) |
| DELETE | `/api/notifications` | 清除全部通知 | 200 | 500 (DB error) |
| DELETE | `/api/notifications/:id` | 删除单条通知 | 200 | 404 (not found) |

**分页参数**: `limit`（默认 50，最大 200）、`offset`（默认 0）、`unread`（可选 bool 过滤）。

**前端变更**:
- `NotificationContext`: 初始化时从 GET `/api/notifications` 加载历史，SSE 事件仅更新内存（后端已持久化，前端不再 POST）
- `NotificationDrawer`: 已有 UI，适配从 API 加载的数据格式

**备选方案**: 在 `broadcast()` 方法中同步写 DB。否决原因：改变 `broadcast()` 方法职责，影响所有调用方。且 `broadcast_*()` 方法直接调用 `self.sender.send()`，绕过 `broadcast()`。

### D6: Settings 模型扩展

**决策**: 在 `Settings` struct（当前 34 个字段）中新增以下字段:

| 字段 | 类型 | 默认值 | 说明 |
|------|------|--------|------|
| `log_level` | `Option<String>` | `Some("info")` | debug/info/warn/error（建议后续重构为 enum） |
| `log_file_path` | `Option<String>` | `None` | 空则仅控制台输出 |
| `log_rotation_size_mb` | `Option<u32>` | `Some(10)` | 日志轮转大小阈值 |
| `log_rotation_count` | `Option<u32>` | `Some(5)` | 保留轮转文件数量 |
| `webhook_url` | `Option<String>` | `None` | Webhook URL（安全存储） |
| `webhook_payload_template` | `Option<String>` | `None` | 自定义 payload 模板（空则使用默认） |

在 `SettingsResponse` 中新增 `log_level`、`log_file_path`、`log_rotation_size_mb`、`log_rotation_count`、`webhook_configured: bool`、`webhook_payload_template`（不返回完整 `webhook_url`）。

在 `UpdateSettingsBody` 中新增对应可选字段。

**注**: Settings struct 已有 `log_retention_days`、`log_retention_count`、`log_auto_cleanup_interval` 字段（用于 DB 日志条目清理），与新增的 `log_rotation_*` 字段（用于文件日志轮转）语义不同，互不影响。

**注**: `SettingsResponse` 当前未包含 `runtime_config_retention_days` 字段（已有遗漏），本批次不修复此问题。

## Risks / Trade-offs

- **[R1] tracing reload::Layer 与 file-logging 变更冲突** → 两个变更都修改 main.rs tracing 初始化。Mitigation: 本批次仅添加 `log_level` 配置和 reload::Layer；file-logging 负责 file appender 集成。合并时协调初始化顺序：reload::Layer 包装 EnvFilter，file appender 作为独立层叠加。
- **[R2] WebhookDispatcher 订阅 broadcast channel 可能丢消息** → broadcast channel 的 lagged receiver 会丢消息（容量 100）。Mitigation: Webhook 推送是 best-effort 语义，丢失不致命；记录 lagged 警告日志，日志中 URL 脱敏。
- **[R3] 通知历史 DB 写入阻塞** → `NotificationPersistenceService` 中同步写 DB 会阻塞。Mitigation: 使用 `tokio::spawn` 异步写入，失败仅记录日志，不影响 SSE 推送。
- **[R4] 标签页重组影响其他批次的 SettingsView 修改** → SettingsView.tsx 在 4 个批次中都被修改。Mitigation: 本批次先完成标签页重组，其他批次在重组后的结构上增量修改。
- **[R5] webhook_url 安全存储与 file-logging 变更可能冲突** → 两个变更都修改 settings.rs。Mitigation: 使用 Git 合并解决冲突，保持字段独立。
- **[R6] SSRF 攻击风险** → 用户可配置指向内部服务的 webhook URL。Mitigation: 保存时验证 URL，拒绝私有 IP 地址段和 localhost。
- **[R7] 日志文件包含敏感数据** → 日志输出可能包含 API keys、tokens。Mitigation: 本批次不实现日志内容脱敏（属于 file-logging 变更范围），但记录为已知风险。
- **[R8] Windows 文件锁定导致轮转失败** → Windows 上打开的文件句柄阻止重命名。Mitigation: `tracing-appender` 的 rolling appender 有内置 Windows 处理；file-logging 变更负责此问题。
- **[R9] 通知历史无限增长** → 无保留策略时表无限增长。Mitigation: 实现 10000 条上限自动清理。
- **[R10] broadcast channel 饱和** → WebhookDispatcher（慢消费者）+ SSE 客户端 + NotificationPersistenceService 均订阅，高事件量下 channel 可能饱和。Mitigation: 所有订阅者使用 `tokio::spawn` 异步处理，Webhook 推送 best-effort 语义。
- **[R11] reload::Layer + tracing-appender 层组合** → file-logging 合并后层栈为 reload(EnvFilter) → file_appender → fmt。Mitigation: 合并时确保 reload 包装 EnvFilter 层，file_appender 作为独立层。

## Migration Plan

1. 在 workspace `Cargo.toml` 中为 `tracing-subscriber` 启用 `reload` feature
2. 新增 `notifications` 表的 sea-orm migration 文件（`m20260917_notifications.rs`），含索引
3. 新增 Settings 字段的 DB migration（INSERT 默认值）
4. 部署后首次启动自动迁移（Migrator::up），无需手动操作
5. 回滚: 恢复上一版本二进制，DB 表保留不影响旧版本运行
