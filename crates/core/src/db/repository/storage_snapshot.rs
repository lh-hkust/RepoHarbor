use async_trait::async_trait;
use sea_orm::*;

use crate::db::entity::storage_snapshot;
use crate::error::DbError;
use crate::models::StorageSnapshot;
use crate::repository::StorageSnapshotRepository;

#[derive(FromQueryResult)]
struct SnapshotRow {
    id: i32,
    dock_id: Option<String>,
    snapshot_date: String,
    dock_path_size: i64,
    sync_items_size: i64,
    source_size: i64,
    release_size: i64,
    files_count: i64,
    sync_items_count: i32,
    created_at: String,
}

fn row_to_snapshot(r: SnapshotRow) -> StorageSnapshot {
    StorageSnapshot {
        id: r.id,
        dock_id: r.dock_id,
        snapshot_date: r.snapshot_date,
        dock_path_size: r.dock_path_size,
        sync_items_size: r.sync_items_size,
        source_size: r.source_size,
        release_size: r.release_size,
        files_count: r.files_count,
        sync_items_count: r.sync_items_count,
        created_at: r.created_at,
    }
}

pub struct StorageSnapshotRepo {
    db: DatabaseConnection,
}

impl StorageSnapshotRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl StorageSnapshotRepository for StorageSnapshotRepo {
    async fn upsert(&self, snapshot: StorageSnapshot) -> Result<(), DbError> {
        let txn = self.db.begin().await?;

        let (delete_stmt, dock_id_val): (Statement, Value) = match &snapshot.dock_id {
            Some(d) => (
                Statement::from_sql_and_values(
                    DatabaseBackend::Sqlite,
                    "DELETE FROM storage_snapshots WHERE dock_id = ? AND snapshot_date = ?",
                    [
                        Value::String(Some(d.clone())),
                        Value::String(Some(snapshot.snapshot_date.clone())),
                    ],
                ),
                Value::String(Some(d.clone())),
            ),
            None => (
                Statement::from_sql_and_values(
                    DatabaseBackend::Sqlite,
                    "DELETE FROM storage_snapshots WHERE dock_id IS NULL AND snapshot_date = ?",
                    [Value::String(Some(snapshot.snapshot_date.clone()))],
                ),
                Value::String(None),
            ),
        };

        txn.execute_raw(delete_stmt).await?;

        let insert_stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"INSERT INTO storage_snapshots
            (dock_id, snapshot_date, dock_path_size, sync_items_size, source_size, release_size, files_count, sync_items_count, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"#,
            [
                dock_id_val,
                Value::String(Some(snapshot.snapshot_date.clone())),
                Value::BigInt(Some(snapshot.dock_path_size)),
                Value::BigInt(Some(snapshot.sync_items_size)),
                Value::BigInt(Some(snapshot.source_size)),
                Value::BigInt(Some(snapshot.release_size)),
                Value::BigInt(Some(snapshot.files_count)),
                Value::Int(Some(snapshot.sync_items_count)),
                Value::String(Some(snapshot.created_at.clone())),
            ],
        );
        txn.execute_raw(insert_stmt).await?;
        txn.commit().await?;
        Ok(())
    }

