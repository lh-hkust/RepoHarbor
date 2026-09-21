# Outcome

交付 RepoHarbor 渡口管理审计报告中 WS-1（后端安全与路径管理）的全部后端改动。修复后端在渡口创建、编辑、同步项移动、路径冲突检测、设置验证、配置导入和端口变更方面的安全缺陷，使后端在路径安全和数据一致性方面达到审计报告要求的标准。

# Scope

## Source coverage

来源文件：`D:\Onebox\知识管理\ai-coding\ai-coding-proj\RepoHarbor\audit\dock-management-audit-report.md`，"WS-1: 后端安全与路径管理"章节（行 1141-1173）及其引用的全部审计发现。

| 来源条目与位置 | 读取状态 | 需要保留的内容 | Spec 位置 | 验收 ID | 覆盖状态 | 理由或替代关系 |
| --- | --- | --- | --- | --- | --- | --- |
| S1: 审计报告 1-A：`create_dock` 添加路径遍历验证（拒绝 `..` 段，规范化路径）| complete | `create_dock` 必须拒绝包含 `..` 的 root_path，并规范化路径 | specs/backend-security/spec.md §1 | A1 | covered | 当前有效需求，来源 FOOL-002, DNR-007 |
| S2: 审计报告 1-B：`create_dock` 添加路径可访问性验证（存在、是目录）| complete | `create_dock` 验证 root_path 存在且是目录 | specs/backend-security/spec.md §2 | A2 | covered | 当前有效需求，来源 DNR-007 |
| S3: 审计报告 1-C：`create_dock` 添加重复 root_path 友好预检查 | complete | `create_dock` 检查重复 root_path 并返回友好警告（非原始 SQLite 错误） | specs/backend-security/spec.md §3 | A3 | covered | 当前有效需求，来源 FOOL-001 |
| S4: 审计报告 1-D：`update_dock` 迁移改为原子化：全有或全无带回滚 | complete | `update_dock` 文件迁移必须原子化，部分失败时回滚已迁移文件 | specs/backend-security/spec.md §4 | A4 | covered | 当前有效需求，来源 FOOL-006 |
| S5: 审计报告 1-E：`update_dock` 移除显式 root_path 唯一性检查（lines 174-184）| complete | 移除 `update_dock` 中的 root_path 唯一性预检查 | specs/backend-security/spec.md §5 | A5 | covered | 当前有效需求，来源 DNR-004, DNR-013 |
| S6: 审计报告 1-F：创建迁移删除 `docks.root_path` UNIQUE 索引，替换为非唯一索引 | complete | 新建迁移删除 `idx_docks_root_path` UNIQUE 索引，创建非唯一索引 | specs/backend-security/spec.md §6 | A6 | covered | 当前有效需求，来源 DNR-004, DNR-013 |
| S7: 审计报告 1-G：扩展 `detect_path_conflicts` 支持跨渡口路径冲突检测 | complete | `detect_path_conflicts` 接受多个渡口参数，检测跨渡口路径冲突 | specs/backend-security/spec.md §7 | A7 | covered | 当前有效需求，来源 DNR-008 |
| S8: 审计报告 1-H：`add_repo_to_dock` 和 `create_sync_item` 调用跨渡口冲突检测 | complete | `add_repo_to_dock` 和 `create_item` 调用扩展后的跨渡口冲突检测 | specs/backend-security/spec.md §8 | A8 | covered | 当前有效需求，来源 DNR-008 |
| S9: 审计报告 1-I：`dock_edit_preview` 检查跨渡口路径冲突 | complete | `dock_edit_preview` 检查目标路径是否与其它渡口的 items 冲突 | specs/backend-security/spec.md §9 | A9 | covered | 当前有效需求，来源 DNR-010 |
| S10: 审计报告 1-J：`move_item` 移动前检查目标路径是否已存在 | complete | `move_item` 在移动前检查 new_path 是否已存在，存在则返回冲突错误 | specs/backend-security/spec.md §10 | A10 | covered | 当前有效需求，来源 FOOL-008 |
| S11: 审计报告 1-K：后端强制 `scheduler_interval >= 60`、`max_retry_attempts` 边界验证 | complete | Settings 更新时强制 scheduler_interval_secs >= 60，max_retry_attempts 在合理范围 | specs/backend-security/spec.md §11 | A11 | covered | 当前有效需求，来源 FOOL-012, FOOL-013 |
| S12: 审计报告 1-L：后端验证 cron 表达式格式 | complete | `create_item` 和 `update_item` 验证 sync_frequency 格式（使用 `parse_frequency()`，非 cron） | specs/backend-security/spec.md §12 | A12 | covered | 审计报告原文说 cron，但实际代码使用自定义 duration 格式，spec 已修正 |
| S13: 审计报告 1-M：端口更改前检查可用性 | complete | 保存 listen_port 前检查端口可用性，不可用时返回错误 | specs/backend-security/spec.md §13 | A13 | covered | 当前有效需求，来源 FOOL-019 |
| S14: 审计报告 1-N：配置导入 API 返回 diff 预览（不立即应用）| complete | `POST /config/import` 改为返回 ConfigPreviewResult 而非直接应用；新增 `POST /config/import/apply` 应用配置 | specs/backend-security/spec.md §14 | A14 | covered | 当前有效需求，来源 FOOL-004 |
| S15: 审计报告 API 契约冻结点 | complete | POST /docks 响应增加 warnings 字段；POST /docks/:id/repos 响应增加 path_conflicts；GET /docks/:id/edit-preview 响应增加 cross_dock_conflicts；POST /config/import 返回 ConfigPreviewResult | specs/backend-security/spec.md §15 | A15 | covered | 当前有效需求，前端 WS-2/WS-3 依赖此契约 |

