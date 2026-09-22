# 目标

设置页面第一批优化：修复 API 安全漏洞（GET 脱敏、PUT 空字段保护）、完善死设置接线（2项修补）、增强后端校验、改善加载状态反馈、统一术语 i18n、修复主题/语言初始化闪烁、改进重启流程、添加平台限制置灰、设置搜索、OS 密钥库加密存储。

# 范围

## 死设置 UX 置灰 + GET 脱敏 + PUT 保护

- 5项 LLM/邮件摘要设置置灰 + "规划中"(橙色) 徽章
- 3项通知设置置灰 + "开发中"(蓝色) 徽章
- GET /api/settings 响应脱敏（default_proxy 凭据遮盖、db_path 返回设置值不脱敏）
- PUT /api/settings 空字段保护（空字符串及脱敏占位符不覆盖已存储值）

## 死设置接线修补（2项）

> `settings-dead-fix`（commit `b08d48c`）已完成全部8个死设置字段接线。以下2项是在此基础上的补充增强：

- `max_retry_attempts`：当前 `with_backoff_retry` 仅应用于 release worker（`task_manager.rs:696`），需扩展到 `run_sync_worker`（`task_manager.rs:696-761`）
- `disk_space_threshold_gb`：当前磁盘检查在 `if repo.platform == "github"` 块内（`task_manager.rs:895`），需移出使适用于所有平台

## 后端校验 + 前端约束

- 后端数值范围校验（scheduler_interval、cache_ttl、max_concurrent 等）
- 前端 min/max 输入约束
- from_map 损坏值错误处理

## 加载状态 + 反馈

- 拆分全局 saving 状态为各操作独立 loading（当前 SettingsView.tsx 使用单全局 `saving` boolean）
- 各按钮 loading spinner
- toast 成功/失败差异化反馈
- 错误不再静默吞没

## 术语 + i18n 修复

- "Sync" 术语统一为5种明确含义（同步、同步任务、同步操作、同步设置、同步状态）
- "Dock" 翻译统一
- 硬编码字符串迁移到 i18n
- 分区标题国际化

## 主题/语言闪烁修复

- ConfigContext 同步初始化（localStorage → 首帧渲染即正确语言）
- ColorModeContext 合并到 ConfigContext（消除竞态）
- 语言三态模型（auto | en | zh）
- detectSystemLang() 函数
- 主题同步初始化

## 重启流程改进

- 健康检查轮询
- 失败诊断信息
- 数据路径迁移降级处理

## 平台限制置灰

- `auto_start` 设置在非桌面平台（如 Linux 服务器）上置灰并显示"本平台不支持"提示

## 设置搜索（C6）

- 设置项全文搜索 + 同义词词典
- 搜索结果高亮定位

## OS 密钥库加密（F8/R01）

- 平台令牌和 LLM API Key 使用 OS 密钥库加密存储
- 需在 `Cargo.toml` 添加 `keyring` crate 依赖
- Linux 无头服务器无 GUI/DBus 环境，需提供 fallback（如文件加密或环境变量）

# 非目标

- 不实现 LLM AI 分析功能本身
- 不实现通知系统（EventBroadcaster 广播接通、SSE 推送、通知 UI）— 属于 Batch 2/3
- 不实现邮件摘要功能
- 不做标签页结构重构（C10）— 属于 Batch 3
- 不做配置导入/导出安全化 — 属于 Batch 2
- 不做工厂重置 — 属于 Batch 2
- 不做 webhook 通知 — 属于 Batch 3
- 不做 schema 版本管理 — 属于 Batch 4
- 不做日志配置增强 — 属于 Batch 3

# 验收示例

