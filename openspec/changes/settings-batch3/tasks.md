## 1. Settings 模型扩展与 DB Migration

- [x] 1.1 在 `crates/core/src/models.rs` 的 `Settings` struct 中新增 `log_level: Option<String>`、`log_file_path: Option<String>`、`log_rotation_size_mb: Option<u32>`、`log_rotation_count: Option<u32>`、`webhook_url: Option<String>`、`webhook_payload_template: Option<String>` 字段，并在 `from_map` 中添加对应解析逻辑，验证 `cargo build -p repoharbor-core` 编译通过 <!-- comet-task:e00c52f5-bc62-461b-891b-078bd3e2983c -->
- [x] 1.2 在 `crates/server/src/routes/settings.rs` 的 `SettingsResponse` 中新增 `log_level`、`log_file_path`、`log_rotation_size_mb`、`log_rotation_count`、`webhook_configured: bool`、`webhook_payload_template` 字段，在 `UpdateSettingsBody` 中新增对应可选字段，验证 `cargo build -p repoharbor-server` 编译通过 <!-- comet-task:603981c6-0265-493b-8ddc-e7915d58d917 -->
- [x] 1.3 在 DB 初始化逻辑中添加 `log_level`、`log_file_path`、`log_rotation_size_mb`、`log_rotation_count`、`webhook_url`、`webhook_payload_template` 的默认值插入（`info`、`NULL`、`10`、`5`、`NULL`、`NULL`），验证服务首次启动时自动迁移无报错 <!-- comet-task:929acfaf-0c14-4ee3-b588-313cde9bd9d6 -->

## 2. 标签页重构（C10 / D1）

- [x] 2.1 在 `frontend/src/components/SettingsView.tsx` 中重新分组标签页内容：`general`（主题、语言、字体、默认入口、开机自启）、`sync`（调度间隔、并发、超时、重试、缓存TTL、暂停超时、Git路径、代理、磁盘阈值）、`docks`（不变）、`advanced`（端口、数据路径、日志配置、Webhook配置、LLM置灰区、配置导入导出、日志预览、工厂重置），验证 `cd frontend && npm run build` 编译通过且无 console error <!-- comet-task:4581fd10-6f82-461f-af66-f17d401be8d6 -->
- [x] 2.2 从 `general` 标签页中移除通知设置开关（4个），确认通知设置仅保留在 `NotificationDrawer` 的设置面板中，验证 general 标签页 DOM 中不再包含通知开关元素 <!-- comet-task:034e0753-8f8d-495a-9682-ba538cd77db0 -->
- [x] 2.3 在 `frontend/src/i18n.ts` 中更新标签页标题的 i18n 键名以反映新的分组逻辑，验证 `en` 和 `zh` 两个语言版本中 tab 标题键名正确渲染 <!-- comet-task:6b3a3e19-2f02-4892-92a6-790f9745ddbc -->
- [x] 2.4 检查 `SetupWizard.tsx` 中对设置组件的引用，确认向导中的设置分组与设置页面一致，验证 `cd frontend && npm run build` 编译通过且无引用断裂 <!-- comet-task:4911c210-cb7f-45e1-a41f-58a90fb1ef5b -->
- [x] 2.5 在 `frontend/src/i18n.ts` 中为新增设置字段添加 i18n 标签：`logLevel`、`logFilePath`、`logRotationSize`、`logRotationCount`、`webhookUrl`、`webhookConfigured`、`webhookPayloadTemplate`，验证 `en` 和 `zh` 两个语言版本均包含所有新键 <!-- comet-task:56ed99f2-2b53-4eed-8838-c2a019889385 -->

## 3. 日志级别动态配置（D2）

