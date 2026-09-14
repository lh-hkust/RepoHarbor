# Task 3 Report: 同步任务完成回调中复用已有调用写入 DB

## 实现内容

在 `crates/core/src/task_manager.rs` 的 `execute_sync_phases` 函数中：

1. **Line 1075**: 将 `let (_, size)` 改为 `let (files, size)`，不再丢弃 `count_files_and_size_unbounded` 返回的文件计数
2. **Line 1084**: 在 `update_status` 调用之后添加 `let _ = self.dock_repo.update_path_size(&item.dock_id, size as i64, files as i64).await;`，将预计算的 path_size 和 path_files_count 写入 DB

### 验证的字段名和类型

- `SyncItem.dock_id: String` — 在 `crates/core/src/models.rs:187` 确认
- `InMemoryTaskManager.dock_repo: Arc<dyn DockRepository>` — 在 `task_manager.rs:154` 确认（通过 `InMemoryTaskManagerRef` 访问）
- `DockRepository::update_path_size(&self, id: &str, path_size: i64, path_files_count: i64)` — 在 `repository.rs:20` 确认
- 函数签名为 `async fn execute_sync_phases(&self, ...)` — `self` 是 `&self`（`InMemoryTaskManagerRef`）

## TDD 证据

### RED
- **命令**: `cargo build -p repoharbor-core`
- **操作**: 仅添加 `update_path_size` 调用（引用 `files`），不修改 `(_, size)` 解构
- **失败输出**: `error[E0425]: cannot find value 'files' in this scope` at `task_manager.rs:1084:77`
- **原因**: `files` 变量不存在，因为 `(_, size)` 丢弃了文件计数

### GREEN
- **命令**: `cargo build -p repoharbor-core`
- **操作**: 将 `(_, size)` 改为 `(files, size)`
- **结果**: 编译通过，仅有 3 个预存在的 dead_code 警告（与本次修改无关）

## 变更文件

- `crates/core/src/task_manager.rs` — 2 行变更（1 改 1 增）

## Self-Review

### 完整性
- [x] `(_, size)` 改为 `(files, size)` ✓
- [x] 添加了 `update_path_size` 调用 ✓
- [x] `cargo build` 通过 ✓

### 质量
- [x] `update_path_size` 调用位于 `update_status` 之后 ✓
- [x] 类型转换正确（`size as i64`, `files as i64`）✓

### 纪律
- [x] 未修改同步引擎核心逻辑 ✓
- [x] 仅在完成回调中添加预计算触发 ✓

## 风险信号自报告

- **跨模块协调**: 是 — 调用 `DockRepository::update_path_size`（Task 2 新增的 trait 方法）
- **并发**: 否 — 在同步任务完成回调中顺序执行，无并发问题
- **安全敏感**: 否
- **数据/Schema 迁移**: 否 — Task 1 已完成 schema 迁移
- **公共 API 契约**: 否 — 修改的是内部方法
- **diff > 200 行**: 否 — 仅 2 行变更

## 问题或顾虑

无。变更与计划文档一致，字段名和类型均与实际代码库匹配。