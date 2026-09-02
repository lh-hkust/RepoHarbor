## 0. sqlx 版本升级（Phase 0）

- [x] 0.1 将 workspace Cargo.toml 中 sqlx 版本从 0.8 升级到 0.9，修复 API breaking changes，验证 `cargo test --workspace` 全量通过

## 1. 依赖与模块结构

- [x] 1.1 在 Cargo.toml 添加 `sea-orm` 依赖（features: runtime-tokio, sqlx-sqlite, macros），验证 `cargo build` 通过
- [x] 1.2 创建 `crates/core/src/db/entity/` 目录和 `crates/core/src/db/` 下的 7 个 repository 文件骨架，验证模块结构编译通过

## 2. Sea-orm 实体模型

- [x] 2.1 为 settings 表定义 Entity/Model/ActiveModel，验证 `cargo build` 通过
- [ ] 2.2 为 docks 表定义 Entity/Model/ActiveModel（含 scheduler_enabled bool→INTEGER 映射），验证编译通过
- [ ] 2.3 为 git_repositories 表定义 Entity/Model/ActiveModel，验证编译通过
- [ ] 2.4 为 sync_items 表定义 Entity/Model/ActiveModel，实现 exclude_patterns（Vec<String>）和 release_filter（ReleaseFilter）的 ValueType 自定义类型，验证编译通过
- [ ] 2.5 为 sync_tasks 表定义 Entity/Model/ActiveModel，实现 dock_snapshot（Option<DockSnapshot>）的 ValueType，验证编译通过
- [ ] 2.6 为 destinations、dock_repositories、root_directories、folder_groups、schedules、run_logs 表定义 Entity/Model/ActiveModel，验证全部实体编译通过

## 3. 迁移系统统一

- [x] 3.1 创建 sea-orm-migration baseline 迁移文件，包含全部 11 张表的 CREATE TABLE IF NOT EXISTS 和索引创建，验证迁移可对空数据库执行
- [ ] 3.2 验证 baseline 迁移对已有数据库幂等执行（不报错、不丢数据、不重复执行）
- [ ] 3.3 删除旧的 `migrations/001_initial.sql` ~ `007_*.sql` 和 `migrate.rs` 中的 Rust data migration 函数，验证迁移系统仅依赖 sea-orm-migration

## 4. Repository trait 重新设计

- [ ] 4.1 从 `repository.rs` 移除 `RootDirectoryRepository` 和 `FolderGroupRepository` trait 定义，将相关方法签名合并到 `ConfigRepository` trait，验证编译通过
- [ ] 4.2 从 `repository.rs` 移除 `DatabaseRepository` supertrait 定义，验证编译通过
- [ ] 4.3 重新设计 `AppState`（state.rs）为持有 7 个独立 `Arc<dyn SpecificRepository>`，验证编译通过

## 5. Repository 实现（从简到复杂）

- [ ] 5.1 实现 `SettingsRepository`（settings_repo.rs），用 sea-orm 替代 raw SQL，验证 `cargo test settings` 通过
- [ ] 5.2 实现 `DockRepository`（dock_repo.rs），验证 `cargo test dock` 通过
- [ ] 5.3 实现 `GitRepoRepository`（git_repo_repo.rs），含 dock_repositories 关联表操作，验证 `cargo test git_repo` 通过
- [ ] 5.4 实现 `DestinationRepository`（destination_repo.rs），验证 `cargo test destination` 通过
- [ ] 5.5 实现 `SyncItemRepository`（sync_item_repo.rs），含 JSON 列处理和 status 过滤下推，验证 `cargo test sync_item` 通过
- [ ] 5.6 实现 `SyncTaskRepository`（sync_task_repo.rs），含 TaskCleanupFilter 动态条件查询（Condition::all）、mark_interrupted 批量更新、cleanup 辅助方法，验证 `cargo test sync_task` 通过
- [ ] 5.7 实现 `ConfigRepository`（config_repo.rs），含 legacy RootDirectory/FolderGroup 功能、export_config 批量查询（消除 N+1）、import_config 批量 upsert（消除重复），验证 `cargo test config` 通过

## 6. 路由 handler 适配

- [ ] 6.1 更新 `routes/docks.rs` 中的 `&*state.db` downcast 为 `&*state.dock_repo` 等直接访问，消除 docks 路由中的 N+1 查询，验证 `cargo test` 编译通过
- [ ] 6.2 更新 `routes/items.rs`、`routes/tasks.rs`、`routes/settings.rs`、`routes/config.rs` 等全部路由文件的 trait 访问方式，验证 `cargo build` 通过

## 7. 清理与删除

- [ ] 7.1 删除 `sql_dialect.rs` 文件及其模块导出，验证编译无缺失引用
- [ ] 7.2 删除 `sqlite.rs` 旧实现文件（全部 7 个新 repository 实现完成后），验证编译通过
- [ ] 7.3 删除 `migrate.rs` 中的 `VersionMismatch` 核弹回退逻辑（DELETE FROM _sqlx_migrations），验证迁移系统仅使用 sea-orm-migration

## 8. 测试适配

- [ ] 8.1 适配 `crates/core/tests/db_test.rs` 中的全部测试用例到新 repository 结构，验证 `cargo test --workspace` 全部通过
- [ ] 8.2 适配 `crates/server/tests/` 下的全部集成测试到新 AppState 结构，验证 `cargo test --workspace` 全部通过
- [ ] 8.3 验证 `npm run build` 前端构建通过（确认无 API 行为变更）

## 9. 全量验证

- [ ] 9.1 运行 `cargo build` 验证零编译错误，确认无 `sqlx::query()` raw SQL 调用残留
- [ ] 9.2 运行 `cargo test --workspace` 验证全部 253+ 测试通过
- [ ] 9.3 验证代码库中无 `format!()` 拼接 SQL、无 `SELECT *`、无 `sql_dialect.rs` 引用
