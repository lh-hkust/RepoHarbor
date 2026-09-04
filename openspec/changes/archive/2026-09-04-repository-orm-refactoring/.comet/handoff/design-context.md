# Comet Design Handoff

- Change: repository-orm-refactoring
- Phase: design
- Mode: compact
- Context hash: 68969f3a1f59587eb33ced37fdf5c155b4ea875cefe0e1151eade2792e0c5b21

Generated-by: comet-handoff.sh

OpenSpec remains the canonical capability spec. This handoff is a deterministic, source-traceable context pack, not an agent-authored summary.

## openspec/changes/repository-orm-refactoring/proposal.md

- Source: openspec/changes/repository-orm-refactoring/proposal.md
- Lines: 1-43
- SHA256: 859cb54f0a68e601144a4d10f6d0ff4b63e12c639c3f528eda4a2ccef1a112dc

```md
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

```

## openspec/changes/repository-orm-refactoring/design.md

- Source: openspec/changes/repository-orm-refactoring/design.md
- Lines: 1-124
- SHA256: 2861c5e4850daac6770c6506deb03974d71c57ad12f21977b59a9c96820ced2f

[TRUNCATED]

```md
## Context

当前 repository 层使用 `sqlx 0.8` 的 `query()` 手写 raw SQL（105+ 处），无编译时检查（`macros` feature 已启用但未使用 `query_as!`）。`SqliteRepository` 单文件 806 行实现 9 个 trait。迁移系统为双系统：`sqlx::migrate!`（7 个 SQL 文件，6 个为 no-op）+ Rust `ensure_column_exists` 幂等迁移（5 个函数）。`sql_dialect.rs` 定义了废弃的 PostgreSQL 抽象但从未被引用。N+1 查询存在于 `export_config`（3 处）和路由 handler（3 处）。`import_config` 中 8 次重复 settings upsert SQL。

## Goals / Non-Goals

**Goals:**
- 引入 sea-orm 屏蔽 SQL 细节，用实体模型和查询构建器替代所有 raw SQL
- 重新设计 repository trait（9→7，移除 supertrait 和 legacy trait）
- 拆分 God Object 为 7 个独立 repository 实现
- 用 sea-orm-migration 统一迁移系统
- 消除 N+1 查询和 SQL 重复
- 移除死代码

**Non-Goals:**
- 不更换数据库引擎（仍为 SQLite）
- 不修改 REST API 行为（前端无影响）
- 不涉及文件系统操作
- 不修改数据库 schema（仅迁移管理方式变更）

## Decisions

### D1: ORM 框架选择 sea-orm

**选择**: sea-orm（基于 sqlx，异步原生）

**理由**:
- 项目已使用 sqlx + tokio，sea-orm 建立在 sqlx 之上，迁移路径平滑
- sea-orm 异步原生，与项目 tokio 运行时匹配
- 提供 Entity Model derives、ActiveModel、查询构建器，完全屏蔽 SQL 细节
- 原生支持 SQLite 和 JSON 列（`ValueType` trait）
- 自带 sea-orm-migration 迁移系统

**备选方案**:
- diesel：成熟但同步优先，diesel-async 不够成熟；schema-first 方式与现有代码结构冲突
- sqlx query_as!：不引入 ORM，仅启用编译时检查；不屏蔽 SQL 细节，不满足用户需求

### D2: Repository trait 重新设计（策略 B）

**选择**: 移除 2 个 legacy trait + 移除 supertrait，7 个独立 trait

**方案**:
- 移除 `RootDirectoryRepository`（4 方法）→ 合并到 `ConfigRepository::export_config` / `import_config`
- 移除 `FolderGroupRepository`（3 方法）→ 合并到 `ConfigRepository`
- 移除 `DatabaseRepository` supertrait
- `AppState` 改为持有 7 个 `Arc<dyn SpecificRepository>`
- 路由 handler 从 `&*state.db` downcast 改为 `&*state.specific_repo` 直接访问

**理由**: 用户选择策略 B。虽然改动面更大，但长期可维护性更好，且可趁势清理 ConfigRepository 的 N+1 查询。

**备选方案**:
- 策略 A（保留 9 trait + supertrait）：风险更低，但 legacy trait 和 supertrait 约束保留

### D3: 迁移系统统一为 sea-orm-migration

**选择**: 用 sea-orm-migration 替代 sqlx::migrate! + Rust data migrations

**方案**:
- 将 7 个 SQL 迁移文件 + 5 个 Rust data migration 函数合并为 sea-orm-migration 格式
- 迁移内容保持幂等（使用 `IF NOT EXISTS` 或条件检查）
- 删除 `migrate.rs` 中的 `VersionMismatch` 核弹回退（删除全部迁移记录重试）
- 保留 `migrations/` 目录但改为 sea-orm-migration 格式

**理由**: 当前双系统是历史遗留（SQLite 缺少 `ALTER TABLE ADD COLUMN IF NOT EXISTS`），sea-orm-migration 提供了统一的迁移管理 API。

### D4: God Object 拆分为 7 个独立文件

**选择**: 按 domain 拆分 SqliteRepository 为 7 个独立 repository 实现

**文件结构**:
```
crates/core/src/db/
├── mod.rs              # 模块导出
├── entity/             # sea-orm 实体定义
│   ├── mod.rs
│   ├── dock.rs
│   ├── git_repo.rs
│   ├── sync_item.rs
│   ├── sync_task.rs
│   ├── destination.rs

