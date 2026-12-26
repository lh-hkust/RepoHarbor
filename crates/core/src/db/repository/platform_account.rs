use async_trait::async_trait;
use sea_orm::sea_query::Expr;
use sea_orm::*;
use std::collections::{HashMap, HashSet};

use crate::db::entity::{
    dock_repository, git_repository, platform_account, platform_account_list, platform_account_repo,
};
use crate::db::repository::git_repo::entity_to_git_repo;
use crate::error::DbError;
use crate::models::GitRepository;
use crate::platform::account::{
    AccountListKind, AccountRepoCounts, AccountRepoEntry, AccountRepoQuery, AccountRepoState,
    AccountType, PlatformAccount, PlatformAccountListStatus, PlatformAccountRepo,
    PlatformAccountUpsert, SecretString,
};
use crate::repository::{AccountRepoListing, PlatformAccountRepository};

/// Sea-ORM implementation of [`PlatformAccountRepository`]. Named in the
/// plural because `PlatformAccountRepo` is the public model of a listed
/// repository.
pub struct PlatformAccountsRepo {
    db: DatabaseConnection,
}

impl PlatformAccountsRepo {
    pub fn new(db: DatabaseConnection) -> Self {
        Self { db }
    }
}

/// The current time in the format every timestamp column of these tables
/// uses: `%Y-%m-%d %H:%M:%S` in UTC.
fn utc_now() -> String {
    chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

/// The lowercase `owner/repo` a snapshot row is matched against the library
/// by.
fn identity_key(owner: &str, repo: &str) -> String {
    format!("{}/{}", owner.to_lowercase(), repo.to_lowercase())
}

fn entry_of(row: &platform_account_repo::Model) -> AccountRepoEntry {
    AccountRepoEntry {
        remote_id: row.remote_id,
        owner: row.owner.clone(),
        repo: row.repo.clone(),
        full_name: row.full_name.clone(),
        html_url: row.html_url.clone(),
        description: row.description.clone(),
        is_private: row.is_private,
        is_archived: row.is_archived,
        is_fork: row.is_fork,
        default_branch: row.default_branch.clone(),
        listed_at: row.listed_at.clone(),
    }
}

/// A stored account as the API shows it: its profile and its lists, without
/// the token.
fn public_account(
    account: platform_account::Model,
    lists: Vec<PlatformAccountListStatus>,
) -> PlatformAccount {
    PlatformAccount {
        id: account.id,
        platform: account.platform,
        login: account.login,
        display_name: account.display_name,
        avatar_url: account.avatar_url,
        profile_url: account.profile_url,
        // A value this build does not know keeps the row readable rather
        // than failing the whole list; it reads as a personal account.
        account_type: AccountType::parse(&account.account_type).unwrap_or(AccountType::User),
        created_at: account.created_at,
        updated_at: account.updated_at,
        last_verified_at: account.last_verified_at,
        lists,
    }
}

/// The list states of the given accounts, by account id. A list kind this
/// build does not know is skipped rather than failing the whole read.
async fn load_lists(
    db: &DatabaseConnection,
    account_ids: &[String],
) -> Result<HashMap<String, Vec<PlatformAccountListStatus>>, DbError> {
    let mut lists: HashMap<String, Vec<PlatformAccountListStatus>> = HashMap::new();
    if account_ids.is_empty() {
        return Ok(lists);
    }
    let rows = platform_account_list::Entity::find()
        .filter(platform_account_list::Column::AccountId.is_in(account_ids.to_vec()))
        .order_by(platform_account_list::Column::ListKind, Order::Asc)
        .all(db)
        .await?;
    for row in rows {
        let Some(list_kind) = AccountListKind::parse(&row.list_kind) else {
            continue;
        };
        lists
            .entry(row.account_id)
            .or_default()
            .push(PlatformAccountListStatus {
                list_kind,
                synced_at: row.synced_at,
                item_count: usize::try_from(row.item_count).unwrap_or(0),
                truncated: row.truncated,
            });
    }
    Ok(lists)
}

/// The ids of the docks each of the given repositories is in, by repository id.
async fn dock_memberships(
    db: &DatabaseConnection,
    repos: &HashMap<String, Vec<GitRepository>>,
) -> Result<HashMap<String, Vec<String>>, DbError> {
    let repo_ids: Vec<String> = repos
        .values()
        .flatten()
        .map(|repo| repo.id.clone())
        .collect();
    if repo_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let rows = dock_repository::Entity::find()
        .filter(dock_repository::Column::RepoId.is_in(repo_ids))
        .all(db)
        .await?;
    let mut memberships: HashMap<String, Vec<String>> = HashMap::new();
    for row in rows {
        memberships
            .entry(row.repo_id)
            .or_default()
            .push(row.dock_id);
    }
    Ok(memberships)
}

/// Of several library rows sharing an identity, the one to report: the row
/// in `dock_id`'s dock when there is one, otherwise the oldest.
fn select_repo<'a>(
    matches: &'a [GitRepository],
    dock_id: Option<&str>,
    memberships: &HashMap<String, Vec<String>>,
) -> &'a GitRepository {
    let in_dock = dock_id.and_then(|dock_id| {
        matches.iter().find(|repo| {
            memberships
                .get(&repo.id)
                .is_some_and(|docks| docks.iter().any(|d| d == dock_id))
        })
    });
    in_dock.unwrap_or(&matches[0])
}

