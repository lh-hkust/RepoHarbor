# 目标

settings-batch2 是"设置整体优化"系列的第二个 change，聚焦三个领域：

1. **通知系统接线** — EventBroadcaster 基础设施、SSE 端点、前端 NotificationContext + NotificationDrawer 均已存在，但广播方法从未被业务逻辑调用，且 SSE 前端接收方式存在 bug 导致事件完全无法到达前端。本 change 将创建 TaskEvent→SystemEvent 桥接层、修复 SSE 接收、接通全部通知事件、实现服务端设置过滤。

2. **配置导入/导出安全化** — 导入/导出端点和前端 UI 已存在，但存在安全隐患（导入非事务性、API Key 可注入、凭据未脱敏、ConfigSettings 结构不完整、无值校验、无并发保护）。本 change 将补全导出范围、增加安全防护、实现事务性导入。

3. **工厂重置** — 完全不存在。本 change 将新建后端端点和前端多步确认 UI，支持一键清除所有数据恢复出厂状态。

# 范围

## 通知系统接线

### 架构：TaskEvent→SystemEvent 桥接层

同步事件触发点位于 `crates/core/src/task_manager.rs`（core crate），EventBroadcaster 位于 `crates/server/src/event_broadcaster.rs`（server crate）。Rust crate 依赖单向，core 不能依赖 server。

解决方案：在 server crate 创建桥接模块 `event_bridge.rs`，订阅 `TaskManager::subscribe()` 的 `TaskEvent` broadcast channel，将 `TaskEvent` 转换为 `SystemEvent` 并通过 `EventBroadcaster` 广播。桥接模块持有 `Arc<RwLock<Settings>>` 和 `EventBroadcaster` 引用，在转发时根据通知设置过滤。

### 新增 6 个广播方法

现有 EventBroadcaster 有 6 个方法（`broadcast_sync_started`、`broadcast_sync_completed`、`broadcast_sync_failed`、`broadcast_disk_warning`、`broadcast_dock_created`、`broadcast_dock_deleted`），均从未被调用。

新增 6 个方法：
- `broadcast_auth_failed` — 认证失败（token 过期、401/403）
- `broadcast_quota_exceeded` — API 配额超限
- `broadcast_sync_partial` — 调度器一轮 tick 部分成功部分失败
- `broadcast_release_found` — `list_releases` / `sync_releases` API 调用时发现新版本
- `broadcast_release_updated` — `sync_releases` API 调用时版本信息更新
- `broadcast_dock_status_changed` — dock 状态变化（复用现有 `dock_created`/`dock_deleted` 的语义，作为统一事件）

### 接通全部 11 个通知事件

通过桥接层接通 6 个现有方法 + 5 个新方法（不含 `dock_status_changed`，使用现有 `dock_created`/`dock_deleted`）：

**通过 TaskEvent 桥接触发的事件（6 个）：**
- `broadcast_sync_started` / `broadcast_sync_completed` / `broadcast_sync_failed` — 从 `TaskEvent::TaskStarted` / `TaskCompleted` 转换
- `broadcast_auth_failed` — 从 `TaskEvent::TaskCompleted` 且 `category == "auth"` 转换
- `broadcast_quota_exceeded` — 从 `TaskEvent::TaskCompleted` 且 `category == "quota"` 转换
- `broadcast_sync_partial` — 调度器一轮 tick 结束时，桥接模块汇总结果，若部分成功部分失败则触发

**在路由层直接触发的事件（5 个）：**
- `broadcast_disk_warning` — 在磁盘空间检查逻辑中调用
- `broadcast_dock_created` / `broadcast_dock_deleted` — 在 `docks.rs` 的 `create_dock` / `delete_dock` 中调用
- `broadcast_release_found` / `broadcast_release_updated` — 在 `releases.rs` 的 `list_releases` / `sync_releases` 中调用

### 服务端通知设置过滤

使用实际代码中的设置字段名（分类级别，非事件级别）：
- `notif_sync_events`（bool）— 过滤 sync_started/completed/failed/partial 类事件
- `notif_disk_warnings`（bool）— 过滤 disk_warning 事件
- `notif_auth_events`（bool）— 过滤 auth_failed/quota_exceeded 事件

