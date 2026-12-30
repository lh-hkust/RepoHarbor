use async_trait::async_trait;
use sea_orm::*;

use crate::db::entity::dock_repository;
use crate::db::entity::git_repository;
use crate::db::entity::repo_collection;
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

pub fn parse_created_at(s: &str) -> chrono::DateTime<chrono::Utc> {
    chrono::DateTime::parse_from_rfc3339(s)
        .map(|dt| dt.with_timezone(&chrono::Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(s, "%Y-%m-%d %H:%M:%S").map(|ndt| ndt.and_utc())
        })
        .unwrap_or_else(|_| chrono::Utc::now())
}

fn parse_url_parts(url: &str) -> (String, String, String) {
    let without_scheme = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .unwrap_or(url);
    let host = without_scheme.split('/').next().unwrap_or("unknown");
    match crate::repo_identity::parse_repo_identity(url, &[]) {
        Some(id) => (id.owner, id.repo, host.to_string()),
        None => ("unknown".to_owned(), "unknown".to_owned(), host.to_string()),
    }
}

pub fn entity_to_git_repo(m: git_repository::Model) -> GitRepository {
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
        license: m.license,
        description: m.description,
        default_branch: m.default_branch,
    }
}

#[async_trait]
impl GitRepoRepository for GitRepoRepo {
    async fn create(
        &self,
        url: &str,
        gitlab_instances: &[String],
    ) -> Result<GitRepository, DbError> {
        let id = uuid::Uuid::new_v4().to_string();
        let now = chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string();
        let (owner, repo, _host) = parse_url_parts(url);
        let platform = crate::platform::detection::detect_platform(url, gitlab_instances)
            .unwrap_or_else(|_| "unknown".to_string());

        let active = git_repository::ActiveModel {
            id: Set(id.clone()),
            url: Set(url.to_string()),
            protocol: Set("https".to_string()),
            platform: Set(platform),
            owner: Set(owner),
            repo: Set(repo),
            repo_created_at: Set(None),
            repo_updated_at: Set(None),
            created_at: Set(now),
            license: Set(None),
            description: Set(None),
            default_branch: Set(None),
        };
        git_repository::Entity::insert(active)
            .exec(&self.db)
            .await?;

        self.get(&id).await?.ok_or_else(|| DbError::NotFound(id))
    }

    async fn delete(&self, id: &str) -> Result<(), DbError> {
        // INV-RC-3: membership rows go with the repository, inside the
        // same transaction, so no orphan repo_collections rows survive.
        // The table carries no SQL foreign keys, like every other
        // RepoHarbor table, so the cleanup is explicit here.
        let txn = self.db.begin().await?;
        repo_collection::Entity::delete_many()
            .filter(repo_collection::Column::RepoId.eq(id))
            .exec(&txn)
            .await?;
        git_repository::Entity::delete_many()
            .filter(git_repository::Column::Id.eq(id))
            .exec(&txn)
            .await?;
        txn.commit().await?;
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

    async fn remove_all_dock_associations(&self, repo_id: &str) -> Result<(), DbError> {
        dock_repository::Entity::delete_many()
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