/// Maps a snapshot row onto the library: which repository row it is, and
/// where that row is relative to `dock_id`.
fn resolve_entry(
    entry: &AccountRepoEntry,
    dock_id: Option<&str>,
    matches: Option<&[GitRepository]>,
    memberships: &HashMap<String, Vec<String>>,
) -> PlatformAccountRepo {
    let Some(matches) = matches.filter(|matches| !matches.is_empty()) else {
        return PlatformAccountRepo::with_local_state(
            entry,
            None,
            dock_id.map(|_| false),
            AccountRepoState::New,
        );
    };
    let Some(dock_id) = dock_id else {
        return PlatformAccountRepo::with_local_state(
            entry,
            Some(matches[0].id.clone()),
            None,
            AccountRepoState::InLibrary,
        );
    };
    let repo = select_repo(matches, Some(dock_id), memberships);
    let docks = memberships.get(&repo.id).map(Vec::as_slice).unwrap_or(&[]);
    let state = if docks.iter().any(|dock| dock == dock_id) {
        AccountRepoState::InDock
    } else if !docks.is_empty() {
        AccountRepoState::InOtherDock
    } else {
        AccountRepoState::NotInDock
    };
    let in_dock = state == AccountRepoState::InDock;
    PlatformAccountRepo::with_local_state(entry, Some(repo.id.clone()), Some(in_dock), state)
}

fn is_actionable(state: AccountRepoState) -> bool {
    matches!(state, AccountRepoState::New | AccountRepoState::NotInDock)
}

fn count_states(rows: &[PlatformAccountRepo]) -> AccountRepoCounts {
    let mut counts = AccountRepoCounts::default();
    for row in rows {
        match row.state {
            AccountRepoState::New => counts.new += 1,
            AccountRepoState::InDock => counts.in_dock += 1,
            AccountRepoState::InOtherDock => counts.in_other_dock += 1,
            AccountRepoState::NotInDock => counts.not_in_dock += 1,
            // Only produced without a dock, and the counts only exist with one.
            AccountRepoState::InLibrary => {}
        }
    }
    counts
}

#[async_trait]
impl PlatformAccountRepository for PlatformAccountsRepo {
    async fn list_accounts(&self) -> Result<Vec<PlatformAccount>, DbError> {
        let accounts = platform_account::Entity::find()
            .order_by(platform_account::Column::CreatedAt, Order::Asc)
            .order_by(platform_account::Column::Login, Order::Asc)
            .all(&self.db)
            .await?;
        let ids: Vec<String> = accounts.iter().map(|account| account.id.clone()).collect();
        let mut lists = load_lists(&self.db, &ids).await?;
        Ok(accounts
            .into_iter()
            .map(|account| {
                let lists = lists.remove(&account.id).unwrap_or_default();
                public_account(account, lists)
            })
            .collect())
    }

