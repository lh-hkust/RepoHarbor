---
comet_change: repository-orm-refactoring
role: technical-design
canonical_spec: openspec
archived-with: 2026-09-04-repository-orm-refactoring
status: final
---

# Design Doc: Repository ORM Refactoring

## 1. 概述

本设计文档对 `repository-orm-refactoring` change 进行深度技术细化。OpenSpec delta spec 是能力规格的事实源，本文档聚焦实现方案、技术风险、测试策略和边界条件。

### 1.1 背景

当前 repository 层使用 sqlx 0.8 raw `query()` 调用（105+ 处），存在以下问题：
- `SqliteRepository` 806 行实现 9 个 trait（God Object）
- N+1 查询（6 处）、SQL 重复（8x upsert）、`SELECT *`（15+ 处）
- 双迁移系统（7 个 SQL 文件 + 5 个 Rust data migration）
- 死代码 `sql_dialect.rs`（21 行，从未引用）
- 动态 SQL via `format!()`（5 处，SQL 注入风险）

### 1.2 目标

引入 sea-orm 2.0 替代 raw SQL，屏蔽 SQL 细节，消除技术债。

## 2. 四阶段渐进式迁移

### 2.1 Phase 0: sqlx 0.8 → 0.9 升级

**目标**：独立验证 sqlx 0.9 API 变化，隔离爆炸半径。

**范围**：
- 升级 `Cargo.toml` 中 sqlx 版本至 0.9
- 修复 API breaking changes（类型签名、pool 初始化等）
- 跑全量测试确认无回归

**退出标准**：`cargo test --all` 通过，无编译警告。

**风险**：sqlx 0.9 可能改变 `query()` 返回类型、`FromRow` derive 行为。需逐文件检查 105+ 处 `query()` 调用。

### 2.2 Phase 1: 引入 sea-orm 2.0 + 试点迁移

**目标**：验证 sea-orm 与 sqlx 共存方案，验证迁移 baseline。

**范围**：
- 添加 `sea-orm` 2.0 + `sea-orm-migration` 依赖
- 创建 `crates/core/src/db/entity/` 模块，定义全部 11 张表实体
- 迁移 `SettingsRepository`（最简单 trait，3 个方法）到 sea-orm
- 创建 sea-orm-migration baseline（全部 `CREATE TABLE IF NOT EXISTS`）
- 验证 feature flag `sea-orm-backend` 切换机制

**退出标准**：SettingsRepository 测试通过，sea-orm + sqlx 共存无冲突。

**关键验证点**：
- sea-orm `DatabaseConnection` 与 sqlx `Pool` 能否共享同一 SQLite 文件
- `FromJsonQueryResult` 对 `settings.value` JSON 列的序列化/反序列化
- sea-orm-migration 与旧 `_sqlx_migrations` 表的交接

### 2.3 Phase 2: 全量迁移

**目标**：迁移全部 7 个 trait，拆分 God Object，适配测试。

**范围**：
- 迁移剩余 6 个 trait（DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository, ConfigRepository, DestinationRepository）
- 拆分 `SqliteRepository`（806 行）→ 7 个独立文件
- 适配 253 个测试到 `create_test_repos()` 共享辅助
- 删除 `sql_dialect.rs` 死代码
- 移除 `DatabaseRepository` supertrait + `RootDirectoryRepository` + `FolderGroupRepository` legacy trait

**退出标准**：全量测试通过，无 raw SQL `query()` 调用残留。

**文件结构**：
```
crates/core/src/db/
  entity/           # sea-orm 实体（11 张表）
    mod.rs
    root_directory.rs
    folder_group.rs
    sync_item.rs
    destination.rs
    schedule.rs
    run_log.rs
    setting.rs
    git_repository.rs
    dock.rs
    dock_repository.rs
    sync_task.rs
  repository/       # 7 个独立 trait + 实现
    mod.rs
    settings.rs     # Phase 1 试点
    dock.rs
    git_repo.rs
    sync_item.rs
    sync_task.rs
    config.rs
    destination.rs
  migration/        # sea-orm-migration
    mod.rs
    m20250902_initial.rs  # baseline
```

### 2.4 Phase 3: 优化清理

**目标**：修复性能问题，清理遗留代码。

**范围**：
- 修复 N+1 查询（6 处：export_config 3 处 + route handler 3 处）→ 批量查询
- 消除 SQL 重复（8x settings upsert）→ `insert_batch` 或 upsert helper
- 批量 UPDATE（`mark_interrupted` 逐行 → 批量 `UPDATE ... WHERE id IN (...)`）
- 移除旧 sqlx::migrate! 迁移文件（7 个 SQL 文件）
- 移除 raw SQL fallback（feature flag 切换为默认 sea-orm）

**退出标准**：性能不退化（基准对比），无死代码残留。

## 3. 迁移兼容性：方案 C + 加强保护

### 3.1 迁移策略

1. **删除旧 `_sqlx_migrations` 表**：sea-orm-migration 接管迁移管理
2. **Baseline 全部 `CREATE TABLE IF NOT EXISTS`**：幂等，支持全新安装和升级
3. **`ALTER TABLE` 前检查列是否存在**：保留现有 `ensure_column_exists` 逻辑
4. **Data migration 保持幂等**：5 个 Rust data migration 函数保留，通过 `IF NOT EXISTS` 保护

### 3.2 加强保护（新增）

**迁移前备份**：
- 对每张表执行 `CREATE TABLE _backup_{table} AS SELECT * FROM {table}`
- 记录备份时间戳

