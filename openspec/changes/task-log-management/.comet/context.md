# Comet Design Handoff

- Change: task-log-management
- Phase: design
- Mode: compact
- Context hash: 2b3d28c4107c221720be583aaf794adc8a8628c90e92d53c00dcaccdf690ba63

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/task-log-management/proposal.md

- Source: openspec/changes/task-log-management/proposal.md
- Lines: 1-28
- SHA256: c9c4128d285594e36f81b265364fa94aed30c51e920613fa04398fea3f2f1de8

```md
## Why

RepoHarbor 的日志清理功能目前仅支持按天数和数量手动清理，用户无法按渡口、时间范围、状态或类型筛选清理。清理操作需要用户手动点击按钮触发，无自动定时清理机制。随着使用时间增长，日志数据不断积累，需要更灵活的清理策略和自动化机制。

## What Changes

- 新增按渡口（dock_id）筛选清理日志
- 新增按时间范围筛选清理日志
- 新增按状态（success/failed/cancelled/interrupted）筛选清理日志
- 新增按来源（manual/scheduler）筛选清理日志
- 新增自动定时清理：在 scheduler tick 中执行清理，频率可配置
- 修改前端 UI：新增筛选条件选择器
- 新增 `POST /api/logs/cleanup` 支持筛选参数

## Capabilities

### New Capabilities
- `task-log-management`: 任务日志管理，包括按渡口/时间/状态/类型筛选清理、自动滚动定时清理

### Modified Capabilities
- `async-task-management`: 在 scheduler tick 中新增自动日志清理调用
- `rest-api`: 日志清理 API 支持筛选参数

## Impact

- **代码**：`crates/core/src/db/sqlite.rs`（`cleanup_old_tasks` 增加筛选参数）、`crates/server/src/scheduler_loop.rs`（新增自动清理调用）、`crates/server/src/routes/tasks.rs`（API 适配筛选参数）、`frontend/src/components/SettingsView.tsx`（清理 UI 增强）
- **API**：`POST /api/logs/cleanup` 支持 `{ dock_id, start_date, end_date, status, source }` 筛选参数
- **依赖**：无新增依赖

```

## openspec/changes/task-log-management/design.md

- Source: openspec/changes/task-log-management/design.md
- Lines: 1-71
- SHA256: 4650b9e3ab527d384ca54c61769e8c9455f9904b6dfbda461808bfedcd763624

```md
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

```

## openspec/changes/task-log-management/tasks.md

- Source: openspec/changes/task-log-management/tasks.md
- Lines: 1-48
- SHA256: 10364dde8534a03707d0e14d6df906ea00bee3c2f2cd43b966b44b63e1bc9837

