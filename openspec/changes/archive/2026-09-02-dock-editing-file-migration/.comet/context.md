# Comet Design Handoff

- Change: dock-editing-file-migration
- Phase: design
- Mode: compact
- Context hash: b17875bd17ce8e34b3f73d81e47d047d28a147137d38f9d65deeb5c6d48369a8

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/dock-editing-file-migration/proposal.md

- Source: openspec/changes/dock-editing-file-migration/proposal.md
- Lines: 1-33
- SHA256: 7f774ee778b6da3d2ca255a96250fcf3281da720ff7571f7eada9479bd8324ab

```md
# Proposal: Dock 编辑与文件迁移 (C1)

## Why

当前编辑 dock 的 `root_path` 或 `naming_strategy` 时只执行静默 SQL UPDATE，没有文件迁移引导。这造成两个安全问题：

1. **root_path 变更**：所有同步项的目标路径都变了，但本地文件仍留在旧路径——产生孤儿文件并破坏后续同步（会重新下载到新路径）。
2. **naming_strategy 变更**：影响新同步项的路径计算，但用户未被通知现有项不受影响。

此外，历史同步任务只存储 `dock_id`（引用），而非同步时 dock 配置的快照。如果 dock 的 root_path 或 naming_strategy 变更，历史任务将无法追溯原始目标路径。

## What Changes

1. **编辑预览端点**：`GET /api/docks/:id/edit-preview` — 计算所有同步项的旧/新目标路径，报告哪些项需要文件迁移、总文件数和大小。
2. **root_path 变更时文件迁移**：当 root_path 变更时，提供用户选择："移动文件"（批量重命名/复制）或"不移动"（仅新路径用于未来同步，旧文件成为孤儿）。
3. **naming_strategy apply_to**：使用现有 `apply_to` 字段（`new_only` | `all`）。`new_only`（默认）仅影响未来同步项。`all` 重新计算现有项路径并提供文件迁移。
4. **运行中任务检查**：当 dock 下任一同步项有运行中任务时，阻止 root_path 和 naming_strategy(apply_to=all) 编辑。
5. **SyncTask 上的 dock_snapshot**：在 `sync_tasks` 表中添加 `dock_snapshot` JSON 列，存储任务创建时的 `{ root_path, naming_strategy }` 用于历史追溯。
6. **前端编辑 Modal**：编辑有路径/策略变更的 dock 时，显示预览 Modal，展示受影响项、文件计数和迁移选项。

## Capabilities

- Dock 编辑预览与文件级影响分析
- root_path 变更的批量文件迁移
- naming_strategy apply_to（new_only vs all）
- 运行中任务保护
- 历史任务 dock 快照

## Impact

- **后端**：新增 edit-preview 端点、增强 update_dock 处理器含迁移逻辑、DB 迁移添加 dock_snapshot 列
- **前端**：新增编辑预览 Modal、增强 dock 编辑表单含 apply_to 选择器
- **测试**：路径计算单元测试、编辑预览和迁移 API 测试、编辑流程浏览器测试

```

## openspec/changes/dock-editing-file-migration/design.md

- Source: openspec/changes/dock-editing-file-migration/design.md
- Lines: 1-219
- SHA256: b55ee7da583b8f3db53b9a210312b24e8a5f1af6bd178fe8f01aa7d541252864

[TRUNCATED]

