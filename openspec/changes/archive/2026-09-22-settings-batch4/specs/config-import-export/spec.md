## Purpose

允许用户将配置导出为可移植格式（JSON/TOML），并支持选择性导出特定设置组，以便备份、迁移和共享配置数据。

## ADDED Requirements

### Requirement: 选择性导出

系统 SHALL 在导出配置时允许用户选择包含或排除特定设置组。可选设置组包括：`general`（基本设置）、`sync`（同步设置）、`advanced`（高级设置）、`log`（日志设置）、`webhook`（Webhook 设置）。导出 API SHALL 接受 `include_groups` 参数（逗号分隔的组名列表），仅导出指定组的设置项。未指定 `include_groups` 时 SHALL 导出全部组。`llm_api_key` SHALL NOT 包含在任何导出中，无论用户选择哪些组。

#### Scenario: 导出指定组

- **WHEN** 用户调用导出 API 并指定 `include_groups=general,sync`
- **THEN** 系统 SHALL 仅导出 general 和 sync 组的设置项
- **AND** advanced、log、webhook 组的设置项 SHALL NOT 包含在导出中

#### Scenario: 不指定组时导出全部

- **WHEN** 用户调用导出 API 且未指定 `include_groups` 参数
- **THEN** 系统 SHALL 导出所有设置组
- **AND** 导出结果 SHALL 包含 general、sync、advanced、log、webhook 组

#### Scenario: LLM API Key 始终排除

- **WHEN** 用户导出配置，无论选择哪些组
- **THEN** `llm_api_key` SHALL NOT 出现在导出文件中
- **AND** 导出文件中 `llm` 部分 SHALL 使用 `__keyring__` 占位符或省略 `api_key` 字段

### Requirement: TOML 导出格式

系统 SHALL 支持将配置导出为 TOML 格式。导出 API SHALL 接受 `format` 参数（`json` 或 `toml`），默认为 `json`。TOML 导出 SHALL 保持与 JSON 导出相同的字段完整性。TOML 文件 SHALL 使用嵌套表结构组织配置组。系统 SHALL 在导入时自动检测文件格式（JSON 或 TOML）。

#### Scenario: 导出为 TOML 格式

- **WHEN** 用户调用导出 API 并指定 `format=toml`
- **THEN** 系统 SHALL 生成 TOML 格式的配置文件
- **AND** TOML 文件 SHALL 使用嵌套表结构（如 `[general]`、`[sync]`、`[advanced]`）
- **AND** 文件 Content-Type SHALL 为 `application/toml`

#### Scenario: 导入时自动检测格式

- **WHEN** 用户导入配置文件
- **AND** 文件扩展名为 `.toml`
- **THEN** 系统 SHALL 按 TOML 格式解析
- **WHEN** 文件扩展名为 `.json`
- **THEN** 系统 SHALL 按 JSON 格式解析

#### Scenario: TOML 导出字段完整性

- **WHEN** 用户导出为 TOML 格式
- **THEN** TOML 文件 SHALL 包含与 JSON 导出相同的所有字段
- **AND** SHALL NOT 丢失任何配置数据

### Requirement: 导出字段完整性

系统 SHALL 在导出配置时包含所有 ConfigSettings 中定义的字段。导出字段 SHALL 包括但不限于：`theme`、`language`、`font_size`、`cache_ttl_days`、`db_path`、`pause_timeout_hours`、`listen_port`、`auto_start`、`default_proxy`、`git_path`、`llm_api_url`、`llm_model`、`log_level`、`log_file_path`、`log_rotation_size_mb`、`log_rotation_count`、`webhook_url`、`webhook_payload_template`、`log_retention_days`、`scheduled_checksum_action`、`default_landing_page`。导出与导入 SHALL 对称：导出的字段 SHALL 能被导入恢复。

#### Scenario: 导出包含所有字段

- **WHEN** 用户导出配置
- **THEN** 导出文件 SHALL 包含 ConfigSettings 中定义的所有字段
- **AND** SHALL NOT 遗漏任何已配置的字段

#### Scenario: 导入恢复所有字段

- **WHEN** 用户导入之前导出的配置文件
- **THEN** 系统 SHALL 恢复所有导出的字段到数据库
- **AND** 恢复后 `GET /api/settings` 返回的值 SHALL 与导出时一致