    async fn query_trend(
        &self,
        days: u32,
        dock_id: Option<&str>,
    ) -> Result<Vec<StorageSnapshot>, DbError> {
        let (sql, params): (&str, Vec<Value>) = match dock_id {
            Some(did) => (
                r#"SELECT * FROM storage_snapshots
                WHERE dock_id = ? AND snapshot_date >= date('now', ?)
                ORDER BY snapshot_date ASC"#,
                vec![
                    Value::String(Some(did.to_string())),
                    Value::String(Some(format!("-{} days", days))),
                ],
            ),
            None => (
                r#"SELECT * FROM storage_snapshots
                WHERE dock_id IS NULL AND snapshot_date >= date('now', ?)
                ORDER BY snapshot_date ASC"#,
                vec![Value::String(Some(format!("-{} days", days)))],
            ),
        };

        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, params);
        let rows = SnapshotRow::find_by_statement(stmt).all(&self.db).await?;
        Ok(rows.into_iter().map(row_to_snapshot).collect())
    }

    async fn latest_snapshot(
        &self,
        dock_id: Option<&str>,
    ) -> Result<Option<StorageSnapshot>, DbError> {
        // `IS ?` matches both a bound dock id (equality) and a bound NULL
        // (the global `dock_id IS NULL` rows). Ordering by `snapshot_date`
        // keeps the query bounded regardless of history length.
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT * FROM storage_snapshots WHERE dock_id IS ? ORDER BY snapshot_date DESC LIMIT 1",
            vec![dock_id
                .map(|d| Value::String(Some(d.to_string())))
                .unwrap_or(Value::String(None))],
        );
        let row = SnapshotRow::find_by_statement(stmt).one(&self.db).await?;
        Ok(row.map(row_to_snapshot))
    }

    async fn delete_before_date(&self, date: &str) -> Result<u64, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "DELETE FROM storage_snapshots WHERE snapshot_date < ?",
            [Value::String(Some(date.to_string()))],
        );
        let result = self.db.execute_raw(stmt).await?;
        Ok(result.rows_affected())
    }

    async fn has_any_snapshot(&self) -> Result<bool, DbError> {
        let count = storage_snapshot::Entity::find().count(&self.db).await?;
        Ok(count > 0)
    }

    async fn has_snapshot_for_date(&self, date: &str) -> Result<bool, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT COUNT(*) as cnt FROM storage_snapshots WHERE dock_id IS NULL AND snapshot_date = ?",
            [Value::String(Some(date.to_string()))],
        );
        #[derive(FromQueryResult)]
        struct CountRow {
            cnt: i64,
        }
        let row = CountRow::find_by_statement(stmt)
            .one(&self.db)
            .await?
            .unwrap_or(CountRow { cnt: 0 });
        Ok(row.cnt > 0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::migration::Migrator;
    use sea_orm_migration::MigratorTrait;

    async fn setup_test_db() -> DatabaseConnection {
        let db = Database::connect("sqlite::memory:").await.unwrap();
        Migrator::up(&db, None).await.unwrap();
        db
    }

    fn make_snapshot(date: &str, dock_id: Option<&str>) -> StorageSnapshot {
        StorageSnapshot {
            id: 0,
            dock_id: dock_id.map(|s| s.to_string()),
            snapshot_date: date.to_string(),
            dock_path_size: 1000,
            sync_items_size: 800,
            source_size: 500,
            release_size: 300,
            files_count: 100,
            sync_items_count: 10,
            created_at: format!("{} 00:00:00", date),
        }
    }

    fn days_ago(n: i64) -> String {
        let date = chrono::Utc::now().date_naive() - chrono::Duration::days(n);
        date.format("%Y-%m-%d").to_string()
    }

    #[tokio::test]
    async fn test_upsert_insert() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let date = days_ago(1);
        let snap = make_snapshot(&date, None);
        repo.upsert(snap).await.unwrap();

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 1);
        assert_eq!(trend[0].dock_path_size, 1000);
        assert_eq!(trend[0].sync_items_size, 800);
    }

    #[tokio::test]
    async fn test_upsert_update() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let date = days_ago(1);
        let mut snap = make_snapshot(&date, None);
        repo.upsert(snap.clone()).await.unwrap();

        snap.dock_path_size = 2000;
        snap.sync_items_size = 1500;
        repo.upsert(snap).await.unwrap();

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 1);
        assert_eq!(trend[0].dock_path_size, 2000);
        assert_eq!(trend[0].sync_items_size, 1500);
    }

    #[tokio::test]
    async fn test_upsert_different_docks() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let date = days_ago(1);
        repo.upsert(make_snapshot(&date, Some("dock-1")))
            .await
            .unwrap();
        repo.upsert(make_snapshot(&date, Some("dock-2")))
            .await
            .unwrap();
        repo.upsert(make_snapshot(&date, None)).await.unwrap();

        let trend = repo.query_trend(365, Some("dock-1")).await.unwrap();
        assert_eq!(trend.len(), 1);

        let trend = repo.query_trend(365, Some("dock-2")).await.unwrap();
        assert_eq!(trend.len(), 1);

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 1);
    }

    #[tokio::test]
    async fn test_query_trend_global() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let d1 = days_ago(3);
        let d2 = days_ago(2);
        let d3 = days_ago(1);
        repo.upsert(make_snapshot(&d1, None)).await.unwrap();
        repo.upsert(make_snapshot(&d2, None)).await.unwrap();
        repo.upsert(make_snapshot(&d3, None)).await.unwrap();

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 3);
        assert_eq!(trend[0].snapshot_date, d1);
        assert_eq!(trend[2].snapshot_date, d3);
    }

    #[tokio::test]
    async fn test_query_trend_single_dock() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let d1 = days_ago(2);
        let d2 = days_ago(1);
        repo.upsert(make_snapshot(&d1, Some("dock-1")))
            .await
            .unwrap();
        repo.upsert(make_snapshot(&d2, Some("dock-1")))
            .await
            .unwrap();
        repo.upsert(make_snapshot(&d1, Some("dock-2")))
            .await
            .unwrap();

        let trend = repo.query_trend(365, Some("dock-1")).await.unwrap();
        assert_eq!(trend.len(), 2);
        assert!(trend
            .iter()
            .all(|s| s.dock_id == Some("dock-1".to_string())));
    }

    #[tokio::test]
    async fn test_query_trend_empty() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 0);
    }

    #[tokio::test]
    async fn test_delete_before_date() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let d1 = days_ago(3);
        let d2 = days_ago(2);
        let d3 = days_ago(1);
        repo.upsert(make_snapshot(&d1, None)).await.unwrap();
        repo.upsert(make_snapshot(&d2, None)).await.unwrap();
        repo.upsert(make_snapshot(&d3, None)).await.unwrap();

        let deleted = repo.delete_before_date(&d2).await.unwrap();
        assert_eq!(deleted, 1);

        let trend = repo.query_trend(365, None).await.unwrap();
        assert_eq!(trend.len(), 2);
    }

    #[tokio::test]
    async fn test_has_any_snapshot_empty() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let has = repo.has_any_snapshot().await.unwrap();
        assert!(!has);
    }

    #[tokio::test]
    async fn test_has_any_snapshot_with_data() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let date = days_ago(1);
        repo.upsert(make_snapshot(&date, None)).await.unwrap();

        let has = repo.has_any_snapshot().await.unwrap();
        assert!(has);
    }

    #[tokio::test]
    async fn test_latest_snapshot_returns_newest_row_for_dock() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let old = days_ago(3);
        let newest = days_ago(1);
        repo.upsert(make_snapshot(&old, Some("d1"))).await.unwrap();
        repo.upsert(make_snapshot(&newest, Some("d1")))
            .await
            .unwrap();

        let latest = repo.latest_snapshot(Some("d1")).await.unwrap().unwrap();
        assert_eq!(latest.snapshot_date, newest);
        assert_eq!(latest.dock_id.as_deref(), Some("d1"));
    }

    #[tokio::test]
    async fn test_latest_snapshot_global_ignores_dock_rows() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let date = days_ago(1);
        repo.upsert(make_snapshot(&date, Some("d1"))).await.unwrap();
        repo.upsert(make_snapshot(&date, Some("d2"))).await.unwrap();

        assert!(repo.latest_snapshot(None).await.unwrap().is_none());

        repo.upsert(make_snapshot(&date, None)).await.unwrap();
        let latest = repo.latest_snapshot(None).await.unwrap().unwrap();
        assert_eq!(latest.dock_id, None);
    }

    #[tokio::test]
    async fn test_latest_snapshot_empty_returns_none() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        assert!(repo.latest_snapshot(Some("d1")).await.unwrap().is_none());
        assert!(repo.latest_snapshot(None).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn test_latest_snapshot_not_limited_by_date_window() {
        let db = setup_test_db().await;
        let repo = StorageSnapshotRepo::new(db);

        let very_old = days_ago(4000);
        repo.upsert(make_snapshot(&very_old, Some("d1")))
            .await
            .unwrap();

        let latest = repo.latest_snapshot(Some("d1")).await.unwrap().unwrap();
        assert_eq!(latest.snapshot_date, very_old);
    }
}