```md
# Design: Dock 编辑与文件迁移 (C1)

## Context

RepoHarbor 的 dock 模型存储 `root_path` 和 `naming_strategy` 作为配置，决定同步项文件在磁盘上的存放位置。当前 `update_dock` 处理器（`crates/server/src/routes/docks.rs:41-44`）只是一个简单的 DB 透传，无文件系统感知。本设计通过添加预览、迁移和历史快照能力来填补这一空白。

## Design Decisions

### D1: 属性分类

Dock 属性按安全级别分类：

| 属性 | 安全级别 | 编辑流程 |
|------|---------|---------|
| `name` | 安全 | 直接编辑，无预览 |
| `default_proxy` | 安全 | 直接编辑，无预览 |
| `default_sync_frequency` | 安全 | 直接编辑，无预览 |
| `naming_strategy` | 危险 | 预览 + 迁移选择（移动/不移动） |
| `root_path` | 关键 | 预览 + 迁移选择（移动/不移动） |

当仅安全属性变更时，编辑作为简单 DB 更新（当前行为）。当危险或关键属性变更时，编辑流程包含预览步骤。

**关键洞察**：`resolve_dest_path`（`paths.rs:24-55`）在同步时动态调用，使用 DB 中 dock 的**当前** `naming_strategy`。这意味着变更 `naming_strategy` 会影响所有项的下一次同步，无论任何标志。唯一的问题是现在迁移现有文件还是留作孤儿。

**设计选择**：移除已存在的 `apply_to` 字段（在 `DockRepository::update` 中是空操作）。只使用 `move_files: Option<bool>`：
- `move_files=true`：立即将文件迁移到新路径。下次同步在新位置增量进行。
- `move_files=false`（默认）：不迁移。下次同步使用新路径；旧文件成为孤儿（镜像模式删除，非镜像模式保留）。
- `move_files=null`（未提供）：同 false — 不迁移。

### D2: 编辑预览端点

**`POST /api/docks/:id/edit-preview`**，JSON body：

```rust
#[derive(Deserialize)]
pub struct EditPreviewRequest {
    pub root_path: Option<String>,
    pub naming_strategy: Option<String>,
}
```

返回 `DockEditPreview` 结构体：

```rust
pub struct DockEditPreviewItem {
    pub item_id: String,
    pub repo_full_name: String,       // "owner/repo"
    pub item_type: String,             // "repo" or "release"
    pub old_path: String,
    pub new_path: String,
    pub path_changed: bool,
    pub has_local_files: bool,         // old_path exists on disk
    pub file_count: u64,               // file count under old_path
    pub total_size: u64,               // total bytes under old_path
    pub is_custom_path: bool,          // item has local_path_override
}

pub struct DockEditPreview {
    pub dock_id: String,
    pub dock_name: String,
    pub old_root_path: String,
    pub new_root_path: String,
    pub old_naming_strategy: String,
    pub new_naming_strategy: String,
    pub root_path_changed: bool,
    pub naming_strategy_changed: bool,
    pub affected_items: Vec<DockEditPreviewItem>,
    pub items_needing_migration: usize,
    pub total_files_to_move: u64,
    pub total_size_to_move: u64,
    pub has_running_tasks: bool,
    pub running_item_ids: Vec<String>,
}
```

预览对每个同步项使用旧 dock 配置（当前 DB 值）和新 dock 配置（请求 body）分别计算 `resolve_dest_path`。`path_changed && has_local_files && !is_custom_path` 的项需要迁移。

**性能**：文件计数的目录遍历使用 `tokio::task::spawn_blocking` 避免阻塞异步运行时。每项限制 10,000 文件上限——超过时 `file_count` 和 `total_size` 报告为 `0` 并设 `truncated: true` 标志（UI 不显示，仅防超时）。

### D3: 文件迁移 — 操作顺序与安全

```

Full source: openspec/changes/dock-editing-file-migration/design.md

## openspec/changes/dock-editing-file-migration/tasks.md

- Source: openspec/changes/dock-editing-file-migration/tasks.md
- Lines: 1-113
- SHA256: 0d49e6dbb7948a2318a86c062cee976cfa1a4e18980d8aeb2d7eab73e21f2aac

[TRUNCATED]

