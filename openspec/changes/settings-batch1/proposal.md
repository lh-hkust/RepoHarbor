## Why

设置页面存在多个 P0 级问题：8个死设置（前端有控件但后端不读取）、GET API 暴露代理凭据、PUT API 空字符串覆盖已存储值、无后端校验、即时保存无加载状态反馈、术语不一致（"Sync"5种含义、"Dock"翻译混乱）、主题/语言初始化闪烁、重启流程无健康检查、无设置搜索功能、平台令牌明文存储。这些问题严重影响用户体验和数据安全。

## What Changes

### 死设置处理（已有子变更 settings-dead-ux，当前在 design 阶段）

- 5项 LLM/邮件摘要设置置灰 + "规划中"(橙色)徽章
- 3项通知设置置灰 + "开发中"(蓝色)徽章
- GET /api/settings 响应脱敏（default_proxy 凭据遮盖、db_path 返回设置值不脱敏）
- PUT /api/settings 空字段保护（空字符串及脱敏占位符不覆盖）

### 死设置接线（8项直接修复，不置灰）

- `scheduler_interval_secs`：调度器读取设置值替代硬编码60秒
- `git_path`：sync.rs 传 settings.git_path 给 GitCommand::new
- `max_concurrent_syncs`：state.rs 读取设置值传给 TaskManager
- `disk_space_threshold_gb`：磁盘检查移出 GitHub 限制块
- `cache_ttl_days`：调度器 tick 新增缓存目录年龄检查，过期清理
- `pause_timeout_hours`：调度器 tick 检查暂停项超时，自动恢复
- `sync_timeout_minutes`：任务执行添加超时包裹
- `max_retry_attempts`：任务失败后按次数重试

### 后端校验 + 前端约束（合并组5）

- 后端数值范围校验（scheduler_interval、cache_ttl、max_concurrent 等）
- 前端 min/max 输入约束
- from_map 损坏值错误处理

### 加载状态 + 反馈（合并组8）

- 拆分全局 saving 状态为各操作独立 loading
- 各按钮 loading spinner
- toast 成功/失败差异化反馈
- 错误不再静默吞没

### 术语 + i18n 修复（合并组9）

- "Sync" 术语统一为5种明确含义
- "Dock" 翻译统一
- 硬编码字符串迁移到 i18n
- 分区标题国际化

### 主题/语言闪烁修复（合并组4 + 语言系统步骤1-8）

- ConfigContext 同步初始化（localStorage → 首帧渲染即正确语言）
- ColorModeContext 合并到 ConfigContext（消除竞态）
- 语言三态模型（auto | en | zh）
- detectSystemLang() 函数
- 主题同步初始化

### 重启流程改进（合并组11）

- 健康检查轮询
- 失败诊断信息
- 数据路径迁移降级处理

### 设置搜索（C6）

- 设置项全文搜索 + 同义词词典
- 搜索结果高亮定位

### 安全增强（F8 + SEC-004）

- OS 密钥库加密存储平台令牌和 LLM API Key
- GET 响应脱敏（与 settings-dead-ux 合并实施）

## Capabilities

### Modified Capabilities

- `runtime-settings`: 全面增强 — 死设置接线/置灰、GET 脱敏、PUT 保护、后端校验、加载状态、术语统一、主题/语言闪烁修复、重启流程、设置搜索、凭据加密

## Impact

- **前端**：`SettingsView.tsx`（置灰 + Chip + 加载状态 + 搜索 + 校验）、`ConfigContext.tsx`（同步初始化）、`ColorModeContext.tsx`（合并）、`Sidebar.tsx`（三态语言）、`i18n.ts`（术语统一 + 新键）
- **后端**：`settings.rs`（脱敏 + 校验 + 空字段保护）、`scheduler_loop.rs`（接线 + 缓存清理 + 超时）、`sync.rs`（git_path + 超时包裹）、`state.rs`（max_concurrent）、`task_manager.rs`（重试逻辑）
- **新增**：`crates/core/src/utils.rs`（redact_credentials 公共函数）、密钥库抽象模块
- **测试**：后端 settings API 测试、前端 SettingsView 测试、utils 单元测试

## Dependencies

- 无前置依赖，可立即开始
- 子变更 `settings-dead-ux` 已在 design 阶段，涵盖死设置置灰 + GET 脱敏 + PUT 保护
- `settings-dead-fix`（已完成）修复了部分设置接线问题

## Estimated Effort

~22 人天（可5-6人并行，约5天完成）
