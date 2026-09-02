# Task 2: 添加 sea-orm 依赖 + 模块结构骨架

## Files
- Modify: `Cargo.toml` (workspace dependencies)
- Modify: `crates/core/Cargo.toml` (crate dependencies)
- Modify: `crates/core/src/db/mod.rs` (模块声明)
- Create: `crates/core/src/db/entity/mod.rs`
- Create: `crates/core/src/db/repository/mod.rs`
- Create: `crates/core/src/db/migration/mod.rs`

## Interfaces
- Consumes: Task 1 的 sqlx 0.9 基础
- Produces: `entity`、`repository`、`migration` 三个空模块，编译通过

## Steps

### Step 1: 添加 sea-orm workspace 依赖

在 `Cargo.toml` 的 `[workspace.dependencies]` 末尾添加:
```toml
sea-orm = { version = "2.0", features = ["runtime-tokio", "sqlx-sqlite", "macros"] }
sea-orm-migration = { version = "2.0" }
```

### Step 2: 添加 crate 依赖

在 `crates/core/Cargo.toml` 的 `[dependencies]` 末尾添加:
```toml
sea-orm = { workspace = true }
sea-orm-migration = { workspace = true }
```

### Step 3: 创建模块结构

创建 `crates/core/src/db/entity/mod.rs` (空模块，注释说明用途)
创建 `crates/core/src/db/repository/mod.rs` (空模块)
创建 `crates/core/src/db/migration/mod.rs` (空模块)

修改 `crates/core/src/db/mod.rs`:
```rust
pub mod entity;
pub mod migration;
pub mod repository;
pub mod sqlite;
pub use sqlite::SqliteRepository;
```

### Step 4: 编译验证

Run: `cargo build -p repoharbor-core`
Expected: PASS

### Step 5: 提交

```bash
git add -A
git commit -m "feat: add sea-orm dependencies and module structure"
```

## Global Constraints
- 产物语言: zh-CN
- 直接迁移，不保留 feature flag fallback
- 每个 task 完成后提交，commit message 使用 conventional commits 格式
- 不得引入 `format!()` 拼接 SQL