```md
# Tasks: Dock 编辑与文件迁移 (C1)

## 1. 后端模型与 DB 迁移

- [ ] 1.1 在 `models.rs` 中添加 `DockEditPreview`、`DockEditPreviewItem`、`DockSnapshot`、`MigrationError`、`MigrationSummary`、`DockUpdateResponse` 结构体
- [ ] 1.2 在 `models.rs` 的 `SyncTask` 结构体中添加 `dock_snapshot: Option<String>` 字段
- [ ] 1.3 在 `DockPatch` 结构体中添加 `move_files: Option<bool>`；移除 `apply_to` 字段（空操作）
- [ ] 1.4 添加 `EditPreviewRequest` 结构体用于 POST body
- [ ] 1.5 创建 DB 迁移 `006_dock_snapshot.sql` — `ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT`
- [ ] 1.6 更新 `sqlite.rs` 中的 `SyncTaskRepository::create`，按 `dock_id` 查找 dock 并填充 `dock_snapshot` JSON
- [ ] 1.7 更新 `SyncTaskRepository` 的 SELECT 查询以包含 `dock_snapshot` 列
- [ ] 1.8 从 `sqlite.rs` 的 `DockRepository::update` 中移除 `apply_to`（已被忽略，现在正式从结构体移除）

## 2. 文件迁移工具

- [ ] 2.1 在 `paths.rs` 或新 `fs_utils.rs` 中实现 `copy_dir_recursive(src, dst)` — 递归目录复制，用于跨文件系统后备
- [ ] 2.2 实现 `count_files_and_size(path)` — 遍历目录树，计数文件和总大小，含 10,000 文件上限
- [ ] 2.3 实现 `is_path_descendant(child, parent)` — 检查路径是否在另一路径内

## 3. Dock 迁移锁

- [ ] 3.1 在 `AppState` 中添加 `dock_migration_locks: Arc<Mutex<HashSet<String>>>`
- [ ] 3.2 实现 `acquire_migration_lock(dock_id)` / `release_migration_lock(dock_id)` 辅助函数
- [ ] 3.3 更新同步引擎（`task_manager.rs`），在启动同步前检查 dock_migration_locks；如锁定则排队

## 4. 编辑预览端点

- [ ] 4.1 在 `docks.rs` 中实现 `dock_edit_preview` 处理器 — `POST /api/docks/:id/edit-preview`
- [ ] 4.2 使用 `resolve_dest_path` 为每个同步项计算 old_path 和 new_path
- [ ] 4.3 使用 `spawn_blocking` 计算每个 old_path 下的文件数和总大小（含 10K 上限）
- [ ] 4.4 检查 dock 下的运行中任务
- [ ] 4.5 将有 `local_path_override` 的项标记为 `is_custom_path: true`
- [ ] 4.6 在 `mod.rs` 中注册路由

## 5. 增强 update_dock 处理器

- [ ] 5.1 预校验 UNIQUE(root_path) 约束（迁移前查询）
- [ ] 5.2 预校验路径安全（new_path 不在 old_path 内，new_path 不已存在）
- [ ] 5.3 获取 dock 迁移锁
- [ ] 5.4 锁下重检运行中任务（如有则 409 Conflict）
- [ ] 5.5 如 `move_files=true`：批量文件迁移（rename 优先，copy_dir_recursive 后备）
- [ ] 5.6 迁移幂等：跳过 old_path == new_path 或 old_path 不存在的项
- [ ] 5.7 按项收集迁移错误，失败后继续
- [ ] 5.8 更新 DB 中的 dock
- [ ] 5.9 如 `move_files=false` 且路径变更：重置受影响项的 `current_state` 为 "idle"
- [ ] 5.10 释放 dock 迁移锁
- [ ] 5.11 返回 `DockUpdateResponse` 含 dock + 迁移摘要
- [ ] 5.12 仅安全属性变更时：跳过所有迁移逻辑（简单 DB 更新，返回 `DockUpdateResponse` 含 `migration_summary: None`）

## 6. 前端：编辑预览 Modal

- [ ] 6.1 创建 `DockEditPreviewModal` 组件
- [ ] 6.2 展示受影响项列表（名称、旧路径 → 新路径、文件计数、大小）
- [ ] 6.3 迁移选项："移动文件" / "不移动（孤儿）"
- [ ] 6.4 运行中任务警告展示
- [ ] 6.5 local_path_override 项显示为"不受影响（自定义路径）"
- [ ] 6.6 确认时调用 `PATCH /api/docks/:id` 带 `move_files`

## 7. 前端：增强 Dock 编辑表单

- [ ] 7.1 当 root_path 或 naming_strategy 变更时，显示"预览变更"按钮
- [ ] 7.2 点击时调用 edit-preview 端点（POST）
- [ ] 7.3 展示预览 Modal 含结果
- [ ] 7.4 确认时发送 PATCH 带 `move_files`
- [ ] 7.5 展示迁移结果 toast（已移动文件、错误）
- [ ] 7.6 从前端 `DockPatch` 接口移除 `apply_to`

## 8. 前端：API 与 Domain 类型

- [ ] 8.1 在 `domain.ts` 中添加 `DockEditPreview`、`DockEditPreviewItem`、`DockUpdateResponse`、`MigrationSummary`、`MigrationError` 类型
- [ ] 8.2 在 `api.ts` 中添加 `dockEditPreview` 函数（POST）
- [ ] 8.3 更新 `api.ts` 中的 `updateDock` 以返回 `DockUpdateResponse`
- [ ] 8.4 在 `DockPatch` 接口中添加 `move_files`；移除 `apply_to`
- [ ] 8.5 添加编辑预览、迁移选项、迁移结果的 i18n key（en + zh）

## 9. 任务历史：dock_snapshot 展示

- [ ] 9.1 在前端任务历史中解析 `dock_snapshot` JSON
- [ ] 9.2 在任务详情中展示历史 dock root_path（如快照存在）
- [ ] 9.3 无快照时显示"路径可能不同"提示（旧任务）

```

Full source: openspec/changes/dock-editing-file-migration/tasks.md