A1: GET /api/settings 响应中 default_proxy 的凭据被遮盖为 `***`，db_path 返回设置值（目录路径）不脱敏
A2: PUT /api/settings 中 llm_api_key 和 default_proxy 为空字符串或脱敏占位符（`***@`）时不覆盖已存储值
A3: 8个死设置在前端置灰（disabled + opacity 0.5）并显示状态徽章（5项规划中橙色、3项开发中蓝色），鼠标悬停显示 Tooltip 说明
A4: 后端数值范围校验拒绝非法值并返回错误信息（如 scheduler_interval < 1 被拒绝、cache_ttl < 0 被拒绝）
A5: 各保存操作有独立 loading 状态（非全局 saving），操作中对应按钮显示 spinner
A6: 保存成功显示绿色 toast，失败显示红色 toast 并包含具体错误信息
A7: 设置页面术语统一（"Sync" 5种含义明确区分，"Dock" 翻译统一，无硬编码英文字符串）
A8: 首帧渲染即正确语言（无闪烁），语言三态模型（auto | en | zh）生效，auto 模式检测系统语言
A9: 主题初始化无闪烁（ColorModeContext 合并到 ConfigContext，同步初始化消除竞态）
A10: 重启后健康检查轮询并显示状态，失败时显示诊断信息
A11: max_retry_attempts 重试逻辑扩展到 sync worker（非仅 release worker）
A12: disk_space_threshold_gb 磁盘检查适用于所有平台（非仅 GitHub 仓库）
A13: auto_start 在非桌面平台（Linux 服务器）置灰并显示"本平台不支持"提示
A14: 设置页面提供全文搜索框，输入关键词后高亮匹配设置项并支持同义词（如输入"间隔"可匹配到 scheduler_interval）
A15: 平台令牌和 LLM API Key 通过 OS 密钥库加密存储，Linux 无头服务器使用 fallback 加密

# 约束与不变量

- Rust 后端：axum + SeaORM + SQLite，不改变现有数据库 schema
- React 前端：MUI v6 + i18n 双语（en + zh）
- 不破坏现有 API 兼容性（GET/PUT /api/settings 端点路径不变）
- keyring crate 依赖已确认添加
- Linux 无头服务器无 GUI/DBus 环境，keyring 需提供 fallback（文件加密或环境变量）
- 所有前端文本必须通过 i18n.ts，不硬编码
- 代码风格遵循 cargo fmt + clippy -D warnings + ESLint
- 提交前必须通过 cargo test + npm test + npm run build
- SettingsView.tsx 在全部4个批次中均被修改，本批次负责：置灰 + Chip + 加载状态 + 搜索 + 校验区域

# 决策

D1: 置灰方式 — MUI `disabled` + `opacity: 0.5` + `Chip` 徽章（复用项目已有置灰模式，如主题颜色字段 SettingsView.tsx:735-748）
D2: 徽章颜色 — 规划中用 `color="warning"`（#ed6c02），开发中用 `color="info"`（#0288d1）
D3: 代理凭据遮盖 — 复用 `redact_credentials` 逻辑，从 `git.rs:126` 提取为公共函数到 `utils.rs`，修复正则同时匹配 `http://` 和 `https://`
D4: db_path 不脱敏 — GET 返回 `settings.db_path.clone()`（设置值，目录路径），不返回 `resolved_db_path`（文件路径）
D5: 空字段保护 — `Some(v)` 且 `v.is_empty()` 时跳过写入；`default_proxy` 额外检测 `***@` 占位符
D6: 置灰后不发送保存请求 — `disabled` + `pointer-events: none` 阻止交互
D7: 死设置接线修补 — `max_retry_attempts` 扩展到 sync worker；`disk_space_threshold_gb` 移出 GitHub 限制块
D8: 加载状态 — 拆分全局 `saving` boolean 为各操作独立 loading state（如 `savingGeneral`、`savingAdvanced`、`savingSync` 等）
D9: 术语统一 — "Sync" 区分为同步/同步任务/同步操作/同步设置/同步状态5种含义；"Dock" 翻译统一为"停靠"
D10: 主题/语言 — ConfigContext 合并 ColorModeContext，同步初始化消除竞态；语言三态 auto|en|zh
D11: 重启流程 — 健康检查轮询（间隔 1s，超时 30s）+ 失败诊断信息
D12: 平台限制 — auto_start 在非桌面平台置灰 + "本平台不支持"提示
D13: 设置搜索 — 全文搜索 + 同义词词典（如"间隔"→scheduler_interval），搜索结果高亮定位
D14: OS 密钥库加密 — keyring crate 加密存储凭据，Linux fallback 使用文件加密（AES）或环境变量

# 待解决问题

无阻塞项。用户已确认全部目标、范围、关键决定、验收项和非目标。

# 验证预期

- `cargo test`：后端 settings API 测试（脱敏、空字段保护、数值范围校验、重试扩展、磁盘检查）
- `cargo test -p repoharbor-core`：utils 单元测试（redact_credentials 正则覆盖 http:// 和 https://）
- `cd frontend && npm test`：前端 SettingsView 测试（置灰、加载状态、术语一致性）
- `cd frontend && npm run build`：前端编译通过
- `cargo fmt --check && cargo clippy -- -D warnings`：代码风格和 lint
- 手动验证：首帧渲染无闪烁、重启健康检查轮询、auto_start 平台限制置灰
