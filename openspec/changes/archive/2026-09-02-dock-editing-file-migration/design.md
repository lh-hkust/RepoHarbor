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

**关键**：操作按顺序执行以防止数据丢失：

1. **预校验 UNIQUE 约束**：在开始迁移前查询 `SELECT 1 FROM docks WHERE root_path = ? AND id != ?`。如冲突，立即返回 409——不触碰任何文件。
2. **预校验路径安全**：检查无 `new_path` 是任一 `old_path` 的后代（或反之）。检查无 `new_path` 已存在（除非与 `old_path` 相同）。任一检查失败返回 400。
3. **获取 dock 迁移锁**：在 `AppState` 上设置内存标志 `migration_in_progress: HashSet<String>`（或使用 `tokio::sync::Mutex`）。同步引擎在此 dock 下启动任何同步前检查此标志；如已设置，同步排队等待。
4. **锁下重检运行中任务**：在锁保护下验证无任务运行。如有运行中任务，释放锁并返回 409。
5. **迁移文件**：对每个受影响项：
   - 计算 `old_path = resolve_dest_path(old_dock, repo, item)`
   - 计算 `new_path = resolve_dest_path(new_dock, repo, item)`
   - 如 `old_path == new_path` 或 `old_path` 不存在：跳过（幂等）
   - 为 `new_path` 创建父目录
   - 尝试 `std::fs::rename(old_path, new_path)`
   - 如 rename 失败（跨文件系统），使用 `copy_dir_recursive` + `remove_dir_all`
6. **更新 DB 中的 dock**：将 `DockPatch` 应用到数据库。
7. **重置 `current_state`**：如 `move_files=false` 且路径变更，重置所有受影响同步项的 `current_state` 为 `"idle"` 以强制下次同步在新路径全量重同步。
8. **释放 dock 迁移锁**。
9. **返回响应**含迁移摘要。

**幂等性**：`PATCH /api/docks/:id` 带 `move_files=true` 是幂等的——检测已在新路径的项（old_path 不存在或 new_path 已存在）并跳过。这作为失败迁移的重试机制。

### D4: 递归目录复制

现有 `move_item` 模式使用 `std::fs::copy` 作为后备，但只适用于文件。对目录，实现：

```rust
fn copy_dir_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let src_path = entry.path();
        let dst_path = dst.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else {
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}
```

复制成功后，`fs::remove_dir_all(src)` 清理源目录。

### D5: Dock 迁移锁（并发保护）

在 `AppState` 上添加内存级 `dock_migration_locks: Arc<tokio::sync::Mutex<HashSet<String>>>`。

- 迁移前：获取锁，插入 dock_id，释放 mutex。
- 同步引擎（`task_manager.rs`）：启动同步前检查 dock_id 是否在集合中。如在，排队任务（不启动）。
- 迁移后：获取锁，移除 dock_id，释放 mutex。
- panic/错误时：使用 `Drop` guard 或 defer 模式确保移除。

这消除了运行中任务检查和迁移之间的 TOCTOU 竞争。

### D6: SyncTask 上的 dock_snapshot

在 `sync_tasks` 表中添加 `dock_snapshot` TEXT 列（JSON）：

```sql
ALTER TABLE sync_tasks ADD COLUMN dock_snapshot TEXT;
```

定义类型化结构体：

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DockSnapshot {
    pub root_path: String,
    pub naming_strategy: String,
}
```

`SyncTask` 结构体增加 `dock_snapshot: Option<String>`（`DockSnapshot` 的 JSON 字符串）。

**填充**：`sqlite.rs` 中的 `SyncTaskRepository::create` 执行内部 dock 查找（按 `task.dock_id`），将 dock 的 `root_path` 和 `naming_strategy` 序列化到 `dock_snapshot` 列。这为每次任务创建增加一次 SELECT 查询，与现有 `create` 执行 post-insert SELECT 的模式一致。

**迁移**：现有 sync_tasks 行的 `dock_snapshot = NULL`。前端在 NULL 时显示"路径可能不同"提示。

### D7: 响应类型

定义显式响应结构体：

```rust
#[derive(Serialize)]
pub struct MigrationError {
    pub item_id: String,
    pub repo_full_name: String,
    pub old_path: String,
    pub new_path: String,
    pub error: String,
}

#[derive(Serialize)]
pub struct MigrationSummary {
    pub items_moved: usize,
    pub items_skipped: usize,      // already at new path or no local files
    pub items_failed: usize,
    pub errors: Vec<MigrationError>,
}

#[derive(Serialize)]
pub struct DockUpdateResponse {
    pub dock: Dock,
    pub migration_summary: Option<MigrationSummary>,  // None if no migration attempted
}
```

### D8: 前端编辑流程

1. 用户在 dock 上点击"编辑" → 表单以当前值打开
2. 用户变更 root_path 或 naming_strategy → 表单显示"预览变更"按钮
3. 用户点击"预览变更" → 调用 `POST /api/docks/:id/edit-preview`
4. 预览 Modal 显示：
   - 受影响项列表（项名、旧路径 → 新路径、文件计数、大小）
   - 有 `local_path_override` 的项显示为"不受影响（自定义路径）"
   - 迁移选项："移动文件到新位置" / "不移动（旧文件成为孤儿）"
   - 如有运行中任务则显示警告
5. 用户确认 → 调用 `PATCH /api/docks/:id` 带 `move_files` 字段
6. 响应包含 `DockUpdateResponse` 含迁移摘要
7. Toast 显示："已移动 N 项，M 个错误"或"Dock 已更新（无迁移）"

**DockPatch 变更**：移除 `apply_to` 字段（空操作）。添加 `move_files: Option<bool>`。

### D9: local_path_override 交互

有 `local_path_override` 的同步项不受 root_path 或 naming_strategy 变更影响——其路径是绝对路径，独立于 dock 配置。预览将这些项标记为 `is_custom_path: true` 并排除在迁移之外。

### D10: 错误处理摘要

| 场景 | 行为 |
|------|------|
| UNIQUE(root_path) 冲突 | 任何文件操作前返回 409 |
| 路径重叠（新路径在旧路径内） | 任何文件操作前返回 400 |
| 检测到运行中任务 | 任何文件操作前返回 409 |
| 单项迁移失败 | 继续其余项；收集错误 |
| 所有迁移失败 | DB 仍更新；所有错误在摘要中 |
| 迁移后 DB 更新失败 | 文件在新路径，DB 在旧配置 — 返回 500 含详情（用户可重试 PATCH 更新 DB） |
| 迁移期间启动同步 | 被 dock_migration_lock 阻止；排队等待 |
