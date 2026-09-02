# Task 5 Review Package: 实现 SettingsRepository（sea-orm 试点）

## Change: repository-orm-refactoring
## Task: 5 (实现 SettingsRepository sea-orm 试点)
## Base: 69550a0
## Head: 71930ab
## Review Mode: thorough

## Code Diff (code files only)

```diff
diff --git a/crates/core/src/db/repository/mod.rs b/crates/core/src/db/repository/mod.rs
--- a/crates/core/src/db/repository/mod.rs
+++ b/crates/core/src/db/repository/mod.rs
@@ -1,2 +1,5 @@
 //! Sea-ORM 仓库层模块
 //! 后续任务将在此实现基于 sea-orm 的数据访问逻辑
+
+pub mod settings;
+pub use settings::SettingsRepo;
diff --git a/crates/core/src/db/repository/settings.rs b/crates/core/src/db/repository/settings.rs
new file
+use async_trait::async_trait;
+use sea_orm::*;
+use std::collections::HashMap;
+use crate::db::entity::setting;
+use crate::error::DbError;
+use crate::repository::SettingsRepository;
+pub struct SettingsRepo { db: DatabaseConnection }
+impl SettingsRepo { pub fn new(db: DatabaseConnection) -> Self { Self { db } } }
+#[async_trait]
+impl SettingsRepository for SettingsRepo {
+    async fn get(&self, key: &str) -> Result<Option<String>, DbError> { ... }
+    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> { ... }
+    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> { ... }
+}
diff --git a/crates/core/src/error.rs b/crates/core/src/error.rs
+    #[error("orm error: {0}")] SeaOrm(#[from] sea_orm::DbErr),
```

## Review Focus Areas

1. **Correct trait implementation:** Does `SettingsRepo` implement the EXISTING `SettingsRepository` trait from `repository.rs`?
2. **Error type:** Does it use `DbError` (not `DbErr`)?
3. **`set` method:** Does it update `updated_at` on conflict?
4. **`DbError::SeaOrm` variant:** Is it correctly added?
5. **No unrelated changes:** Are there any changes outside the task scope?

## Known Issues

- The commit includes unrelated README.md and README.zh-CN.md changes. These should not have been included in this commit.

## Spec Requirements

- "系统 SHALL 使用 sea-orm 的查询构建器执行所有数据库操作，不再使用 `sqlx::query()` 手写 SQL 字符串"
- This is the pilot implementation — all other repositories will follow this pattern

## Risk Signals

- Does the `set` method correctly handle the upsert (find → update/insert)?
- Is `updated_at` updated on conflict?
- Does `DbError::SeaOrm` variant break any existing error handling?