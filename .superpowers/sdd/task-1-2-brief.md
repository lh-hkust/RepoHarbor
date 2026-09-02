# Task 1+2 (Combined): TaskCleanupFilter struct + trait methods + SQLite implementation

> Tasks 1 and 2 are combined because Task 1 alone produces non-compiling code
> (trait methods without implementation). The combined task produces a complete,
> compilable, tested implementation.

## Task Description

Add `TaskCleanupFilter` struct, trait method signatures, and SQLite implementation
of `cleanup_tasks_with_filter` and `cleanup_tasks_preview` using dynamic SQL with
`sqlx::query` + `.bind()` parameter binding.

## Files

- Modify: `crates/core/src/models.rs` (add struct after `Settings` ~line 214)
- Modify: `crates/core/src/repository.rs` (add two methods to `SyncTaskRepository` trait, after line 51)
- Modify: `crates/core/src/db/sqlite.rs` (add implementations after `cleanup_old_tasks` ~line 278)
- Test: `crates/core/tests/db_test.rs` (add tests at end of file)

## Interfaces

- Produces: `TaskCleanupFilter` struct, `cleanup_tasks_with_filter` trait method + impl, `cleanup_tasks_preview` trait method + impl

## Step 1: Add TaskCleanupFilter struct to models.rs

Add after the `Settings` struct (after line 214, before `#[cfg(test)]`):

```rust
#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct TaskCleanupFilter {
    pub dock_id: Option<String>,
    pub start_date: Option<String>,
    pub end_date: Option<String>,
    pub status: Option<Vec<String>>,
    pub source: Option<String>,
}
```

## Step 2: Add trait methods to SyncTaskRepository

In `crates/core/src/repository.rs`, add after line 51 (`cleanup_old_tasks` line):

```rust
async fn cleanup_tasks_with_filter(&self, filter: &TaskCleanupFilter) -> Result<u64, DbError>;
async fn cleanup_tasks_preview(&self, filter: &TaskCleanupFilter) -> Result<i64, DbError>;
```

Also add `use repoharbor_core::models::TaskCleanupFilter;` — but since the trait is in `repository.rs` which already imports from `models`, check existing imports. The file likely has `use crate::models::*;` or similar. Verify and add `TaskCleanupFilter` to the import if needed.

## Step 3: Implement cleanup_tasks_with_filter

Add after `cleanup_old_tasks` (after line 278) in the `impl SyncTaskRepository for SqliteRepository` block:

```rust
async fn cleanup_tasks_with_filter(&self, filter: &repoharbor_core::models::TaskCleanupFilter) -> Result<u64, DbError> {
    let mut sql = String::from("DELETE FROM sync_tasks WHERE 1=1");
    let mut has_status = false;
    if filter.dock_id.is_some() { sql.push_str(" AND dock_id = ?"); }
    if filter.start_date.is_some() { sql.push_str(" AND started_at >= ?"); }
    if filter.end_date.is_some() { sql.push_str(" AND started_at <= ?"); }
    if let Some(ref statuses) = filter.status {
        if !statuses.is_empty() {
            let placeholders = vec!["?"; statuses.len()].join(", ");
            sql.push_str(&format!(" AND status IN ({})", placeholders));
            has_status = true;
        }
    }
    if filter.source.is_some() { sql.push_str(" AND source = ?"); }

    let mut query = sqlx::query(&sql);
    if let Some(ref v) = filter.dock_id { query = query.bind(v); }
    if let Some(ref v) = filter.start_date { query = query.bind(v); }
    if let Some(ref v) = filter.end_date { query = query.bind(v); }
    if has_status {
        if let Some(ref statuses) = filter.status {
            for s in statuses { query = query.bind(s); }
        }
    }
    if let Some(ref v) = filter.source { query = query.bind(v); }

    let result = query.execute(&self.pool).await?;
    Ok(result.rows_affected())
}
```

## Step 4: Implement cleanup_tasks_preview

Add right after `cleanup_tasks_with_filter`:

```rust
async fn cleanup_tasks_preview(&self, filter: &repoharbor_core::models::TaskCleanupFilter) -> Result<i64, DbError> {
    let mut sql = String::from("SELECT COUNT(*) as cnt FROM sync_tasks WHERE 1=1");
    let mut has_status = false;
    if filter.dock_id.is_some() { sql.push_str(" AND dock_id = ?"); }
    if filter.start_date.is_some() { sql.push_str(" AND started_at >= ?"); }
    if filter.end_date.is_some() { sql.push_str(" AND started_at <= ?"); }
    if let Some(ref statuses) = filter.status {
        if !statuses.is_empty() {
            let placeholders = vec!["?"; statuses.len()].join(", ");
            sql.push_str(&format!(" AND status IN ({})", placeholders));
            has_status = true;
        }
    }
    if filter.source.is_some() { sql.push_str(" AND source = ?"); }

    let mut query = sqlx::query(&sql);
    if let Some(ref v) = filter.dock_id { query = query.bind(v); }
    if let Some(ref v) = filter.start_date { query = query.bind(v); }
    if let Some(ref v) = filter.end_date { query = query.bind(v); }
    if has_status {
        if let Some(ref statuses) = filter.status {
            for s in statuses { query = query.bind(s); }
        }
    }
    if let Some(ref v) = filter.source { query = query.bind(v); }

    let row = query.fetch_one(&self.pool).await?;
    let count: i64 = row.get("cnt");
    Ok(count)
}
```

## Step 5: Write unit tests for cleanup_tasks_with_filter

Add to `crates/core/tests/db_test.rs` at the end of the file:

```rust
#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_dock() {
    let db = setup_test_db().await;
    let (dock1, _repo1, item1) = setup_item(&db).await;
    let (dock2, _repo2, item2) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item1.id, &dock1.id, "success")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item2.id, &dock2.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { dock_id: Some(dock1.id.clone()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item2.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_status() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let _t3 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "interrupted")).await.unwrap();
    let filter = TaskCleanupFilter { status: Some(vec!["failed".to_string(), "interrupted".to_string()]), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 2);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 1);
    assert_eq!(remaining[0].status, "success");
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_by_source() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let mut t1 = make_new_task(&item.id, &dock.id, "success");
    t1.source = "scheduler".to_string();
    let _t1 = SyncTaskRepository::create(&db, t1).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { source: Some("scheduler".to_string()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 1);
}

#[tokio::test]
async fn test_cleanup_tasks_with_filter_no_match() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { dock_id: Some("nonexistent".to_string()), ..Default::default() };
    let deleted = SyncTaskRepository::cleanup_tasks_with_filter(&db, &filter).await.unwrap();
    assert_eq!(deleted, 0);
}
```

## Step 6: Write unit tests for cleanup_tasks_preview

Add to `crates/core/tests/db_test.rs`:

```rust
#[tokio::test]
async fn test_cleanup_tasks_preview_returns_count_without_deleting() {
    let db = setup_test_db().await;
    let (dock, _repo, item) = setup_item(&db).await;
    let _t1 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "failed")).await.unwrap();
    let _t2 = SyncTaskRepository::create(&db, make_new_task(&item.id, &dock.id, "success")).await.unwrap();
    let filter = TaskCleanupFilter { status: Some(vec!["failed".to_string()]), ..Default::default() };
    let count = SyncTaskRepository::cleanup_tasks_preview(&db, &filter).await.unwrap();
    assert_eq!(count, 1);
    let remaining = SyncTaskRepository::list_by_item(&db, &item.id, 10).await.unwrap();
    assert_eq!(remaining.len(), 2);
}
```

## Step 7: Run tests to verify they pass

Run: `cargo test -p repoharbor-core --test db_test`
Expected: All tests PASS

## Step 8: Commit

```bash
git add crates/core/src/models.rs crates/core/src/repository.rs crates/core/src/db/sqlite.rs crates/core/tests/db_test.rs
git commit -m "feat: add TaskCleanupFilter struct, trait methods, and SQLite implementation"
```

## Global Constraints

- Language: zh-CN (UI text in Chinese, code comments in English)
- No new crate dependencies
- No changes to `sync_tasks` table schema
- Existing `cleanup_old_tasks` must remain unchanged (fallback strategy)
- All SQL user input must use `.bind()` parameter binding (no string interpolation of values)
- `status` parameter is always array format `string[]`
