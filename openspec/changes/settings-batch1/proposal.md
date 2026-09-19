## Why

设置页面存在多个 P0 级问题：GET API 暴露代理凭据、PUT API 空字符串覆盖已存储值、无后端校验、即时保存无加载状态反馈、术语不一致（"Sync"5种含义、"Dock"翻译混乱）、主题/语言初始化闪烁、重启流程无健康检查、平台令牌明文存储。此外，`settings-dead-fix`（commit `b08d48c`，已合入）已完成全部8个死设置的接线工作，但其中2项仍需补充增强（重试逻辑扩展到 sync worker、磁盘检查移出 GitHub 限制块）。这些问题严重影响用户体验和数据安全。

## What Changes

### 死设置处理（已有子变更 settings-dead-ux，当前在 design 阶段）

- 5项 LLM/邮件摘要设置置灰 + "规划中"(橙色)徽章
- 3项通知设置置灰 + "开发中"(蓝色)徽章
- GET /api/settings 响应脱敏（default_proxy 凭据遮盖、db_path 返回设置值不脱敏）— **完全由 settings-dead-ux 负责**
- PUT /api/settings 空字段保护（空字符串及脱敏占位符不覆盖）— **完全由 settings-dead-ux 负责**

### 死设置接线修补（2项增强，原8项已由 settings-dead-fix 完成）

> **注**：`settings-dead-fix`（commit `b08d48c`）已将全部8个死设置字段接线到后端逻辑（`scheduler_interval_secs`、`git_path`、`max_concurrent_syncs`、`disk_space_threshold_gb`、`cache_ttl_days`、`pause_timeout_hours`、`sync_timeout_minutes`、`max_retry_attempts`）。以下2项是在此基础上的补充增强：

- `max_retry_attempts`：当前 `with_backoff_retry` 仅应用于 release worker（`task_manager.rs:696`），需扩展到 `run_sync_worker`（`task_manager.rs:696-761`）
- `disk_space_threshold_gb`：当前磁盘检查在 `if repo.platform == "github"` 块内（`task_manager.rs:895`），需移出使适用于所有平台

### 后端校验 + 前端约束（合并组5）

- 后端数值范围校验（scheduler_interval、cache_ttl、max_concurrent 等）
- 前端 min/max 输入约束
- from_map 损坏值错误处理

### 加载状态 + 反馈（合并组8）

- 拆分全局 saving 状态为各操作独立 loading（当前 SettingsView.tsx 使用单全局 `saving` boolean 控制所有按钮状态）
- 各按钮 loading spinner
- toast 成功/失败差异化反馈
- 错误不再静默吞没

### 术语 + i18n 修复（合并组9）

- "Sync" 术语统一为5种明确含义
- "Dock" 翻译统一
- 硬编码字符串迁移到 i18n
- 分区标题国际化

### 主题/语言闪烁修复（合并组4 + 语言系统步骤1-8）

> 合并组4（主题/语言闪烁）与语言系统步骤7-8存在重叠：步骤7（ConfigContext 同步初始化）和步骤8（主题同步初始化）即合并组4的核心内容，两者合并实施。

- ConfigContext 同步初始化（localStorage → 首帧渲染即正确语言）
- ColorModeContext 合并到 ConfigContext（消除竞态）
- 语言三态模型（auto | en | zh）
- detectSystemLang() 函数
- 主题同步初始化

> 完整8个语言步骤详见 `settings-decision-and-implementation-plan.zh-CN.md` §5.5。

### 重启流程改进（合并组11）

- 健康检查轮询
- 失败诊断信息
- 数据路径迁移降级处理

### 设置搜索（C6）

> **注**：此项为非紧急增强，若 Batch 1 工期紧张可推迟到 Batch 2。

- 设置项全文搜索 + 同义词词典
- 搜索结果高亮定位

### 安全增强（F8 = R01：OS 密钥库加密存储）

> **注**：此项为复杂独立功能，涉及新增 `keyring` crate 依赖。若 Batch 1 工期紧张可推迟到 Batch 2。

