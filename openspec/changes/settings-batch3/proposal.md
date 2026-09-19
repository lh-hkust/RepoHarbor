## Why

设置页面标签页结构混乱（5-10个文件需要结构性重组）、日志配置不足（无级别控制、无文件路径配置、无轮转）、无 Webhook 通知功能、通知系统缺少端到端 SSE 事件推送。这些问题需要在前两批修复基础上开展，因为标签页重构依赖 LLM 置灰完成，日志配置建议在标签页重构后进行。

## What Changes

### 标签页重构（C10）

- 设置页面标签页结构重组
- 合并相关设置到逻辑分组
- 减少标签页数量，改善导航
- 5-10个文件结构性重组

### 日志配置增强（合并组6）

- 日志级别可配置（debug/info/warn/error）
- 日志文件路径配置
- 日志轮转（按大小/时间）

### Webhook 通知（F6）

- Webhook URL 配置
- 事件触发 Webhook 推送
- 支持自定义 payload 模板

### 通知系统端到端（U03）

- SSE 事件推送（服务端到前端实时通知）
- 通知抽屉 UI 完善
- 通知历史记录

## Capabilities

### Modified Capabilities

- `runtime-settings`: 新增标签页结构、日志配置、Webhook 通知、SSE 事件推送

## Impact

- **前端**：`SettingsView.tsx`（标签页重构 + 日志配置 UI + Webhook 配置）、通知抽屉组件
- **后端**：`settings.rs`（日志配置 + Webhook 配置）、`scheduler_loop.rs`（日志级别应用）、新增 SSE 端点、新增 Webhook 推送模块
- **测试**：标签页结构测试、日志配置测试、Webhook 推送测试、SSE 事件测试

## Dependencies

- **依赖第一批**：合并组1（LLM 置灰后标签页重构）
- **依赖第二批**：C5（通知系统接通后 SSE 端到端）、合并组9（术语统一后标签页标题）

## Estimated Effort

~9 人天（可3人并行，约3天完成）
