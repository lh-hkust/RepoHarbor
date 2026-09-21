# 后端安全与路径管理规格

## §1 create_dock 路径遍历验证

`create_dock` 端点在调用 `db.create()` 之前，对 `req.root_path` 执行以下验证（按顺序）：

1. **null 字节检查**：如果 root_path 包含 `\0`，返回 `ApiError::BadRequest`，消息：`"Root path must not contain null bytes"`。
2. **绝对路径检查**：如果 `Path::new(&root_path).is_absolute()` 为 false，返回 `ApiError::BadRequest`，消息：`"Root path must be absolute"`。
3. **路径遍历检查**：拒绝包含 `..` 路径段的 root_path（使用 `Path::components()` 检测 `Component::ParentDir`）。验证失败返回 `ApiError::BadRequest`，消息：`"Root path must not contain '..' path components"`。
4. **存在性检查**：使用 `std::fs::metadata(&root_path)` 检查路径是否存在。不存在时返回 `ApiError::BadRequest`，消息：`"Root path does not exist: {path}"`。
5. **目录检查**：使用 `metadata.is_dir()` 检查是否为目录。不是目录时返回 `ApiError::BadRequest`，消息：`"Root path is not a directory: {path}"`。
6. **规范化**：路径存在后，使用 `std::fs::canonicalize(&root_path)` 规范化路径（如 `C:\data\.\repos` → `C:\data\repos`）。规范化保证成功（因步骤 4 已验证路径存在）。
7. **文件系统根拒绝**：如果规范化后的路径 `parent().is_none()`（即文件系统根如 `/` 或 `C:\`），返回 `ApiError::BadRequest`，消息：`"Root path must not be filesystem root"`。
8. **符号链接检查**：使用 `std::fs::symlink_metadata(&root_path)` 检查 root_path 本身是否为符号链接。如果是符号链接，返回 `ApiError::BadRequest`，消息：`"Root path must not be a symlink"`。
9. **存储规范化路径**：将规范化后的路径（经过 `strip_verbatim_prefix` 去除 `\\?\` 前缀后）存入数据库，而非原始输入。这防止符号链接在后续 sync 时被重新解析。

## Scenario: 创建渡口时路径遍历攻击被阻止
当用户通过 API 提交 `POST /docks` 且 `root_path` 包含 `..` 路径段时
则返回 400 BadRequest，错误消息说明路径不允许包含 `..` 段。

## Scenario: 创建渡口时路径遍历规范化
当用户通过 API 提交 `POST /docks` 且 `root_path` 为 `C:\data\.\repos` 时
则路径被规范化为 `C:\data\repos` 后存储。

## Scenario: 创建渡口时相对路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 为相对路径（如 `repos/data`）时
则返回 400 BadRequest，错误消息说明路径必须为绝对路径。

## Scenario: 创建渡口时文件系统根路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 为 `/` 或 `C:\` 时
则返回 400 BadRequest，错误消息说明路径不能为文件系统根。

## Scenario: 创建渡口时符号链接路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 本身是一个符号链接时
则返回 400 BadRequest，错误消息说明路径不能为符号链接。

## §2 create_dock 路径可访问性验证

路径可访问性验证已合并到 §1 的步骤 4-5 中（存在性检查和目录检查）。§1 的验证顺序保证了：路径遍历检查 → 存在性检查 → 目录检查 → 规范化 → 文件系统根拒绝 → 符号链接检查 → 存储规范化路径。

## Scenario: 创建渡口时路径不存在返回错误
当用户通过 API 提交 `POST /docks` 且 `root_path` 指向不存在的路径时
则返回 400 BadRequest，错误消息说明路径不存在。

## Scenario: 创建渡口时路径不是目录返回错误
当用户通过 API 提交 `POST /docks` 且 `root_path` 指向文件而非目录时
则返回 400 BadRequest，错误消息说明路径不是目录。

## §3 create_dock 重复 root_path 友好预检查

`create_dock` 端点在路径验证通过后，检查 root_path 是否已被其他渡口使用：

- 查询所有现有 docks，使用 `normalize_for_comparison()` 规范化路径后比较，检查是否有其他 dock 使用相同 root_path。
- 如果发现重复，不阻止创建，但在响应中添加 `warnings` 字段。
- 响应格式从 `Json<Dock>` 改为 `Json<CreateDockResponse>`，使用 `#[serde(flatten)]` 保持向后兼容：
  ```rust
  #[derive(Serialize)]
  pub struct CreateDockResponse {
      #[serde(flatten)]
      pub dock: Dock,
      pub warnings: Vec<String>,
  }
  ```
  这样现有前端无需修改即可忽略 `warnings` 字段。
