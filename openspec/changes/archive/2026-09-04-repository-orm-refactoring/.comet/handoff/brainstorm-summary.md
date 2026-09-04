# Brainstorm Summary: repository-orm-refactoring

## Status: CONFIRMED

## Date: 2026-09-02

## Context

从 `task-log-management` change 的技术债触发：动态拼接 SQL 参数（`build_cleanup_filter_where`）暴露了 raw SQL 层的脆弱性。决定引入 ORM 框架屏蔽 SQL 细节。

## Key Decisions

### 1. ORM 框架: sea-orm 2.0

- 异步 ORM，与现有 tokio 运行时兼容
- 基于 sqlx，支持 SQLite
- `FromJsonQueryResult` 自动处理 JSON 列
- `Condition::all/any` 替代手动 SQL 拼接
- **注意**: sea-orm 2.0 要求 sqlx 0.9（当前锁定 0.8），需 Phase 0 升级

### 2. Trait 设计: 策略 B（重新设计）

- 移除: RootDirectoryRepository, FolderGroupRepository (legacy), DatabaseRepository supertrait
- 保留 7 个独立 trait: DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository, SettingsRepository, ConfigRepository, DestinationRepository
- 每个 trait → 独立文件 + 对应 entity 模块

### 3. 迁移兼容性: 方案 C + 加强保护

- 删除旧 `_sqlx_migrations` 表，sea-orm-migration 接管
- Baseline 全部 `CREATE TABLE IF NOT EXISTS`（幂等）
- `ALTER TABLE` 前保留 `ensure_column_exists` 检查
- **新增**: 迁移前自动备份关键表到 `_backup_*` 临时表
- **新增**: 迁移失败自动回退（恢复临时表数据）

### 4. 测试策略: 共享测试辅助

- `create_test_repos()` 返回 7 个 repo 的结构体
- 共享内存 SQLite 连接
- 一次编写，所有测试复用

### 5. 四阶段渐进式迁移

| Phase | 目标 | 退出标准 |
|-------|------|----------|
| 0 | sqlx 0.8→0.9 升级 | 全量测试通过 |
| 1 | 引入 sea-orm 2.0 + 试点 SettingsRepository | 试点 trait 测试通过 |
| 2 | 全量迁移 6 trait + God Object 拆分 + 253 测试适配 | 全量测试通过 |
| 3 | N+1 修复 + SQL 去重 + 批量 UPDATE + 移除 fallback | 性能不退化 |

### 6. 回退方案

- Phase 1-2 期间保留旧 raw SQL 实现作为 fallback
- 通过 feature flag `sea-orm-backend` 切换
- Phase 3 确认稳定后移除

## Cross-Review Findings (Subagent)

### 已纳入设计

- 🔴 sqlx 0.9 breaking → Phase 0 独立验证
- 🔴 方案 C 生产数据风险 → 加强保护（临时表备份 + 回退）
- 🔴 回退方案缺失 → feature flag fallback
- 🟡 sea-orm 2.0 成熟度 → Phase 1 试点先行
- 🟡 JSON 列复杂度 → FromJsonQueryResult + 专项集成测试
- 🟡 253 测试适配 → 共享测试辅助

## Open Questions

1. ActiveEnum bool→INTEGER 映射：sea-orm 默认用 TINYINT(1)，SQLite 无原生 bool，需验证
2. DATABASE_URL 环境变量：sea-orm 默认读取，需确认与现有初始化代码兼容
