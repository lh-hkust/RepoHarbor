## Why

配置导入非原子且破坏性（覆盖时不预览不验证）、无未保存保护（切换标签页丢失修改）、磁盘告警仅限 GitHub 平台且无三级阈值、工厂重置功能缺失、向导可完全跳过留空状态、通知系统 EventBroadcaster 已有基础设施但6个广播调用点未接通、调度器无时间窗口控制、语言系统缺少 UI 入口。这些问题大部分在第一批修复基础上才能安全开展，但通知系统接通（C5）无前置依赖，可与第一批并行。

## What Changes

### 配置导入/导出安全化（合并组2）

- 导入事务化（原子操作，失败回滚）— 当前 `import_config()` 在 `db/repository/config.rs:179-260` 先 delete 后 insert，无事务包裹，中途失败导致数据永久丢失
- 导入预览（展示变更前后对比）
- 导入验证（校验格式和值域）
- 导入后刷新内存缓存（当前 `state.settings` RwLock 在导入后不自动刷新，需手动调用 `get_all()` + `from_map()` 重建）
- 导出改进（排除敏感凭据、格式标准化）

### 未保存保护 + 反馈（合并组3）

- 脏状态追踪（dirty state tracking）
- TabPanel keepMounted（切换不丢失状态）
- 即时保存成功/失败反馈（使用 Batch1 的 toast 基础设施）
- 保存后重新获取设置（前端状态同步）

### 磁盘告警增强（合并组7）

> 基于 Batch1 已将磁盘检查移出 GitHub 限制块（C3 修补），本项在此基础上增加三级阈值和告警通知。

- 三级阈值（警告/严重/紧急）— 需在 Settings struct 新增 `disk_warning_threshold_gb`、`disk_severe_threshold_gb`、`disk_critical_threshold_gb` 字段
- 全平台告警通知（基于 C3 已移出的全平台磁盘检查）

### 工厂重置 + auto_start 统一（合并组10）

- auto_start 数据源统一（以 OS 注册表为权威源）— 修改 `crates/server/src/autostart.rs`，Linux 上需 systemd unit / macOS LaunchAgent fallback
- 工厂重置功能（清除 DB + 重置配置 + 清空缓存）— 必须先停止调度器、等待/取消运行中任务，再清除 DB（SQLite 文件在 Windows 上被连接占用时无法删除，需用 `DELETE FROM` 替代文件删除）

### 向导改进（合并组12）

- 向导不可跳过（必填字段验证）
- Dock 概念解释（首次使用引导）
- 令牌配置流程（向导内配置平台令牌）
- 跨平台路径说明

### 通知系统接通（C5）

> **注**：C5 无前置依赖，可与 Batch1 并行开展。

- EventBroadcaster 6个广播调用点接通 — 需架构变更：将 `EventBroadcaster` 传入 `InMemoryTaskManager::new()`（当前仅在 `AppState` 中，未传给 TaskManager）
- 同步事件通知（`broadcast_sync_started/completed/failed`）
- 磁盘警告通知（`broadcast_disk_warning`）
- 认证事件通知

### 调度器时间窗口（F3）

- 调度器支持时间窗口配置（仅在指定时段执行同步）— 作为全局 pre-filter 在 `scheduler_tick()` 中检查，当前时间在窗口外时直接返回
- 需在 Settings struct 新增 `sync_window_start: Option<String>` 和 `sync_window_end: Option<String>`（HH:MM 格式）
- 与 per-item cron 调度的交互：时间窗口为全局前置过滤，窗口外的 item 不执行

### 语言系统 UI 入口（步骤9-12）

> 依赖 Batch1 的步骤1-6（ConfigContext 重构 + detectSystemLang + 三态模型）

- SettingsView 语言下拉框新增 "auto" 选项
- Sidebar 三态语言切换处理（步骤10）
- SetupWizard 语言选择 UI
- 向导 handleFinish 保存语言设置

## Capabilities

### Modified Capabilities

- `runtime-settings`: 新增配置导入/导出安全化、未保存保护、磁盘告警增强、工厂重置、向导改进、通知系统接通、时间窗口、语言 UI 入口

## Impact

- **前端**：`SettingsView.tsx`（导入/导出 UI + 未保存保护 + 磁盘告警 + 工厂重置）、`SetupWizard.tsx`（向导改进 + 语言选择）、`Sidebar.tsx`（三态语言切换，步骤10）、`i18n.ts`（auto 选项翻译）、`ConfigContext.tsx`（脏状态追踪可能需要 context 级别改动）
  > SettingsView.tsx 在全部4个批次中均被修改。本批次负责：导入/导出 UI + 未保存保护 + 磁盘告警 + 工厂重置区域。
- **后端**：`crates/server/src/routes/settings.rs`（导入事务 + 工厂重置）、`crates/server/src/routes/config.rs`（导入预览 + 导出改进）、`crates/core/src/config.rs`（导入验证 + 事务化）、`crates/core/src/task_manager.rs`（EventBroadcaster 调用点）、`crates/server/src/event_broadcaster.rs`（广播方法签名可能需调整）、`crates/server/src/scheduler_loop.rs`（时间窗口）、`crates/server/src/state.rs`（EventBroadcaster 传入 TaskManager + AppState 变更）、`crates/server/src/autostart.rs`（auto_start 统一）、`crates/core/src/models.rs`（新增时间窗口 + 三级磁盘阈值字段）
- **DB 迁移**：新增 `sync_window_start`、`sync_window_end`、`disk_warning_threshold_gb`、`disk_severe_threshold_gb`、`disk_critical_threshold_gb` 字段到 Settings struct + `from_map()`
- **测试**：导入事务/回滚测试、导出排除凭据测试、未保存保护测试、通知系统广播测试、时间窗口边界测试、工厂重置测试（含运行中任务处理）

## Dependencies

- **跨批次依赖**：部分项目依赖第一批
  | 本批次项目 | 依赖第一批项目 | 说明 |
  |-----------|--------------|------|
  | 合并组2（导入/导出） | 合并组1（LLM 置灰） | 置灰后导出排除 |
  | 合并组3（未保存保护） | 合并组8（加载状态） | 使用 toast 基础设施 |
  | 合并组7（磁盘告警） | C3 修补 | 基于已移出的全平台检查 |
  | 合并组10（工厂重置） | 合并组1（LLM 置灰） | 重置后置灰状态恢复 |
  | 合并组12（向导改进） | 合并组9（术语统一） | 术语统一后向导文案 |
  | F3（时间窗口） | C3 修补 | 调度器基础 |
  | 语言步骤9-12 | 步骤1-6 | ConfigContext 重构 |
  | C5（通知系统） | **无** | 可与第一批并行 |

- **内部序列化**：
  1. EventBroadcaster 架构变更（传入 TaskManager）先完成
  2. 通知系统接通 + 磁盘告警可并行
  3. 导入/导出安全化独立
  4. 工厂重置依赖导入事务模式

## Downstream Dependencies

- **Batch 3** 依赖本批次的 C5（通知系统接通后 SSE 端到端）和 EventBroadcaster 架构变更
- **Batch 4** 依赖本批次的合并组2（导入安全化后偏好导出选项）和合并组3（未保存保护后效率增强）

## Estimated Effort

~18.5 人天（可4-5人并行，约4天完成）

> 注：C5 可与第一批并行开展，不计入对第一批的依赖等待。