- [x] 3.1 在 workspace `Cargo.toml` 中为 `tracing-subscriber` 启用 `reload` feature（从 `features = ["env-filter"]` 改为 `features = ["env-filter", "reload"]`），验证 `cargo build -p repoharbor-server` 编译通过 <!-- comet-task:d1f1fe20-ff73-4175-a3dc-e7b85a8707a2 -->
- [x] 3.2 在 `crates/server/src/main.rs` 中将 `tracing_subscriber::fmt().with_env_filter(...).init()` 重构为使用 `reload::Layer::new(EnvFilter)` 包装，保留现有 `repoharbor_server=debug` 和 `tower_http=debug` 指令并叠加用户配置的 `log_level`，验证 `cargo build -p repoharbor-server` 编译通过 <!-- comet-task:0c8e370b-2d11-41ef-b98b-1d72bf7f861e -->
- [x] 3.3 在 `crates/server/src/state.rs` 的 `AppState` 中新增 `pub log_filter_handle: Option<tracing_subscriber::reload::Handle<...>>` 字段，将 reload Handle 存入 AppState，验证 `cargo build -p repoharbor-server` 编译通过且 `state.log_filter_handle` 在 `update_settings` handler 中可访问 <!-- comet-task:d1bb16d4-e3cc-42f1-b14f-ec64a76b37dc -->
- [x] 3.4 在 `crates/server/src/routes/settings.rs` 的 `update_settings` 中实现 `log_level` 变更时构建新 EnvFilter（保留 per-crate 指令 + 新级别）并调用 `state.log_filter_handle.reload(new_filter)` 动态切换，如 reload 失败返回 HTTP 500 并保持原级别，验证集成测试：PUT /api/settings 修改 log_level 为 debug 后触发 debug 日志消息确认出现在 stderr <!-- comet-task:87239776-2114-488d-95b6-e829043af8cd -->
- [x] 3.5 在 `SettingsView.tsx` 的 `advanced` 标签页中添加日志级别选择器（debug/info/warn/error 下拉框），验证下拉框渲染 4 个选项、默认显示当前值、修改后调用 PUT /api/settings 成功 <!-- comet-task:ed2b2afa-c196-4cda-9a1a-77d3ac7abcda -->
- [x] 3.6 实现无效日志级别回退逻辑：当 `log_level` 值无效时回退到 `info` 并记录警告日志，验证 `cargo test -p repoharbor-server test_log_level_fallback` 通过 <!-- comet-task:4b23b8f9-048d-4070-a0c5-faf49cb2503d -->
- [x] 3.7 在 `update_settings` 成功修改 `log_level` 后，通过 `EventBroadcaster` 广播 `settings_changed` SSE 事件（payload 包含 `field: "log_level"` 和 `new_value`），验证前端 EventSource 收到 `settings_changed` 事件 <!-- comet-task:9efc7d11-a1c3-4b76-9980-740c86af1adf -->

## 4. 日志文件路径与轮转配置（D3）

- [x] 4.1 在 `SettingsView.tsx` 的 `advanced` 标签页中添加 `log_file_path` 文本输入框、`log_rotation_size_mb` 数字输入框和 `log_rotation_count` 数字输入框，验证三个输入框渲染正确且值在保存后持久化 <!-- comet-task:97578bb1-855d-4feb-87cb-4c5e56dd8273 -->
- [x] 4.2 在 `settings.rs` 中实现 `log_file_path`、`log_rotation_size_mb`、`log_rotation_count` 的持久化存储与读取，验证 PUT /api/settings 保存后 GET /api/settings 返回正确值 <!-- comet-task:8a5b01c9-cc7b-4da9-80f0-c67e9f18c7db -->
- [x] 4.3 确保本批次仅提供 UI 和 API 入口，不实现 tracing-appender 底层集成（由 `file-logging` 变更负责），验证 Cargo.toml 中 tracing-appender 依赖不由本批次添加 <!-- comet-task:e17c0d58-9a2f-434e-a0b7-04e3293fabbe -->

## 5. Webhook 推送模块（F6 / D4）

