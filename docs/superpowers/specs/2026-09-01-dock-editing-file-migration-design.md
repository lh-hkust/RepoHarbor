---
comet_change: dock-editing-file-migration
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-02-dock-editing-file-migration
status: final
---

# Design Doc: Dock 编辑与文件迁移

## 1. As-built 架构

实现横跨 4 层：

### 1.1 模型层（`models.rs`）

定义了以下结构体：

- `DockEditPreview` / `DockEditPreviewItem`：编辑预览响应
- `DockSnapshot`：`{ root_path, naming_strategy }` JSON 快照
- `MigrationError` / `MigrationSummary` / `DockUpdateResponse`：迁移结果响应
- `EditPreviewRequest`：预览端点请求体
- `DockPatch`：含 `move_files: Option<bool>`，已移除 `apply_to`
- `SyncTask`：含 `dock_snapshot: Option<String>`

### 1.2 路径与文件系统工具（`paths.rs`）

- `resolve_dest_path(dock, repo, item) -> PathBuf`：根据 dock 配置和仓库信息计算目标路径
- `copy_dir_recursive(src, dst)`：递归目录复制，含符号链接处理
- `count_files_and_size(path) -> (u64, u64, bool)`：文件计数与大小统计，10K 上限
- `is_path_descendant(child, parent) -> bool`：路径包含关系检查

### 1.3 路由处理器（`docks.rs`）

- `update_dock`（第 50 行）：完整迁移逻辑，含锁守卫
- `dock_edit_preview`（第 272 行）：预览端点
- `MigrationLockGuard`（第 253 行）：Drop-based 锁清理

### 1.4 状态与任务管理（`state.rs` + `task_manager.rs`）

- `AppState.dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>`
- 任务管理器在 4 处检查锁（submit、schedule 等），返回 `DockMigrationInProgress` 错误

### 1.5 数据库层（`sqlite.rs` + `migrate.rs`）

- `SyncTaskRepository::create`：按 `dock_id` 查找 dock 并填充 `dock_snapshot` JSON
- SELECT 查询包含 `dock_snapshot` 列
- `migrate.rs`：列存在性检查 + ALTER TABLE

### 1.6 前端

- `DockEditPreviewModal.tsx`：预览 Modal，含迁移选项
- `SettingsView.tsx`：编辑表单集成
- `TaskHistoryView.tsx`：`dock_snapshot` 展示
- `api.ts` + `domain.ts`：类型与 API 函数
- `i18n.ts`：en + zh 国际化键

### 1.7 数据流

用户编辑 dock → 表单检测路径/策略变更 → 调用 `POST /edit-preview` → 预览 Modal → 用户确认 → `PATCH /api/docks/:id` 含 `move_files` → 迁移 + DB 更新 → `DockUpdateResponse` 含摘要

## 2. 设计决策实现详情

### D1: 属性分类

实现：`update_dock` 检查 `dangerous_changed = root_path_changed || naming_strategy_changed`。仅安全属性变更时跳过全部迁移逻辑（第 67-82 行）。`apply_to` 已从 `DockPatch` 移除；`move_files: Option<bool>` 替代。

### D2: 编辑预览端点

实现为 `POST /api/docks/:id/edit-preview`（第 272 行）。返回 `DockEditPreview` 含 `affected_items`。

**实现细化**：`DockEditPreviewItem` 新增 `truncated: bool` 字段——当文件计数达到 10K 上限时设置。UI 在截断时显示 `file_count+`。

### D3: 文件迁移操作顺序

实现严格遵循规范顺序：UNIQUE 预校验 → 路径安全 → 获取锁 → 锁下重检运行中任务 → 迁移 → DB 更新 → 重置状态 → 释放锁 → 返回响应。

### D4: 递归目录复制

实现在 `paths.rs:119`。

**实现细化**：符号链接处理——符号链接目录跳过（记录 `tracing::warn`），符号链接文件通过 `std::fs::copy` 复制。防止跟随源树外的符号链接。

### D5: Dock 迁移锁

实现为 `Arc<std::sync::Mutex<HashSet<String>>>` 在 `AppState` 上。`MigrationLockGuard` 结构体通过 `Drop` impl 确保清理。

**设计偏差**：同步被拒绝（返回 `DockMigrationInProgress` 错误），而非排队。详见第 3 节。

### D6: dock_snapshot

实现：`DockSnapshot` 结构体在 `models.rs:369`。`SyncTaskRepository::create` 执行 dock 查找 + JSON 序列化（sqlite.rs:180）。`migrate.rs:154` 执行列存在性检查。前端 `TaskHistoryView.tsx:164` 解析并展示快照。

### D7: 响应类型

实现：`MigrationError`、`MigrationSummary`、`DockUpdateResponse` 均在 `models.rs:407-428`。

### D8: 前端编辑流程

实现在 `SettingsView.tsx` + `DockEditPreviewModal.tsx`。路径/策略变更时显示预览按钮。Modal 展示受影响项、迁移选项、运行中任务警告。结果 toast 显示已移动/跳过/失败计数。

### D9: local_path_override 交互

实现：有 `local_path_override` 的项标记 `is_custom_path: true`，排除在迁移之外，在预览表格中显示为"—"。

### D10: 错误处理

实现遵循错误处理摘要表。按项收集错误，DB 更新无论如何执行，预校验失败返回 409/400。

## 3. 设计偏差与 Spec Patch

### 偏差 1：同步拒绝 vs 排队（REQ-5）

