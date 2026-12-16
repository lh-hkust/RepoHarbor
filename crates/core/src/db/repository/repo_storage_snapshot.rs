use async_trait::async_trait;
use sea_orm::*;

use crate::error::DbError;
use crate::models::RepoStorageSnapshot;
use crate::repository::RepoStorageSnapshotRepository;

#[derive(FromQueryResult)]
struct SnapshotRow {
    id: i32,
    snapshot_date: String,
    repo_id: String,
    dock_id: String,
    storage_size: i64,
    source_size: i64,
    release_size: i64,
    created_at: String,
}

fn row_to_snapshot(r: SnapshotRow) -> RepoStorageSnapshot {
    RepoStorageSnapshot {
        id: r.id,
        snapshot_date: r.snapshot_date,
        repo_id: r.repo_id,
        dock_id: r.dock_id,
        storage_size: r.storage_size,
        source_size: r.source_size,
        release_size: r.release_size,
        created_at: r.created_at,
    }
}

pub struct RepoStorageSnapshotRepo {
    db: DatabaseConnection,
}

impl RepoStorageSnapshotRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl RepoStorageSnapshotRepository for RepoStorageSnapshotRepo {
    async fn replace_date(
        &self,
        date: &str,
        rows: Vec<RepoStorageSnapshot>,
    ) -> Result<(), DbError> {
        let txn = self.db.begin().await?;

        // Clearing the day first makes its rows equal the combinations
        // sampled at collection time: a combination whose sync items were
        // all removed or moved disappears instead of lingering.
        let delete_stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "DELETE FROM repo_storage_snapshots WHERE snapshot_date = ?",
            [Value::String(Some(date.to_string()))],
        );
        txn.execute_raw(delete_stmt).await?;

        for row in &rows {
            let insert_stmt = Statement::from_sql_and_values(
                DatabaseBackend::Sqlite,
                r#"INSERT INTO repo_storage_snapshots
                (snapshot_date, repo_id, dock_id, storage_size, source_size, release_size, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)"#,
                [
                    Value::String(Some(row.snapshot_date.clone())),
                    Value::String(Some(row.repo_id.clone())),
                    Value::String(Some(row.dock_id.clone())),
                    Value::BigInt(Some(row.storage_size)),
                    Value::BigInt(Some(row.source_size)),
                    Value::BigInt(Some(row.release_size)),
                    Value::String(Some(row.created_at.clone())),
                ],
            );
            txn.execute_raw(insert_stmt).await?;
        }

