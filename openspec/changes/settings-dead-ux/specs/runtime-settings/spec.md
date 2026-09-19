## ADDED Requirements

### Requirement: 死设置置灰与"即将推出"徽章

系统 SHALL 将缺乏后端基础设施的设置项在 UI 中置灰（disabled），并显示"即将推出"徽章以区分两种状态：

- **"规划中"(橙色)**：需实现复杂独立功能且后端无基础设施或仅有持久化，时间线不确定。适用于：llm_api_key、llm_model、llm_endpoint、llm_api_format、notif_email_digest。
- **"开发中"(蓝色)**：需实现复杂独立功能但已有部分后端基础设施，时间线中期。适用于：notif_sync_events、notif_disk_warnings、notif_auth_events。

置灰控件 SHALL 不可交互（pointer-events: none）。徽章 SHALL 使用 MUI Chip 组件，颜色分别为 `warning`（规划中）和 `info`（开发中）。每个置灰区块 SHALL 附带 Tooltip 说明当前状态。

#### Scenario: LLM 设置区块置灰显示

- **WHEN** 用户打开设置页面的"高级"标签页
- **THEN** LLM 配置区块（API 格式、API 地址、模型、API Key）全部显示为灰色不可编辑
- **AND** 区块标题旁显示橙色"规划中"徽章
- **AND** 鼠标悬停时显示 Tooltip："此功能已纳入产品路线图，开发时间待定。敬请期待后续版本更新。"

#### Scenario: 通知设置区块置灰显示

- **WHEN** 用户打开设置页面的"常规"标签页
- **THEN** 同步事件、磁盘警告、认证事件三个开关显示为灰色不可切换
- **AND** 每个开关旁显示蓝色"开发中"徽章
- **AND** 鼠标悬停时显示 Tooltip："此功能正在开发中，预计在 v0.5 版本中提供。当前设置不会被保存或生效。"

#### Scenario: 邮件摘要开关置灰显示

- **WHEN** 用户打开设置页面的"常规"标签页
- **THEN** 邮件摘要开关显示为灰色不可切换
- **AND** 开关旁显示橙色"规划中"徽章
- **AND** 鼠标悬停时显示 Tooltip："此功能已纳入产品路线图，开发时间待定。敬请期待后续版本更新。"

#### Scenario: 置灰设置不发送更新请求

- **WHEN** 用户尝试与置灰的设置控件交互
- **THEN** 控件不响应任何用户输入
- **AND** 前端不向 PUT /api/settings 发送任何更新请求

### Requirement: GET 设置 API 响应脱敏

系统 SHALL 在 GET /api/settings 响应中对敏感字段进行脱敏处理：

- `default_proxy`：SHALL 遮盖 URL 中嵌入的凭据（如 `http://user:pass@host:port` 中的 `user:pass` 部分），替换为 `***`。脱敏正则 SHALL 同时匹配 `http://` 和 `https://` 协议。
- `db_path`：SHALL 原样返回设置值（目录路径），不脱敏。db_path 是数据存储目录路径，不含凭据，不属于敏感信息。
- `llm_api_key`：SHALL 返回空字符串（现有行为，保持不变）。

#### Scenario: 代理 URL 凭据遮盖

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `default_proxy` 存储值为 `http://admin:secret@proxy.example.com:8080`
- **THEN** 响应中 `default_proxy` 值为 `http://***@proxy.example.com:8080`

#### Scenario: 无凭据的代理 URL 原样返回

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `default_proxy` 存储值为 `http://proxy.example.com:8080`
- **THEN** 响应中 `default_proxy` 值为 `http://proxy.example.com:8080`（无变化）

#### Scenario: 数据库路径原样返回

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `db_path` 存储值为 `/data/app`
- **THEN** 响应中 `db_path` 值为 `/data/app`（原样返回设置值，即目录路径）
- **AND** 响应中不包含 `resolved_db_path`（文件路径），仅返回用户设置的目录路径

#### Scenario: 数据库路径未设置时返回 null

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `db_path` 未设置或为空
- **THEN** 响应中 `db_path` 值为 `null`

### Requirement: PUT 设置 API 空字段保护

系统 SHALL 在 PUT /api/settings 请求中对敏感字段实施空字段保护：

- `llm_api_key`：当请求体中 `llm_api_key` 为空字符串时，系统 SHALL 跳过该字段的写入，不覆盖已存储的值。
- `default_proxy`：当请求体中 `default_proxy` 为空字符串 **或** 包含脱敏占位符 `***@` 时，系统 SHALL 跳过该字段的写入，不覆盖已存储的值。

#### Scenario: 空字符串 API Key 不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `llm_api_key` 为空字符串 `""`
- **AND** 数据库中已存储 `llm_api_key` 为 `sk-abc123`
- **THEN** 系统 不写入 `llm_api_key` 字段
- **AND** 数据库中 `llm_api_key` 保持为 `sk-abc123`

#### Scenario: 非空 API Key 正常写入

- **WHEN** 客户端发送 PUT /api/settings，body 中 `llm_api_key` 为 `sk-new456`
- **THEN** 系统 将 `llm_api_key` 更新为 `sk-new456`

#### Scenario: 空字符串代理不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `default_proxy` 为空字符串 `""`
- **AND** 数据库中已存储 `default_proxy` 为 `http://proxy.example.com:8080`
- **THEN** 系统 不写入 `default_proxy` 字段
- **AND** 数据库中 `default_proxy` 保持为 `http://proxy.example.com:8080`

#### Scenario: 脱敏占位符代理不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `default_proxy` 为 `http://***@proxy.example.com:8080`（GET 返回的脱敏值）
- **AND** 数据库中已存储 `default_proxy` 为 `http://admin:secret@proxy.example.com:8080`
- **THEN** 系统 不写入 `default_proxy` 字段
- **AND** 数据库中 `default_proxy` 保持为 `http://admin:secret@proxy.example.com:8080`

#### Scenario: null 值字段正常跳过（现有行为）

- **WHEN** 客户端发送 PUT /api/settings，body 中未包含 `llm_api_key` 字段
- **THEN** 系统 跳过该字段（现有 Option::<T>::None 行为）