- 同时使用 `is_path_descendant()` 检查路径重叠（是否为其他渡口路径的父/子目录），重叠时也添加警告。

## Scenario: 创建渡口时重复 root_path 返回友好警告
当用户通过 API 提交 `POST /docks` 且 `root_path` 已被其他渡口使用时
则返回 201 Created，响应体包含 `warnings: ["Root path is already used by dock 'X'"]`。

## §4 update_dock 原子化迁移

`update_dock` 端点的文件迁移逻辑改为原子化。当 `root_path` 或 `naming_strategy` 变更时触发文件迁移（两者都会改变 item 的解析路径）：

1. **预检阶段**：在迁移任何文件之前，检查所有需要迁移的 items 的目标路径是否已存在。如果任何目标路径已存在，不开始迁移，返回 `ApiError::BadRequest`。同时检查磁盘剩余空间是否足够（对于跨卷迁移的 copy+delete 场景，需要 2x 迁移数据大小）。
2. **执行阶段**：顺序迁移每个 item 的文件。记录每个成功迁移的 item 及其源路径、目标路径和迁移方法（rename 或 copy+delete）。对于 Windows 跨卷迁移，`std::fs::rename` 会失败，回退到 `paths::copy_dir_recursive` + `std::fs::remove_dir_all`。
3. **回滚阶段**：如果任何 item 迁移失败，将所有已迁移的文件移回原位置。回滚时根据记录的迁移方法选择操作：如果原迁移是 rename 则反向 rename；如果原迁移是 copy+delete 则删除新位置副本（原位置文件仍在）。如果回滚也失败，记录 `error!` 日志（包含 dock_id、失败 item_id、失败路径），将 dock 标记为 `migration_failed` 状态（见下方），返回 500 错误。
4. **提交阶段**：所有 items 迁移成功后，更新 dock 的 root_path。如果 DB 更新失败，尝试回滚所有文件迁移。如果回滚也失败，同样标记 `migration_failed`。
5. **恢复机制**：在 docks 表新增 `migration_state` 列（枚举：`idle`、`migrating`、`migration_failed`），通过 sea-orm 迁移创建。迁移开始前设为 `migrating`，成功后设为 `idle`，失败后设为 `migration_failed`。`migration_failed` 状态的渡口阻止所有写操作（create_item、update_item、move_item、add_repo_to_dock、update_dock），返回 `ApiError::Conflict`，消息：`"Dock is in migration_failed state, manual intervention required"`。管理员可通过手动修复文件后重新调用 `update_dock` 触发重试。

### Windows 平台限制

- Windows 上 `std::fs::rename` 跨卷失败，回退到 copy+delete（非原子）。
- 文件被其他进程锁定时（杀毒软件、资源管理器、git 进程）rename 和 delete 都可能失败。回滚阶段添加重试逻辑（最多 3 次，指数退避 100ms/200ms/400ms）。
- 网络驱动器（UNC 路径）上的 rename 行为不可靠，spec 不保证网络驱动器上的原子性。

## Scenario: 编辑渡口时原子化迁移
当用户通过 API 提交 `PATCH /docks/:id` 更改 root_path 且选择移动文件时
如果部分 items 文件迁移失败，则所有已迁移的文件回滚到原位置，dock 的 root_path 不更新，返回 500 错误。

## §5 update_dock 移除 root_path 唯一性检查

移除 `update_dock` 中 lines 174-184 的显式 root_path 唯一性预检查代码。该代码在 root_path 变更时加载所有 docks 并检查重复。移除后，允许多个渡口共享相同 root_path。

### 全局迁移锁

由于移除 UNIQUE 约束后多个渡口可共享相同 root_path，现有的 per-dock `dock_migration_locks` 无法防止跨渡口并发迁移。新增全局迁移锁 `GLOBAL_MIGRATION_LOCK: Lazy<Mutex<()>>`，所有 `update_dock` 文件迁移操作在持有此锁期间执行。这保证同一时间只有一个迁移操作在进行，避免跨渡口文件冲突。