- **规范 REQ-5**："Syncs started while lock is held are queued (not rejected)"
- **实现**：`task_manager.rs:209-213` 返回 `TaskError::DockMigrationInProgress`——同步被**拒绝**，而非排队
- **理由**：拒绝比排队更安全——避免排队同步在锁释放后立即启动但 DB 更新尚未完成的竞争条件。用户可在迁移完成后重试同步。
- **Spec Patch**：更新 REQ-5，将 "queued (not rejected)" 改为 "rejected with `DockMigrationInProgress` error; user can retry after migration completes"

### 偏差 2：`truncated` 字段新增（REQ-1）

- **规范 REQ-1**：未提及 `truncated` 字段
- **实现**：`DockEditPreviewItem` 含 `truncated: bool`——当 `count_files_and_size` 达到 10K 上限时设置。截断时 `file_count` 报告上限值，`total_size` 报告 0。
- **Spec Patch**：在 REQ-1 的响应项列表中添加 `truncated: bool`

### 偏差 3：符号链接处理（D4）

- **规范 D4**：未提及符号链接
- **实现**：`paths.rs:126-131`——符号链接目录跳过（含 `tracing::warn`），符号链接文件通过 `std::fs::copy` 复制
- **无需 Spec Patch**：这是实现安全改进，不是需求行为偏差

## 4. 技术风险

| 风险 | 严重度 | 缓解措施 |
|------|--------|----------|
| TOCTOU：同步在锁检查与迁移之间启动 | 高 | `AppState.dock_migration_locks`（std::sync::Mutex）持有锁。任务管理器在 `submit()` 中创建任务前检查锁。`MigrationLockGuard` 通过 `Drop` 确保清理。 |
| 跨文件系统 rename 失败 | 中 | `std::fs::rename` 跨文件系统失败 → 后备到 `copy_dir_recursive` + `remove_dir_all`。以 `warn` 级别记录日志。 |
| 迁移部分失败 | 中 | 按项收集错误。DB 更新无论如何执行。失败项可通过幂等 `PATCH`（`move_files=true`）重试。 |
| 迁移后 DB 更新失败 | 高 | 文件已在新路径，DB 仍为旧配置。响应返回 500 含详情。用户可重试 `PATCH`——迁移幂等（old_path 不存在，跳过）。 |
| 大目录遍历阻塞异步运行时 | 中 | `count_files_and_size` 和迁移均在 `tokio::task::spawn_blocking` 中执行。10K 文件上限防止无限遍历。 |
| 同一 dock 并发编辑请求 | 低 | `dock_migration_locks` 防止并发迁移。第二个请求在 mutex 上阻塞或发现锁已持有。 |
| 路径重叠（新路径在旧路径内） | 高 | 在 `update_dock`（第 118 行）使用 `is_path_descendant` 预校验。在任何文件操作前返回 400。 |

## 5. 边界条件

| 边界条件 | 处理方式 |
|----------|----------|
| 空 dock（无同步项） | 预览返回空 `affected_items`，迁移直接更新 DB，`migration_summary.items_moved=0` |
| 所有项都有 `local_path_override` | 全部标记 `is_custom_path=true`，全部跳过迁移，`items_skipped` 计数 |
| root_path 和 naming_strategy 同时变更 | 两者均标记为 changed，预览计算综合影响，迁移一次性完成 |
| 仅 naming_strategy 变更但路径未变 | `resolve_dest_path` 计算后 `old_path == new_path`，`path_changed=false`，跳过 |
| 迁移目标路径已存在且 old_path 不存在 | 幂等跳过：`!old_path.exists()` → `items_skipped` |
| 10K 文件上限触发 | `truncated=true`，`file_count=10000`，`total_size=0`，UI 显示 `10000+` |
| 迁移锁持有时调度器触发同步 | 返回 `DockMigrationInProgress` 错误，调度器下次重试 |
| 安全属性 + `scheduler_enabled=false` | 取消运行中任务后更新 DB，无预览/迁移流程 |
| `move_files=false` 且路径变更 | DB 更新，受影响项 `current_state` 重置为 `"idle"`，下次同步在新路径全量重同步 |
| `move_files=null`（未提供） | 同 `move_files=false`——不迁移 |

## 6. 测试策略

### 6.1 单元测试

在 `crates/core/src/paths.rs` 现有测试基础上新增：

- `resolve_dest_path`：各种 naming_strategy 模板（`{owner}/{repo}`、`{type}/{owner}/{repo}`、含 `{branch}`、含 `{host}`）+ item_type 组合（repo、release）
- `copy_dir_recursive`：正常复制、符号链接目录跳过、符号链接文件复制、空目录
- `count_files_and_size`：正常计数、10K 上限触发、空目录
- `is_path_descendant`：父子关系、无关路径、不存在路径
- 迁移幂等性：old_path 不存在、new_path 已存在、old==new

### 6.2 集成测试

在 `crates/server/tests/` 新增：

**`dock_edit_preview_test`**：
- 预览端点返回正确 `DockEditPreview` 结构
- 运行中任务检测：`has_running_tasks=true`，`running_item_ids` 非空
- `local_path_override` 项标记为 `is_custom_path=true`
- 文件计数与大小统计
- 10K 文件上限截断

**`dock_migration_test`**：
- 完整迁移流程：预览 → 确认（`move_files=true`）→ 文件移动 → `DockUpdateResponse` 含摘要
- 拒绝行为：运行中任务 → 409、UNIQUE 冲突 → 409、路径重叠 → 400
- 幂等重试：已迁移项跳过
- `move_files=false`：`current_state` 重置为 `"idle"`
- `dock_snapshot` 填充：创建同步任务后查询 `dock_snapshot` 非空
- 安全属性变更：无预览/迁移，直接 DB 更新
