# runtime-settings 完整目标规格

本规格描述 settings-batch1 变更归档后 `runtime-settings` capability 的完整行为。

## 概述

`runtime-settings` 覆盖设置页面的读取、写入、校验、UI 展示和平台适配。设置页面分为常规、同步、高级三个标签页，通过 GET /api/settings 读取、PUT /api/settings 写入。

## 死设置置灰与"即将推出"徽章

系统 SHALL 将缺乏后端基础设施的设置项在 UI 中置灰（disabled + opacity 0.5），并显示"即将推出"徽章以区分两种状态：

- **"规划中"(橙色 `warning`)**：需实现复杂独立功能且后端无基础设施或仅有持久化，时间线不确定。适用于：llm_api_key、llm_model、llm_endpoint、llm_api_format、notif_email_digest。
- **"开发中"(蓝色 `info`)**：需实现复杂独立功能但已有部分后端基础设施，时间线中期。适用于：notif_sync_events、notif_disk_warnings、notif_auth_events。

置灰控件 SHALL 不可交互（pointer-events: none）。徽章 SHALL 使用 MUI Chip 组件。每个置灰区块 SHALL 附带 Tooltip 说明当前状态。置灰控件的保存按钮 SHALL 隐藏或禁用，前端 SHALL 不向 PUT /api/settings 发送更新请求。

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

## GET 设置 API 响应脱敏

系统 SHALL 在 GET /api/settings 响应中对敏感字段进行脱敏处理：

- `default_proxy`：SHALL 遮盖 URL 中嵌入的凭据（如 `http://user:pass@host:port` 中的 `user:pass` 部分），替换为 `***`。脱敏正则 SHALL 同时匹配 `http://` 和 `https://` 协议。脱敏函数 SHALL 为公共函数 `redact_credentials`，位于 `crates/core/src/utils.rs`。
- `db_path`：SHALL 原样返回设置值（目录路径），不脱敏。不返回 `resolved_db_path`（文件路径）。
- `llm_api_key`：SHALL 返回空字符串（现有行为，保持不变）。

#### Scenario: 代理 URL 凭据遮盖（https）

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `default_proxy` 存储值为 `https://admin:secret@proxy.example.com:8080`
- **THEN** 响应中 `default_proxy` 值为 `https://***@proxy.example.com:8080`

#### Scenario: 代理 URL 凭据遮盖（http）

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
- **AND** 响应中不包含 `resolved_db_path`（文件路径）

#### Scenario: 数据库路径未设置时返回 null

- **WHEN** 客户端发送 GET /api/settings
- **AND** 数据库中 `db_path` 未设置或为空
- **THEN** 响应中 `db_path` 值为 `null`

## PUT 设置 API 空字段保护

系统 SHALL 在 PUT /api/settings 请求中对敏感字段实施空字段保护：

- `llm_api_key`：当请求体中 `llm_api_key` 为空字符串时，SHALL 跳过写入。
- `default_proxy`：当请求体中 `default_proxy` 为空字符串 **或** 包含脱敏占位符 `***@` 时，SHALL 跳过写入。

#### Scenario: 空字符串 API Key 不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `llm_api_key` 为空字符串 `""`
- **AND** 数据库中已存储 `llm_api_key` 为 `sk-abc123`
- **THEN** 系统不写入 `llm_api_key` 字段
- **AND** 数据库中 `llm_api_key` 保持为 `sk-abc123`

#### Scenario: 非空 API Key 正常写入

- **WHEN** 客户端发送 PUT /api/settings，body 中 `llm_api_key` 为 `sk-new456`
- **THEN** 系统将 `llm_api_key` 更新为 `sk-new456`

#### Scenario: 空字符串代理不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `default_proxy` 为空字符串 `""`
- **AND** 数据库中已存储 `default_proxy` 为 `http://proxy.example.com:8080`
- **THEN** 系统不写入 `default_proxy` 字段
- **AND** 数据库中 `default_proxy` 保持为 `http://proxy.example.com:8080`

#### Scenario: 脱敏占位符代理不覆盖已存储值

- **WHEN** 客户端发送 PUT /api/settings，body 中 `default_proxy` 为 `http://***@proxy.example.com:8080`
- **AND** 数据库中已存储 `default_proxy` 为 `http://admin:secret@proxy.example.com:8080`
- **THEN** 系统不写入 `default_proxy` 字段
- **AND** 数据库中 `default_proxy` 保持为 `http://admin:secret@proxy.example.com:8080`

## 后端数值范围校验

系统 SHALL 在 PUT /api/settings 请求中对数值字段进行范围校验。非法值 SHALL 被拒绝并返回 400 错误，错误信息 SHALL 包含具体字段名和合法范围。

校验规则：

