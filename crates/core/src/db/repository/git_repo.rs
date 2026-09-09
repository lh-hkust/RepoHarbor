use async_trait::async_trait;
use sea_orm::*;

use crate::db::entity::dock_repository;
use crate::db::entity::git_repository;
use crate::error::DbError;
use crate::models::GitRepository;
use crate::repository::GitRepoRepository;

pub struct GitRepoRepo {
    db: DatabaseConnection,
}

impl GitRepoRepo {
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

fn parse_github_url_parts(url: &str) -> (String, String) {
    let url = url.trim_end_matches(".git");
    if let Some(rest) = url.strip_prefix("https://github.com/") {
        let parts: Vec<&str> = rest.splitn(3, '/').collect();
        if parts.len() >= 2 {
            return (parts[0].to_string(), parts[1].to_string());
        }
    }
    ("unknown".to_string(), "unknown".to_string())
}

fn entity_to_git_repo(m: git_repository::Model) -> GitRepository {
    GitRepository {
        id: m.id,
        url: m.url,
        protocol: m.protocol,
        platform: m.platform,
        owner: m.owner,
        repo: m.repo,
        repo_created_at: m.repo_created_at.as_deref().map(parse_created_at),
        repo_updated_at: m.repo_updated_at.as_deref().map(parse_created_at),
        created_at: parse_created_at(&m.created_at),
    }
}

#[async_trait]
impl GitRepoRepository for GitRepoRepo {
    async fn create(&self, url: &str) -> Result<GitRepository, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let (owner, repo) = parse_github_url_parts(url);

        let active = git_repository::ActiveModel {
            id: Set(id.clone()),
            url: Set(url.to_string()),
            protocol: Set("https".to_string()),
            platform: Set(crate::platform::detect_platform(url)),
            owner: Set(owner),
            repo: Set(repo),
            repo_created_at: Set(None),
            repo_updated_at: Set(None),
            created_at: Set(now),
        };
        git_repository::Entity::insert(active)
            .exec(&self.db)
            .await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        git_repository::Entity::delete_many()
            .filter(git_repository::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn list(&self) -> Result<Vec<GitRepository>, DbError> {
        let rows = git_repository::Entity::find()
            .order_by(git_repository::Column::Owner, Order::Asc)
            .order_by(git_repository::Column::Repo, Order::Asc)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_git_repo).collect())
    }

    async fn get(&self, id: &str) -> Result<Option<GitRepository>, DbError> {
        let row = git_repository::Entity::find()
            .filter(git_repository::Column::Id.eq(id))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_git_repo))
    }

    async fn find_by_url(&self, url: &str) -> Result<Option<GitRepository>, DbError> {
        let row = git_repository::Entity::find()
            .filter(git_repository::Column::Url.eq(url))
            .one(&self.db)
            .await?;
        Ok(row.map(entity_to_git_repo))
    }

    async fn list_by_dock(&self, dock_id: &str) -> Result<Vec<GitRepository>, DbError> {
        let dock_repos = dock_repository::Entity::find()
            .filter(dock_repository::Column::DockId.eq(dock_id))
            .all(&self.db)
            .await?;

        let repo_ids: Vec<String> = dock_repos.into_iter().map(|dr| dr.repo_id).collect();

        if repo_ids.is_empty() {
            return Ok(Vec::new());
        }

        let rows = git_repository::Entity::find()
            .filter(git_repository::Column::Id.is_in(repo_ids))
            .order_by(git_repository::Column::Owner, Order::Asc)
            .order_by(git_repository::Column::Repo, Order::Asc)
            .all(&self.db)
            .await?;
        Ok(rows.into_iter().map(entity_to_git_repo).collect())
    }

    async fn add_to_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError> {
        let existing = dock_repository::Entity::find()
            .filter(dock_repository::Column::DockId.eq(dock_id))
            .filter(dock_repository::Column::RepoId.eq(repo_id))
            .one(&self.db)
            .await?;

        if existing.is_some() {
            return Ok(());
        }

        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let active = dock_repository::ActiveModel {
            dock_id: Set(dock_id.to_string()),
            repo_id: Set(repo_id.to_string()),
            added_at: Set(now),
        };
        dock_repository::Entity::insert(active)
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn remove_from_dock(&self, dock_id: &str, repo_id: &str) -> Result<(), DbError> {
        dock_repository::Entity::delete_many()
            .filter(dock_repository::Column::DockId.eq(dock_id))
            .filter(dock_repository::Column::RepoId.eq(repo_id))
            .exec(&self.db)
            .await?;
        Ok(())
    }

    async fn update_platform(&self, id: &str, platform: &str) -> Result<(), DbError> {
        use sea_orm::sea_query::Expr;
        git_repository::Entity::update_many()
            .col_expr(git_repository::Column::Platform, Expr::value(platform))
            .filter(git_repository::Column::Id.eq(id))
            .exec(&self.db)
            .await?;
        Ok(())
    }
}
