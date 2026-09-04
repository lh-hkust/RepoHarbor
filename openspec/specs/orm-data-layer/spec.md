# orm-data-layer Specification

## Purpose
提供基于 ORM 框架的数据访问层，通过实体模型和查询构建器屏蔽 SQL 细节，统一迁移管理，并重新设计 repository trait 结构以消除 God Object 和 legacy 代码。

## Requirements

### Requirement: ORM 实体模型定义

系统 SHALL 为全部 11 张数据库表定义 sea-orm 实体模型（Entity、Model、ActiveModel），包含字段类型映射、主键定义和外键关系。JSON 列（exclude_patterns、release_filter、dock_snapshot）SHALL 通过 sea-orm 的 `sea_orm_active_enum` 或自定义 `ValueType` 实现自动序列化/反序列化。

#### Scenario: 实体模型覆盖全部表

- **WHEN** 开发者查看 entity 模块
- **THEN** 系统 MUST 为 root_directories、folder_groups、sync_items、destinations、schedules、run_logs、settings、git_repositories、docks、dock_repositories、sync_tasks 共 11 张表各提供独立的 Entity 定义
- **AND** 每个 Entity 定义 MUST 包含与数据库 schema 一致的字段类型和主键

#### Scenario: JSON 列自动序列化

- **WHEN** 读取或写入 sync_items 表的 exclude_patterns 列（TEXT 存储 JSON 数组）
- **THEN** 系统 MUST 自动将 `Vec<String>` 序列化为 JSON 字符串写入数据库
- **AND** 系统 MUST 自动将数据库中的 JSON 字符串反序列化为 `Vec<String>`
- **AND** release_filter 列和 dock_snapshot 列 MUST 以相同方式处理各自的类型

### Requirement: ORM 查询构建器替代 raw SQL

系统 SHALL 使用 sea-orm 的查询构建器（Entity::find()、filter、join等）执行所有数据库操作，不再使用 `sqlx::query()` 手写 SQL 字符串。动态查询条件（如 TaskCleanupFilter）SHALL 通过 sea-orm 的条件构建器（Condition::all、Condition::any）组合，而非手动拼接 SQL 字符串。

#### Scenario: 基础 CRUD 操作

- **WHEN** 执行任意 repository 的 create、get、update、delete 操作
- **THEN** 系统 MUST 通过 sea-orm ActiveModel 和 Entity::find() 完成
- **AND** 系统 MUST NOT 包含任何 `sqlx::query()` 或 `format!()` 拼接 SQL 的调用

#### Scenario: 动态条件查询

- **WHEN** 使用 TaskCleanupFilter 查询 sync_tasks（可能包含 dock_id、start_date、end_date、status 数组、source 等可选筛选条件）
- **THEN** 系统 MUST 通过 sea-orm Condition 链式构建 WHERE 子句
- **AND** 空的 status 数组 MUST NOT 匹配任何记录（不删除全部）
- **AND** end_date 日期筛选 MUST 包含当天记录（截至 23:59:59.999）

### Requirement: 统一迁移系统

系统 SHALL 使用 sea-orm-migration 作为唯一的数据库迁移系统，替代当前的 sqlx::migrate! + Rust data migrations 双系统。所有现有 schema 变更（7 个 SQL 迁移文件 + 5 个 Rust data migration 函数）SHALL 合并为 sea-orm-migration 格式的单一迁移序列。迁移 MUST 保持幂等性——对已有数据库执行时不得报错或重复执行已完成的变更。

#### Scenario: 全新数据库迁移

- **WHEN** 对空数据库执行全部迁移
- **THEN** 系统 MUST 创建所有 11 张表及其索引
- **AND** 最终 schema MUST 与当前生产数据库一致

#### Scenario: 已有数据库迁移

- **WHEN** 对已有完整 schema 的数据库执行迁移
- **THEN** 系统 MUST 跳过已完成的迁移步骤
- **AND** 系统 MUST NOT 删除已有数据
- **AND** 系统 MUST NOT 报告 VersionMismatch 错误

