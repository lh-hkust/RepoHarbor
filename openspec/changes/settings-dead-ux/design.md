## Context

设置页面中8个配置项（4项 LLM、3项通知、1项邮件摘要）虽有前端控件和后端持久化，但后端从未读取使用。GET /api/settings 暴露代理凭据。PUT /api/settings 因前端回传空字符串覆盖已存储的 API Key。详见 proposal.md。

当前前端 LLM 区块在 `SettingsView.tsx:1101-1121`（advanced 标签页），通知区块在 `777-797`（general 标签页）。后端 GET/PUT 处理器在 `settings.rs:46-320`。已有 `redact_credentials` 函数在 `git.rs:126` 可复用。

## Goals / Non-Goals

**Goals:**
- 将8个死设置置灰并添加"即将推出"徽章，让用户了解功能状态
- GET 响应中遮盖代理凭据；db_path 返回设置值（目录路径），不脱敏
- PUT 请求中空字符串及脱敏占位符不覆盖已存储的敏感字段

**Non-Goals:**
- 不实现 LLM AI 分析、通知系统、邮件摘要功能本身
- 不做 OS 密钥库加密（F8/R01）
- 不做后端数值校验（合并组5）
- 不重构标签页结构（C10）

## Decisions

### D1: 置灰方式 — MUI `disabled` + `opacity` + `Chip` 徽章

**选择**: 复用项目已有的置灰模式（主题颜色字段 `SettingsView.tsx:735-748` 使用 `opacity: 0.5` + `disabled` prop），新增 MUI `Chip` 组件作为状态徽章。

**替代方案**: 隐藏控件（`display: none`）——拒绝，因为用户需要知道这些功能存在于路线图中。

**理由**: 置灰 + 徽章让用户看到功能在路线图中但不收集无效数据，符合计划文档的"核心原则"。

### D2: 徽章颜色 — `warning`(橙) / `info`(蓝)

**选择**: 规划中用 `color="warning"`（#ed6c02），开发中用 `color="info"`（#0288d1）。

**替代方案**: 统一用一种颜色——拒绝，因为两种状态需要让用户建立不同预期（"未来会有" vs "快了"）。

### D3: 代理凭据遮盖 — 复用 `redact_credentials` 逻辑

**选择**: 将 `git.rs:126` 的 `redact_credentials` 函数提取为公共辅助函数（移动到 `crates/core/src/utils.rs`），在 GET handler 中对 `default_proxy` 调用。同时修复正则表达式：当前仅匹配 `https://`，需扩展为同时匹配 `http://` 和 `https://`，替换模式从完整匹配改为捕获组替换（`"${1}***@"`）。

**替代方案**: 在 GET handler 中内联正则——拒绝，因为已有可复用逻辑且避免重复。

**注意**: 提取后需在 `crates/core/src/lib.rs` 中注册 `pub mod utils;`。

### D4: db_path 不脱敏 — 返回设置值（目录路径）

**选择**: GET /api/settings 中 `db_path` 原样返回设置值（即用户指定的目录路径），不做任何脱敏处理。

**理由**: db_path 是数据存储目录路径，不含凭据，不属于敏感信息。用户需要看到自己设置的路径以便确认。前端 `handleDataPathSaveAndRestart` 发送 `settings.db_path` 回 PUT 端点，如果 GET 返回脱敏值会导致回写问题。

**注意**: 当前 GET handler 返回的是 `resolved_db_path`（即 `settings.db_path.join("repoharbor.db")`，文件路径），需改为返回 `settings.db_path.clone()`（设置值，目录路径）。此变更不影响 `resolve_db_path` 函数的内部使用（该函数仍用于打开数据库连接）。

### D5: 空字段保护 — `if let Some(v) = body.xxx { if !v.is_empty() && !v.contains("***@") { ... } }`

**选择**: 在 PUT handler 中对 `llm_api_key` 和 `default_proxy` 增加空字符串检查：`Some(v)` 且 `v.is_empty()` 时跳过写入。对 `default_proxy` 额外增加脱敏占位符检测：`v.contains("***@")` 时跳过写入，防止 GET 返回的脱敏值被回写覆盖原始凭据。

**替代方案**: 前端不发送空字段——拒绝，因为前端 `handleAdvancedSave` 始终发送所有字段，修改前端行为不如后端保护可靠。后端保护是防御性编程的最佳实践。

### D6: 前端置灰后不发送保存请求

**选择**: LLM 区块的"保存"按钮隐藏或禁用，通知开关的 `handleInstantSave` 在置灰状态下不触发。

**理由**: 置灰控件 `pointer-events: none` 已阻止交互，但需确保 `onChange` 不会被程序化触发。

## Risks / Trade-offs

- [db_path 返回值变更可能影响前端] → GET 改为返回设置值（目录路径）而非解析的文件路径，前端 `handleDataPathSaveAndRestart` 发送的是 `settings.db_path`（即 GET 返回值），变更后往返一致，不再有路径拼接 bug
- [置灰后用户无法清除已存储的 LLM API Key] → 可在后续变更中添加"清除"按钮；本轮不处理
- [代理凭据遮盖正则可能遗漏非常规格式] → 修复后覆盖 `http://` 和 `https://` 两种协议；非标准格式（如 socks5://）不在本轮处理范围
- [default_proxy 脱敏值回写风险] → PUT handler 增加 `***@` 检测，防止 GET 返回的脱敏值被回写