过滤在桥接模块中实现：转发 `TaskEvent` → `SystemEvent` 前检查对应分类设置。前端已有的客户端过滤保留作为二级过滤（用户在通知抽屉中的开关）。

### SSE 前端修复

**Bug**：服务端发送命名事件 `Event::default().event("sync_started").data(payload)`，但前端用 `es.onmessage` 接收。SSE 规范中 `onmessage` 只接收无 event 字段的默认消息，命名事件必须用 `addEventListener("sync_started", handler)` 接收。当前所有 SSE 事件都无法到达前端。

**修复**：修改 `NotificationContext.tsx`，从 `es.onmessage` 改为按事件类型 `addEventListener`。同时修复 SSE 重连：移除 `es.onerror` 中的 `es.close()`，让 EventSource 原生自动重连生效。

## 配置导入/导出安全化

### 基础设施修复

**提取 `redact_credentials` 到公共模块**：将 `crates/core/src/git.rs` 中的私有函数 `redact_credentials` 提取到 `crates/core/src/utils.rs`，设为 `pub`，修复正则从 `r"https://[^@\s]+@"` 为 `r"(https?://)[^@\s]+@"` 以支持 `http://` 代理。

**新建 `require_localhost` axum middleware**：提取 `settings.rs:330` 和 `fs_open.rs:35` 中的内联 localhost 检查为可复用的 axum middleware layer，重构现有两处内联检查以保持一致性。

### 补全 ConfigSettings 结构

新增 16 个缺失字段（与 `Settings` 结构一致）：
`scheduled_checksum_action`、`api_quota_threshold`、`disk_space_threshold_gb`、`default_landing_page`、`runtime_config_retention_days`、`custom_primary_color`、`custom_secondary_color`、`custom_background_color`、`max_concurrent_syncs`、`sync_timeout_minutes`、`max_retry_attempts`、`notif_sync_events`、`notif_disk_warnings`、`notif_auth_events`、`notif_email_digest`、`scheduler_interval_secs`

移除 `Config` 上的 `#[serde(deny_unknown_fields)]`，改为容忍未知字段以支持向前兼容。

### 导出安全化

- 对 `default_proxy` 等 URL 字段调用 `redact_credentials`（`***@` 格式脱敏）
- 对 `api_key`：在 `export_config` 方法中构建 Config 副本，手动遮盖为"前 4 位 + `***`"（移除 `skip_serializing`，改为导出时手动替换副本中的值，不修改 `ConfigLlm` 的序列化属性）
- 导出 JSON 包含 `exportedAt` 时间戳字段

### 导入安全化

- **事务性导入**：将 `import_config` 的全部 delete + insert 操作包裹在数据库事务中（`db.begin_transaction()` → `commit()`/`rollback()`），要么全部成功，要么全部回滚
- **清理全部关联表**：导入时删除 `sync_items`、`destinations`、`schedules`、`run_logs`、`folder_groups`、`root_directories`、`git_repositories`、`dock_repositories`（按外键依赖顺序删除）
- **API Key 无条件忽略**：导入时**不写入** `llm_api_key` 字段，无论值是什么。API Key 只能通过 settings UI 手动设置
- **值校验**：导入时复用 settings handler 的校验逻辑（`git_path` 路径存在性、`log_auto_cleanup_interval` 范围、`listen_port` 范围、`default_proxy` URL 格式等）
- **并发保护**：在 `ConfigRepo` 上添加 `Mutex` 保护导入操作，防止并发导入交叉执行
- **导入预览（dry-run）**：POST `/api/config/preview` 返回字段级 diff（新增/修改/删除），包含 `old_value` 和 `new_value`（敏感字段脱敏后显示），不实际写入
- **导入前自动备份**：导入前自动保存当前配置到 `config-backup-{timestamp}.json`，存放在数据库文件同目录下，备份失败时中止导入
- **导入确认对话框**：前端在执行导入前弹出 MUI Dialog，显示预览结果（变更字段数 + 分类列表），用户确认后才执行

## 工厂重置

### 后端端点

