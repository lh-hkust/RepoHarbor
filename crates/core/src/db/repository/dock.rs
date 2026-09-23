use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::*;

use crate::db::entity::dock;
use crate::db::entity::dock_repository;
use crate::error::DbError;
use crate::models::{Dock, DockPatch};
use crate::repository::DockRepository;

pub struct DockRepo {
    db: DatabaseConnection,
}

impl DockRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

fn parse_created_at(s: &str) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").map(|ndt| ndt.and_utc())
        })
        .unwrap_or_else(|_| chrono::Utc::now())
}

fn entity_to_dock(m: dock::Model) -> Dock {
    Dock {
        id: m.id,
        name: m.name,
        root_path: m.root_path,
        naming_strategy: m.naming_strategy,
        default_proxy: m.default_proxy,
        default_sync_frequency: m.default_sync_frequency,
        scheduler_enabled: m.scheduler_enabled,
        path_size: m.path_size,
        path_files_count: m.path_files_count,
        group_name: m.group_name,
        created_at: parse_created_at(&m.created_at),
        migration_state: Some(m.migration_state),
        sort_order: m.sort_order,
    }
}

#[async_trait]
impl DockRepository for DockRepo {
    async fn create(
        &self,
        name: &str,
        root_path: &str,
        naming_strategy: &str,
    ) -> Result<Dock, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let active = dock::ActiveModel {
            id: Set(id.clone()),
            name: Set(name.to_string()),
            root_path: Set(root_path.to_string()),
            naming_strategy: Set(naming_strategy.to_string()),
            default_proxy: Set(None),
            default_sync_frequency: Set(None),
            scheduler_enabled: Set(true),
            path_size: Set(None),
            path_files_count: Set(None),
            group_name: Set(None),
            migration_state: Set("idle".to_string()),
            sort_order: Set(None),
            created_at: Set(now),
        };
        dock::Entity::insert(active).exec(&self.db).await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        dock::Entity::delete_many()
            .filter(dock::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list(&self) -> Result<Vec<Dock>, DbError> {
        let rows = dock::Entity::find()
            .order_by(dock::Column::SortOrder, Order::Asc)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_dock).collect())
    }

    async fn get(&self, id: &str) -> Result<Option<Dock>, DbError> {
        let row = dock::Entity::find()
            .filter(dock::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_dock))
    }

    async fn update(&self, id: &str, patch: DockPatch) -> Result<Dock, DbError> {
        let existing = dock::Entity::find()
            .filter(dock::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let mut active: dock::ActiveModel = existing.into();

        if let Some(name) = patch.name {
            active.name = Set(name);
        }
        if let Some(root_path) = patch.root_path {
            active.root_path = Set(root_path);
        }
        if let Some(naming_strategy) = patch.naming_strategy {
            active.naming_strategy = Set(naming_strategy);
        }
        if let Some(proxy) = patch.default_proxy {
            active.default_proxy = Set(proxy);
        }
        if let Some(freq) = patch.default_sync_frequency {
            active.default_sync_frequency = Set(freq);
        }
        if let Some(enabled) = patch.scheduler_enabled {
            active.scheduler_enabled = Set(enabled);
        }
        if let Some(group) = patch.group_name {
            active.group_name = Set(group);
        }
        if let Some(state) = patch.migration_state {
            active.migration_state = Set(state);
        }
        if let Some(order) = patch.sort_order {
            active.sort_order = Set(Some(order));
        }

        let updated = active.update(&self.db).await?;
        Ok(entity_to_dock(updated))
    }

    async fn remove_all_repos(&self, dock_id: &str) -> Result<(), DbError> {
        dock_repository::Entity::delete_many()
            .filter(dock_repository::Column::DockId.eq(dock_id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn update_path_size(
        &self,
        id: &str,
        path_size: i64,
        path_files_count: i64,
    ) -> Result<(), DbError> {
        dock::Entity::update_many()
            .col_expr(dock::Column::PathSize, Expr::value(path_size))
            .col_expr(dock::Column::PathFilesCount, Expr::value(path_files_count))
            .filter(dock::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn update_migration_state(&self, id: &str, state: &str) -> Result<(), DbError> {
        dock::Entity::update_many()
            .col_expr(dock::Column::MigrationState, Expr::value(state))
            .filter(dock::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn reorder(&self, dock_ids: Vec<String>) -> Result<(), DbError> {
        if dock_ids.is_empty() {
            return Ok(());
        }
        let txn = self.db.begin().await?;
        let existing_count = dock::Entity::find()
            .filter(dock::Column::Id.is_in(dock_ids.clone()))
            .count(&txn)
            .await?;
        if existing_count != dock_ids.len() as u64 {
            txn.rollback().await?;
            return Err(DbError::NotFound(
                "one or more dock IDs not found".to_string(),
            ));
        }
        for (idx, id) in dock_ids.iter().enumerate() {
            dock::Entity::update_many()
                .col_expr(dock::Column::SortOrder, Expr::value(idx as i32))
                .filter(dock::Column::Id.eq(id))
                .exec(&txn)
                .await?;
        }
        txn.commit().await?;
        Ok(())
    }
}