```

Full source: openspec/changes/repository-orm-refactoring/design.md

## openspec/changes/repository-orm-refactoring/tasks.md

- Source: openspec/changes/repository-orm-refactoring/tasks.md
- Lines: 1-62
- SHA256: ea6c750facb14d6cc5afcf8ed6ce3ef3f43b76c9d0f30d8055ed97efc80281c4

```md
## 0. sqlx 版本升级（Phase 0）

- [ ] 0.1 将 workspace Cargo.toml 中 sqlx 版本从 0.8 升级到 0.9，修复 API breaking changes，验证 `cargo test --workspace` 全量通过

## 1. 依赖与模块结构

- [ ] 1.1 在 Cargo.toml 添加 `sea-orm` 依赖（features: runtime-tokio, sqlx-sqlite, macros），验证 `cargo build` 通过
- [ ] 1.2 创建 `crates/core/src/db/entity/` 目录和 `crates/core/src/db/` 下的 7 个 repository 文件骨架，验证模块结构编译通过

## 2. Sea-orm 实体模型

- [ ] 2.1 为 settings 表定义 Entity/Model/ActiveModel，验证 `cargo build` 通过
- [ ] 2.2 为 docks 表定义 Entity/Model/ActiveModel（含 scheduler_enabled bool→INTEGER 映射），验证编译通过
- [ ] 2.3 为 git_repositories 表定义 Entity/Model/ActiveModel，验证编译通过
- [ ] 2.4 为 sync_items 表定义 Entity/Model/ActiveModel，实现 exclude_patterns（Vec<String>）和 release_filter（ReleaseFilter）的 ValueType 自定义类型，验证编译通过
- [ ] 2.5 为 sync_tasks 表定义 Entity/Model/ActiveModel，实现 dock_snapshot（Option<DockSnapshot>）的 ValueType，验证编译通过
- [ ] 2.6 为 destinations、dock_repositories、root_directories、folder_groups、schedules、run_logs 表定义 Entity/Model/ActiveModel，验证全部实体编译通过

## 3. 迁移系统统一

- [ ] 3.1 创建 sea-orm-migration baseline 迁移文件，包含全部 11 张表的 CREATE TABLE IF NOT EXISTS 和索引创建，验证迁移可对空数据库执行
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

```

## openspec/changes/repository-orm-refactoring/specs/orm-data-layer/spec.md

- Source: openspec/changes/repository-orm-refactoring/specs/orm-data-layer/spec.md
- Lines: 1-119
- SHA256: 6b9d61caec46ee0226ea61042bc7f395e748089a5e4e7e6839dd41baaf7e7e60

[TRUNCATED]

```md
## Purpose

提供基于 ORM 框架的数据访问层，通过实体模型和查询构建器屏蔽 SQL 细节，统一迁移管理，并重新设计 repository trait 结构以消除 God Object 和 legacy 代码。

## ADDED Requirements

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


```

Full source: openspec/changes/repository-orm-refactoring/specs/orm-data-layer/spec.md