- POST `/api/settings/factory-reset`，使用 `require_localhost` middleware
- **重置前检查**：检查 `task_manager.running_count() == 0`，否则返回 409 Conflict
- **重置前备份**：自动备份当前配置到 `factory-reset-backup-{timestamp}.json`
- **事务清空**：在数据库事务中按外键依赖顺序清空全部 14 张表：
  1. `sync_tasks` 2. `run_logs` 3. `schedules` 4. `destinations` 5. `dock_repositories` 6. `sync_items` 7. `folder_groups` 8. `root_directories` 9. `docks` 10. `git_repositories` 11. `storage_snapshots` 12. `storage_stats_cache` 13. `platform_tokens` 14. `settings`
- **特殊处理**：清空 `storage_stats_cache` 后重新插入 `id=1` 默认行
- **重置后重启**：设置 `shutdown_flag`，等待 graceful shutdown 后由新进程重新绑定端口。前端显示重启提示，使用轮询重连（而非假设同端口）
- **文件系统清理**：清空 `data_dir/cache/` 目录内容

### 前端 UI

- 多步确认 Dialog（2 步：影响列表 → 输入 "RESET" 确认词），参考现有 `confirmNonEmpty` Dialog 模式
- 确认词大小写不敏感（`eq_ignore_ascii_case`）
- 重置后显示备份文件路径，提供恢复指引
- 所有新增 UI 元素提供 i18n keys（en + zh-CN）

# 非目标

- 邮件通知摘要功能
- 通知服务端持久化（通知仅在当前服务器会话有效，前端 localStorage 持久化保留不变）
- 设置页面标签页结构调整（batch1 已完成标签页内内容的置灰、脱敏等，结构本身在 batch1 之前就已存在）
- Webhook 通知
- 配置 schema 版本迁移工具（但需确保 ConfigSettings 补全后向后兼容旧版导出文件）
- 日志配置增强
- 通知中心 UI 重设计（现有 NotificationDrawer 足够）
- 工厂重置后清理 dock 路径下的实际文件（git 仓库、release 文件）—— 仅清理数据库记录
- 远程执行工厂重置（localhost-only 是安全限制，反向代理/隧道场景不支持）

# 验收示例

## 通知事件广播

- **A1**: 触发仓库同步时，SSE 流推送 `sync_started` 事件，前端 `NotificationContext` 通过 `addEventListener("sync_started", ...)` 接收并显示通知
- **A2**: 仓库同步成功完成时，SSE 流推送 `sync_completed` 事件
- **A3**: 仓库同步失败时，SSE 流推送 `sync_failed` 事件
- **A4**: 认证失败时（token 过期、401/403），SSE 流推送 `auth_failed` 事件
- **A5**: API 配额超限时，SSE 流推送 `quota_exceeded` 事件
- **A6**: `list_releases` API 发现新版本时，SSE 流推送 `release_found` 事件
- **A7**: `sync_releases` API 更新版本信息时，SSE 流推送 `release_updated` 事件
- **A8**: 调度器一轮 tick 中部分 item 成功部分失败时，SSE 流推送 `sync_partial` 事件（包含成功/失败计数）
- **A9**: 磁盘空间不足时，SSE 流推送 `disk_warning` 事件
- **A10**: 创建 dock 时推送 `dock_created` 事件，删除 dock 时推送 `dock_deleted` 事件
- **A11**: `notif_sync_events=false` 时，sync 类事件不被广播（桥接模块过滤）
- **A12**: `notif_auth_events=false` 时，auth_failed 和 quota_exceeded 事件不被广播
- **A13**: `notif_disk_warnings=false` 时，disk_warning 事件不被广播

## SSE 前端修复

- **A14**: SSE 前端使用 `addEventListener` 按事件类型接收命名事件（不再使用 `onmessage`）
- **A15**: SSE 连接断开后自动重连（移除 `es.close()`，EventScope 原生重连生效）

## 配置导出完整性和安全

