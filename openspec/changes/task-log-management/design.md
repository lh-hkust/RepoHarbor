## Context

当前日志清理逻辑在 `crates/core/src/db/sqlite.rs:260-278` 的 `cleanup_old_tasks` 函数中，仅支持按 `retention_days`（天数）和 `retention_count`（数量）双重策略清理。清理操作通过 `POST /api/logs/cleanup` 手动触发，使用设置中的 `log_retention_days` 和 `log_retention_count` 值。

`scheduler_tick`（`crates/server/src/scheduler_loop.rs:41-90`）每 60 秒执行一次，仅处理同步调度，不执行日志清理。

日志存储在 `sync_tasks` 表中，包含 `dock_id`、`status`、`source`、`started_at` 等字段，已有对应索引。

## Goals / Non-Goals

**Goals:**
- 按渡口、时间范围、状态、来源筛选清理日志
- 自动定时清理（在 scheduler tick 中执行）
- 前端 UI 提供筛选条件选择器
- 保留现有的天数+数量自动清理策略作为兜底

**Non-Goals:**
- 不添加日志导出功能
- 不修改 `sync_tasks` 表结构
- 不添加日志归档功能
- 不修改日志查看/分页 API

## Decisions

### D1: 筛选清理 API 设计

**选择**：`POST /api/logs/cleanup` 支持可选的筛选参数 `{ dock_id, start_date, end_date, status, source }`，所有参数可选，不传则不过滤该维度
**替代方案**：为每种筛选创建独立 API 端点
**理由**：单一端点 + 可选参数更简洁，前端灵活组合筛选条件

### D2: 自动清理集成到 scheduler tick

**选择**：在 `scheduler_tick` 中新增日志清理调用，每次 tick 执行一次天数+数量策略清理（使用设置中的 `log_retention_days` 和 `log_retention_count`）
**替代方案**：独立的清理定时器
**理由**：复用现有的 60 秒 tick 循环，避免新增定时器。清理操作幂等且轻量（DELETE 语句有索引支持）

### D3: 自动清理频率配置

**选择**：新增 `log_auto_cleanup_interval` 设置项（单位：秒，默认 300 即 5 分钟），scheduler tick 中累计达到该间隔时执行清理
**替代方案**：每次 tick 都执行清理
**理由**：每 60 秒清理一次过于频繁，5 分钟间隔更合理。通过设置可调整

### D4: 前端筛选 UI——独立标签页

**选择**：在 `SettingsView.tsx` 中新增独立的"日志管理"标签页，包含筛选条件区域、清理操作、自动清理配置
**替代方案**：在现有"程序"标签页的清理按钮旁新增筛选条件
**理由**：日志清理功能涉及多个筛选维度和配置项，独立标签页布局更清晰，符合统一风格（与其他标签页结构一致：标题 + 内容区域）

### D5: 保留现有清理逻辑作为兜底

**选择**：自动清理始终执行天数+数量策略清理（无筛选），手动清理支持筛选参数
**理由**：自动清理是兜底策略，确保日志不会无限增长；手动清理提供精确控制

## Risks / Trade-offs

- **[风险] 筛选清理可能误删重要日志** → 手动清理前显示将删除的日志数量，用户确认后执行
- **[风险] 自动清理在大量日志时可能耗时** → DELETE 语句有 `idx_sync_tasks_started_at` 索引支持，清理效率有保障
- **[权衡] 自动清理频率默认 5 分钟** → 可通过设置调整，用户可根据数据量自定义

## Migration Plan

1. 修改 `cleanup_old_tasks` 函数：新增筛选参数重载方法 `cleanup_tasks_with_filter`
2. 修改 `scheduler_tick`：新增自动清理调用，使用累计间隔判断
3. 修改 `POST /api/logs/cleanup`：解析并传递筛选参数
4. 修改 `SettingsView.tsx`：新增独立的"日志管理"标签页，包含筛选 UI 和自动清理配置
5. 新增 `log_auto_cleanup_interval` 设置项

## Open Questions

- 筛选清理是否需要预览（dry-run）模式？（建议：是，返回将删除的日志数量）
- 自动清理是否需要记录清理日志？（建议：是，通过 tracing 记录）