## Scenario: 编辑渡口时不再阻止重复 root_path
当用户通过 API 提交 `PATCH /docks/:id` 且新 root_path 与其他渡口相同时
则不再返回 Conflict 错误，允许更新（路径重叠在 sync item 级别检测）。

## §6 迁移删除 UNIQUE 索引

新建 sea-orm 迁移文件 `m20260920_drop_unique_root_path.rs`：

- 删除 `idx_docks_root_path` UNIQUE 索引。
- 创建同名非唯一索引 `idx_docks_root_path`（保留查询性能，不强制唯一性）。
- 迁移名称：`M20260920DropUniqueRootPath`。
- 在 `migration/mod.rs` 中注册新迁移。

## Scenario: UNIQUE 索引被删除
当迁移执行后，`docks` 表的 `idx_docks_root_path` 不再是 UNIQUE 索引，而是普通索引。

## §7 扩展 detect_path_conflicts 支持跨渡口检测

修改 `paths::detect_path_conflicts` 函数签名和行为：

- 当前签名：`pub fn detect_path_conflicts(dock: &Dock, repos: &[GitRepository], items: &[SyncItem]) -> Vec<PathConflict>`
- 新签名：`pub fn detect_path_conflicts(docks: &[Dock], repos: &[GitRepository], items: &[SyncItem]) -> Vec<PathConflict>`
- **Item-to-dock 匹配语义**：对每个 item，通过 `item.dock_id` 在 `docks` 切片中查找对应的 dock。使用该 dock 的 `root_path` 和 `naming_strategy` 解析 item 路径。`dock_id` 不匹配任何 dock 的 items 被跳过。这防止将 item 错误地解析到其他渡口的路径下。
- **路径规范化**：所有解析后的路径在比较前必须经过 `normalize_for_comparison()` 处理（在 Windows 上小写化、去除 `\\?\` 前缀、统一分隔符），确保大小写不敏感的比较。
- **精确匹配 + 重叠检测**：除了检测完全相同的路径冲突外，还使用 `is_path_descendant()` 检测路径重叠（一个路径是另一个的父目录）。两两比较 items 的解析路径，如果 `is_path_descendant(path_a, path_b)` 或 `is_path_descendant(path_b, path_a)` 为 true，则报告冲突。
- `PathConflict` 结构增加 `dock_id` 和 `dock_name` 字段，标识冲突涉及的渡口。
- 保留单渡口内的冲突检测能力（同一渡口内的 items 路径冲突仍然检测）。
- `local_path_override` items 的路径（绝对路径，绕过 dock 的 root_path 和 naming_strategy）也参与跨渡口冲突检测。

## §8 add_repo_to_dock 和 create_item 调用跨渡口冲突检测

- `add_repo_to_dock`：加载所有渡口（`DockRepository::list()`）、所有仓库（`GitRepoRepository::list()`）和所有 items（`SyncItemRepository::list(Default::default())`，不按 dock 过滤），传入 `detect_path_conflicts` 检测新添加的仓库路径是否与任何渡口中已有 items 冲突。冲突时返回 `ApiError::Conflict`。
- `create_item`：加载所有渡口和所有 items（包含新创建的 item），调用 `detect_path_conflicts` 检测新 item 的解析路径是否与任何渡口中已有 items 冲突。冲突时返回 `ApiError::Conflict`。
- **并发说明**：冲突检查和后续 DB 写入不是原子操作。在 check-then-write 期间可能有并发请求插入冲突路径。由于这是单用户桌面应用，并发风险低，不引入全局锁。如果未来需要多用户支持，应在 DB 层添加 resolved path 的唯一约束。

## Scenario: 跨渡口路径冲突检测
当两个渡口共享相同 root_path，且 `add_repo_to_dock` 为渡口 A 添加的仓库解析出的路径与渡口 B 中已有 item 的路径冲突时
则返回 409 Conflict 错误，消息说明冲突的渡口和路径。

## Scenario: add_repo_to_dock 返回路径冲突信息
当用户通过 API 提交 `POST /docks/:id/repos` 且新仓库的默认 sync item 路径与其它渡口冲突时
则返回 409 Conflict，消息包含冲突的渡口名称和路径。

## §9 dock_edit_preview 检查跨渡口冲突

`dock_edit_preview` 端点在计算每个 item 的新路径后，检查新路径是否与其他渡口中 items 的路径冲突：

- 加载所有渡口及其 items（不限于当前渡口）。
- 对每个需要迁移的 item，检查新路径是否与其它渡口中任何 item 的解析路径冲突（使用 §7 扩展后的 `detect_path_conflicts`）。
- 在响应中增加 `cross_dock_conflicts` 字段，包含冲突的渡口名称、item 名称和冲突路径。
- **staleness 说明**：preview 是时间点快照，preview 与实际 `update_dock` 之间可能发生状态变化。preview 响应中包含 `snapshot_version`（时间戳），`update_dock` 可选接受 `If-Match` header，如果不匹配则返回 409 Conflict。此机制为可选实现，不阻塞本期交付。

## Scenario: dock_edit_preview 检查跨渡口冲突
当用户通过 API 提交 `GET /docks/:id/edit-preview` 且编辑后某些 items 的新路径与其他渡口中 items 的路径冲突时
则预览结果包含 `cross_dock_conflicts` 字段列出冲突详情。

## §10 move_item 目标路径检查

`move_item` 端点在 `move_files=true` 时，移动文件前执行以下检查和操作：

1. **目标 dock 存在性检查**：如果目标 dock 不存在，返回 `ApiError::NotFound`。
2. **运行中同步任务检查**：调用 `task_mgr.is_item_running(&id)`，如果 item 正在同步，返回 `ApiError::Conflict`，消息：`"Cannot move item while sync is running"`。
3. **目标路径检查**：计算 `new_path = paths::resolve_dest_path(&new_dock, &repo, &new_item)`。如果 `new_path.exists()`，返回 `ApiError::Conflict`，消息：`"Target path already exists: {path}"`。
4. **跨渡口冲突检测**：加载所有渡口和所有 items。将当前 item 的 `dock_id` 临时设为 `target_dock_id`，加入 items 列表（排除原始 item），调用 `detect_path_conflicts` 检查移动后的路径是否与其它 items 冲突。
5. **文件迁移**：使用 `std::fs::rename` 移动文件。如果 rename 失败（跨卷/文件锁），回退到 `paths::copy_dir_recursive` + `std::fs::remove_dir_all`（而非 `std::fs::copy`，后者无法复制目录）。
6. **标记脏数据**：DB 更新后，调用 `mark_dirty(&id, Some(old_path_string))` 设置 `dirty_old_path`，跟踪旧路径的孤立文件以便后续清理。

## Scenario: move_item 目标路径已存在返回错误
当用户通过 API 提交 `POST /items/:id/move` 且 `move_files=true` 且目标路径已存在时
则返回 409 Conflict 错误，消息说明目标路径已存在。

## §11 后端强制 scheduler_interval 和 max_retry_attempts 边界验证

在 Settings 更新处理程序中（`update_settings` 或等价端点）添加验证：

- `scheduler_interval_secs`：如果值存在且 `< 60` 或 `> 86400`，返回 `ApiError::BadRequest`，消息：`"Scheduler interval must be between 60 and 86400 seconds"`。
- `max_retry_attempts`：如果值存在且 `< 0` 或 `> 100`，返回 `ApiError::BadRequest`，消息：`"Max retry attempts must be between 0 and 100"`。
- 同样的验证规则也应用于 `validate_config()` 函数（配置导入路径），防止通过配置导入绕过验证。
- **注意**：`scheduler_interval_secs` 当前未被调度器循环读取（`main.rs` 中硬编码 60 秒）。本次仅添加验证，将设置接入调度器循环是独立任务，不在本期范围内。

## Scenario: scheduler_interval 小于 60 被拒绝
当用户通过 API 提交设置更新且 `scheduler_interval_secs < 60` 时
则返回 400 BadRequest，错误消息说明最小值为 60 秒。

## Scenario: max_retry_attempts 超出范围被拒绝
当用户通过 API 提交设置更新且 `max_retry_attempts` 为负数或超过 100 时
则返回 400 BadRequest，错误消息说明允许范围为 0-100。

## §12 后端验证 sync_frequency 格式

在 `create_item` 和 `update_item` 端点中，如果 `sync_frequency` 字段存在且非空，使用 `scheduler::parse_frequency()` 验证格式：

- `parse_frequency()` 支持以下格式：`"hourly"`、`"daily"`、`"daily:HH:MM"`、`"weekly"`、`"weekly:D:HH:MM"`、duration 字符串（如 `"1d"`、`"12h"`、`"30m"`、`"1h30m"`）。
- 如果 `parse_frequency()` 返回 `None`，返回 `ApiError::BadRequest`，消息：`"Invalid sync_frequency value: {value}"`。
- 空值或 None 视为不使用定时同步，通过验证。
- **注意**：`sync_frequency` 使用自定义 duration 格式，不是 cron 表达式。`cron` crate 虽在 `Cargo.toml` 中但未被使用。本期不引入 cron 格式支持。

## Scenario: 无效 sync_frequency 值被拒绝
当用户通过 API 提交 `POST /items` 且 `sync_frequency` 为无效值（如 `not-a-frequency`）时
则返回 400 BadRequest，错误消息说明 sync_frequency 格式无效。

## §13 端口更改前检查可用性

在 Settings 更新处理程序中，如果 `listen_port` 值发生变更：

- 使用 `std::net::TcpListener::bind` 尝试绑定目标端口（绑定后立即 drop listener）。
- 如果绑定失败，返回 `ApiError::BadRequest`，消息：`"Port {port} is already in use"`。
- 绑定成功后继续保存设置。
- **注意**：端口变更在服务器重启后生效，不是即时生效。此检查是 best-effort，存在 TOCTOU 竞争（检查后到重启前端口可能被占用）。对于本地桌面应用，这是可接受的。

## Scenario: 端口不可用时返回错误
当用户通过 API 提交设置更新且 `listen_port` 指向已被占用的端口时
则返回 400 BadRequest，错误消息说明端口已被占用。

## §14 配置导入返回预览

### POST /config/import（改为预览模式）

修改 `import_config` 端点：

- 解析配置 JSON（保持现有 `parse_config_json` 逻辑）。
- 不调用 `state.config_repo.import_config`。
- 计算当前配置与导入配置的差异。注意：配置结构使用 `root_directories`、`folder_groups`、`items`、`settings`、`llm` 字段（不是 `docks`）。
- 返回 `ConfigPreviewResult`：
  ```json
  {
    "added_root_directories": [...],
    "removed_root_directories": [...],
    "added_folder_groups": [...],
    "removed_folder_groups": [...],
    "added_items": [...],
    "removed_items": [...],
    "modified_items": [...],
    "changed_settings": {...}
  }
  ```
- 设置最大请求体大小为 10MB（通过 Axum `DefaultBodyLimit`）。

### POST /config/import/apply（新增）

新增端点：

- 接收配置 JSON body。
- 解析并验证（同 `parse_config_json` + §11 验证规则）。
- 调用 `state.config_repo.import_config` 应用配置。**此操作必须在 sea-orm 事务中执行**，保证 delete-all + insert-all 的原子性。如果事务失败，所有变更回滚。
- 返回 `{"status": "ok"}`。

## Scenario: 配置导入返回预览而非直接应用
当用户通过 API 提交 `POST /config/import` 时
则返回 ConfigPreviewResult（包含新增、删除、修改的 docks/items/settings 摘要），不修改数据库。

## Scenario: 配置导入应用端点
当用户通过 API 提交 `POST /config/import/apply` 且附带之前预览的配置 JSON 时
则配置被应用到数据库，返回 `{"status": "ok"}`。

## §15 API 契约冻结点

以下 API 响应格式变更供前端 WS-2 和 WS-3 团队依赖：

1. `POST /docks` 响应：`CreateDockResponse` 使用 `#[serde(flatten)]`，Dock 字段平铺在顶层 + 新增 `warnings: string[]` 字段。向后兼容：现有前端忽略 `warnings` 即可。
2. `POST /docks/:id/repos` 响应：冲突时返回 409，body 包含 `path_conflicts` 字段
3. `GET /docks/:id/edit-preview` 响应：增加 `cross_dock_conflicts` 字段
4. `POST /config/import` 响应：返回 `ConfigPreviewResult`（含 `added_root_directories`、`removed_root_directories`、`added_folder_groups`、`removed_folder_groups`、`added_items`、`removed_items`、`modified_items`、`changed_settings`）而非 `{"status": "ok"}`
5. `POST /config/import/apply`（新增）：返回 `{"status": "ok"}`
6. `POST /items/:id/move`：`move_files=true` 时增加运行中同步任务检查（409 Conflict）和跨渡口冲突检测