- **A16**: 导出的配置 JSON 包含全部设置项（含 16 个新增字段的 dock、notification、ui、sync 等分类）
- **A17**: 导出的配置中代理 URL 凭据被脱敏为 `***@` 格式（支持 `http://` 和 `https://`）
- **A18**: 导出的配置中 API Key 被遮盖（前 4 位 + `***`），导出 JSON 包含 `exportedAt` 时间戳
- **A19**: 导入预览端点 POST `/api/config/preview` 返回字段级 diff（新增/修改/删除），包含 old_value 和 new_value（敏感字段脱敏后显示）
- **A20**: 导入执行前前端弹出确认 Dialog，显示变更字段数和分类列表
- **A21**: 导入前自动备份当前配置到 `config-backup-{timestamp}.json`，备份失败时中止导入
- **A22**: 导入操作在数据库事务中执行，中途失败自动回滚
- **A23**: 导入时清理全部关联表（destinations、schedules、run_logs、dock_repositories 等），不留孤立记录
- **A24**: 导入时**无条件忽略** `llm_api_key` 字段（无论值格式），API Key 只能通过 settings UI 设置
- **A25**: 导入时校验字段值（`git_path` 路径存在、`listen_port` 范围、`default_proxy` URL 格式等），非法值返回错误

## 工厂重置

- **A26**: POST `/api/settings/factory-reset` 返回 200 并触发服务器重启（仅 localhost 请求，非 localhost 返回 403）
- **A27**: 重置前检查 `running_count() == 0`，有运行中任务时返回 409 Conflict
- **A28**: 重置前自动备份当前配置到 `factory-reset-backup-{timestamp}.json`
- **A29**: 全部 14 张表清空操作在数据库事务中执行，要么全部成功要么全部回滚
- **A30**: 重置后数据库所有表为空，`settings` 表恢复为 `Settings::default()` 值，`storage_stats_cache` 重新插入 `id=1` 默认行
- **A31**: 重置后 `data_dir/cache/` 目录被清空
- **A32**: 前端工厂重置 UI 要求 2 步确认（影响列表 → 输入 "RESET" 确认词，大小写不敏感）
- **A33**: 重置后前端显示备份文件路径，提供恢复指引

## i18n

- **A34**: 所有新增 UI 元素（工厂重置 Dialog、导入预览 Dialog、确认词输入框）有对应的 i18n keys（en + zh-CN）

# 约束与不变量

1. 通知事件不持久化，仅在当前服务器会话内有效。前端 localStorage 持久化保留不变（最多 50 条）
2. SSE 连接断开后 EventScope 原生自动重连，重连期间事件可能丢失（可接受）
3. 配置导入不会导入 API Key（导出时遮盖，导入时无条件忽略）
4. 工厂重置不可逆，执行前必须自动备份配置
5. 工厂重置仅允许 localhost 请求（安全限制，不支持反向代理/隧道场景）
6. 导入预览端点 `/api/config/preview` 不需要 localhost 保护（非破坏性操作）
7. 通知设置过滤在 server crate 的桥接模块中实现（分类级别：sync/disk/auth），前端客户端过滤保留作为二级过滤
8. 导出/导入使用 JSON 格式，ConfigSettings 补全后向后兼容旧版导出文件（新字段使用 `#[serde(default)]`）
9. 不修改 batch1 已完成的设置页面标签页内容
10. 工厂重置仅清理数据库记录和缓存文件，不删除 dock 路径下的实际文件
11. 导入操作使用 `Mutex` 保护，防止并发导入交叉执行
12. 导入和工厂重置的表清空操作均在数据库事务中执行

# 决策