**迁移失败回退**：
- 检测迁移 panic/error → 触发回退
- 逐表执行 `DROP TABLE {table}; CREATE TABLE {table} AS SELECT * FROM _backup_{table}`
- 清理 `_backup_*` 临时表

**边界条件**：
- 全新安装（空数据库）：baseline 直接建表，无需备份
- 版本一致（已迁移）：检测 `sea_orm_migration` 表版本，跳过
- 版本不一致（部分迁移）：先备份，再重新 baseline

## 4. Trait 重设计（策略 B）

### 4.1 移除项

| 移除 | 原因 |
|------|------|
| `RootDirectoryRepository` | legacy trait，功能已被 `ConfigRepository` 覆盖 |
| `FolderGroupRepository` | legacy trait，功能已被 `ConfigRepository` 覆盖 |
| `DatabaseRepository` supertrait | 组合模式增加耦合，7 个独立 trait 更清晰 |

### 4.2 保留 7 个独立 trait

每个 trait 独立文件，对应一个 entity 模块：

| Trait | 文件 | Entity | 关键方法 |
|-------|------|--------|----------|
| SettingsRepository | settings.rs | setting | get/set/delete |
| DockRepository | dock.rs | dock | list/get/create/update/delete |
| GitRepoRepository | git_repo.rs | git_repository | list/get/create/update/delete |
| SyncItemRepository | sync_item.rs | sync_item | list/get/create/update/delete |
| SyncTaskRepository | sync_task.rs | sync_task | list/get/create/update/cleanup |
| ConfigRepository | config.rs | (聚合) | export_config/import_config |
| DestinationRepository | destination.rs | destination | list/get/create/update/delete |

### 4.3 调用方适配

`crates/daemon/src/handlers/` 中所有 `Arc<DatabaseRepository>` 替换为具体 trait 或组合结构体。`AppState` 改为持有 7 个独立 trait 对象。

## 5. Entity 架构

### 5.1 实体定义

11 张表对应 11 个 sea-orm entity。每个 entity 使用 `DeriveEntityModel` derive 宏自动映射。

### 5.2 JSON 列处理

`settings.value` 列存储 JSON 字符串。使用 `FromJsonQueryResult` derive 宏：
- 自动序列化/反序列化
- 查询时返回反序列化后的类型
- 写入时自动序列化为 JSON 字符串

### 5.3 布尔字段

SQLite 无原生 bool 类型。sea-orm `ActiveEnum` 默认用 `TINYINT(1)`，需验证 SQLite 兼容性。备选方案：手动实现 `ValueType` trait 映射到 `INTEGER`。

## 6. N+1 查询修复

### 6.1 export_config（3 处）

当前逐行查询关联数据。改为：
- 主查询 + `IN` 子查询批量获取关联数据
- 内存中按 ID 关联

### 6.2 路由 handler（3 处）

当前列表查询后逐条查询详情。改为：
- 列表查询 + 批量关联查询
- 或使用 sea-orm `find_also_related` 关联查询

## 7. 测试策略

### 7.1 共享测试辅助

```rust
// crates/core/tests/common/mod.rs
pub struct TestRepos {
    pub settings: SettingsRepo,
    pub dock: DockRepo,
    pub git_repo: GitRepoRepo,
    pub sync_item: SyncItemRepo,
    pub sync_task: SyncTaskRepo,
    pub config: ConfigRepo,
    pub destination: DestinationRepo,
}

pub async fn create_test_repos() -> TestRepos { ... }
```

- 共享内存 SQLite 连接（`:memory:`）
- 每个测试独立事务回滚或独立数据库
- 一次编写，253 个测试复用

### 7.2 迁移测试

- 全新安装：baseline 建表 → 验证表结构
- 升级路径：旧 schema → 迁移 → 验证数据完整
- 回退测试：模拟迁移失败 → 验证备份恢复

## 8. 回退方案

### 8.1 Feature Flag

```toml
[features]
sea-orm-backend = []
default = ["sea-orm-backend"]
```

- Phase 1-2：`sea-orm-backend` feature 可选，默认关闭（使用旧 raw SQL）
- Phase 2 完成：默认开启 `sea-orm-backend`
- Phase 3：移除旧 raw SQL 代码，删除 feature flag

### 8.2 渐进式迁移

每个 trait 独立迁移，可单独回退。Phase 1 试点 SettingsRepository 失败 → 不影响其他 trait。

## 9. 关键风险

| 风险 | 等级 | 应对 |
|------|------|------|
| sqlx 0.9 breaking changes | 🔴 | Phase 0 独立验证 |
| sea-orm 2.0 SQLite 成熟度 | 🟡 | Phase 1 试点先行，失败可回退 |
| JSON 列复杂度 | 🟡 | FromJsonQueryResult + 专项集成测试 |
| 253 测试适配工作量 | 🟡 | 共享测试辅助降低边际成本 |
| 生产数据迁移 | 🔴 | 临时表备份 + 失败回退机制 |
| ActiveEnum bool 映射 | 🟡 | 验证 SQLite 兼容性，备选手动 ValueType |

## 10. Open Questions

1. **ActiveEnum bool→INTEGER 映射**：sea-orm 默认用 `TINYINT(1)`，SQLite 无原生 bool。需在 Phase 1 验证，备选手动实现 `ValueType`。
2. **DATABASE_URL 环境变量**：sea-orm 默认读取 `DATABASE_URL`。需确认与现有初始化代码（`SqliteRepository::new`）兼容，或通过 `Database::connect()` 直接传连接字符串。
