use async_trait::async_trait;
use sea_orm::*;
use std::collections::HashMap;

use crate::db::entity::setting;
use crate::error::DbError;
use crate::repository::SettingsRepository;

pub struct SettingsRepo {
    db: DatabaseConnection,
}

impl SettingsRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl SettingsRepository for SettingsRepo {
    async fn get(&self, key: &str) -> Result<Option<String>, DbError> {
        let row = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db)
            .await?;
        Ok(row.map(|m| m.value))
    }

    async fn set(&self, key: &str, value: &str) -> Result<(), DbError> {
        use sea_orm::sea_query::OnConflict;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = setting::ActiveModel {
            key: Set(key.to_string()),
            value: Set(value.to_string()),
            updated_at: Set(now),
        };
        setting::Entity::insert(active)
            .on_conflict(
                OnConflict::column(setting::Column::Key)
                    .update_columns([setting::Column::Value, setting::Column::UpdatedAt])
                    .to_owned(),
            )
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn delete(&self, key: &str) -> Result<(), DbError> {
        setting::Entity::delete_many()
            .filter(setting::Column::Key.eq(key))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn get_all(&self) -> Result<HashMap<String, String>, DbError> {
        let rows = setting::Entity::find().all(&self.db).await?;
        Ok(rows.into_iter().map(|m| (m.key, m.value)).collect())
    }

    async fn factory_reset(&self) -> Result<(), DbError> {
        use sea_orm::ConnectionTrait;
        use sea_orm::TransactionTrait;

        let txn = self.db.begin().await?;

        let tables: [&str; 19] = [
            "sync_tasks",
            "run_logs",
            "schedules",
            "destinations",
            "dock_repositories",
            "repo_collections",
            "sync_items",
            "folder_groups",
            "root_directories",
            "docks",
            "git_repositories",
            "collections",
            "storage_snapshots",
            "repo_storage_snapshots",
            "storage_stats_cache",
            "platform_tokens",
            "platform_account_repos",
            "platform_account_lists",
            "platform_accounts",
        ];

        for table in &tables {
            let sql = match *table {
                "sync_tasks" => "DELETE FROM sync_tasks",
                "run_logs" => "DELETE FROM run_logs",
                "schedules" => "DELETE FROM schedules",
                "destinations" => "DELETE FROM destinations",
                "dock_repositories" => "DELETE FROM dock_repositories",
                "repo_collections" => "DELETE FROM repo_collections",
                "sync_items" => "DELETE FROM sync_items",
                "folder_groups" => "DELETE FROM folder_groups",
                "root_directories" => "DELETE FROM root_directories",
                "docks" => "DELETE FROM docks",
                "git_repositories" => "DELETE FROM git_repositories",
                "collections" => "DELETE FROM collections",
                "storage_snapshots" => "DELETE FROM storage_snapshots",
                "repo_storage_snapshots" => "DELETE FROM repo_storage_snapshots",
                "storage_stats_cache" => "DELETE FROM storage_stats_cache",
                "platform_tokens" => "DELETE FROM platform_tokens",
                "platform_account_repos" => "DELETE FROM platform_account_repos",
                "platform_account_lists" => "DELETE FROM platform_account_lists",
                "platform_accounts" => "DELETE FROM platform_accounts",
                _ => unreachable!(),
            };
            txn.execute_unprepared(sql).await?;
        }

        txn.execute_unprepared("DELETE FROM settings").await?;

        txn.execute_unprepared(
            "INSERT INTO storage_stats_cache (id) VALUES (1) ON CONFLICT DO NOTHING",
        )
        .await?;

        txn.commit().await?;
        Ok(())
    }

    async fn batch_set(&self, items: &[(String, String)]) -> Result<(), DbError> {
        if items.is_empty() {
            return Ok(());
        }

        let owned_items: Vec<(String, String)> = items.to_vec();

        let result = self
            .db
            .transaction::<_, _, DbError>(|txn| {
                Box::pin(async move {
                    let mut errors: Vec<(usize, String)> = Vec::new();

                    for (i, (key, value)) in owned_items.iter().enumerate() {
                        let existing = setting::Entity::find()
                            .filter(setting::Column::Key.eq(key))
                            .one(txn)
                            .await;

                        match existing {
                            Ok(Some(model)) => {
                                let mut active: setting::ActiveModel = model.into();
                                active.value = Set(value.to_string());
                                active.updated_at =
                                    Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string());
                                if let Err(e) = active.update(txn).await {
                                    errors.push((i, e.to_string()));
                                }
                            }
                            Ok(None) => {
                                let active = setting::ActiveModel {
                                    key: Set(key.to_string()),
                                    value: Set(value.to_string()),
                                    updated_at: Set(chrono::Utc::now()
                                        .format("%Y-%m-%d %H:%M:%S")
                                        .to_string()),
                                };
                                if let Err(e) = setting::Entity::insert(active).exec(txn).await {
                                    errors.push((i, e.to_string()));
                                }
                            }
                            Err(e) => {
                                errors.push((i, e.to_string()));
                            }
                        }
                    }

                    if errors.is_empty() {
                        Ok(())
                    } else {
                        Err(DbError::Validation(format!(
                            "batch_set failed for {} item(s): {:?}",
                            errors.len(),
                            errors
                        )))
                    }
                })
            })
            .await;

        result.map_err(|e| match e {
            TransactionError::Connection(e) => DbError::SeaOrm(e),
            TransactionError::Transaction(e) => e,
        })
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

    #[tokio::test]
    async fn batch_set_with_multiple_items_persists_all() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db);

        let items = vec![
            ("key1".to_string(), "value1".to_string()),
            ("key2".to_string(), "value2".to_string()),
            ("key3".to_string(), "value3".to_string()),
        ];
        repo.batch_set(&items).await.unwrap();

        assert_eq!(repo.get("key1").await.unwrap(), Some("value1".to_string()));
        assert_eq!(repo.get("key2").await.unwrap(), Some("value2".to_string()));
        assert_eq!(repo.get("key3").await.unwrap(), Some("value3".to_string()));
    }

    #[tokio::test]
    async fn batch_set_rolls_back_on_failure() {
        let db = setup_test_db().await;

        db.execute_unprepared(
            "CREATE TRIGGER fail_on_trigger_key_insert BEFORE INSERT ON settings
             WHEN NEW.key = 'trigger_fail'
             BEGIN
                 SELECT RAISE(ABORT, 'triggered failure');
             END",
        )
        .await
        .unwrap();

        db.execute_unprepared(
            "CREATE TRIGGER fail_on_trigger_key_update BEFORE UPDATE ON settings
             WHEN NEW.key = 'trigger_fail'
             BEGIN
                 SELECT RAISE(ABORT, 'triggered failure');
             END",
        )
        .await
        .unwrap();

        let repo = SettingsRepo::new(db);

        let items = vec![
            ("before_fail".to_string(), "safe_value".to_string()),
            ("trigger_fail".to_string(), "should_fail".to_string()),
        ];
        let result = repo.batch_set(&items).await;

        assert!(result.is_err());

        assert_eq!(repo.get("before_fail").await.unwrap(), None);
    }

    #[tokio::test]
    async fn batch_set_invalid_item_rolls_back_all() {
        let db = setup_test_db().await;

        db.execute_unprepared(
            "CREATE TRIGGER fail_on_trigger_key_insert BEFORE INSERT ON settings
             WHEN NEW.key = 'trigger_fail'
             BEGIN
                 SELECT RAISE(ABORT, 'triggered failure');
             END",
        )
        .await
        .unwrap();

        db.execute_unprepared(
            "CREATE TRIGGER fail_on_trigger_key_update BEFORE UPDATE ON settings
             WHEN NEW.key = 'trigger_fail'
             BEGIN
                 SELECT RAISE(ABORT, 'triggered failure');
             END",
        )
        .await
        .unwrap();

        let repo = SettingsRepo::new(db);

        repo.set("pre_existing", "original").await.unwrap();

        let items = vec![
            ("key1".to_string(), "value1".to_string()),
            ("key2".to_string(), "value2".to_string()),
            ("trigger_fail".to_string(), "should_fail".to_string()),
            ("key4".to_string(), "value4".to_string()),
            ("key5".to_string(), "value5".to_string()),
        ];
        let result = repo.batch_set(&items).await;

        assert!(
            result.is_err(),
            "batch_set should fail when 3rd item is invalid"
        );

        assert_eq!(
            repo.get("key1").await.unwrap(),
            None,
            "key1 should not be persisted"
        );
        assert_eq!(
            repo.get("key2").await.unwrap(),
            None,
            "key2 should not be persisted"
        );
        assert_eq!(
            repo.get("trigger_fail").await.unwrap(),
            None,
            "trigger_fail should not be persisted"
        );
        assert_eq!(
            repo.get("key4").await.unwrap(),
            None,
            "key4 should not be persisted"
        );
        assert_eq!(
            repo.get("key5").await.unwrap(),
            None,
            "key5 should not be persisted"
        );

        assert_eq!(
            repo.get("pre_existing").await.unwrap(),
            Some("original".to_string()),
            "pre_existing value should remain unchanged after rollback"
        );

        let all = repo.get_all().await.unwrap();
        assert!(
            !all.contains_key("key1"),
            "key1 should not be in database after rollback"
        );
        assert!(
            !all.contains_key("key2"),
            "key2 should not be in database after rollback"
        );
        assert!(
            !all.contains_key("trigger_fail"),
            "trigger_fail should not be in database after rollback"
        );
        assert!(
            !all.contains_key("key4"),
            "key4 should not be in database after rollback"
        );
        assert!(
            !all.contains_key("key5"),
            "key5 should not be in database after rollback"
        );
        assert_eq!(
            all.get("pre_existing"),
            Some(&"original".to_string()),
            "pre_existing value should remain unchanged after rollback"
        );
    }

    #[tokio::test]
    async fn batch_set_empty_returns_ok() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db);

        let items: Vec<(String, String)> = vec![];
        let result = repo.batch_set(&items).await;

        assert!(result.is_ok());
    }

    #[tokio::test]
    async fn batch_set_updates_existing_key() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        repo.set("existing_key", "old_value").await.unwrap();
        assert_eq!(
            repo.get("existing_key").await.unwrap(),
            Some("old_value".to_string())
        );

        let items = vec![("existing_key".to_string(), "new_value".to_string())];
        repo.batch_set(&items).await.unwrap();

        assert_eq!(
            repo.get("existing_key").await.unwrap(),
            Some("new_value".to_string())
        );

        let count = setting::Entity::find()
            .filter(setting::Column::Key.eq("existing_key"))
            .count(&db)
            .await
            .unwrap();
        assert_eq!(count, 1);
    }

    #[tokio::test]
    async fn batch_set_mixed_insert_and_update() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        repo.set("pre_existing", "original").await.unwrap();

        let items = vec![
            ("pre_existing".to_string(), "updated".to_string()),
            ("brand_new".to_string(), "inserted".to_string()),
        ];
        repo.batch_set(&items).await.unwrap();

        assert_eq!(
            repo.get("pre_existing").await.unwrap(),
            Some("updated".to_string())
        );
        assert_eq!(
            repo.get("brand_new").await.unwrap(),
            Some("inserted".to_string())
        );

        let updated_count = setting::Entity::find()
            .filter(setting::Column::Key.eq("pre_existing"))
            .count(&db)
            .await
            .unwrap();
        assert_eq!(updated_count, 1);

        let inserted_count = setting::Entity::find()
            .filter(setting::Column::Key.eq("brand_new"))
            .count(&db)
            .await
            .unwrap();
        assert_eq!(inserted_count, 1);
    }

    #[tokio::test]
    async fn factory_reset_clears_all_settings() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        repo.set("theme", "dark").await.unwrap();
        repo.set("language", "en").await.unwrap();
        repo.set("custom_key", "custom_value").await.unwrap();

        let before_count = repo.get_all().await.unwrap().len();
        assert!(before_count >= 3);

        repo.factory_reset().await.unwrap();

        let all = repo.get_all().await.unwrap();
        assert!(
            all.is_empty(),
            "all settings should be cleared after factory_reset"
        );
    }

    #[tokio::test]
    async fn factory_reset_clears_repo_storage_snapshots() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        db.execute_unprepared(
            "INSERT INTO repo_storage_snapshots (snapshot_date, repo_id, dock_id, storage_size, source_size, release_size, created_at) VALUES ('2026-01-05', 'repo-1', 'dock-1', 100, 60, 40, '2026-01-05 00:00:00')",
        )
        .await
        .unwrap();

        repo.factory_reset().await.unwrap();

        let rows = db
            .query_all_raw(Statement::from_string(
                DatabaseBackend::Sqlite,
                "SELECT COUNT(*) AS cnt FROM repo_storage_snapshots".to_string(),
            ))
            .await
            .unwrap();
        let count: i64 = rows[0].try_get("", "cnt").unwrap();
        assert_eq!(
            count, 0,
            "repo_storage_snapshots should be empty after factory_reset"
        );
    }

    #[tokio::test]
    async fn batch_set_duplicate_keys_last_value_wins() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        let items = vec![
            ("dup_key".to_string(), "first".to_string()),
            ("dup_key".to_string(), "second".to_string()),
            ("dup_key".to_string(), "third".to_string()),
        ];
        repo.batch_set(&items).await.unwrap();

        let val = repo.get("dup_key").await.unwrap();
        assert_eq!(
            val,
            Some("third".to_string()),
            "last value should win for duplicate keys"
        );

        let count = setting::Entity::find()
            .filter(setting::Column::Key.eq("dup_key"))
            .count(&db)
            .await
            .unwrap();
        assert_eq!(count, 1, "only one row should exist for duplicate keys");
    }

    #[tokio::test]
    async fn batch_set_large_batch() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        let items: Vec<(String, String)> = (0..200)
            .map(|i| (format!("key_{i}"), format!("value_{i}")))
            .collect();

        repo.batch_set(&items).await.unwrap();

        for i in 0..200 {
            assert_eq!(
                repo.get(&format!("key_{i}")).await.unwrap(),
                Some(format!("value_{i}")),
                "key_{i} should have correct value"
            );
        }

        let all = repo.get_all().await.unwrap();
        assert!(
            all.len() >= 200,
            "should have at least 200 settings, got {}",
            all.len()
        );
    }

    #[tokio::test]
    async fn batch_set_special_characters_in_keys() {
        let db = setup_test_db().await;
        let repo = SettingsRepo::new(db.clone());

        let items = vec![
            ("key with spaces".to_string(), "value1".to_string()),
            ("key/with/slashes".to_string(), "value2".to_string()),
            ("key.with.dots".to_string(), "value3".to_string()),
            ("key-with-dashes".to_string(), "value4".to_string()),
            ("key_with_underscores".to_string(), "value5".to_string()),
            ("key:with:colons".to_string(), "value6".to_string()),
            ("key@with@at".to_string(), "value7".to_string()),
            ("日本語キー".to_string(), "value8".to_string()),
        ];

        repo.batch_set(&items).await.unwrap();

        for (key, expected) in &items {
            let actual = repo.get(key).await.unwrap();
            assert_eq!(
                actual.as_deref(),
                Some(expected.as_str()),
                "key '{key}' should have correct value"
            );
        }
    }
}