- **D1 通知接线范围**：接通全部 11 个事件（6 个现有方法接通 + 5 个新方法新增）。不新增 `dock_status_changed` 方法，使用现有 `dock_created`/`dock_deleted`。
- **D2 桥接架构**：在 server crate 创建 `event_bridge.rs` 模块，订阅 `TaskManager::subscribe()` 的 `TaskEvent`，转换为 `SystemEvent` 并通过 `EventBroadcaster` 广播。桥接模块持有 `Arc<RwLock<Settings>>` 引用，在转发时根据 `notif_*` 设置过滤。不修改 core crate 的 TaskManager。
- **D3 通知过滤粒度**：使用实际代码中的分类级别设置字段（`notif_sync_events`、`notif_disk_warnings`、`notif_auth_events`），非事件级别。一个分类关闭则该分类下所有事件不被广播。前端客户端过滤保留作为二级过滤。
- **D4 导出范围**：导出全部设置项，ConfigSettings 补全 16 个缺失字段至与 Settings 一致。移除 `Config` 的 `deny_unknown_fields` 以支持向前兼容。
- **D5 导入预览**：POST `/api/config/preview` 接收与导入相同的 body，返回字段级 diff（新增/修改/删除），包含 `old_value` 和 `new_value`（敏感字段脱敏后显示），不实际写入。
- **D6 导入确认对话框**：前端导入前弹出 MUI Dialog，显示预览结果（变更字段数 + 分类列表），用户确认后才执行导入。
- **D7 凭据脱敏**：导出时对 `default_proxy` 等 URL 字段调用 `redact_credentials`（提取到 `crates/core/src/utils.rs`，修复正则支持 `http://` 和 `https://`）。
- **D8 API Key 保护**：导出时在 `export_config` 方法中构建 Config 副本，手动遮盖 API Key（前 4 位 + `***`），不修改 `ConfigLlm` 的 `skip_serializing` 属性。导入时**无条件忽略** `llm_api_key` 字段，API Key 只能通过 settings UI 手动设置。
- **D9 导入前备份**：导入前自动保存当前配置到 `config-backup-{timestamp}.json`，存放在数据库文件同目录下。备份失败时中止导入。备份文件包含完整 `export_config` 输出。
- **D10 导入事务和清理**：导入操作在数据库事务中执行。清理全部关联表（sync_items、destinations、schedules、run_logs、folder_groups、root_directories、git_repositories、dock_repositories），按外键依赖顺序删除。使用 `Mutex` 防止并发导入。
- **D11 导入值校验**：导入时复用 settings handler 的校验逻辑（`git_path` 路径存在、`listen_port` 范围 1024-65535、`log_auto_cleanup_interval` 范围 ≥60 或 =0、`default_proxy` URL 协议为 http/https/socks5），非法值返回 422 错误。
- **D12 工厂重置机制**：事务清空 14 张表 → 重新插入 `storage_stats_cache` 默认行 → 清空 cache 目录 → graceful shutdown → 新进程重启。不删除数据库文件本身。
- **D13 工厂重置排他**：重置前检查 `running_count() == 0`，否则返回 409 Conflict。用户需等待或取消运行中任务。
- **D14 工厂重置确认**：前端 2 步确认（影响列表 Dialog → 输入 "RESET" 确认词），确认词大小写不敏感（`eq_ignore_ascii_case`）。参考现有 `confirmNonEmpty` Dialog 模式。
- **D15 sync_partial 触发条件**：调度器一轮 tick 结束时，桥接模块汇总该 tick 内所有 item 的结果，若部分成功部分失败则触发 `sync_partial`（包含成功/失败计数）。全部成功触发 `sync_completed`，全部失败触发 `sync_failed`。
- **D16 release 事件触发**：`list_releases` API 返回新版本时触发 `release_found`，`sync_releases` API 更新版本信息时触发 `release_updated`。不新增后台自动检查逻辑。
- **D17 require_localhost middleware**：新建 axum middleware layer，提取 `settings.rs:330` 和 `fs_open.rs:35` 的内联检查，重构为统一实现。工厂重置端点使用此 middleware。
- **D18 schema 兼容**：ConfigSettings 补全 16 个字段均使用 `#[serde(default)]`，旧版导出文件（schemaVersion 4）导入时新字段使用默认值，保持向后兼容。不升级 schemaVersion。

# 待解决问题

1. **服务器重启端口竞争**：新进程 spawn 后尝试绑定端口，旧进程 graceful shutdown 最多 30 秒后才释放端口。新进程可能绑定到不同端口。计划：前端使用端口轮询重连（从配置端口开始尝试 100 个端口），与现有 `bind_available_port` 逻辑配合。需在 Build 阶段验证此方案可行性。
2. **EventBroadcaster broadcast channel 容量**：当前容量 100，高频事件时可能 `Lagged` 丢事件。可接受，但需在 Build 阶段确认事件频率。
3. **工厂重置后 `theme` 从 "light" 变为 None**：`Settings::default()` 中 `theme` 为 `None`。UI 需处理 `None` 主题回退到默认值。可接受。
4. **`platform_tokens` 清空后平台认证失效**：用户需重新配置 GitHub/GitLab tokens。这是预期行为，前端需在重置后提示。

# 验证预期

- Shape 确认后进入 Build 阶段
- Build 完成后 34/34 验收项通过
- 交叉检视无严重问题
- 集成测试通知事件推送正常
- 集成测试配置导入/导出安全
- 集成测试工厂重置流程完整