#### Scenario: 导出导入往返一致

- **WHEN** 用户导出配置后立即导入
- **THEN** 导入后的设置值 SHALL 与导出前完全一致
- **AND** SHALL 无数据丢失

### Requirement: Webhook URL 验证

系统 SHALL 在保存 `webhook_url` 时验证 URL 格式和安全性。空 `webhook_url`（空字符串或 null）视为未配置 Webhook，允许保存，不触发 SSRF 检查。非空值必须通过 SSRF 防护验证。`webhook_url` SHALL 必须是 HTTPS 或 HTTP 协议。系统 SHALL 拒绝指向内网私有 IP 地址的 Webhook URL，包括：IPv4 私有地址（10.0.0.0/8、172.16.0.0/12、192.168.0.0/16、127.0.0.0/8）、IPv4 绑定地址（0.0.0.0）、IPv6 私有地址（fc00::/7 唯一本地地址、fe80::/10 链路本地地址、::1 回环地址）、IPv6 未指定地址（::）。系统 SHALL 拒绝指向 localhost 的 Webhook URL。系统 SHALL 在 DNS 解析后再次检查解析结果 IP 是否为内网地址，防止 DNS rebinding 攻击。无效的 Webhook URL SHALL 返回验证错误。

#### Scenario: 有效 HTTPS webhook URL

- **WHEN** 用户保存 `webhook_url` 为 `https://hooks.example.com/notify`
- **THEN** 系统 SHALL 接受该值

#### Scenario: 空 webhook URL 允许保存

- **WHEN** 用户保存 `webhook_url` 为空字符串或 null
- **THEN** 系统 SHALL 接受该值
- **AND** SHALL NOT 触发 SSRF 检查

#### Scenario: 拒绝 IPv4 内网地址

- **WHEN** 用户保存 `webhook_url` 为 `http://192.168.1.100/webhook`
- **THEN** 系统 SHALL 拒绝并返回错误"Webhook URL 不能指向内网地址"

#### Scenario: 拒绝 0.0.0.0 绑定地址

- **WHEN** 用户保存 `webhook_url` 为 `http://0.0.0.0:8080/webhook`
- **THEN** 系统 SHALL 拒绝并返回错误"Webhook URL 不能指向 0.0.0.0"

#### Scenario: 拒绝 IPv6 私有地址

- **WHEN** 用户保存 `webhook_url` 为 `http://[fc00::1]/webhook` 或 `http://[fe80::1]/webhook` 或 `http://[::1]/webhook`
- **THEN** 系统 SHALL 拒绝并返回错误"Webhook URL 不能指向 IPv6 内网地址"

#### Scenario: 拒绝 localhost

- **WHEN** 用户保存 `webhook_url` 为 `http://localhost:8080/webhook`
- **THEN** 系统 SHALL 拒绝并返回错误"Webhook URL 不能指向 localhost"

#### Scenario: DNS rebinding 防护

- **WHEN** 用户保存 `webhook_url` 为 `http://evil.com/webhook`，且 `evil.com` 的 DNS 记录在验证时解析为公网 IP 但实际请求时解析为内网 IP
- **THEN** 系统 SHALL 在 DNS 解析后再次检查解析结果 IP
- **AND** 若解析结果为内网地址 SHALL 拒绝请求

### Requirement: 导出文件命名与下载

系统 SHALL 在用户通过 UI 导出配置时提供默认文件名。默认文件名 SHALL 格式为 `repoharbor-config-{YYYY-MM-DD}.{ext}`，其中 `{ext}` 为 `json` 或 `toml`。导出响应 SHALL 设置 `Content-Disposition: attachment` 头。系统 SHALL 在导出文件中包含 `schemaVersion` 字段。

#### Scenario: 默认文件名

- **WHEN** 用户在 UI 点击"导出配置"按钮
- **THEN** 下载的文件名 SHALL 为 `repoharbor-config-{当前日期}.json`（或 `.toml`）
- **AND** 文件 SHALL 包含 `schemaVersion: 4` 字段

#### Scenario: 导出响应头

- **WHEN** 用户调用导出 API
- **THEN** 响应 SHALL 包含 `Content-Disposition: attachment; filename="..."` 头
- **AND** 响应 SHALL 包含适当的 `Content-Type` 头

