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
│   ├── settings.rs
│   └── ...             # 其他实体
├── dock_repo.rs        # DockRepository 实现
├── git_repo_repo.rs    # GitRepoRepository 实现
├── sync_item_repo.rs   # SyncItemRepository 实现
├── sync_task_repo.rs   # SyncTaskRepository 实现
├── settings_repo.rs    # SettingsRepository 实现
├── config_repo.rs      # ConfigRepository 实现（含 legacy 功能）
└── destination_repo.rs # DestinationRepository 实现
```

### D5: JSON 列处理

**选择**: 使用 sea-orm 的 `ValueType` trait 和 `sea_orm_active_enum` 宏

**方案**:
- `Vec<String>`（exclude_patterns）→ 自定义 `ValueType` 实现，内部用 `serde_json`
- `ReleaseFilter` → 自定义 `ValueType` 实现
- `DockSnapshot` → 自定义 `ValueType` 实现
- `Option<String>`（dock_snapshot）→ `Option<DockSnapshotValueType>`

## Risks / Trade-offs

- **[迁移兼容性]** 现有数据库可能无法被 sea-orm-migration 正确识别 → 需要编写 baseline 迁移，将当前 schema 作为初始状态
- **[性能影响]** ORM 抽象层可能引入额外开销 → sea-orm 基于 sqlx，开销极小；且消除 N+1 查询后整体性能应提升
- **[学习曲线]** 团队需要学习 sea-orm API → 通过实体模型和查询构建器的模式化使用降低门槛
- **[改动面大]** 路由 handler 需适配新 trait 结构 → 逐文件迁移，保持编译通过
- **[测试适配]** 253 个测试需适配新 trait 结构 → 优先保证编译通过，再修复测试断言

## Migration Plan

1. 添加 sea-orm 依赖到 Cargo.toml
2. 定义全部 11 张表的 sea-orm 实体模型
3. 编写 sea-orm-migration baseline 迁移
4. 逐个实现 7 个 repository（从最简单的 SettingsRepository 开始）
5. 重新设计 AppState 和路由 handler
6. 适配全部测试
7. 删除旧代码（sqlite.rs、sql_dialect.rs、migrate.rs）
8. 验证编译和全部测试通过

## Open Questions

- sea-orm 的 `ActiveEnum` 是否能直接处理 `bool` 映射到 SQLite `INTEGER`（当前 `scheduler_enabled` 和 `mirror` 字段）？需在实现时验证。
- sea-orm-migration 是否需要 `DATABASE_URL` 环境变量？当前使用文件路径连接，需确认 sea-orm 的连接方式。
