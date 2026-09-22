## ADDED Requirements

### Requirement: 设置页面标签页结构重组

系统 SHALL 将设置页面的标签页从当前的 `general | sync | docks | advanced` 四个标签重组为逻辑分组更清晰的标签结构。重组 SHALL 保持 4 个标签页，改善导航体验。每个标签页 SHALL 包含功能相关的设置项。重组后的标签页结构 SHALL 在设置页面和安装向导中保持一致。

#### Scenario: 重组后的标签页数量

- **WHEN** 用户打开设置页面
- **THEN** 标签页数量为 4 个
- **AND** 每个标签页包含功能相关的设置项
- **AND** 标签页标题使用 i18n 键名，支持中英文切换

#### Scenario: 设置项分组逻辑

- **WHEN** 用户浏览重组后的标签页
- **THEN** 通用设置（端口、语言、主题、开机自启）在同一标签页
- **AND** 同步相关设置（调度间隔、并发数、超时、重试）在同一标签页
- **AND** 日志相关设置（级别、文件路径）在同一标签页或高级设置标签页
- **AND** Webhook 配置在高级设置或通知标签页

#### Scenario: 向导与设置页一致性

- **WHEN** 安装向导引用设置组件
- **THEN** 向导中的设置分组与设置页面保持一致
- **AND** 不出现因重构导致的引用断裂

#### Scenario: 通知设置移除

- **WHEN** 用户打开重组后的 general 标签页
- **THEN** 通知设置开关不再出现在 general 标签页
- **AND** 通知设置仅保留在通知抽屉的设置面板中

### Requirement: 日志级别运行时可配置

系统 SHALL 支持通过设置页面配置日志级别（debug/info/warn/error）。日志级别修改后系统 SHALL 在运行时动态生效，无需重启服务。系统 SHALL 持久化存储 `log_level` 设置项，默认值为 `info`。日志级别变更 SHALL 通过 SSE 事件通知前端，事件类型为 `settings_changed`，payload 包含变更的字段名和新值。当 `log_level` 存储值无效时系统 SHALL 回退到默认值 `info` 并记录警告日志。

#### Scenario: 修改日志级别即时生效

- **WHEN** 用户在设置页面将日志级别从 `info` 改为 `debug` 并保存
- **THEN** 系统 SHALL 在运行时切换 tracing 日志级别为 `debug`
- **AND** 无需重启服务
- **AND** 后续日志输出包含 debug 级别信息

#### Scenario: 日志级别持久化

- **WHEN** 服务重启
- **THEN** 系统从数据库读取 `log_level` 设置值
- **AND** 使用该值初始化 tracing 订阅器

#### Scenario: 无效日志级别回退

- **WHEN** `log_level` 存储值无效（非 debug/info/warn/error）
- **THEN** 系统回退到默认值 `info`
- **AND** 记录一条警告日志

#### Scenario: 日志级别变更 SSE 通知

- **WHEN** 用户修改日志级别并保存成功
- **THEN** 系统 SHALL 通过 SSE 端点广播 `settings_changed` 事件
- **AND** 事件 payload 包含 `{ "field": "log_level", "new_value": "<new_level>" }`
- **AND** 前端收到事件后更新当前显示的日志级别

#### Scenario: 日志级别变更失败回滚

- **WHEN** 用户修改日志级别但 `reload::Handle::reload()` 调用失败
- **THEN** 系统 SHALL 保持原有日志级别不变
- **AND** 返回 HTTP 500 错误响应给调用方
- **AND** 记录错误日志

### Requirement: 日志文件路径配置

系统 SHALL 支持通过设置页面配置日志文件路径。系统 SHALL 持久化存储 `log_file_path` 设置项，默认值为空（仅控制台输出）。配置文件路径后系统 SHALL 将日志同时输出到控制台和文件。系统 SHALL 支持按文件大小的日志轮转，轮转大小阈值通过 `log_rotation_size_mb` 配置（默认 10MB），保留的轮转文件数量通过 `log_rotation_count` 配置（默认 5）。当系统无法创建日志目录或文件时 SHALL 回退到仅控制台输出并返回错误信息。

