---
change: sync-config-safety
design-doc: docs/superpowers/specs/2026-09-04-sync-config-safety-design.md
base-ref: 8b4e5495e656bd4b672da9b2b3cac649a95f1a96
archived-with: 2026-09-04-sync-config-safety
---

# sync-config-safety 实施计划

## 任务组 1：数据模型与数据库迁移

### Task 1.1: SyncItem 模型新增 dirty 字段

- 在 `crates/core/src/models.rs` 的 `SyncItem` 结构体中新增 `pub dirty: bool` 字段
- 在 `NewSyncItem` 中新增 `dirty: bool` 默认 `false`
- 在 `ItemPatch` 中无需新增（dirty 由后端自动管理）
- 验证：`cargo check` 编译通过

### Task 1.2: 数据库迁移

- 在 `crates/core/migrations/` 新增迁移文件，添加 `ALTER TABLE sync_items ADD COLUMN dirty INTEGER NOT NULL DEFAULT 0`
- 验证：迁移执行成功，`cargo test` 现有测试通过

### Task 1.3: SyncItemRepository 新增 dirty 方法

- 在 `crates/core/src/repository.rs` 的 `SyncItemRepository` trait 中新增 `mark_dirty(&self, id: &str)` 和 `clear_dirty(&self, id: &str)` 方法
- 在 `crates/core/src/db/sqlite.rs` 的 `SqliteSyncItemRepository` 中实现
- 验证：`cargo check` 编译通过

## 任务组 2：配置变更预览端点

### Task 2.1: ConfigPreviewResult 响应结构

- 在 `crates/core/src/models.rs` 新增 `ConfigPreviewResult` 结构体
- 验证：`cargo check` 编译通过

### Task 2.2: config-preview handler 实现

- 在 `crates/server/src/routes/items.rs` 新增 `config_preview` handler
- 逻辑：读取当前 SyncItem + Dock + GitRepository，用 ItemPatch 覆盖后调用 `resolve_dest_path()` 对比路径
- 判定危险字段：branch/local_path_override/mirror/exclude_patterns/release_filter 任一为 Some
- 验证：单元测试覆盖 path_change/structure_change/no_impact/safe_field 场景

### Task 2.3: 路由注册

- 在路由注册中添加 `POST /api/sync-items/:id/config-preview`
- 验证：HTTP 请求可访问端点

## 任务组 3：危险字段变更自动标记 dirty

### Task 3.1: PATCH handler 增加 dirty 标记

- 修改 `update_item` handler：检测 ItemPatch 中的危险字段，若包含则调用 `mark_dirty`
- 验证：单元测试覆盖危险字段标记和非危险字段不标记

### Task 3.2: 验证非危险字段不标记

- 修改 sync_frequency/proxy 时不标记 dirty
- 验证：单元测试通过

## 任务组 4：同步引擎 dirty 清理

### Task 4.1: Phase 1 前增加 dirty 清理步骤

- 在同步执行流程中，Phase 1 前检查 item.dirty
- mirror=true：删除旧 dest_path 目录
- mirror=false：记录日志，保持 dirty
- 验证：单元测试覆盖 mirror=true 清理和 mirror=false 不清理

### Task 4.2: 清理完成后 clear_dirty

- 清理成功后调用 `clear_dirty`
- 验证：dirty 标记被正确清除

### Task 4.3: 清理失败保持 dirty

- 清理失败时保持 dirty 标记，记录错误日志，不阻塞同步
- 验证：单元测试通过

## 任务组 5：前端适配

### Task 5.1: 编辑弹窗增加预览流程

- 修改同步项编辑弹窗：保存前调用 config-preview，has_impact 时展示预览结果
- 验证：UI 交互正常

### Task 5.2: Dirty 状态标识

- 同步项列表中 dirty 项显示"待清理"标签
- 验证：标识在 dirty 时显示、同步完成后消失

## 任务组 6：集成验证

### Task 6.1: 端到端流程测试

- 修改 branch → 预览 → 确认 → dirty → 同步 → 清理 → dirty 清除
- 验证：完整流程通过

### Task 6.2: 完整测试套件

- 运行 `cargo test` + `npm run build`
- 验证：无回归