```md
## 1. 后端清理逻辑修改

- [ ] 1.1 在 `crates/core/src/repository.rs` 的 `TaskRepository` trait 中新增 `cleanup_tasks_with_filter` 方法签名
- [ ] 1.2 在 `crates/core/src/db/sqlite.rs` 中实现 `cleanup_tasks_with_filter`：支持 dock_id、start_date、end_date、status、source 筛选
- [ ] 1.3 实现 `cleanup_tasks_preview` 方法：返回将删除的记录数量但不实际删除（dry_run）
- [ ] 1.4 修改现有 `cleanup_old_tasks` 保持不变（作为自动清理的兜底策略）

## 2. 自动清理集成

- [ ] 2.1 在 `Settings` 结构体中新增 `log_auto_cleanup_interval: u32` 字段（默认 300 秒）
- [ ] 2.2 在 `crates/server/src/scheduler_loop.rs` 的 `scheduler_tick` 中新增自动清理调用
- [ ] 2.3 实现累计间隔判断：使用 `AtomicU64` 或 `Instant` 记录上次清理时间，达到间隔时执行
- [ ] 2.4 自动清理通过 tracing 记录清理的日志数量

## 3. API 修改

- [ ] 3.1 修改 `POST /api/logs/cleanup`：解析可选的筛选参数 `{ dock_id, start_date, end_date, status, source, dry_run }`
- [ ] 3.2 无筛选参数时执行默认天数+数量策略清理
- [ ] 3.3 有筛选参数时调用 `cleanup_tasks_with_filter`
- [ ] 3.4 `dry_run: true` 时调用 `cleanup_tasks_preview` 返回 `{ would_delete: N }`
- [ ] 3.5 正常清理返回 `{ deleted: N }`

## 4. 前端 UI——独立日志管理标签页

- [ ] 4.1 在 `frontend/src/api.ts` 中修改 `cleanupLogs()` 方法支持筛选参数
- [ ] 4.2 在 `frontend/src/domain.ts` 中新增 `LogCleanupFilter` 接口
- [ ] 4.3 在 `SettingsView.tsx` 中新增"日志管理"标签页，与其他标签页风格统一
- [ ] 4.4 实现渡口下拉选择器（从现有渡口列表加载）
- [ ] 4.5 实现时间范围日期选择器（开始日期 + 结束日期）
- [ ] 4.6 实现状态多选（success/failed/cancelled/interrupted）
- [ ] 4.7 实现来源下拉选择（manual/scheduler）
- [ ] 4.8 实现"预览清理"按钮：调用 dry_run API 显示将删除的数量
- [ ] 4.9 实现"确认清理"按钮：用户确认后执行实际清理
- [ ] 4.10 在标签页中新增自动清理间隔设置输入框
- [ ] 4.11 在标签页中保留现有的日志保留天数/数量设置（从"程序"标签页迁移）

## 5. 测试与验证

- [ ] 5.1 编写单元测试：`cleanup_tasks_with_filter` 各筛选参数组合
- [ ] 5.2 编写单元测试：`cleanup_tasks_preview` 返回正确数量
- [ ] 5.3 编写单元测试：自动清理间隔判断逻辑
- [ ] 5.4 手动测试：按渡口筛选清理
- [ ] 5.5 手动测试：按时间范围筛选清理
- [ ] 5.6 手动测试：按状态筛选清理
- [ ] 5.7 手动测试：预览模式不实际删除
- [ ] 5.8 手动测试：自动清理按间隔执行
- [ ] 5.9 运行 `cargo build --release -p repoharbor-server` 确认编译通过
- [ ] 5.10 运行 `cargo test` 确认所有测试通过

```

## openspec/changes/task-log-management/specs/async-task-management/spec.md

- Source: openspec/changes/task-log-management/specs/async-task-management/spec.md
- Lines: 1-16
- SHA256: c0a12a04db545c89c9420772b00f8dbe65626648bda4e0e4a5ffacc47a25150e

```md
## MODIFIED Requirements

### Requirement: Startup orphan cleanup

系统 SHALL scan for orphaned tasks on server startup and mark them as interrupted. 系统 SHALL 在 scheduler tick 中执行自动日志清理，使用 `log_auto_cleanup_interval` 设置控制清理频率。

#### Scenario: Restart with running tasks
- **WHEN** server starts and finds tasks with status `pending` or `running`
- **THEN** system updates those tasks to status=`interrupted` with `finished_at=now`
- **AND** system updates corresponding SyncItems to `current_state=idle`
- **AND** system logs a warning for each reconciled task

#### Scenario: Automatic log cleanup in scheduler tick
- **WHEN** scheduler tick 累计时间达到 `log_auto_cleanup_interval` 设置值
- **THEN** system 执行天数+数量策略日志清理
- **AND** system 通过 tracing 记录清理的日志数量

```

## openspec/changes/task-log-management/specs/rest-api/spec.md

- Source: openspec/changes/task-log-management/specs/rest-api/spec.md
- Lines: 1-19
- SHA256: dfb5db6d1a7388c574a96a6ac147f050ea3cf646e877fcdc0730a5ff64988157

```md
## ADDED Requirements

### Requirement: 日志清理 API 端点

系统 SHALL 提供 `POST /api/logs/cleanup` API 端点，支持可选筛选参数：`dock_id`（渡口 ID）、`start_date`（开始日期）、`end_date`（结束日期）、`status`（状态，数组格式）、`source`（来源）、`dry_run`（预览模式）。不传任何筛选参数时系统 SHALL 执行默认的天数+数量策略清理。

#### Scenario: 无筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 无 body
- **THEN** 系统使用 `log_retention_days` 和 `log_retention_count` 设置执行清理
- **AND** 返回 `{ deleted: N }`

#### Scenario: 带筛选参数清理
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dock_id: "dock-001", status: ["failed"] }`
- **THEN** 系统仅清理符合条件的日志记录
- **AND** 返回 `{ deleted: N }`

