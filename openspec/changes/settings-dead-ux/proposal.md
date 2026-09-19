## Why

设置页面中8个配置项虽有完整的前端控件和后端持久化，但后端从未读取使用——用户填写后静默失效。其中4项 LLM 设置和1项邮件摘要缺乏后端基础设施（需新建 AI 分析链路 / SMTP 客户端），3项通知设置已有 EventBroadcaster 但6个广播调用点未接通。同时 GET /api/settings 暴露代理凭据和数据库路径，PUT /api/settings 因前端回传空字符串而覆盖已存储的 API Key。本轮将这些"死设置"置灰并添加"即将推出"徽章，同时修复 API 安全问题。

## What Changes

- 4项 LLM 设置（llm_api_key、llm_model、llm_endpoint、llm_api_format）置灰 + "规划中"(橙色) 徽章
- 1项邮件摘要（notif_email_digest）置灰 + "规划中"(橙色) 徽章
- 3项通知设置（notif_sync_events、notif_disk_warnings、notif_auth_events）置灰 + "开发中"(蓝色) 徽章
- GET /api/settings 响应脱敏：遮盖 default_proxy 中的凭据；db_path 返回设置值（目录路径），不脱敏
- PUT /api/settings 空字段保护：llm_api_key 和 default_proxy 为空字符串或脱敏占位符时跳过写入
- 新增 i18n 翻译键：comingSoon、inDevelopment、planned、plannedTooltip、inDevelopmentTooltip

## Capabilities

### New Capabilities

无新增 capability。所有变更均为对现有 runtime-settings 能力的行为修改。

### Modified Capabilities

- `runtime-settings`: 新增死设置置灰 UX 要求（"规划中"/"开发中"徽章 + disabled 状态）；新增 GET /api/settings 响应脱敏要求（default_proxy 凭据遮盖、db_path 返回设置值不脱敏）；新增 PUT /api/settings 空字段保护要求（空字符串及脱敏占位符不覆盖已存储值）

## Impact

- **前端**：`frontend/src/components/SettingsView.tsx`（LLM 区块置灰 + 通知区块置灰 + Chip 徽章 + Tooltip）
- **前端**：`frontend/src/i18n.ts`（新增5个翻译键 × 2语言）
- **后端**：`crates/server/src/routes/settings.rs`（GET 脱敏逻辑 + PUT 空字段保护）
- **后端**：`crates/core/src/utils.rs`（提取 `redact_credentials` 为公共函数，修复正则以覆盖 http://）
- **测试**：`frontend/src/__tests__/SettingsView.test.tsx`（置灰状态断言）
- **测试**：后端 settings API 测试（脱敏 + 空字段保护断言）