## 涉及文件

- `crates/server/src/routes/docks.rs` — create_dock, update_dock, dock_edit_preview, add_repo_to_dock
- `crates/server/src/routes/items.rs` — create_item, move_item
- `crates/core/src/paths.rs` — detect_path_conflicts
- `crates/core/src/models.rs` — Settings 验证
- `crates/server/src/routes/config.rs` — import_config
- `crates/server/src/routes/settings.rs` — 端口可用性检查（如存在）
- `crates/core/src/db/migration/` — 新增迁移文件
- `crates/server/src/main.rs` — 端口检查逻辑参考

# Non-goals

- 不修改前端代码（前端改动由 WS-2 和 WS-3 团队负责）
- 不修改 `delete_dock` 的删除逻辑（DNR-009 确认逐项删除安全已就位）
- 不修改 `Sidebar.tsx`、`DockCenterView.tsx` 等前端文件
- 不修改 i18n 翻译文件
- 不添加新的 API 端点（除 config/import/apply 外）
- 不修改数据库 schema 以外的表结构（新增 `migration_state` 列除外）
- 不将 `scheduler_interval_secs` 接入调度器循环（仅添加验证，wiring 是独立任务）
- 不引入 cron 表达式格式支持（`sync_frequency` 使用现有 `parse_frequency()` 格式）

# Acceptance examples

Scenario: 创建渡口时路径遍历攻击被阻止
当用户通过 API 提交 `POST /docks` 且 `root_path` 包含 `..` 路径段时
则返回 400 BadRequest，错误消息说明路径不允许包含 `..` 段。

Scenario: 创建渡口时路径不存在返回错误
当用户通过 API 提交 `POST /docks` 且 `root_path` 指向不存在的路径时
则返回 400 BadRequest，错误消息说明路径不存在。

Scenario: 创建渡口时路径不是目录返回错误
当用户通过 API 提交 `POST /docks` 且 `root_path` 指向文件而非目录时
则返回 400 BadRequest，错误消息说明路径不是目录。

Scenario: 创建渡口时重复 root_path 返回友好警告
当用户通过 API 提交 `POST /docks` 且 `root_path` 已被其他渡口使用时
则返回 201 Created，响应体包含 `warnings: ["Root path is already used by dock 'X'"]`。