#### Scenario: 配置日志文件路径

- **WHEN** 用户在设置页面设置 `log_file_path` 为 `/var/log/repoharbor/app.log` 并保存
- **THEN** 系统在该路径创建日志文件（如目录不存在则创建）
- **AND** 后续日志同时输出到控制台和该文件

#### Scenario: 清空日志文件路径

- **WHEN** 用户将 `log_file_path` 清空并保存
- **THEN** 系统停止写入文件，仅输出到控制台

#### Scenario: 日志轮转

- **WHEN** 日志文件大小超过配置的 `log_rotation_size_mb` 阈值
- **THEN** 系统自动将当前日志文件重命名并创建新文件
- **AND** 保留最近 `log_rotation_count` 个轮转文件（默认 5）

#### Scenario: 日志路径权限失败

- **WHEN** 系统无法创建日志目录或文件（权限不足、只读文件系统、路径过长）
- **THEN** 系统 SHALL 回退到仅控制台输出
- **AND** 返回 HTTP 400 错误响应给 API 调用方
- **AND** 记录错误日志到控制台

### Requirement: Webhook 通知配置与推送

系统 SHALL 支持通过设置页面配置 Webhook URL。系统 SHALL 持久化存储 `webhook_url` 设置项。系统 SHALL 验证 Webhook URL 格式：仅允许 `http://` 或 `https://` 协议，拒绝指向私有 IP 地址段（10.x、172.16-31.x、192.168.x、127.x、169.254.x）的 URL 以防止 SSRF 攻击。当同步任务完成、失败或磁盘空间告警等事件发生时，系统 SHALL 通过 HTTP POST 向配置的 Webhook URL 推送事件通知。推送 SHALL 异步执行，不阻塞任务管理器。系统 SHALL 支持自定义 payload 模板，模板存储在 `webhook_payload_template` 设置项中，模板变量包括 `{event_type}`、`{timestamp}`、`{data}`。系统 SHALL 实现重试策略：最多 3 次指数退避重试（1s、2s、4s），单次请求超时 10 秒。所有重试耗尽后系统 SHALL 记录失败日志（URL 脱敏）并不再重试直到下一个事件。

#### Scenario: 配置 Webhook URL

- **WHEN** 用户在设置页面设置 `webhook_url` 为 `https://example.com/webhook` 并保存
- **THEN** 系统持久化存储该 URL
- **AND** 后续事件触发时向该 URL 推送通知

#### Scenario: 拒绝无效 Webhook URL

- **WHEN** 用户设置 `webhook_url` 为非 HTTP/HTTPS 协议（如 `ftp://`、`javascript:`）或格式无效的字符串
- **THEN** 系统 SHALL 拒绝保存并返回 HTTP 400 错误响应
- **AND** 错误信息说明 URL 格式要求

#### Scenario: 拒绝 SSRF 风险 URL

- **WHEN** 用户设置 `webhook_url` 指向私有 IP 地址段（如 `http://10.0.0.1/`、`http://169.254.169.254/`）
- **THEN** 系统 SHALL 拒绝保存并返回 HTTP 400 错误响应
- **AND** 错误信息说明不允许指向内部地址

#### Scenario: 同步任务完成触发 Webhook

- **WHEN** 一个同步任务成功完成
- **AND** `webhook_url` 已配置
- **THEN** 系统异步向 Webhook URL 发送 HTTP POST
- **AND** payload 包含 `event_type: "sync_completed"`、`timestamp` 和任务信息
- **AND** 推送不阻塞任务管理器

#### Scenario: Webhook 推送重试

- **WHEN** Webhook 推送失败（HTTP 非 2xx 或网络超时）
- **THEN** 系统按指数退避策略重试，最多 3 次（间隔 1s、2s、4s）
- **AND** 单次请求超时 10 秒