| 字段 | 最小值 | 最大值 | 说明 |
|------|--------|--------|------|
| scheduler_interval_secs | 1 | 86400 | 调度器间隔（秒） |
| cache_ttl_days | 0 | 365 | 缓存保留天数 |
| max_concurrent_syncs | 1 | 100 | 最大并发同步数 |
| disk_space_threshold_gb | 0 | 10000 | 磁盘空间阈值（GB） |
| pause_timeout_hours | 0 | 720 | 暂停超时（小时） |
| sync_timeout_minutes | 1 | 1440 | 同步超时（分钟） |
| max_retry_attempts | 0 | 100 | 最大重试次数 |

系统 SHALL 在 `from_map` 中处理损坏值（非数字、溢出、类型不匹配）时返回错误而非 panic 或静默使用默认值。

#### Scenario: 非法调度器间隔被拒绝

- **WHEN** 客户端发送 PUT /api/settings，body 中 `scheduler_interval_secs` 为 `0`
- **THEN** 系统返回 400 错误
- **AND** 错误信息包含 "scheduler_interval_secs" 和合法范围 "1-86400"

#### Scenario: 非法缓存天数被拒绝

- **WHEN** 客户端发送 PUT /api/settings，body 中 `cache_ttl_days` 为 `-1`
- **THEN** 系统返回 400 错误
- **AND** 错误信息包含 "cache_ttl_days" 和合法范围 "0-365"

#### Scenario: 合法值正常写入

- **WHEN** 客户端发送 PUT /api/settings，body 中 `scheduler_interval_secs` 为 `300`
- **THEN** 系统将 `scheduler_interval_secs` 更新为 `300`

#### Scenario: from_map 损坏值错误处理

- **WHEN** 数据库中 `cache_ttl_days` 存储值为非数字字符串 `"abc"`
- **AND** 系统启动时调用 `from_map` 加载设置
- **THEN** 系统返回错误而非 panic
- **AND** 错误信息包含字段名和损坏值描述

## 加载状态与反馈

系统 SHALL 将设置页面的全局 `saving` boolean 拆分为各操作独立的 loading 状态。每个保存操作 SHALL 有独立的 loading spinner。保存结果 SHALL 通过 toast 差异化反馈。

#### Scenario: 各保存操作独立 loading

- **WHEN** 用户修改常规设置并点击"保存"
- **THEN** 常规设置保存按钮显示 loading spinner
- **AND** 高级设置保存按钮不显示 loading spinner（可正常交互）
- **AND** 同步设置保存按钮不显示 loading spinner

#### Scenario: 保存成功 toast

- **WHEN** 用户保存设置且后端返回成功
- **THEN** 显示绿色 success toast
- **AND** toast 内容为"设置已保存"或对应 i18n 键

#### Scenario: 保存失败 toast

- **WHEN** 用户保存设置且后端返回错误
- **THEN** 显示红色 error toast
- **AND** toast 内容包含具体错误信息（非泛化"保存失败"）
- **AND** 错误信息通过 i18n 翻译

## 术语统一与 i18n

系统 SHALL 统一设置页面中的术语翻译。所有 UI 文本 SHALL 通过 i18n.ts 管理，不硬编码。

"Sync" 术语 SHALL 区分为以下5种含义：

| 原文 | 统一翻译 | 语境 |
|------|----------|------|
| Sync（操作） | 同步 | 手动触发同步操作 |
| Sync（任务） | 同步任务 | 同步任务列表/状态 |
| Sync（设置） | 同步设置 | 同步配置标签页 |
| Sync（状态） | 同步状态 | 仓库同步运行状态 |
| Sync（功能） | 同步功能 | 同步功能总体描述 |

"Dock" SHALL 统一翻译为"停靠"。

#### Scenario: 术语在 UI 中统一

- **WHEN** 用户浏览设置页面
- **THEN** "Sync" 相关术语根据语境显示正确翻译
- **AND** "Dock" 统一显示为"停靠"（中文）或 "Dock"（英文）
- **AND** 所有文本通过 i18n.ts 管理，无硬编码字符串

## 主题/语言初始化

系统 SHALL 通过 ConfigContext 同步初始化消除首帧渲染闪烁。ColorModeContext SHALL 合并到 ConfigContext。

语言 SHALL 支持三态模型：`auto`（检测系统语言）、`en`（英文）、`zh`（中文）。`auto` 模式 SHALL 调用 `detectSystemLang()` 检测系统语言。

#### Scenario: 首帧渲染即正确语言

- **WHEN** 用户设置了语言为 `zh`
- **AND** 用户刷新页面
- **THEN** 首帧渲染即为中文（无英文闪烁）
- **AND** localStorage 中的语言设置在首帧渲染前读取

#### Scenario: auto 模式检测系统语言

- **WHEN** 用户设置了语言为 `auto`
- **AND** 系统语言为英文
- **THEN** UI 显示英文
- **WHEN** 系统语言变为中文
- **THEN** UI 显示中文

#### Scenario: 主题初始化无闪烁

- **WHEN** 用户设置了暗色主题
- **AND** 用户刷新页面
- **THEN** 首帧渲染即为暗色主题（无亮色闪烁）
- **AND** ColorModeContext 已合并到 ConfigContext，无竞态条件

## 重启流程