    async fn get_account(&self, id: &str) -> Result<Option<PlatformAccount>, DbError> {
        let account = platform_account::Entity::find_by_id(id)
            .one(&self.db)
            .await?;
        let Some(account) = account else {
            return Ok(None);
        };
        let lists = load_lists(&self.db, std::slice::from_ref(&account.id))
            .await?
            .remove(&account.id)
            .unwrap_or_default();
        Ok(Some(public_account(account, lists)))
    }

    async fn get_token(&self, id: &str) -> Result<Option<String>, DbError> {
        let token = platform_account::Entity::find_by_id(id)
            .select_only()
            .column(platform_account::Column::Token)
            .into_tuple::<SecretString>()
            .one(&self.db)
            .await?;
        Ok(token.map(SecretString::into_string))
    }

    async fn upsert_account(
        &self,
        input: &PlatformAccountUpsert,
    ) -> Result<PlatformAccount, DbError> {
        // This statement is the multi-account rule of the table. The
        // conflict key is (platform, remote_id): every user the platform
        // tells apart — the second GitHub account as much as the first —
        // is inserted as a row of their own, so accounts of one platform
        // coexist. The conflict fires only when the same user comes back
        // (a fresh token from a re-authorization, or a replacement the
        // user pasted), and then it updates the token and the profile of
        // the existing row in place instead of adding a duplicate: the id
        // below is only kept by a new account; for an existing one the
        // statement leaves the stored id and created_at in place.
        let id = uuid::Uuid::new_v4().to_string();
        let now = utc_now();
        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"INSERT INTO platform_accounts
                (id, platform, remote_id, login, display_name, avatar_url, profile_url,
                 account_type, token, created_at, updated_at, last_verified_at,
                 oauth_expires_at, oauth_refresh_token)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(platform, remote_id) DO UPDATE SET
                login = excluded.login,
                display_name = excluded.display_name,
                avatar_url = excluded.avatar_url,
                profile_url = excluded.profile_url,
                account_type = excluded.account_type,
                token = excluded.token,
                updated_at = excluded.updated_at,
                last_verified_at = excluded.last_verified_at,
                oauth_expires_at = excluded.oauth_expires_at,
                oauth_refresh_token = excluded.oauth_refresh_token"#,
            [
                id.into(),
                input.platform.as_str().into(),
                input.remote_id.into(),
                input.login.as_str().into(),
                input.display_name.as_deref().into(),
                input.avatar_url.as_deref().into(),
                input.profile_url.as_deref().into(),
                input.account_type.as_str().into(),
                input.token.expose().into(),
                now.as_str().into(),
                now.as_str().into(),
                now.as_str().into(),
                input.oauth_expires_at.as_deref().into(),
                input
                    .oauth_refresh_token
                    .as_ref()
                    .map(|s| s.expose())
                    .into(),
            ],
        );
        self.db.execute_raw(stmt).await?;