Scenario: 创建渡口时路径遍历规范化
当用户通过 API 提交 `POST /docks` 且 `root_path` 为 `C:\data\.\repos` 时
则路径被规范化为 `C:\data\repos` 后存储。

Scenario: 创建渡口时相对路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 为相对路径（如 `repos/data`）时
则返回 400 BadRequest，错误消息说明路径必须为绝对路径。

Scenario: 创建渡口时文件系统根路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 为 `/` 或 `C:\` 时
则返回 400 BadRequest，错误消息说明路径不能为文件系统根。

Scenario: 创建渡口时符号链接路径被拒绝
当用户通过 API 提交 `POST /docks` 且 `root_path` 本身是一个符号链接时
则返回 400 BadRequest，错误消息说明路径不能为符号链接。

Scenario: 编辑渡口时原子化迁移
当用户通过 API 提交 `PATCH /docks/:id` 更改 root_path 且选择移动文件时
如果部分 items 文件迁移失败，则所有已迁移的文件回滚到原位置，dock 的 root_path 不更新，返回 500 错误。

Scenario: 编辑渡口时不再阻止重复 root_path
当用户通过 API 提交 `PATCH /docks/:id` 且新 root_path 与其他渡口相同时
则不再返回 Conflict 错误，允许更新（路径重叠在 sync item 级别检测）。

Scenario: UNIQUE 索引被删除
当迁移执行后，`docks` 表的 `idx_docks_root_path` 不再是 UNIQUE 索引，而是普通索引。

Scenario: 跨渡口路径冲突检测
当两个渡口共享相同 root_path，且 `add_repo_to_dock` 为渡口 A 添加的仓库解析出的路径与渡口 B 中已有 item 的路径冲突时
则返回 409 Conflict 错误，消息说明冲突的渡口和路径。

Scenario: move_item 目标路径已存在返回错误
当用户通过 API 提交 `POST /items/:id/move` 且 `move_files=true` 且目标路径已存在时
则返回 409 Conflict 错误，消息说明目标路径已存在。

Scenario: scheduler_interval 小于 60 被拒绝
当用户通过 API 提交设置更新且 `scheduler_interval_secs < 60` 时
则返回 400 BadRequest，错误消息说明最小值为 60 秒。

Scenario: max_retry_attempts 超出范围被拒绝
当用户通过 API 提交设置更新且 `max_retry_attempts` 为负数或超过 100 时
则返回 400 BadRequest，错误消息说明允许范围为 0-100。

Scenario: 无效 sync_frequency 值被拒绝
当用户通过 API 提交 `POST /items` 且 `sync_frequency` 为无效值（如 `not-a-frequency`）时
则返回 400 BadRequest，错误消息说明 sync_frequency 格式无效。

Scenario: 端口不可用时返回错误
当用户通过 API 提交设置更新且 `listen_port` 指向已被占用的端口时
则返回 400 BadRequest，错误消息说明端口已被占用。

Scenario: 配置导入返回预览而非直接应用
当用户通过 API 提交 `POST /config/import` 时
则返回 ConfigPreviewResult（包含新增、删除、修改的 root_directories/folder_groups/items/settings 摘要），不修改数据库。

Scenario: 配置导入应用端点
当用户通过 API 提交 `POST /config/import/apply` 且附带之前预览的配置 JSON 时
则配置被应用到数据库，返回 `{"status": "ok"}`。

Scenario: dock_edit_preview 检查跨渡口冲突
当用户通过 API 提交 `GET /docks/:id/edit-preview` 且编辑后某些 items 的新路径与其他渡口中 items 的路径冲突时
则预览结果包含 `cross_dock_conflicts` 字段列出冲突详情。

Scenario: add_repo_to_dock 返回路径冲突信息
当用户通过 API 提交 `POST /docks/:id/repos` 且新仓库的默认 sync item 路径与其它渡口冲突时
则返回 409 Conflict，消息包含冲突的渡口名称和路径。

# Constraints and invariants

- 使用 Rust + Axum 框架，遵循现有代码风格和错误处理模式（ApiError）
- 使用 sea-orm 迁移系统创建新迁移
- 路径处理使用 `std::path::Path` 和现有 `paths.rs` 工具函数
- 所有新增验证返回友好的错误消息，不暴露原始数据库错误
- 日志遵循项目结构化日志标准（tracing，包含 entity ID）
- 不引入新的外部 crate 依赖（sync_frequency 验证使用现有 `parse_frequency()` 函数）
- 编译通过 `cargo build --release -p repoharbor-server`
- lint 通过 `cargo clippy -- -D warnings`
- 格式通过 `cargo fmt --check`
- 测试通过 `cargo test`

# Decisions

- D1: 配置导入拆分为两步：`POST /config/import` 返回预览，新增 `POST /config/import/apply` 应用配置。`import_config` DB 操作必须在 sea-orm 事务中执行。理由：审计报告明确要求"不立即应用"，前端 WS-2 需要预览对话框。
- D2: `create_dock` 的重复 root_path 检查返回警告而非错误。响应使用 `#[serde(flatten)]` 保持向后兼容。理由：审计报告 DNR-013 要求放松唯一性，warnings 字段是 API 契约冻结点。
- D3: `update_dock` 原子化迁移采用"预检 + 执行 + 回滚 + 提交"策略，新增 `migration_state` 列（idle/migrating/migration_failed）跟踪迁移状态。回滚失败时标记 `migration_failed` 并阻止写操作。理由：回滚失败后系统需要可见的不可恢复状态，而非静默数据损坏。
- D4: `sync_frequency` 验证使用 `parse_frequency()` 而非 cron 表达式验证。理由：代码库实际使用自定义 duration 格式（`"hourly"`、`"daily:14:00"`、`"1d"`），`cron` crate 虽在依赖中但从未使用。按 cron 验证会拒绝所有现有合法值。
- D5: 端口可用性检查通过尝试 TcpListener::bind 实现。端口变更在服务器重启后生效。理由：复用 main.rs 中已有的 bind_available_port 逻辑模式。
- D6: 跨渡口并发迁移通过全局迁移锁 `GLOBAL_MIGRATION_LOCK` 保护。理由：移除 UNIQUE 约束后多个渡口可共享 root_path，per-dock 锁无法防止跨渡口并发迁移。
- D7: `detect_path_conflicts` 扩展为 `&[Dock]` 时，通过 `item.dock_id` 匹配 item 到对应 dock 解析路径，并使用 `normalize_for_comparison()` 规范化路径比较。理由：防止将 item 错误解析到其他 dock 路径下，解决 Windows 大小写敏感问题。
- D8: `move_item` 修复 copy fallback 使用 `copy_dir_recursive` 而非 `std::fs::copy`，新增运行中同步任务检查和 `mark_dirty` 调用。理由：`std::fs::copy` 无法复制目录，这是已有 bug；移动期间同步会损坏数据；不 mark_dirty 会导致旧路径文件不被清理。

# Open questions

无阻塞问题。审计报告详细指定了全部需求和 API 契约。

# Verification expectations

- `cargo build --release -p repoharbor-server` 编译成功
- `cargo clippy -- -D warnings` 无警告
- `cargo fmt --check` 格式正确
- `cargo test` 全部测试通过
- 新增单元测试覆盖：路径遍历验证、null 字节拒绝、相对路径拒绝、文件系统根拒绝、符号链接拒绝、路径可访问性验证、重复 root_path 警告、原子化迁移回滚、migration_failed 状态、跨渡口冲突检测（含路径重叠）、move_item 目标检查（含运行任务检查、copy_dir_recursive fallback、mark_dirty）、scheduler_interval 验证、max_retry_attempts 验证、sync_frequency 格式验证（parse_frequency）、端口可用性检查、配置导入预览（含正确字段名）、配置导入事务性
