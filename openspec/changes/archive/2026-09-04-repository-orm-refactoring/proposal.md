## Why

当前 repository 层使用 `sqlx::query()` 手写 raw SQL，无编译时检查，`SqliteRepository` 单文件 806 行实现 9 个 trait（God Object）。在上一个 change（task-log-management）中，动态拼接 SQL 参数（`build_cleanup_filter_where`）暴露了 raw SQL 的维护成本和技术债。需要引入 ORM 框架屏蔽 SQL 细节，重新设计 repository trait 结构，并统一迁移系统。

## What Changes

- 引入 **sea-orm** 作为 ORM 框架，替代所有 `sqlx::query()` raw SQL 调用
- 为全部 11 张数据库表定义 sea-orm 实体模型（Entity Model），包含关系映射和 JSON 列处理
- 用 **sea-orm-migration** 替代当前双迁移系统（sqlx::migrate! + Rust data migrations），统一为单一迁移源
- **BREAKING**：重新设计 repository trait 结构——移除 `RootDirectoryRepository` 和 `FolderGroupRepository` 两个 legacy trait，将其功能合并到 `ConfigRepository`；移除 `DatabaseRepository` supertrait，`AppState` 改为持有 7 个独立 `Arc<dyn SpecificRepository>`
- 将 `SqliteRepository` God Object 拆分为 7 个独立 repository 实现，每个基于 sea-orm 实体
- 修复 N+1 查询（`export_config` 中 3 处、route handler 中 3 处），使用 sea-orm 关系查询或批量查询
- 修复 SQL 重复（`import_config` 中 8x 重复 upsert），使用循环或辅助函数
- 移除死代码 `sql_dialect.rs`（废弃的 PostgreSQL 抽象，从未被引用）
- 将 `SyncItemRepository::list` 中的内存过滤（status）下推到 SQL 层
- 将 `mark_interrupted` 中的逐行 UPDATE 改为批量 `WHERE id IN (...)` 操作
- 路由 handler 适配新的 trait 结构（`&*state.db` → `&*state.specific_repo`）

## Capabilities

### New Capabilities

- `orm-data-layer`: 基于 sea-orm 的数据访问层——实体模型定义、ORM 查询构建器、统一迁移系统、repository trait 重新设计

### Modified Capabilities

（无——本次变更为内部架构重构，不影响外部行为规格。REST API 行为、前端交互、同步引擎逻辑均保持不变。）

## Impact

- **代码文件**：
  - `crates/core/src/db/sqlite.rs` → 拆分为 7 个独立 repository 文件 + sea-orm 实体定义
  - `crates/core/src/repository.rs` → 重新设计 trait 结构（9→7，移除 supertrait）
  - `crates/core/src/models.rs` → 添加 sea-orm derive 宏
  - `crates/core/src/migrate.rs` → 替换为 sea-orm-migration
  - `crates/core/src/sql_dialect.rs` → 删除
  - `crates/server/src/state.rs` → 重新设计 AppState
  - `crates/server/src/routes/*.rs` → 适配新 trait 结构
  - `crates/core/migrations/*.sql` → 迁移到 sea-orm-migration 格式
- **依赖**：添加 `sea-orm`（含 `sea-orm-migration`），保留 `sqlx`（sea-orm 底层依赖）
- **数据库**：SQLite（不更换引擎），schema 不变（仅迁移管理方式变更）
- **API**：REST API 行为不变，前端无影响
- **测试**：现有 253 个测试需适配新 trait 结构
