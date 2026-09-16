use async_trait::async_trait;
use sea_orm::*;

use crate::db::entity::platform_token;
use crate::error::DbError;
use crate::repository::PlatformTokenRepository;

pub struct PlatformTokenRepo {
    db: DatabaseConnection,
}

impl PlatformTokenRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

#[async_trait]
impl PlatformTokenRepository for PlatformTokenRepo {
    async fn get_token(&self, platform: &str) -> Result<Option<String>, DbError> {
        let model = platform_token::Entity::find_by_id(platform)
            .one(&self.db)
            .await?;
        Ok(model.and_then(|m| m.token))
    }

    async fn upsert_token(&self, platform: &str, token: &str) -> Result<(), DbError> {
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let existing = platform_token::Entity::find_by_id(platform)
            .one(&self.db)
            .await?;
        match existing {
            Some(model) => {
                let mut active: platform_token::ActiveModel = model.into();
                active.token = Set(Some(token.to_string()));
                active.updated_at = Set(now);
                active.update(&self.db).await?;
            }
            None => {
                let active = platform_token::ActiveModel {
                    platform: Set(platform.to_string()),
                    token: Set(Some(token.to_string())),
                    updated_at: Set(now),
                };
                platform_token::Entity::insert(active)
                    .exec(&self.db)
                    .await?;
            }
        }
        Ok(())
    }

    async fn delete_token(&self, platform: &str) -> Result<(), DbError> {
        platform_token::Entity::delete_many()
            .filter(platform_token::Column::Platform.eq(platform))
            .exec(&self.db)
            .await?;
        Ok(())
    }
}