- [x] 5.1 创建 `crates/server/src/webhook.rs` 模块，实现 `WebhookDispatcher` 结构体（持有 `reqwest::Client` 和 `Arc<RwLock<Settings>>` 引用），在 `crates/server/src/lib.rs` 中注册 `pub mod webhook;`，验证 `cargo build -p repoharbor-server` 编译通过 <!-- comet-task:74db7b29-9e55-493d-9524-c7fdbe5078e1 -->
- [x] 5.2 实现 `WebhookDispatcher::dispatch` 方法：通过 `tokio::spawn` 异步发送 HTTP POST（Content-Type: application/json），payload 默认 JSON 格式 `{ "event_type": "...", "timestamp": "...", "data": {...} }`，如 `webhook_payload_template` 已配置则使用模板字符串替换，验证 `cargo test -p repoharbor-server webhook::tests::test_payload_serialization` 通过 <!-- comet-task:82a0ee87-ff91-4c55-8844-b63935dc747f -->
- [x] 5.3 实现重试策略：最多 3 次指数退避（1s, 2s, 4s），单次请求超时 10 秒，所有重试耗尽后记录失败日志（URL query string 脱敏），验证 `cargo test -p repoharbor-server webhook::tests::test_retry_exponential_backoff` 和 `webhook::tests::test_request_timeout` 通过 <!-- comet-task:b5aeea03-f23a-4b70-9f5c-b40bf6644f85 -->
- [x] 5.4 实现 `WebhookDispatcher::start` 方法：通过 `EventBroadcaster::subscribe()` 获取 `broadcast::Receiver`，在独立 `tokio::spawn` 任务中循环接收事件并异步推送，验证推送不阻塞 EventBroadcaster 发送方（测试：spawn 100 个 broadcast 调用，每个 send 耗时 < 1ms） <!-- comet-task:ace39c29-7064-4840-b4d8-5371949822f9 -->
- [x] 5.5 实现 `webhook_url` 安全存储：使用 Batch1 已实现的 keyring 机制存储可能含 auth token 的 URL，GET /api/settings 仅返回 `webhook_configured: bool`，验证响应中不包含完整 URL <!-- comet-task:616b31fe-7030-4438-a026-93bcfc11d697 -->
- [x] 5.6 实现 webhook URL 验证：仅允许 `http://` 或 `https://` 协议，拒绝私有 IP 地址段（10.x、172.16-31.x、192.168.x、127.x、169.254.x）和 `localhost`，验证 `cargo test -p repoharbor-server webhook::tests::test_ssrf_rejection` 通过 <!-- comet-task:10e8dedf-57d6-46c3-832a-e2c9d14d22b7 -->
- [x] 5.7 在 `SettingsView.tsx` 的 `advanced` 标签页中添加 Webhook URL 配置输入框和 payload 模板文本域，验证 URL 输入框渲染正确、保存后 GET 返回 `webhook_configured: true`、模板输入框可编辑 <!-- comet-task:67fe2775-b6a4-4f90-9b1c-5748d7392838 -->

## 6. 通知历史持久化（U03 / D5）

