use async_trait::async_trait;
use sea_orm::prelude::Expr;
use sea_orm::*;

use crate::db::entity::dock;
use crate::db::entity::sync_item;
use crate::error::DbError;
use crate::models::{ItemFilter, ItemPatch, NewSyncItem, ReleaseFilter, SyncItem};
use crate::repository::SyncItemRepository;

pub struct SyncItemRepo {
    db: DatabaseConnection,
}

impl SyncItemRepo {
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

fn entity_to_sync_item(m: sync_item::Model) -> SyncItem {
    let exclude_patterns: Vec<String> =
        serde_json::from_str(&m.exclude_patterns).unwrap_or_default();
    let release_filter: Option<ReleaseFilter> = m
        .release_filter
        .filter(|s| !s.is_empty())
        .and_then(|s| serde_json::from_str(&s).ok());
    let last_synced_at = m
        .last_synced_at
        .and_then(|s| chrono::NaiveDateTime::parse_from_str(&s, "%Y-%m-%d %H:%M:%S").ok())
        .map(|ndt| ndt.and_utc());
    let updated_at = m
        .updated_at
        .as_ref()
        .and_then(|s| chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").ok())
        .map(|ndt| ndt.and_utc())
        .unwrap_or_else(|| chrono::Utc::now());
    let current_state = if m.current_state.is_empty() {
        "idle".to_string()
    } else {
        m.current_state
    };

    SyncItem {
        id: m.id,
        repo_id: m.repo_id.unwrap_or_default(),
        dock_id: m.dock_id.unwrap_or_default(),
        item_type: m.item_type,
        branch: m.branch,
        source_path: m.source_path,
        mirror: m.mirror,
        proxy: m.proxy,
        exclude_patterns,
        release_filter,
        local_path_override: m.local_path_override,
        sync_frequency: m.sync_frequency,
        last_status: m.last_status,
        last_synced_at,
        last_commit: m.last_commit,
        created_at: parse_created_at(&m.created_at),
        updated_at,
        current_state,
        dirty: m.dirty,
        dirty_old_path: m.dirty_old_path,
    }
}

#[async_trait]
impl SyncItemRepository for SyncItemRepo {
    async fn create(&self, item: NewSyncItem) -> Result<SyncItem, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let excludes = serde_json::to_string(&item.exclude_patterns).unwrap_or_default();
        let release_filter = item
            .release_filter
            .as_ref()
            .map(|f| serde_json::to_string(f).unwrap_or_default());

        let active = sync_item::ActiveModel {
            id: Set(id.clone()),
            source_url: Set(String::new()),
            repo_url: Set(String::new()),
            branch: Set(item.branch),
            source_path: Set(item.source_path),
            item_type: Set(item.item_type),
            mirror: Set(item.mirror),
            proxy: Set(item.proxy),
            exclude_patterns: Set(excludes),
            release_filter: Set(release_filter),
            last_status: Set(None),
            last_synced_at: Set(None),
            last_commit: Set(None),
            dock_id: Set(Some(item.dock_id)),
            repo_id: Set(Some(item.repo_id)),
            local_path_override: Set(item.local_path_override),
            sync_frequency: Set(item.sync_frequency),
            updated_at: Set(None),
            current_state: Set("idle".to_string()),
            created_at: Set(now),
            dirty: Set(item.dirty),
            dirty_old_path: Set(None),
        };
        sync_item::Entity::insert(active).exec(&self.db).await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn get(&self, id: &str) -> Result<Option<SyncItem>, DbError> {
        let row = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_sync_item))
    }