#### Scenario: Webhook 重试耗尽

- **WHEN** 所有 3 次重试均失败
- **THEN** 系统 SHALL 记录失败日志（URL 中 auth token 脱敏）
- **AND** 不再重试直到下一个事件触发

#### Scenario: 清空 Webhook URL

- **WHEN** 用户将 `webhook_url` 清空并保存
- **THEN** 系统不再推送 Webhook 通知
- **AND** 不产生推送失败日志

#### Scenario: Webhook URL 安全存储

- **WHEN** Webhook URL 包含 auth token（如 `https://hook.example.com?key=secret`）
- **THEN** 系统 SHALL 使用安全存储机制（OS 密钥库）存储
- **AND** GET /api/settings 响应中不返回完整 URL，仅返回是否已配置的标志

#### Scenario: Webhook 推送内容类型

- **WHEN** 系统向 Webhook URL 发送 HTTP POST
- **THEN** 请求 Content-Type SHALL 为 `application/json`
- **AND** 请求体为 JSON 格式

### Requirement: 通知历史持久化

系统 SHALL 将通知事件持久化存储到数据库。通知历史 SHALL 包含事件类型、时间戳、消息内容和已读状态。系统 SHALL 通过现有 SSE 端点（`/api/events/stream`）向前端推送实时通知。前端 SHALL 在通知抽屉中显示通知历史列表。系统 SHALL 支持标记通知为已读和清除通知历史。系统 SHALL 实现通知历史保留策略：当通知数量超过 10000 条时自动清理最旧的通知。系统 SHALL 通过事件 ID 防止 SSE 推送与 API 加载之间的重复通知。通知数据库写入失败时系统 SHALL 继续通过 SSE 推送并记录错误日志，不影响服务运行。

#### Scenario: 通知事件持久化

- **WHEN** 系统产生通知事件（同步完成、失败、磁盘告警等）
- **THEN** 系统将事件写入数据库通知历史表
- **AND** 同时通过 SSE 推送实时通知到前端

#### Scenario: 查看通知历史

- **WHEN** 用户打开通知抽屉
- **THEN** 系统显示持久化的通知历史列表
- **AND** 列表按时间倒序排列
- **AND** 未读通知有视觉标识

#### Scenario: 标记通知已读

- **WHEN** 用户点击一条未读通知
- **THEN** 系统将该通知标记为已读
- **AND** 更新前端显示状态

#### Scenario: 标记全部已读

- **WHEN** 用户点击"全部已读"按钮
- **THEN** 系统将所有未读通知标记为已读
- **AND** 更新前端显示状态

#### Scenario: 清除通知历史

- **WHEN** 用户点击"清除全部"按钮
- **THEN** 系统删除所有通知历史记录
- **AND** 通知抽屉显示为空状态

#### Scenario: 删除单条通知

- **WHEN** 用户删除一条通知
- **THEN** 系统从数据库删除该通知
- **AND** 通知列表更新

#### Scenario: 服务重启后恢复通知历史

- **WHEN** 服务重启后用户打开通知抽屉
- **THEN** 系统从数据库加载通知历史
- **AND** 显示重启前的通知记录

#### Scenario: 通知历史自动清理

- **WHEN** 通知历史记录数量超过 10000 条
- **THEN** 系统自动删除最旧的通知记录
- **AND** 保留最近 10000 条

#### Scenario: 通知去重

- **WHEN** SSE 事件到达前端时前端正在从 API 加载通知历史
- **THEN** 系统 SHALL 通过事件 ID 去重
- **AND** 不产生重复通知记录

#### Scenario: 通知 DB 写入失败

- **WHEN** 通知数据库写入失败
- **THEN** 系统 SHALL 继续 SSE 广播
- **AND** 记录数据库写入错误日志
- **AND** 不影响服务正常运行

#### Scenario: 空通知状态

- **WHEN** 没有通知历史记录
- **THEN** 通知抽屉显示空状态提示信息
