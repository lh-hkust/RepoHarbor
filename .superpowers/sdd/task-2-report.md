# Task 2 报告: 添加 sea-orm 依赖 + 模块结构骨架

## 状态: DONE

## 变更内容

### 修改文件
1. `Cargo.toml` — 在 `[workspace.dependencies]` 添加 sea-orm 2.0 和 sea-orm-migration 2.0
2. `crates/core/Cargo.toml` — 在 `[dependencies]` 添加 sea-orm 和 sea-orm-migration (workspace 引用)
3. `crates/core/src/db/mod.rs` — 声明 entity、migration、repository 三个新模块

### 新建文件
4. `crates/core/src/db/entity/mod.rs` — 空模块，注释说明用途（实体定义）
5. `crates/core/src/db/repository/mod.rs` — 空模块，注释说明用途（数据访问层）
6. `crates/core/src/db/migration/mod.rs` — 空模块，注释说明用途（数据库迁移）

## TDD 验证

- **RED**: 若在 `db/mod.rs` 中声明 `pub mod entity/migration/repository` 但不创建对应文件，`cargo build` 会报 `unresolved module` 错误
- **GREEN**: 创建三个空模块文件后，`cargo build -p repoharbor-core` 成功通过，仅有 3 个 pre-existing 的 dead_code 警告（与本次变更无关）

## 提交
- `ebfa64e` feat: add sea-orm dependencies and module structure

## 风险信号自报

| 风险信号 | 是否命中 | 说明 |
|---------|---------|------|
| 跨模块协调变更 | 否 | 仅修改 core crate |
| 安全敏感 (SQL/外部输入) | 否 | 未涉及 SQL 或外部输入 |
| 数据/Schema 迁移 | 否 | 仅创建空模块骨架，无实际迁移 |
| 公共 API 契约变更 | 否 | 新增模块为空，未暴露任何公共 API |
| 单 task diff > 200 行 | 否 | 实际变更约 20 行（不含 Cargo.lock） |

## 关注事项
- 无。sea-orm 2.0.2 和 sea-orm-migration 2.0.2 编译通过，依赖树正常解析。