        let account = platform_account::Entity::find()
            .filter(platform_account::Column::Platform.eq(input.platform.as_str()))
            .filter(platform_account::Column::RemoteId.eq(input.remote_id))
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(input.login.clone()))?;
        let lists = load_lists(&self.db, std::slice::from_ref(&account.id))
            .await?
            .remove(&account.id)
            .unwrap_or_default();
        Ok(public_account(account, lists))
    }

    async fn delete_account(&self, id: &str) -> Result<bool, DbError> {
        let txn = self.db.begin().await?;
        let deleted = platform_account::Entity::delete_many()
            .filter(platform_account::Column::Id.eq(id))
            .exec(&txn)
            .await?
            .rows_affected;
        // The children can only belong to this account, so they go whether
        // or not the account row was still there.
        platform_account_repo::Entity::delete_many()
            .filter(platform_account_repo::Column::AccountId.eq(id))
            .exec(&txn)
            .await?;
        platform_account_list::Entity::delete_many()
            .filter(platform_account_list::Column::AccountId.eq(id))
            .exec(&txn)
            .await?;
        txn.commit().await?;
        Ok(deleted > 0)
    }

    async fn replace_list(
        &self,
        account_id: &str,
        kind: AccountListKind,
        synced_at: &str,
        entries: &[AccountRepoEntry],
        truncated: bool,
    ) -> Result<(), DbError> {
        let txn = self.db.begin().await?;
        // The account may have been deleted while its list was being fetched.
        let account_exists = platform_account::Entity::find_by_id(account_id)
            .count(&txn)
            .await?
            > 0;
        if !account_exists {
            return Err(DbError::NotFound(account_id.to_string()));
        }

        platform_account_repo::Entity::delete_many()
            .filter(platform_account_repo::Column::AccountId.eq(account_id))
            .filter(platform_account_repo::Column::ListKind.eq(kind.as_str()))
            .exec(&txn)
            .await?;

        // A repository listed twice cannot be stored twice under the same
        // key; its first occurrence wins and the count stays the number of
        // rows actually written.
        let mut written: HashSet<i64> = HashSet::new();
        let unique: Vec<&AccountRepoEntry> = entries
            .iter()
            .filter(|entry| written.insert(entry.remote_id))
            .collect();

        // Batch the inserts: one statement per chunk of entries, which is
        // far fewer round-trips than one INSERT per row. The chunk size
        // stays well under SQLite's parameter limit (13 columns per row).
        const CHUNK: usize = 50;
        for chunk in unique.chunks(CHUNK) {
            let mut sql = String::from(
                r#"INSERT INTO platform_account_repos
                    (account_id, list_kind, remote_id, owner, repo, full_name, html_url, description,
                     is_private, is_archived, is_fork, default_branch, listed_at)
                VALUES "#,
            );
            let mut values: Vec<Value> = Vec::with_capacity(chunk.len() * 13);
            for (i, entry) in chunk.iter().enumerate() {
                if i > 0 {
                    sql.push_str(", ");
                }
                sql.push_str("(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
                values.push(account_id.into());
                values.push(kind.as_str().into());
                values.push(entry.remote_id.into());
                values.push(entry.owner.as_str().into());
                values.push(entry.repo.as_str().into());
                values.push(entry.full_name.as_str().into());
                values.push(entry.html_url.as_str().into());
                values.push(entry.description.as_deref().into());
                values.push(entry.is_private.into());
                values.push(entry.is_archived.into());
                values.push(entry.is_fork.into());
                values.push(entry.default_branch.as_deref().into());
                values.push(entry.listed_at.as_deref().into());
            }
            let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, values);
            txn.execute_raw(stmt).await?;
        }

        let stmt = Statement::from_sql_and_values(
            DatabaseBackend::Sqlite,
            r#"INSERT INTO platform_account_lists
                (account_id, list_kind, synced_at, item_count, truncated)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT(account_id, list_kind) DO UPDATE SET
                synced_at = excluded.synced_at,
                item_count = excluded.item_count,
                truncated = excluded.truncated"#,
            [
                account_id.into(),
                kind.as_str().into(),
                synced_at.into(),
                (written.len() as i64).into(),
                truncated.into(),
            ],
        );
        txn.execute_raw(stmt).await?;
        txn.commit().await?;
        Ok(())
    }

    async fn list_repos(
        &self,
        account_id: &str,
        kind: AccountListKind,
        query: &AccountRepoQuery,
    ) -> Result<AccountRepoListing, DbError> {
        let platform = platform_account::Entity::find_by_id(account_id)
            .select_only()
            .column(platform_account::Column::Platform)
            .into_tuple::<String>()
            .one(&self.db)
            .await?
            .ok_or_else(|| DbError::NotFound(account_id.to_string()))?;

        let rows = platform_account_repo::Entity::find()
            .filter(platform_account_repo::Column::AccountId.eq(account_id))
            .filter(platform_account_repo::Column::ListKind.eq(kind.as_str()))
            // Rows without a listing time (every watched repository) come
            // last; the rest are newest first; full_name breaks ties.
            .order_by(Expr::cust("listed_at IS NULL"), Order::Asc)
            .order_by(platform_account_repo::Column::ListedAt, Order::Desc)
            .order_by(Expr::cust("full_name COLLATE NOCASE"), Order::Asc)
            .order_by(platform_account_repo::Column::RemoteId, Order::Asc)
            .all(&self.db)
            .await?;
        let dock_id = query
            .dock_id
            .as_deref()
            .map(str::trim)
            .filter(|id| !id.is_empty());
        let entries: Vec<AccountRepoEntry> = rows.iter().map(entry_of).collect();
        if entries.is_empty() {
            // An empty list has no row in any state, which is what whoever
            // asked about a dock is told; without a dock there are no counts.
            let counts = dock_id.map(|_| AccountRepoCounts::default());
            return Ok((Vec::new(), 0, counts));
        }

        let keys: Vec<(String, String)> = entries
            .iter()
            .map(|entry| (entry.owner.to_lowercase(), entry.repo.to_lowercase()))
            .collect();
        let matches = self.find_identities(&platform, &keys).await?;

        let memberships = match dock_id {
            Some(_) => dock_memberships(&self.db, &matches).await?,
            None => HashMap::new(),
        };
        let mut resolved: Vec<PlatformAccountRepo> = entries
            .iter()
            .map(|entry| {
                let key = identity_key(&entry.owner, &entry.repo);
                resolve_entry(
                    entry,
                    dock_id,
                    matches.get(&key).map(Vec::as_slice),
                    &memberships,
                )
            })
            .collect();

        let needle = query
            .q
            .as_deref()
            .map(str::trim)
            .filter(|q| !q.is_empty())
            .map(str::to_lowercase);
        let only_actionable = query.only_actionable && dock_id.is_some();
        let counts = dock_id.map(|_| count_states(&resolved));
        resolved.retain(|row| {
            needle
                .as_ref()
                .is_none_or(|needle| row.full_name.to_lowercase().contains(needle))
                && (!only_actionable || is_actionable(row.state))
        });

        let total = resolved.len();
        let page = resolved
            .into_iter()
            .skip(query.offset)
            .take(query.limit)
            .collect();
        Ok((page, total, counts))
    }

    async fn find_identities(
        &self,
        platform: &str,
        keys: &[(String, String)],
    ) -> Result<HashMap<String, Vec<GitRepository>>, DbError> {
        // Keys are lowercase by contract; lowercasing them again keeps the
        // comparison symmetric for callers that pass other casing.
        let wanted: Vec<(String, String)> = keys
            .iter()
            .filter(|(owner, repo)| !owner.trim().is_empty() && !repo.trim().is_empty())
            .map(|(owner, repo)| (owner.to_lowercase(), repo.to_lowercase()))
            .collect();
        if wanted.is_empty() {
            return Ok(HashMap::new());
        }

        // Build a SQL filter so the database does the matching instead of
        // loading the whole `git_repositories` table: one OR branch per
        // (lower(owner), lower(repo)) pair, all under the platform filter.
        let mut sql = String::from("SELECT * FROM git_repositories WHERE platform = ? AND (");
        let mut values: Vec<Value> = Vec::with_capacity(1 + wanted.len() * 2);
        values.push(platform.into());
        for (i, (owner, repo)) in wanted.iter().enumerate() {
            if i > 0 {
                sql.push_str(" OR ");
            }
            sql.push_str("(lower(owner) = ? AND lower(repo) = ?)");
            values.push(owner.clone().into());
            values.push(repo.clone().into());
        }
        sql.push(')');

        let stmt = Statement::from_sql_and_values(DatabaseBackend::Sqlite, sql, values);
        let rows = git_repository::Model::find_by_statement(stmt)
            .all(&self.db)
            .await?;

        let mut matches: HashMap<String, Vec<GitRepository>> = HashMap::new();
        for repo in rows.into_iter().map(entity_to_git_repo) {
            let key = identity_key(&repo.owner, &repo.repo);
            matches.entry(key).or_default().push(repo);
        }
        for matching in matches.values_mut() {
            matching.sort_by_key(|repo| repo.created_at);
        }
        Ok(matches)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn repo(id: &str, created_at: &str) -> GitRepository {
        GitRepository {
            id: id.to_string(),
            url: String::new(),
            protocol: String::new(),
            platform: "github".to_string(),
            owner: "Owner".to_string(),
            repo: "repo".to_string(),
            repo_created_at: None,
            repo_updated_at: None,
            created_at: chrono::DateTime::parse_from_rfc3339(created_at)
                .unwrap()
                .with_timezone(&chrono::Utc),
            license: None,
            description: None,
            default_branch: None,
        }
    }

    fn entry(remote_id: i64) -> AccountRepoEntry {
        AccountRepoEntry {
            remote_id,
            owner: "Owner".to_string(),
            repo: "repo".to_string(),
            full_name: "Owner/repo".to_string(),
            html_url: String::new(),
            description: None,
            is_private: false,
            is_archived: false,
            is_fork: false,
            default_branch: None,
            listed_at: None,
        }
    }

    #[test]
    fn a_listed_repository_without_a_library_row_is_new() {
        let row = resolve_entry(&entry(1), Some("dock-1"), None, &HashMap::new());
        assert_eq!(row.state, AccountRepoState::New);
        assert_eq!(row.in_dock, Some(false));
        assert_eq!(row.repo_id, None);

        let row = resolve_entry(&entry(1), None, Some(&[]), &HashMap::new());
        assert_eq!(row.state, AccountRepoState::New);
        assert_eq!(row.in_dock, None);
    }

    #[test]
    fn without_a_dock_an_existing_repository_is_in_the_library() {
        let matches = vec![
            repo("older", "2026-01-01T00:00:00Z"),
            repo("newer", "2026-02-01T00:00:00Z"),
        ];
        let mut memberships = HashMap::new();
        memberships.insert("newer".to_string(), vec!["dock-9".to_string()]);
        let row = resolve_entry(&entry(1), None, Some(&matches), &memberships);
        assert_eq!(row.state, AccountRepoState::InLibrary);
        assert_eq!(row.in_dock, None);
        assert_eq!(row.repo_id.as_deref(), Some("older"));
    }

    #[test]
    fn the_repository_in_the_requested_dock_is_preferred() {
        let matches = vec![
            repo("older", "2026-01-01T00:00:00Z"),
            repo("newer", "2026-02-01T00:00:00Z"),
        ];
        let mut memberships = HashMap::new();
        memberships.insert("newer".to_string(), vec!["dock-1".to_string()]);
        let row = resolve_entry(&entry(1), Some("dock-1"), Some(&matches), &memberships);
        assert_eq!(row.state, AccountRepoState::InDock);
        assert_eq!(row.in_dock, Some(true));
        assert_eq!(row.repo_id.as_deref(), Some("newer"));
    }

    #[test]
    fn a_repository_in_another_dock_or_in_no_dock_is_told_apart() {
        let (older, newer) = (
            repo("older", "2026-01-01T00:00:00Z"),
            repo("newer", "2026-02-01T00:00:00Z"),
        );
        let mut memberships = HashMap::new();
        memberships.insert("older".to_string(), vec!["dock-2".to_string()]);
        let row = resolve_entry(
            &entry(1),
            Some("dock-1"),
            Some(&[older.clone(), newer.clone()]),
            &memberships,
        );
        assert_eq!(row.state, AccountRepoState::InOtherDock);
        assert_eq!(row.in_dock, Some(false));

        let memberships = HashMap::new();
        let row = resolve_entry(
            &entry(1),
            Some("dock-1"),
            Some(&[older, newer]),
            &memberships,
        );
        assert_eq!(row.state, AccountRepoState::NotInDock);
        assert_eq!(row.in_dock, Some(false));
    }

    #[test]
    fn counts_cover_every_state_of_the_whole_list() {
        let entry = entry(1);
        let mut memberships = HashMap::new();
        memberships.insert("b".to_string(), vec!["dock-1".to_string()]);
        memberships.insert("c".to_string(), vec!["dock-2".to_string()]);
        let one = |id: &str| vec![repo(id, "2026-01-01T00:00:00Z")];
        let rows = vec![
            resolve_entry(&entry, Some("dock-1"), None, &memberships),
            resolve_entry(&entry, Some("dock-1"), Some(&one("b")), &memberships),
            resolve_entry(&entry, Some("dock-1"), Some(&one("c")), &memberships),
            resolve_entry(&entry, Some("dock-1"), Some(&one("d")), &memberships),
        ];
        assert_eq!(
            count_states(&rows),
            AccountRepoCounts {
                new: 1,
                in_dock: 1,
                in_other_dock: 1,
                not_in_dock: 1,
            }
        );
    }
}
