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
        let existing = setting::Entity::find()
            .filter(setting::Column::Key.eq(key))
            .one(&self.db)
            .await?;

        match existing {
            Some(model) => {
                let mut active: setting::ActiveModel = model.into();
                active.value = Set(value.to_string());
                active.updated_at = Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string());
                active.update(&self.db).await?;
            }
            None => {
                let active = setting::ActiveModel {
                    key: Set(key.to_string()),
                    value: Set(value.to_string()),
                    updated_at: Set(chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()),
                };
                setting::Entity::insert(active).exec(&self.db).await?;
            }
        }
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

        let tables = [
            "sync_tasks",
            "run_logs",
            "schedules",
            "destinations",
            "dock_repositories",
            "sync_items",
            "folder_groups",
            "root_directories",
            "docks",
            "git_repositories",
            "storage_snapshots",
            "storage_stats_cache",
            "platform_tokens",
            "settings",
        ];

        for table in &tables {
            txn.execute_unprepared(&format!("DELETE FROM {}", table))
                .await?;
        }

        txn.execute_unprepared(
            "INSERT INTO storage_stats_cache (id) VALUES (1) ON CONFLICT DO NOTHING",
        )
        .await?;

        txn.commit().await?;
        Ok(())
    }
}