- [x] 6.1 创建 sea-orm migration 文件 `crates/core/src/db/migration/m20260917_notifications.rs`，定义 `notifications` 表（`id TEXT PK, event_type TEXT, severity TEXT, title TEXT, message TEXT, timestamp TEXT, read INTEGER DEFAULT 0, action_label TEXT, action_route TEXT`）+ `idx_notifications_timestamp` 和 `idx_notifications_read` 索引，在 `crates/core/src/db/migration/mod.rs` 中注册，验证服务启动时表和索引创建成功（`sqlite3 <db> '.schema notifications'` 返回预期结构） <!-- comet-task:d5da6b23-6a8c-45cb-8c22-1345f3966928 -->
- [x] 6.2 实现 GET `/api/notifications` 端点（分页参数 `limit` 默认 50 最大 200、`offset` 默认 0、`unread` 可选 bool 过滤），验证 curl 请求返回 JSON 数组且按 timestamp 倒序排列 <!-- comet-task:10fc3e86-04cc-42a7-ad2f-c21e47c04206 -->
- [x] 6.3 实现 POST `/api/notifications/:id/read` 端点（标记单条已读），验证标记后 GET 返回 `read: 1`，不存在的 ID 返回 404 <!-- comet-task:d9bd2a71-2044-4cc4-81bc-a767a1826244 -->
- [x] 6.4 实现 POST `/api/notifications/read-all` 端点（标记全部已读），验证执行后所有通知 `read` 字段为 1 <!-- comet-task:247701dc-3526-4c87-9512-931db64b6bb1 -->
- [x] 6.5 实现 DELETE `/api/notifications` 端点（清除全部通知）和 DELETE `/api/notifications/:id` 端点（删除单条通知），验证清除后 GET 返回空数组、删除单条后该 ID 不再出现 <!-- comet-task:ab57bb1a-ae19-4eab-b896-9042489c0586 -->
- [x] 6.6 在 `crates/server/src/routes/mod.rs` 中注册 notifications 路由，验证 `cargo build -p repoharbor-server` 编译通过 <!-- comet-task:8c1fdd2a-90ca-4ebe-ac8b-a6f0b2d23e76 -->
- [x] 6.7 创建 `NotificationPersistenceService`，通过 `EventBroadcaster::subscribe()` 获取 `broadcast::Receiver`，在独立 `tokio::spawn` 任务中循环接收事件并异步写入 `notifications` 表（使用 `INSERT OR IGNORE` + 事件 UUID 去重），验证触发 `broadcast_sync_completed` 后 DB 中有对应记录且广播 send 返回 < 1ms <!-- comet-task:dbf69623-7b95-4b84-98e7-365fa08365b2 -->
- [x] 6.8 实现通知保留策略：每次插入新通知后检查总数，超过 10000 条时异步删除最旧的通知，验证插入 10001 条后最旧记录被删除 <!-- comet-task:3219b2f6-6acf-44be-ade7-d0cadc1c34b5 -->
- [x] 6.9 在 `frontend/src/context/NotificationContext.tsx` 中实现初始化时从 GET `/api/notifications` 加载通知历史，SSE 事件仅更新内存（后端已持久化，前端不再 POST），验证页面刷新后通知列表从服务端恢复 <!-- comet-task:6bb99de8-837e-4434-9c5b-dcce0ba72cc0 -->
- [x] 6.10 在 `NotificationContext.tsx` 中实现 SSE 事件去重：用事件 `id` 作为唯一键，收到已存在 ID 的事件时不重复添加，验证无重复通知出现 <!-- comet-task:76e9cca3-716e-4695-b3af-e60788b61729 -->
- [x] 6.11 在 `frontend/src/components/NotificationDrawer.tsx` 中适配从 API 加载的数据格式，验证通知抽屉显示通知列表、未读 badge 数量与 DB 一致、点击通知调用 POST /api/notifications/:id/read、全部已读调用 POST /api/notifications/read-all、清除全部调用 DELETE /api/notifications、空状态显示提示信息 <!-- comet-task:d6a1e2b9-ae20-4620-9ef8-5d1cc46ba5c6 -->

## 7. 集成测试与验证

- [x] 7.1 验证标签页重构后 `cd frontend && npm run build` 和 `cd frontend && npm test` 全部通过 <!-- comet-task:3cdaadbc-565d-4fa6-ab5f-ef4d9e88114a -->
- [ ] 7.2 验证日志级别切换：修改 `log_level` 为 `debug` 后，后续日志输出包含 debug 级别信息，无需重启服务；修改为 `error` 后 debug/info 日志不再输出 <!-- comet-task:4e4f068e-b376-434e-a2bb-d1a8906f362f -->
- [ ] 7.3 验证 Webhook 推送端到端：配置 webhook_url 后触发同步任务完成事件，确认目标 URL 收到 HTTP POST 请求且 payload 格式正确；配置无效 URL 和私有 IP URL 时确认被拒绝 <!-- comet-task:2f9b3449-53b7-4df7-aa70-ad98dbade28e -->
- [ ] 7.4 验证通知历史端到端：触发事件后通知出现在抽屉中，服务重启后通知历史从 DB 恢复，标记已读、标记全部已读、删除单条、清除全部功能正常，空状态显示正确 <!-- comet-task:24452901-78c9-4376-bee7-ea9133f52772 -->
- [x] 7.5 运行 `cargo fmt --check && cargo clippy -- -D warnings && cargo test`，验证全部通过无警告 <!-- comet-task:d6d6d0e7-350a-4d48-abb5-8b62a427495d -->