### Requirement: 导入事务安全

导入操作必须在数据库事务中执行。导入前开启事务，导入成功后提交事务，导入失败时回滚事务。确保部分导入失败不会导致数据丢失或处于不一致状态。事务使用 SeaORM 的 `db.transaction::<_, _, _>(|txn| { ... }).await` API。

#### Scenario: 导入失败事务回滚

- **WHEN** 导入过程中任意字段写入失败
- **THEN** 整个导入事务 SHALL 回滚
- **AND** 数据库中的配置 SHALL 保持导入前的状态

#### Scenario: 导入成功事务提交

- **WHEN** 导入所有字段写入成功
- **THEN** 系统 SHALL 提交事务
- **AND** 导入的配置 SHALL 持久化到数据库

### Requirement: 导入后刷新内存缓存

导入配置成功后，必须刷新服务器内存中的 `Arc<RwLock<Settings>>` 缓存。否则后续读取将返回旧值。

#### Scenario: 导入后缓存刷新

- **WHEN** 配置导入成功
- **THEN** 系统 SHALL 立即调用 `settings_store.write().await` 更新内存缓存
- **AND** 导入后 `GET /api/settings` SHALL 返回导入的新值，而非旧值

### Requirement: 导入错误消息用户友好

导入失败时，返回给用户的错误消息必须使用用户友好语言，不暴露技术细节（如 SQL 错误、堆栈跟踪）。错误消息映射：数据库错误 → '配置保存失败，请重试'，权限错误 → '没有写入权限'，格式错误 → '配置文件格式不正确'。服务器日志中保留详细错误信息用于调试。

#### Scenario: 数据库错误友好提示

- **WHEN** 导入时数据库写入失败
- **THEN** 返回给用户的错误消息 SHALL 为 '配置保存失败，请重试'
- **AND** SHALL NOT 暴露 SQL 错误详情
- **AND** 服务器日志中 SHALL 保留详细错误信息

#### Scenario: 格式错误友好提示

- **WHEN** 导入的配置文件格式不正确
- **THEN** 返回给用户的错误消息 SHALL 为 '配置文件格式不正确'
- **AND** SHALL NOT 暴露解析器内部错误

### Requirement: 导入导出加载状态

导入和导出操作期间，前端必须显示加载状态（spinner 动画 + 禁用所有交互按钮）。

#### Scenario: 导入操作加载状态

- **WHEN** 用户点击导入按钮
- **THEN** 导入按钮 SHALL 立即显示 spinner
- **AND** 操作期间所有 Settings 页面交互按钮 SHALL 禁用
- **AND** 操作完成后 SHALL 恢复交互

#### Scenario: 导出操作加载状态

- **WHEN** 用户点击导出按钮
- **THEN** 导出按钮 SHALL 立即显示 spinner
- **AND** 操作期间所有交互按钮 SHALL 禁用
- **AND** 操作完成后 SHALL 恢复交互

### Requirement: 版本兼容性

导出的配置文件包含 `schemaVersion` 字段。导入时检查版本兼容性：低版本自动迁移，高版本拒绝导入。迁移失败时保留原配置不变。

#### Scenario: 导出包含版本号

- **WHEN** 用户导出配置
- **THEN** 导出文件 SHALL 包含 `schemaVersion: 4`

#### Scenario: 低版本自动迁移

- **WHEN** 导入配置文件的 `schemaVersion` 低于当前版本
- **THEN** 系统 SHALL 尝试迁移
- **AND** 迁移失败时 SHALL 保留原配置不变

#### Scenario: 高版本拒绝导入

- **WHEN** 导入配置文件的 `schemaVersion` 高于当前版本
- **THEN** 系统 SHALL 拒绝导入
- **AND** SHALL 提示 '请升级应用版本'

### Requirement: 导入文件大小限制

导入的配置文件大小限制为 1MB。超过限制时拒绝导入并提示 '配置文件过大'。

#### Scenario: 超大文件拒绝导入

- **WHEN** 用户导入的配置文件超过 1MB
- **THEN** 系统 SHALL 拒绝导入
- **AND** SHALL 提示 '配置文件过大'

#### Scenario: 正常大小文件允许导入

- **WHEN** 用户导入的配置文件不超过 1MB
- **THEN** 系统 SHALL 正常处理导入