        txn.commit().await?;
        Ok(())
    }

    async fn query_range(
        &self,
        from_date: &str,
        to_date: &str,
    ) -> Result<Vec<RepoStorageSnapshot>, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"SELECT * FROM repo_storage_snapshots
            WHERE snapshot_date >= ? AND snapshot_date <= ?
            ORDER BY snapshot_date ASC, repo_id ASC, dock_id ASC"#,
            [
                Value::String(Some(from_date.to_string())),
                Value::String(Some(to_date.to_string())),
            ],
        );
        let rows = SnapshotRow::find_by_statement(stmt).all(&self.db).await?;
        Ok(rows.into_iter().map(row_to_snapshot).collect())
    }

    async fn latest_date(&self) -> Result<Option<String>, DbError> {
        #[derive(FromQueryResult)]
        struct DateRow {
            snapshot_date: String,
        }
        // The unique index starts with `snapshot_date`, so this is a single
        // index lookup regardless of how many rows the table holds.
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "SELECT snapshot_date FROM repo_storage_snapshots ORDER BY snapshot_date DESC LIMIT 1",
            [],
        );
        let row = DateRow::find_by_statement(stmt).one(&self.db).await?;
        Ok(row.map(|r| r.snapshot_date))
    }

    async fn delete_before_date(&self, date: &str) -> Result<u64, DbError> {
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            "DELETE FROM repo_storage_snapshots WHERE snapshot_date < ?",
            [Value::String(Some(date.to_string()))],
        );
        let result = self.db.execute_raw(stmt).await?;
        Ok(result.rows_affected())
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

    /// Builds a row for one repository-and-dock combination on `date`.
    /// `id` is left at 0 because the database assigns it on insert.
    fn make_row(
        date: &str,
        repo_id: &str,
        dock_id: &str,
        storage_size: i64,
    ) -> RepoStorageSnapshot {
        RepoStorageSnapshot {
            id: 0,
            snapshot_date: date.to_string(),
            repo_id: repo_id.to_string(),
            dock_id: dock_id.to_string(),
            storage_size,
            source_size: storage_size / 2,
            release_size: storage_size - storage_size / 2,
            created_at: format!("{date} 00:00:00"),
        }
    }

    /// Projects rows onto the fields that identify and size a combination,
    /// so assertions do not depend on the database-assigned `id`.
    fn combos(rows: &[RepoStorageSnapshot]) -> Vec<(String, String, String, i64)> {
        rows.iter()
            .map(|r| {
                (
                    r.snapshot_date.clone(),
                    r.repo_id.clone(),
                    r.dock_id.clone(),
                    r.storage_size,
                )
            })
            .collect()
    }

    async fn count_rows(db: &DatabaseConnection) -> i64 {
        let row = db
            .query_one_raw(Statement::from_string(
                DatabaseBackend::Sqlite,
                "SELECT COUNT(*) AS cnt FROM repo_storage_snapshots".to_string(),
            ))
            .await
            .unwrap()
            .unwrap();
        row.try_get::<i64>("", "cnt").unwrap()
    }

    #[tokio::test]
    async fn test_replace_date_keeps_only_last_rows_for_same_date() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let date = "2026-01-05";
        repo.replace_date(
            date,
            vec![
                make_row(date, "repo-1", "dock-1", 100),
                make_row(date, "repo-2", "dock-1", 200),
            ],
        )
        .await
        .unwrap();

        let last = make_row(date, "repo-1", "dock-1", 150);
        repo.replace_date(date, vec![last.clone()]).await.unwrap();

        let rows = repo.query_range(date, date).await.unwrap();
        assert_eq!(rows.len(), 1, "only the last call's rows survive");
        assert_eq!(combos(&rows), combos(std::slice::from_ref(&last)));
        assert_eq!(
            (
                rows[0].source_size,
                rows[0].release_size,
                rows[0].created_at.clone()
            ),
            (last.source_size, last.release_size, last.created_at.clone()),
            "every column of the row round-trips"
        );
        assert!(rows[0].id > 0, "the database assigns the primary key");
    }

    #[tokio::test]
    async fn test_replace_date_leaves_other_dates_untouched() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let (d1, d2) = ("2026-01-05", "2026-01-06");
        repo.replace_date(d1, vec![make_row(d1, "repo-1", "dock-1", 100)])
            .await
            .unwrap();
        let d2_row = make_row(d2, "repo-1", "dock-1", 120);
        repo.replace_date(d2, vec![d2_row.clone()]).await.unwrap();
        let d1_row = make_row(d1, "repo-1", "dock-1", 110);
        repo.replace_date(d1, vec![d1_row.clone()]).await.unwrap();

        let rows = repo.query_range(d1, d2).await.unwrap();
        assert_eq!(combos(&rows), combos(&[d1_row, d2_row]));
    }

    #[tokio::test]
    async fn test_replace_date_drops_rows_of_vanished_combinations() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let date = "2026-01-05";
        repo.replace_date(
            date,
            vec![
                make_row(date, "repo-1", "dock-1", 100),
                make_row(date, "repo-2", "dock-1", 200),
            ],
        )
        .await
        .unwrap();

        let kept = make_row(date, "repo-1", "dock-1", 100);
        repo.replace_date(date, vec![kept.clone()]).await.unwrap();

        let rows = repo.query_range(date, date).await.unwrap();
        assert_eq!(combos(&rows), combos(&[kept]));
    }

    #[tokio::test]
    async fn test_replace_date_with_no_rows_clears_the_date() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db.clone());

        let date = "2026-01-05";
        repo.replace_date(
            date,
            vec![
                make_row(date, "repo-1", "dock-1", 100),
                make_row(date, "repo-2", "dock-1", 200),
            ],
        )
        .await
        .unwrap();
        repo.replace_date(date, Vec::new()).await.unwrap();

        assert!(repo.query_range(date, date).await.unwrap().is_empty());
        assert_eq!(count_rows(&db).await, 0);
    }

    #[tokio::test]
    async fn test_replace_date_rolls_back_when_a_row_is_rejected() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let date = "2026-01-05";
        let previous = make_row(date, "repo-1", "dock-1", 100);
        repo.replace_date(date, vec![previous.clone()])
            .await
            .unwrap();

        // The same combination twice violates the unique index, so the
        // whole replacement must fail and keep the previous rows.
        let duplicate = make_row(date, "repo-2", "dock-1", 200);
        let result = repo
            .replace_date(date, vec![duplicate.clone(), duplicate])
            .await;
        assert!(result.is_err(), "a rejected row must fail the call");

        let rows = repo.query_range(date, date).await.unwrap();
        assert_eq!(
            combos(&rows),
            combos(&[previous]),
            "the delete must be rolled back together with the inserts"
        );
    }

    #[tokio::test]
    async fn test_query_range_includes_bounds_and_sorts() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let (d0, d1, d2, d3, d4) = (
            "2026-01-04",
            "2026-01-05",
            "2026-01-06",
            "2026-01-07",
            "2026-01-08",
        );
        repo.replace_date(d0, vec![make_row(d0, "repo-a", "dock-1", 1)])
            .await
            .unwrap();
        repo.replace_date(d1, vec![make_row(d1, "repo-b", "dock-2", 2)])
            .await
            .unwrap();
        // Inserted in reverse order on purpose: the query must sort them.
        repo.replace_date(
            d2,
            vec![
                make_row(d2, "repo-b", "dock-2", 3),
                make_row(d2, "repo-a", "dock-2", 4),
                make_row(d2, "repo-b", "dock-1", 5),
                make_row(d2, "repo-a", "dock-1", 6),
            ],
        )
        .await
        .unwrap();
        repo.replace_date(d3, vec![make_row(d3, "repo-a", "dock-1", 7)])
            .await
            .unwrap();
        repo.replace_date(d4, vec![make_row(d4, "repo-a", "dock-1", 8)])
            .await
            .unwrap();

        let rows = repo.query_range(d1, d3).await.unwrap();
        assert_eq!(
            combos(&rows),
            vec![
                (
                    d1.to_string(),
                    "repo-b".to_string(),
                    "dock-2".to_string(),
                    2
                ),
                (
                    d2.to_string(),
                    "repo-a".to_string(),
                    "dock-1".to_string(),
                    6
                ),
                (
                    d2.to_string(),
                    "repo-a".to_string(),
                    "dock-2".to_string(),
                    4
                ),
                (
                    d2.to_string(),
                    "repo-b".to_string(),
                    "dock-1".to_string(),
                    5
                ),
                (
                    d2.to_string(),
                    "repo-b".to_string(),
                    "dock-2".to_string(),
                    3
                ),
                (
                    d3.to_string(),
                    "repo-a".to_string(),
                    "dock-1".to_string(),
                    7
                ),
            ],
            "both bounds are inclusive and rows are ordered by date, repo_id, dock_id"
        );
    }

    #[tokio::test]
    async fn test_query_range_returns_empty_when_no_row_matches() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        assert!(repo
            .query_range("2026-01-01", "2026-12-31")
            .await
            .unwrap()
            .is_empty());

        let date = "2026-01-05";
        repo.replace_date(date, vec![make_row(date, "repo-1", "dock-1", 100)])
            .await
            .unwrap();
        assert!(repo
            .query_range("2026-01-01", "2026-01-04")
            .await
            .unwrap()
            .is_empty());
        assert!(repo
            .query_range("2026-01-06", "2026-12-31")
            .await
            .unwrap()
            .is_empty());
    }

    #[tokio::test]
    async fn test_latest_date_empty_returns_none() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        assert_eq!(repo.latest_date().await.unwrap(), None);
    }

    #[tokio::test]
    async fn test_latest_date_returns_largest_date_regardless_of_insert_order() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let (d1, d2, d3) = ("2026-01-05", "2026-01-06", "2026-01-07");
        for date in [d3, d1, d2] {
            repo.replace_date(date, vec![make_row(date, "repo-1", "dock-1", 100)])
                .await
                .unwrap();
        }

        assert_eq!(repo.latest_date().await.unwrap(), Some(d3.to_string()));
    }

    #[tokio::test]
    async fn test_delete_before_date_removes_only_older_rows() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let (d1, d2, d3) = ("2026-01-05", "2026-01-06", "2026-01-07");
        repo.replace_date(
            d1,
            vec![
                make_row(d1, "repo-1", "dock-1", 100),
                make_row(d1, "repo-2", "dock-1", 200),
            ],
        )
        .await
        .unwrap();
        repo.replace_date(d2, vec![make_row(d2, "repo-1", "dock-1", 110)])
            .await
            .unwrap();
        repo.replace_date(d3, vec![make_row(d3, "repo-1", "dock-1", 120)])
            .await
            .unwrap();

        let deleted = repo.delete_before_date(d2).await.unwrap();
        assert_eq!(deleted, 2, "only the rows of the day before the cutoff go");

        let rows = repo.query_range(d1, d3).await.unwrap();
        assert_eq!(
            combos(&rows)
                .into_iter()
                .map(|(date, _, _, _)| date)
                .collect::<Vec<_>>(),
            vec![d2.to_string(), d3.to_string()],
            "the cutoff day itself and later days are kept"
        );
    }

    #[tokio::test]
    async fn test_delete_before_date_returns_zero_when_nothing_is_older() {
        let db = setup_test_db().await;
        let repo = RepoStorageSnapshotRepo::new(db);

        let date = "2026-01-05";
        repo.replace_date(date, vec![make_row(date, "repo-1", "dock-1", 100)])
            .await
            .unwrap();

        assert_eq!(repo.delete_before_date(date).await.unwrap(), 0);
        assert_eq!(repo.latest_date().await.unwrap(), Some(date.to_string()));
    }
}