系统 SHALL 在用户触发重启（如修改 db_path 后）时执行健康检查轮询。重启后 SHALL 轮询健康检查端点，显示状态。失败时 SHALL 显示诊断信息。

#### Scenario: 重启后健康检查成功

- **WHEN** 用户修改 db_path 并触发重启
- **AND** 系统重启后健康检查端点返回 200
- **THEN** UI 显示"重启成功"状态
- **AND** 页面自动恢复连接

#### Scenario: 重启后健康检查失败

- **WHEN** 用户修改 db_path 并触发重启
- **AND** 系统重启后健康检查端点在 30 秒内未返回 200
- **THEN** UI 显示"重启超时"状态
- **AND** 显示诊断信息（如端口占用、路径不存在等可能原因）

#### Scenario: 数据路径迁移降级

- **WHEN** 用户修改 db_path 并触发重启
- **AND** 新路径不可写或迁移失败
- **THEN** 系统降级到原路径
- **AND** UI 显示"路径迁移失败，已回退到原路径"警告

## 死设置接线修补

系统 SHALL 将以下2项死设置接线修补到位：

### max_retry_attempts 扩展到 sync worker

`with_backoff_retry` SHALL 应用于 `run_sync_worker`（`task_manager.rs:696-761`），而非仅 release worker（`task_manager.rs:696`）。

#### Scenario: sync worker 重试生效

- **WHEN** sync worker 执行同步任务失败
- **AND** `max_retry_attempts` 设置为 3
- **THEN** sync worker 按 backoff 策略重试最多 3 次
- **AND** 重试次数受 `max_retry_attempts` 设置控制

### disk_space_threshold_gb 移出 GitHub 限制块

磁盘空间检查 SHALL 适用于所有平台的仓库，而非仅 GitHub 仓库。当前检查在 `if repo.platform == "github"` 块内（`task_manager.rs:895`），SHALL 移出该块。

#### Scenario: 非 GitHub 仓库磁盘检查

- **WHEN** 非 GitHub 平台的仓库（如 Gitea、GitLab）执行同步
- **AND** 磁盘剩余空间低于 `disk_space_threshold_gb` 设置值
- **THEN** 系统发出磁盘空间警告
- **AND** 行为与 GitHub 仓库一致

## 平台限制置灰

系统 SHALL 在非桌面平台（如 Linux 无头服务器）上对 `auto_start` 设置置灰并显示"本平台不支持"提示。

#### Scenario: Linux 服务器 auto_start 置灰

- **WHEN** 应用运行在 Linux 无头服务器平台
- **AND** 用户打开设置页面
- **THEN** `auto_start` 开关显示为灰色不可切换
- **AND** 旁边显示"本平台不支持"提示

## 设置搜索

系统 SHALL 在设置页面提供全文搜索框，支持关键词搜索和同义词匹配。搜索结果 SHALL 高亮定位到匹配的设置项。

同义词词典 SHALL 覆盖常见中文和英文别名，如"间隔"→`scheduler_interval_secs`、"缓存"→`cache_ttl_days`、"并发"→`max_concurrent_syncs`等。

#### Scenario: 关键词搜索设置项

- **WHEN** 用户在设置搜索框中输入"间隔"
- **THEN** 搜索结果高亮显示 `scheduler_interval_secs` 设置项
- **AND** 页面滚动定位到该项

#### Scenario: 英文关键词搜索

- **WHEN** 用户在设置搜索框中输入"interval"
- **THEN** 搜索结果高亮显示 `scheduler_interval_secs` 设置项
- **AND** 页面滚动定位到该项

#### Scenario: 无匹配结果

- **WHEN** 用户在设置搜索框中输入"xyz不存在"
- **THEN** 显示"未找到匹配的设置项"提示
- **AND** 不高亮任何设置项

## OS 密钥库加密存储

系统 SHALL 使用 OS 密钥库加密存储平台令牌和 LLM API Key。系统 SHALL 在 `Cargo.toml` 添加 `keyring` crate 依赖。

Linux 无头服务器无 GUI/DBus 环境时，系统 SHALL 提供 fallback 加密方案（文件加密或环境变量）。

#### Scenario: Windows/macOS 密钥库加密

- **WHEN** 应用运行在 Windows 或 macOS 平台
- **AND** 用户保存平台令牌或 LLM API Key
- **THEN** 凭据通过 OS 密钥库（Windows Credential Manager / macOS Keychain）加密存储
- **AND** 数据库中不存储明文凭据

#### Scenario: Linux 无头服务器 fallback

- **WHEN** 应用运行在 Linux 无头服务器（无 GUI/DBus）
- **AND** 用户保存平台令牌或 LLM API Key
- **THEN** 凭据通过 fallback 方案加密存储（文件加密或环境变量）
- **AND** 系统日志记录使用了 fallback 方案

#### Scenario: 密钥库不可用时降级

- **WHEN** OS 密钥库服务不可用（如 D-Bus 未运行）
- **THEN** 系统自动降级到 fallback 加密方案
- **AND** 不影响设置保存功能正常使用