#### Scenario: 预览模式
- **WHEN** 客户端发送 `POST /api/logs/cleanup` 带 `{ dry_run: true, status: ["failed"] }`
- **THEN** 系统返回 `{ would_delete: N }` 但不删除任何记录

```

## openspec/changes/task-log-management/specs/task-log-management/spec.md

- Source: openspec/changes/task-log-management/specs/task-log-management/spec.md
- Lines: 1-71
- SHA256: 380c991a40be957161d45f177fa89c4b8a0e38eca89fbeb44183088e54f640ee

```md
## ADDED Requirements

### Requirement: 按渡口筛选清理日志

系统 SHALL 支持按渡口 ID（`dock_id`）筛选清理日志。用户指定渡口 ID 时系统 SHALL 仅清理该渡口关联的日志记录，不影响其他渡口的日志。

#### Scenario: 按渡口清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ dock_id: "dock-001" }`
- **THEN** 系统仅删除 `dock_id` 为 `dock-001` 的日志记录
- **AND** 返回删除的记录数量

#### Scenario: 不指定渡口清理全部
- **WHEN** 用户调用 `POST /api/logs/cleanup` 且未指定 `dock_id`
- **THEN** 系统清理所有渡口的日志（受其他筛选条件约束）

### Requirement: 按时间范围筛选清理日志

系统 SHALL 支持按时间范围（`start_date` 和 `end_date`）筛选清理日志。时间范围基于 `started_at` 字段。

#### Scenario: 按时间范围清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ start_date: "2026-01-01", end_date: "2026-06-30" }`
- **THEN** 系统删除 `started_at` 在该范围内的日志记录

#### Scenario: 仅指定开始时间
- **WHEN** 用户仅指定 `start_date` 未指定 `end_date`
- **THEN** 系统删除 `started_at` >= `start_date` 的日志记录

### Requirement: 按状态筛选清理日志

系统 SHALL 支持按任务状态（`status`）筛选清理日志。`status` 参数统一使用数组格式，不支持单值字符串。支持的状态值包括 `success`、`failed`、`cancelled`、`interrupted`。

#### Scenario: 按状态清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ status: ["failed"] }`
- **THEN** 系统仅删除状态为 `failed` 的日志记录

#### Scenario: 多状态清理
- **WHEN** 用户指定 `{ status: ["failed", "interrupted"] }`
- **THEN** 系统删除状态为 `failed` 或 `interrupted` 的日志记录

### Requirement: 按来源筛选清理日志

系统 SHALL 支持按任务来源（`source`）筛选清理日志。支持的来源值包括 `manual` 和 `scheduler`。

#### Scenario: 按来源清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ source: "scheduler" }`
- **THEN** 系统仅删除来源为 `scheduler` 的日志记录

### Requirement: 自动滚动清理

系统 SHALL 在 scheduler tick 中执行自动日志清理。自动清理使用设置中的 `log_retention_days` 和 `log_retention_count` 策略，不应用筛选条件。自动清理频率由 `log_auto_cleanup_interval` 设置项控制（单位：秒，默认 300）。

#### Scenario: 自动清理触发
- **WHEN** scheduler tick 累计时间达到 `log_auto_cleanup_interval`（默认 300 秒）
- **THEN** 系统执行天数+数量策略清理
- **AND** 通过 tracing 记录清理的日志数量

#### Scenario: 自动清理频率可配置
- **WHEN** 用户修改 `log_auto_cleanup_interval` 为 60 秒
- **THEN** 自动清理每 60 秒执行一次

#### Scenario: 自动清理不影响手动筛选清理
- **WHEN** 用户手动调用 `POST /api/logs/cleanup` 带筛选参数
- **THEN** 手动清理独立于自动清理执行，互不影响

### Requirement: 清理预览模式

系统 SHALL 支持清理预览模式。用户调用清理 API 时指定 `{ dry_run: true }` 时系统 SHALL 返回将删除的日志数量但不实际删除。

#### Scenario: 预览清理
- **WHEN** 用户调用 `POST /api/logs/cleanup` 并指定 `{ dry_run: true, status: "failed" }`
- **THEN** 系统返回 `{ would_delete: N }` 但不删除任何记录

```