## openspec/changes/dock-editing-file-migration/specs/dock-editing-file-migration/spec.md

- Source: openspec/changes/dock-editing-file-migration/specs/dock-editing-file-migration/spec.md
- Lines: 1-187
- SHA256: 8f94e8975f1dc6c9495fe4d5c6bba59ad688033d2ef2eefd2d4ad10b5081b4e4

[TRUNCATED]

```md
# Spec: Dock Editing with File Migration (C1)

## Overview

Enhance dock editing to provide file migration guidance when `root_path` or `naming_strategy` changes, and add `dock_snapshot` to sync tasks for historical traceability.

## Requirements

### REQ-1: Edit Preview

The system SHALL provide a `POST /api/docks/:id/edit-preview` endpoint that accepts a JSON body with optional `root_path` and `naming_strategy` fields and returns:
- List of affected sync items with old_path, new_path, path_changed, has_local_files, file_count, total_size, is_custom_path, truncated
- Summary: items_needing_migration, total_files_to_move, total_size_to_move
- Running task check: has_running_tasks, running_item_ids
- Items with `local_path_override` SHALL be marked as `is_custom_path: true` and excluded from migration

File counting SHALL use `tokio::task::spawn_blocking` to avoid blocking the async runtime. A 10,000-file cap per item prevents timeout on large directories.

### REQ-2: File Migration

When `move_files=true` in the PATCH request and root_path or naming_strategy changed:

**Operation order (prevents data loss):**
1. Pre-validate UNIQUE(root_path) constraint — 409 if conflict, no files touched
2. Pre-validate path safety — 400 if new_path is inside old_path or vice versa, or if new_path already exists
3. Acquire dock migration lock (in-memory mutex on AppState)
4. Re-check running tasks under lock — 409 if any running
5. For each affected item (idempotent — skip if old_path == new_path or old_path doesn't exist):
   - Create parent directories for new_path
   - Attempt `std::fs::rename(old_path, new_path)`
   - If rename fails (cross-filesystem), use `copy_dir_recursive` + `remove_dir_all`
6. Update dock in DB
7. Release dock migration lock
8. Return `DockUpdateResponse` with dock + migration summary

Migration errors SHALL be collected per-item; remaining items continue migration. The dock DB update SHALL proceed regardless of migration errors.

### REQ-3: No Migration (move_files=false or null)

When `move_files` is false or not provided and root_path or naming_strategy changed:
- Dock DB is updated
- Old files remain at old path (orphans)
- Affected sync items' `current_state` SHALL be reset to `"idle"` to force full re-sync at new path
- Next sync uses the new root_path/naming_strategy

### REQ-4: Running Task Protection

When root_path or naming_strategy changes, the system SHALL check for running tasks under the dock. If any running task exists, return 409 Conflict with running_item_ids. This check is performed under the dock migration lock to prevent TOCTOU races.

Safe attribute changes (name, default_proxy, default_sync_frequency) SHALL NOT require running task check or migration lock.

### REQ-5: Dock Migration Lock

The system SHALL maintain an in-memory `dock_migration_locks: HashSet<String>` on AppState:
- Before migration: insert dock_id, sync engine checks this before starting any sync under the dock
- After migration: remove dock_id (even on error, via Drop guard or explicit cleanup)
- Syncs started while lock is held are rejected with `DockMigrationInProgress` error; user can retry after migration completes

### REQ-6: dock_snapshot on SyncTask

- Add `dock_snapshot` TEXT column (JSON) to `sync_tasks` table
- Define `DockSnapshot` struct: `{"root_path": "...", "naming_strategy": "..."}`
- `SyncTaskRepository::create` SHALL look up the dock by `dock_id` and populate `dock_snapshot` at task creation time
- Existing rows have `dock_snapshot = NULL`
- Frontend displays historical path from snapshot; shows "path may differ" note when NULL

### REQ-7: UNIQUE(root_path) Constraint

If root_path is changed to a path already used by another dock, the system SHALL return 409 Conflict BEFORE any file operations. Pre-validation query: `SELECT 1 FROM docks WHERE root_path = ? AND id != ?`.

### REQ-8: Migration Idempotency

`PATCH /api/docks/:id` with `move_files=true` SHALL be idempotent:
- If old_path == new_path: skip (no change in naming)
- If old_path doesn't exist (already migrated): skip
- If new_path already exists and old_path doesn't: skip
This enables retry of failed migrations without side effects.

### REQ-9: Frontend Edit Flow


```

Full source: openspec/changes/dock-editing-file-migration/specs/dock-editing-file-migration/spec.md
