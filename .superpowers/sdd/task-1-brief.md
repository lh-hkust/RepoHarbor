# Task 1: sqlx 0.8→0.9 升级验证

## Files
- Modify: `Cargo.toml` (workspace dependencies)
- Modify: `crates/core/src/db/sqlite.rs` (API breaking changes 修复)
- Modify: `crates/core/src/migrate.rs` (API breaking changes 修复)
- Modify: 任何因 sqlx 0.9 API 变化而需要修复的文件

## Interfaces
- Consumes: 无（首个任务）
- Produces: sqlx 0.9 编译通过的基础代码库，后续任务在此基础上添加 sea-orm

## Steps

### Step 1: 升级 sqlx 版本

修改 `Cargo.toml` line 9:
```toml
sqlx = { version = "0.9", features = ["runtime-tokio", "sqlite", "macros", "migrate"] }
```

### Step 2: 编译检查

Run: `cargo build --workspace`
Expected: 可能出现 breaking changes 错误，记录错误信息

### Step 3: 修复 breaking changes

检查 sqlx 0.8→0.9 的 API 变化：
- `sqlx::query()` 返回类型可能变化
- `Pool` / `PoolOptions` 初始化签名可能变化
- `FromRow` derive 行为可能变化
- `migrate!` 宏可能变化

逐文件修复 `crates/core/src/db/sqlite.rs` 和 `crates/core/src/migrate.rs` 中的编译错误。同时检查 `crates/server/` 和 `crates/desktop/` 下是否有直接使用 sqlx 的代码。

### Step 4: 全量测试

Run: `cargo test --workspace`
Expected: 全部测试通过（253+ tests）

### Step 5: 提交

```bash
git add -A
git commit -m "chore: upgrade sqlx 0.8 to 0.9"
```

## Global Constraints
- 产物语言: zh-CN
- 直接迁移，不保留 feature flag fallback
- 每个 task 完成后提交，commit message 使用 conventional commits 格式
- 不得引入 `format!()` 拼接 SQL
