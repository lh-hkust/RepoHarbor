## Context

当前 `PATCH /api/sync-items/:id` 直接修改同步项配置，无预览和保护。渡口（Dock）编辑已有 `edit-preview` + `DockEditPreviewModal` 的安全预览模式可参考。同步引擎已有 `is_path_descendant()` 路径守卫和 `resolve_dest_path()` 路径计算函数可复用。

## Goals / Non-Goals

**Goals:**
- 用户修改危险配置字段前可预览文件影响
- 配置变更后自动标记 dirty，下次同步清理孤儿文件
- 前端编辑流程变更为"预览→确认→提交"

**Non-Goals:**
- 不实现 Release filter 收窄的额外 preview（已有 `clean_old_releases` 自动清理）
- 不实现同步项删除预览（已实现 `item_deletion_preview`）
- 不实现 Dock 编辑预览（已实现）
- 不修改同步引擎核心逻辑（仅增加清理步骤）

## Decisions

### D1: 预览端点采用同步轻量扫描，不复用 Release 异步 preview

**选择**：新增独立的同步轻量预览端点，仅扫描磁盘现有文件 + 路径计算对比。

**替代方案**：复用 `POST /api/docks/:id/edit-preview` 的异步 preview 模式。

**理由**：Dock edit-preview 是异步的（需要计算 release 清理等），而同步项配置变更的预览只需要对比旧路径和新路径下的磁盘文件，计算量小，适合同步返回。异步模式增加前端轮询复杂度，收益不大。

### D2: dirty 标记持久化到数据库

**选择**：在 `sync_items` 表新增 `dirty` 布尔列。

**替代方案**：内存标记（重启后丢失）。

**理由**：同步是异步流程，服务重启后 dirty 状态必须保留，否则孤儿文件永远无法被清理。数据库持久化是最可靠的方案。

### D3: 孤儿文件清理在同步引擎 Phase 1 前执行

**选择**：在 `execute_sync_phases` 的 Phase 1（准备阶段）前增加 dirty 清理步骤。

**替代方案**：在 API 层 PATCH 时立即清理。

**理由**：API 层无法确定哪些文件真正是孤儿（需要路径计算 + 磁盘扫描），且清理可能耗时。同步引擎已有完整的路径计算和文件操作能力，在同步前清理是最自然的时机。

### D4: release_filter 收窄不额外做 preview

**选择**：`release_filter` 收窄场景依赖已有的 `clean_old_releases` 自动清理。

**替代方案**：为 release_filter 收窄单独实现 preview。

**理由**：交叉分析确认 `clean_old_releases` 已自动处理旧 release 资产，额外 preview 属于过度设计。release_filter 收窄仍标记 dirty，下次同步时自动清理。

## Risks / Trade-offs

- **[预览扫描大目录耗时]** → 限制扫描深度或文件数上限，超过时返回截断提示
- **[dirty 清理误删用户文件]** → 清理前记录日志，清理的文件列表写入同步报告；仅清理路径计算确认的孤儿文件，不清理不确定的文件
- **[前端流程变长降低效率]** → 仅危险字段变更触发预览，非危险字段直接提交；预览结果可一键确认