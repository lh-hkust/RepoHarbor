use async_trait::async_trait;
use sea_orm::*;

use crate::db::entity::destination;
use crate::error::DbError;
use crate::models::{Destination, DestinationPatch, NewDestination};
use crate::repository::DestinationRepository;

pub struct DestinationRepo {
    db: DatabaseConnection,
}

impl DestinationRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

fn entity_to_destination(m: destination::Model) -> Destination {
    Destination {
        id: m.id,
        item_id: m.item_id,
        root_id: m.root_id,
        folder_group: m.folder_group,
        destination_name: m.destination_name,
        mode: m.mode,
    }
}

#[async_trait]
impl DestinationRepository for DestinationRepo {
    async fn create(&self, item_id: &str, dest: NewDestination) -> Result<Destination, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let active = destination::ActiveModel {
            id: Set(id.clone()),
            item_id: Set(item_id.to_string()),
            root_id: Set(dest.root_id.clone()),
            folder_group: Set(dest.folder_group.clone()),
            destination_name: Set(dest.destination_name.clone()),
            mode: Set(dest.mode.clone()),
            created_at: Set(now),
        };
        destination::Entity::insert(active).exec(&self.db).await?;

        Ok(Destination {
            id,
            item_id: item_id.to_string(),
            root_id: dest.root_id,
            folder_group: dest.folder_group,
            destination_name: dest.destination_name,
            mode: dest.mode,
        })
    }

    async fn get(&self, dest_id: &str) -> Result<Option<Destination>, DbError> {
        let row = destination::Entity::find()
            .filter(destination::Column::Id.eq(dest_id))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_destination))
    }

    async fn update(&self, dest_id: &str, patch: DestinationPatch) -> Result<Destination, DbError> {
        let existing = destination::Entity::find()
            .filter(destination::Column::Id.eq(dest_id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(dest_id.to_string()))?;

        let mut active: destination::ActiveModel = existing.into();

        if let Some(name) = patch.destination_name {
            active.destination_name = Set(name);
        }
        if let Some(mode) = patch.mode {
            active.mode = Set(mode);
        }

        let updated = active.update(&self.db).await?;
        Ok(entity_to_destination(updated))
    }

    async fn delete(&self, dest_id: &str) -> Result<(), DbError> {
        destination::Entity::delete_many()
            .filter(destination::Column::Id.eq(dest_id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list_by_item(&self, item_id: &str) -> Result<Vec<Destination>, DbError> {
        let rows = destination::Entity::find()
            .filter(destination::Column::ItemId.eq(item_id))
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_destination).collect())
    }

    async fn count_direct(&self, item_id: &str) -> Result<i64, DbError> {
        let count = destination::Entity::find()
            .filter(destination::Column::ItemId.eq(item_id))
            .filter(destination::Column::Mode.eq("direct"))
            .count(&self.db)
            .await?;
        Ok(count as i64)
    }
}