### Requirement: Repository trait 重新设计

系统 SHALL 将 repository trait 从 9 个精简为 7 个：移除 `RootDirectoryRepository` 和 `FolderGroupRepository`（legacy），将其功能合并到 `ConfigRepository`。系统 SHALL 移除 `DatabaseRepository` supertrait。`AppState` SHALL 持有 7 个独立的 `Arc<dyn SpecificRepository>` 而非单个 `Arc<dyn DatabaseRepository>`。路由 handler SHALL 通过 `&*state.specific_repo` 直接访问对应 trait，无需 downcast。

#### Scenario: Legacy trait 移除

- **WHEN** 开发者查看 repository trait 定义
- **THEN** 系统 MUST NOT 包含 `RootDirectoryRepository` trait 定义
- **AND** 系统 MUST NOT 包含 `FolderGroupRepository` trait 定义
- **AND** 系统 MUST NOT 包含 `DatabaseRepository` supertrait 定义

#### Scenario: AppState 直接持有

- **WHEN** 路由 handler 需要访问 sync_task 数据
- **THEN** handler MUST 通过 `&*state.sync_task_repo` 直接获取 `&dyn SyncTaskRepository`
- **AND** 系统 MUST NOT 存在 `&*state.db` downcast 模式

### Requirement: N+1 查询消除

系统 SHALL 消除 `export_config` 中的 3 处 N+1 查询（folder_groups 逐 root 查询、destinations 逐 item 查询、git_repositories 逐 item 查询）和路由 handler 中的 3 处 N+1 查询（docks 路由中逐 item 查询 repo）。系统 SHALL 使用 sea-orm 的关系查询（`find_related`）、JOIN 查询或批量 `find_in` 查询替代逐条查询。

#### Scenario: export_config 批量查询

- **WHEN** 执行 `export_config` 导出全部配置
- **THEN** 系统 MUST 通过批量查询（非逐条循环）获取所有 folder_groups、destinations 和 git_repositories
- **AND** 数据库查询次数 MUST NOT 随数据量线性增长

### Requirement: SQL 重复消除

系统 SHALL 消除 `import_config` 中 8 次重复的 settings upsert SQL，改为循环或批量处理。系统 SHALL 消除 `SyncItemRepository::list` 中在 Rust 内存层过滤 status 的模式，改为在数据库查询层完成。

#### Scenario: import_config 批量 upsert

- **WHEN** 执行 `import_config` 导入配置
- **THEN** 系统 MUST 通过循环或批量方式处理 settings upsert
- **AND** 系统 MUST NOT 包含 8 次重复的 upsert 代码

#### Scenario: status 过滤下推

- **WHEN** 使用 ItemFilter（含 status 筛选）查询 sync_items
- **THEN** 系统 MUST 在数据库查询层应用 status 过滤条件
- **AND** 系统 MUST NOT 先查询全部记录再在 Rust 内存层 retain 过滤

### Requirement: 死代码移除

系统 SHALL 移除 `sql_dialect.rs` 文件（包含 `SqlDialect` trait、`SqliteDialect` 和 `PgDialect` 实现），该文件从未被任何模块引用。

#### Scenario: sql_dialect.rs 删除

- **WHEN** 开发者查看 crates/core/src/ 目录
- **THEN** 系统 MUST NOT 包含 `sql_dialect.rs` 文件
- **AND** 编译 MUST NOT 报告任何缺失引用错误

### Requirement: 批量 UPDATE 操作

系统 SHALL 将 `mark_interrupted` 中的逐行 UPDATE 循环改为批量操作，使用 sea-orm 的批量更新或 `WHERE id IN (...)` 模式。

#### Scenario: mark_interrupted 批量更新

- **WHEN** 调用 `mark_interrupted` 标记多个中断任务
- **THEN** 系统 MUST 通过单次批量操作更新所有指定 ID 的记录
- **AND** 数据库 UPDATE 次数 MUST NOT 随 ID 数量线性增长