    async fn find_by_repo_dock_type(
        &self,
        repo_id: &str,
        dock_id: &str,
        item_type: &str,
    ) -> Result<Option<SyncItem>, DbError> {
        let row = sync_item::Entity::find()
            .filter(sync_item::Column::RepoId.eq(repo_id))
            .filter(sync_item::Column::DockId.eq(dock_id))
            .filter(sync_item::Column::ItemType.eq(item_type))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_sync_item))
    }

    async fn list(&self, filter: ItemFilter) -> Result<Vec<SyncItem>, DbError> {
        let mut query = sync_item::Entity::find();
        if let Some(ref dock_id) = filter.dock_id {
            query = query.filter(sync_item::Column::DockId.eq(dock_id));
        }
        if let Some(ref repo_id) = filter.repo_id {
            query = query.filter(sync_item::Column::RepoId.eq(repo_id));
        }
        if let Some(ref status) = filter.status {
            query = query.filter(sync_item::Column::LastStatus.eq(status));
        }
        query = query.order_by_desc(sync_item::Column::CreatedAt);
        let rows = query.all(&self.db).await?;
        let items: Vec<SyncItem> = rows.into_iter().map(entity_to_sync_item).collect();
        Ok(items)
    }

    async fn update(&self, id: &str, patch: ItemPatch) -> Result<SyncItem, DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let item = entity_to_sync_item(existing.clone());

        let mirror = patch.mirror.unwrap_or(item.mirror);
        let proxy = patch.proxy.or(item.proxy);
        let branch = patch.branch.unwrap_or(item.branch);
        let excludes = patch
            .exclude_patterns
            .map(|p| serde_json::to_string(&p).unwrap_or_default())
            .unwrap_or_else(|| serde_json::to_string(&item.exclude_patterns).unwrap_or_default());
        let release_filter = match &patch.release_filter {
            Some(Some(f)) => Some(serde_json::to_string(f).unwrap_or_default()),
            Some(None) => None,
            None => item
                .release_filter
                .as_ref()
                .map(|f| serde_json::to_string(f).unwrap_or_default()),
        };
        let local_path_override = patch
            .local_path_override
            .unwrap_or(item.local_path_override);
        let sync_frequency = patch.sync_frequency.or(item.sync_frequency);
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();

        let mut active: sync_item::ActiveModel = existing.into();
        active.mirror = Set(mirror);
        active.proxy = Set(proxy);
        active.branch = Set(branch);
        active.exclude_patterns = Set(excludes);
        active.release_filter = Set(release_filter);
        active.local_path_override = Set(local_path_override);
        active.sync_frequency = Set(sync_frequency);
        active.updated_at = Set(Some(now));

        let updated = active.update(&self.db).await?;
        Ok(entity_to_sync_item(updated))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        sync_item::Entity::delete_many()
            .filter(sync_item::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn delete_by_dock(&self, dock_id: &str) -> Result<u64, DbError> {
        let result = sync_item::Entity::delete_many()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .exec(&self.db)
            .await?;
        Ok(result.rows_affected)
    }

    async fn count_by_dock(&self, dock_id: &str) -> Result<i64, DbError> {
        let count = sync_item::Entity::find()
            .filter(sync_item::Column::DockId.eq(dock_id))
            .count(&self.db)
            .await?;
        Ok(count as i64)
    }

    async fn move_item(
        &self,
        id: &str,
        target_dock_id: &str,
        _move_files: bool,
    ) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.dock_id = Set(Some(target_dock_id.to_string()));
        active.updated_at = Set(Some(now));
        active.update(&self.db).await?;
        Ok(())
    }

    async fn update_status(
        &self,
        id: &str,
        status: &str,
        commit: Option<&str>,
    ) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.last_status = Set(Some(status.to_string()));
        active.updated_at = Set(Some(now.clone()));

        if status == "success" {
            active.last_synced_at = Set(Some(now));
            active.last_commit = Set(commit.map(|c| c.to_string()));
        } else {
            active.last_commit = Set(None);
        }

        active.update(&self.db).await?;
        Ok(())
    }

    async fn list_with_frequency(&self) -> Result<Vec<SyncItem>, DbError> {
        let enabled_docks: Vec<String> = dock::Entity::find()
            .filter(dock::Column::SchedulerEnabled.eq(true))
            .all(&self.db)
            .await?
            .into_iter()
            .map(|d| d.id)
            .collect();

        let mut query = sync_item::Entity::find()
            .filter(sync_item::Column::SyncFrequency.is_not_null())
            .filter(sync_item::Column::SyncFrequency.ne(""));

        if !enabled_docks.is_empty() {
            query = query.filter(
                Condition::any()
                    .add(sync_item::Column::DockId.is_null())
                    .add(sync_item::Column::DockId.is_in(enabled_docks)),
            );
        } else {
            query = query.filter(sync_item::Column::DockId.is_null());
        }

        let rows = query
            .order_by_desc(sync_item::Column::CreatedAt)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_sync_item).collect())
    }

    async fn update_current_state(&self, id: &str, state: &str) -> Result<(), DbError> {
        let existing = sync_item::Entity::find()
            .filter(sync_item::Column::Id.eq(id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(id.to_string()))?;

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let mut active: sync_item::ActiveModel = existing.into();
        active.current_state = Set(state.to_string());
        active.updated_at = Set(Some(now));
        active.update(&self.db).await?;
        Ok(())
    }

    async fn mark_dirty(&self, id: &str, old_path: Option<String>) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .filter(sync_item::Column::Id.eq(id))
            .col_expr(sync_item::Column::Dirty, Expr::value(true))
            .col_expr(sync_item::Column::DirtyOldPath, Expr::value(old_path))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn clear_dirty(&self, id: &str) -> Result<(), DbError> {
        sync_item::Entity::update_many()
            .filter(sync_item::Column::Id.eq(id))
            .col_expr(sync_item::Column::Dirty, Expr::value(false))
            .col_expr(sync_item::Column::DirtyOldPath, Expr::value(Option::<String>::None))
            .exec(&self.db)
            .await?;
        Ok(())
    }
}