- OS 密钥库加密存储平台令牌和 LLM API Key
- 需在 `Cargo.toml` 添加 `keyring` crate 依赖
- Linux 无头服务器无 GUI/DBus 环境，需提供 fallback（如文件加密或环境变量）
- GET 响应脱敏和 PUT 空字段保护**不在此项范围内**，完全由 settings-dead-ux 负责

### 平台限制置灰说明

- `auto_start` 设置在非桌面平台（如 Linux 服务器）上应置灰并显示"本平台不支持"提示

## Capabilities

### Modified Capabilities

- `runtime-settings`: 全面增强 — 死设置接线修补、GET 脱敏（settings-dead-ux）、PUT 保护（settings-dead-ux）、后端校验、加载状态、术语统一、主题/语言闪烁修复、重启流程、设置搜索、凭据加密、平台限制置灰

## Impact

- **前端**：`SettingsView.tsx`（置灰 + Chip + 加载状态 + 搜索 + 校验；当前单全局 `saving` boolean 需拆分为各操作独立 loading）、`ConfigContext.tsx`（同步初始化）、`ColorModeContext.tsx`（合并到 ConfigContext）、`Sidebar.tsx`（Context 合并适配）、`i18n.ts`（术语统一 + 新键）
  > SettingsView.tsx 在全部4个批次中均被修改。本批次负责：置灰 + Chip + 加载状态 + 搜索 + 校验区域。
- **后端**：`crates/server/src/routes/settings.rs`（脱敏 + 校验 + 空字段保护）、`crates/server/src/scheduler_loop.rs`（缓存清理 + 超时）、`crates/core/src/config.rs`（配置读取 + from_map 校验）、`crates/server/src/routes/config.rs`（导出排除凭据）、`crates/server/src/autostart.rs`（自启动平台检测）、`crates/core/src/sync.rs`（git_path + 超时包裹）、`crates/server/src/state.rs`（max_concurrent）、`crates/core/src/task_manager.rs`（重试逻辑扩展到 sync worker + 磁盘检查移出 GitHub 块）、`crates/core/src/models.rs`（Settings struct + from_map 错误处理）
- **新增**：`crates/core/src/utils.rs`（redact_credentials 公共函数，由 settings-dead-ux 创建）、密钥库抽象模块
- **依赖**：`Cargo.toml`（workspace）和 `crates/server/Cargo.toml` 添加 `keyring` crate（若 F8 不推迟）
- **测试**：后端 settings API 测试（脱敏、空字段保护、数值范围校验）、前端 SettingsView 测试（置灰、加载状态、搜索）、utils 单元测试（redact_credentials 正则）、keyring 加密/解密 + Linux fallback 测试

## Dependencies

- **跨批次依赖**：无，本批次可独立开始
- **内部序列化**：
  1. settings-dead-ux（design → build → verify）先完成 GET 脱敏 + PUT 保护
  2. 后端校验 + 前端约束可并行
  3. 加载状态 + 术语 i18n 可并行
  4. 主题/语言闪烁修复依赖 ConfigContext 重构
  5. 安全增强（F8）独立，可最后实施
- **已完成基础**：`settings-dead-fix`（commit `b08d48c`）已完成全部8个死设置字段接线

## Downstream Dependencies

- **Batch 2** 依赖本批次的后端校验框架和 i18n 术语统一
- **Batch 3** 依赖本批次的 ConfigContext 重构（标签页重构需要稳定的 context）
- **Batch 4** 依赖本批次和 Batch 2/3 的全部基础工作

## Estimated Effort

~17 人天（可5-6人并行，约6-7天完成）

> 原估 ~22 人天已调整：移除8项已完成接线工作（-3天）、移除 SEC-004 重复计算（-0.5天）、移除 settings-dead-ux 独立子变更工时（-4天，由子变更单独计算）、增加2项修补工作（+1天）、增加 keyring 依赖和 Linux fallback 复杂度（+1.5天）→ 22 - 3 - 0.5 - 4 + 1 + 1.5 = 17
