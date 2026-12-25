//! Platform account storage: the repository behind `platform_accounts` and
//! its two satellite tables, the factory reset that clears them, and the
//! registry that hands out account providers.

mod common;

use common::setup_test_db;
use repoharbor_core::db::entity::platform_account;
use repoharbor_core::error::DbError;
use repoharbor_core::models::GitRepository;
use repoharbor_core::platform::account::{
    create_account_provider, AccountClientConfig, AccountIdentity, AccountListKind,
    AccountRepoCounts, AccountRepoEntry, AccountRepoQuery, AccountRepoState, AccountType,
    PlatformAccountListStatus, PlatformAccountRepo, PlatformAccountUpsert, ACCOUNT_PLATFORMS,
};
use sea_orm::EntityTrait;
use sea_orm::{ConnectionTrait, DatabaseBackend, DatabaseConnection, Statement};

const TOKEN: &str = "ghp_platform_account_test_token";

/// An account of the platform `github`, built the way the server builds one
/// after the platform confirmed the token.
fn upsert(
    login: &str,
    remote_id: i64,
    token: &str,
    display_name: Option<&str>,
) -> PlatformAccountUpsert {
    PlatformAccountUpsert::new(
        "github",
        token,
        AccountIdentity {
            remote_id,
            login: login.to_string(),
            display_name: display_name.map(str::to_string),
            avatar_url: Some(format!(
                "https://avatars.githubusercontent.com/u/{remote_id}"
            )),
            profile_url: Some(format!("https://github.com/{login}")),
            account_type: AccountType::User,
        },
    )
}

fn entry(remote_id: i64, full_name: &str, listed_at: Option<&str>) -> AccountRepoEntry {
    let (owner, repo) = full_name.split_once('/').expect("owner/repo");
    AccountRepoEntry {
        remote_id,
        owner: owner.to_string(),
        repo: repo.to_string(),
        full_name: full_name.to_string(),
        html_url: format!("https://github.com/{full_name}"),
        description: None,
        is_private: false,
        is_archived: false,
        is_fork: false,
        default_branch: Some("main".to_string()),
        listed_at: listed_at.map(str::to_string),
    }
}

fn list_status(
    kind: AccountListKind,
    synced_at: &str,
    item_count: usize,
    truncated: bool,
) -> PlatformAccountListStatus {
    PlatformAccountListStatus {
        list_kind: kind,
        synced_at: synced_at.to_string(),
        item_count,
        truncated,
    }
}

async fn scalar(db: &DatabaseConnection, sql: &str) -> i64 {
    let row = db
        .query_one_raw(Statement::from_string(
            DatabaseBackend::Sqlite,
            sql.to_string(),
        ))
        .await
        .unwrap()
        .expect("the query returns a row");
    row.try_get::<i64>("", "value").unwrap()
}

/// Rows of a satellite `table` that belong to `account_id`.
async fn rows_of(db: &DatabaseConnection, table: &str, account_id: &str) -> i64 {
    let column = if table == "platform_accounts" {
        "id"
    } else {
        "account_id"
    };
    scalar(
        db,
        &format!("SELECT COUNT(*) AS value FROM {table} WHERE {column} = '{account_id}'"),
    )
    .await
}

async fn set_created_at(db: &DatabaseConnection, repo_id: &str, created_at: &str) {
    db.execute_unprepared(&format!(
        "UPDATE git_repositories SET created_at = '{created_at}' WHERE id = '{repo_id}'"
    ))
    .await
    .unwrap();
}

/// A library repository created from `url` and linked to every dock in
/// `docks`.
async fn library_repo(db: &common::TestDb, url: &str, docks: &[&str]) -> GitRepository {
    let repo = db.git_repo.create(url, &[]).await.unwrap();
    for dock in docks {
        db.git_repo.add_to_dock(dock, &repo.id).await.unwrap();
    }
    repo
}

/// States of the rows of a page, by lowercase full name, in page order.
fn by_lower_name(rows: Vec<PlatformAccountRepo>) -> Vec<(String, AccountRepoState)> {
    rows.into_iter()
        .map(|row| (row.full_name.to_lowercase(), row.state))
        .collect()
}

// T1-A2: the token stays out of every model and out of every Debug line.

#[tokio::test]
async fn account_models_never_serialize_a_token() {
    let db = setup_test_db().await;
    let account = db
        .account_repo
        .upsert_account(&upsert("octocat", 1, TOKEN, Some("The Octocat")))
        .await
        .unwrap();
    db.account_repo
        .replace_list(
            &account.id,
            AccountListKind::Starred,
            "2026-12-23 10:00:00",
            &[entry(
                11,
                "octocat/hello-world",
                Some("2026-12-01T00:00:00Z"),
            )],
            false,
        )
        .await
        .unwrap();

    let models = [
        serde_json::to_value(&account).unwrap(),
        serde_json::to_value(db.account_repo.list_accounts().await.unwrap()).unwrap()[0].clone(),
        serde_json::to_value(
            db.account_repo
                .get_account(&account.id)
                .await
                .unwrap()
                .unwrap(),
        )
        .unwrap(),
    ];
    for model in models {
        let json = model.to_string();
        let keys: Vec<&str> = model
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        // JSON objects are unordered: compare the key sets.
        let mut keys = keys;
        keys.sort_unstable();
        let mut expected_keys = [
            "id",
            "platform",
            "login",
            "display_name",
            "avatar_url",
            "profile_url",
            "account_type",
            "created_at",
            "updated_at",
            "last_verified_at",
            "lists",
        ];
        expected_keys.sort_unstable();
        assert_eq!(
            keys, expected_keys,
            "the fields follow the data contract, in snake case"
        );
        assert!(!json.contains("token"), "no token key: {json}");
        assert!(!json.contains(TOKEN), "no token value: {json}");
    }

    let (rows, _, _) = db
        .account_repo
        .list_repos(
            &account.id,
            AccountListKind::Starred,
            &AccountRepoQuery::default(),
        )
        .await
        .unwrap();
    let listed = serde_json::to_value(&rows).unwrap();
    assert!(listed[0].get("token").is_none());
    assert_eq!(listed[0]["listed_at"], "2026-12-01T00:00:00Z");
}

#[tokio::test]
async fn token_bearing_types_mask_the_token_in_debug() {
    let db = setup_test_db().await;
    let input = upsert("octocat", 1, TOKEN, None);
    let account = db.account_repo.upsert_account(&input).await.unwrap();
    let stored = platform_account::Entity::find()
        .one(&db.db)
        .await
        .unwrap()
        .unwrap();
    let active: platform_account::ActiveModel = stored.clone().into();

    let debug_outputs = [
        ("PlatformAccountUpsert", format!("{input:?}")),
        ("entity model", format!("{stored:?}")),
        ("entity active model", format!("{active:?}")),
        ("SecretString", format!("{:?}", stored.token)),
    ];
    for (what, debug) in debug_outputs {
        assert!(!debug.contains(TOKEN), "{what} leaks the token: {debug}");
        assert!(debug.contains("***"), "{what} masks the token: {debug}");
    }

    // The public model has nothing to mask, and the upsert counts as a
    // verification: both stamps come from the same statement.
    assert!(!format!("{account:?}").contains(TOKEN));
    assert_eq!(account.last_verified_at, Some(account.updated_at.clone()));
}

#[tokio::test]
async fn the_account_type_of_the_identity_is_stored_and_returned() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;

    // An organization identity, the way the platform reports one.
    let organization = PlatformAccountUpsert::new(
        "github",
        TOKEN,
        AccountIdentity {
            remote_id: 99,
            login: "octo-org".to_string(),
            display_name: Some("The Octo Org".to_string()),
            avatar_url: Some("https://avatars.githubusercontent.com/u/99".to_string()),
            profile_url: Some("https://github.com/octo-org".to_string()),
            account_type: AccountType::Organization,
        },
    );

    let stored = repo.upsert_account(&organization).await.unwrap();
    assert_eq!(stored.account_type, AccountType::Organization);
    assert_eq!(
        repo.get_account(&stored.id)
            .await
            .unwrap()
            .unwrap()
            .account_type,
        AccountType::Organization
    );
    let listed = repo.list_accounts().await.unwrap();
    assert_eq!(
        listed
            .iter()
            .map(|account| account.account_type)
            .collect::<Vec<_>>(),
        [AccountType::Organization],
    );
    // The public model serializes the type with the API's vocabulary.
    let serialized = serde_json::to_value(&stored).unwrap();
    assert_eq!(serialized["account_type"], "organization");

    // A later upsert of the same identity moves the account type with it.
    let updated = repo
        .upsert_account(&upsert("octo-org", 99, TOKEN, None))
        .await
        .unwrap();
    assert_eq!(updated.account_type, AccountType::User);
    assert_eq!(updated.id, stored.id);

    // A row that predates the column keeps the migration's default and
    // reads as a personal account.
    db.db
        .execute_unprepared(
            "INSERT INTO platform_accounts
                (id, platform, remote_id, login, account_type, token, created_at, updated_at)
             VALUES ('legacy', 'github', 1, 'legacy-row', 'user', 'ghp_legacy', '2026-12-24 00:00:00', '2026-12-24 00:00:00')",
        )
        .await
        .unwrap();
    let legacy = repo.get_account("legacy").await.unwrap().unwrap();
    assert_eq!(legacy.account_type, AccountType::User);
}

#[tokio::test]
async fn upserting_the_same_identity_updates_token_and_profile_in_place() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;

    let created = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, Some("Old Name")))
        .await
        .unwrap();
    let updated = repo
        .upsert_account(&upsert(
            "octocat",
            1,
            "ghp_replacement_token",
            Some("New Name"),
        ))
        .await
        .unwrap();

    assert_eq!(updated.id, created.id, "the account keeps its id");
    assert_eq!(
        updated.created_at, created.created_at,
        "and its creation time"
    );
    assert_eq!(updated.display_name.as_deref(), Some("New Name"));
    assert_eq!(
        repo.get_token(&created.id).await.unwrap().as_deref(),
        Some("ghp_replacement_token"),
        "the stored token is the new one, and get_token hands it out"
    );
    assert_eq!(
        rows_of(&db.db, "platform_accounts", &created.id).await,
        1,
        "no second row is created for the same (platform, remote_id)"
    );
    assert_eq!(repo.get_token("no-such-account").await.unwrap(), None);
    assert_eq!(repo.get_account("no-such-account").await.unwrap(), None);
}

#[tokio::test]
async fn the_same_remote_id_on_another_platform_is_another_account() {
    let db = setup_test_db().await;
    let github = db
        .account_repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let gitlab = db
        .account_repo
        .upsert_account(&PlatformAccountUpsert::new(
            "gitlab",
            TOKEN,
            AccountIdentity {
                remote_id: 1,
                login: "octocat".to_string(),
                display_name: None,
                avatar_url: None,
                profile_url: None,
                account_type: AccountType::User,
            },
        ))
        .await
        .unwrap();

    assert_ne!(github.id, gitlab.id);
    assert_eq!(db.account_repo.list_accounts().await.unwrap().len(), 2);
}

// T1-A3: deleting an account takes its lists and snapshots with it.

#[tokio::test]
async fn deleting_an_account_removes_its_lists_and_snapshots_only() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let first = repo
        .upsert_account(&upsert("first", 1, TOKEN, None))
        .await
        .unwrap();
    let second = repo
        .upsert_account(&upsert("second", 2, TOKEN, None))
        .await
        .unwrap();
    for account in [&first, &second] {
        for kind in [AccountListKind::Starred, AccountListKind::Watched] {
            repo.replace_list(
                &account.id,
                kind,
                "2026-12-23 10:00:00",
                &[
                    entry(1, "octocat/hello-world", None),
                    entry(2, "octocat/linguist", None),
                ],
                false,
            )
            .await
            .unwrap();
        }
    }

    assert!(repo.delete_account(&first.id).await.unwrap());

    for table in [
        "platform_accounts",
        "platform_account_lists",
        "platform_account_repos",
    ] {
        assert_eq!(
            rows_of(&db.db, table, &first.id).await,
            0,
            "{table} holds nothing of the deleted account"
        );
    }
    assert_eq!(repo.get_token(&first.id).await.unwrap(), None);
    assert_eq!(
        rows_of(&db.db, "platform_account_lists", &second.id).await,
        2,
        "the other account keeps its list states"
    );
    assert_eq!(
        rows_of(&db.db, "platform_account_repos", &second.id).await,
        4,
        "and its snapshots"
    );

    assert!(
        !repo.delete_account(&first.id).await.unwrap(),
        "deleting it again reports that it was not there"
    );
    assert!(!repo
        .delete_account("00000000-0000-0000-0000-000000000000")
        .await
        .unwrap());
}

// T1-A4: a list is replaced as a whole, or not at all.

#[tokio::test]
async fn replacing_a_list_keeps_only_the_latest_snapshot() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let query = AccountRepoQuery::default();

    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-20 08:00:00",
        &[
            entry(1, "octocat/first", None),
            entry(2, "octocat/second", None),
            entry(3, "octocat/third", None),
        ],
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists,
        vec![list_status(
            AccountListKind::Starred,
            "2026-12-20 08:00:00",
            3,
            false
        )]
    );

    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-21 09:30:00",
        &[
            entry(9, "octocat/ninth", None),
            entry(8, "octocat/eighth", None),
        ],
        true,
    )
    .await
    .unwrap();

    let (rows, total, counts) = repo
        .list_repos(&account.id, AccountListKind::Starred, &query)
        .await
        .unwrap();
    assert_eq!(total, 2);
    assert_eq!(counts, None);
    assert_eq!(
        by_lower_name(rows),
        vec![
            ("octocat/eighth".to_string(), AccountRepoState::New),
            ("octocat/ninth".to_string(), AccountRepoState::New),
        ],
        "only the second snapshot is left"
    );
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists,
        vec![list_status(
            AccountListKind::Starred,
            "2026-12-21 09:30:00",
            2,
            true
        )],
        "item_count is the number of rows written and truncated is kept as given"
    );
}

#[tokio::test]
async fn an_empty_replacement_clears_the_list() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    repo.replace_list(
        &account.id,
        AccountListKind::Watched,
        "2026-12-20 08:00:00",
        &[entry(1, "octocat/hello-world", None)],
        false,
    )
    .await
    .unwrap();

    repo.replace_list(
        &account.id,
        AccountListKind::Watched,
        "2026-12-21 08:00:00",
        &[],
        false,
    )
    .await
    .unwrap();

    let (rows, total, counts) = repo
        .list_repos(
            &account.id,
            AccountListKind::Watched,
            &AccountRepoQuery::default(),
        )
        .await
        .unwrap();
    assert!(rows.is_empty());
    assert_eq!((total, counts), (0, None));
    assert_eq!(
        rows_of(&db.db, "platform_account_repos", &account.id).await,
        0
    );
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists,
        vec![list_status(
            AccountListKind::Watched,
            "2026-12-21 08:00:00",
            0,
            false
        )]
    );
}

#[tokio::test]
async fn starred_and_watched_lists_do_not_affect_each_other() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let query = AccountRepoQuery::default();
    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-20 08:00:00",
        &[entry(1, "octocat/starred-only", None)],
        false,
    )
    .await
    .unwrap();
    repo.replace_list(
        &account.id,
        AccountListKind::Watched,
        "2026-12-20 08:05:00",
        &[
            entry(2, "octocat/watched-only", None),
            entry(3, "octocat/watched-too", None),
        ],
        false,
    )
    .await
    .unwrap();

    // Replacing the star list twice leaves the watch list untouched.
    for _ in 0..2 {
        repo.replace_list(
            &account.id,
            AccountListKind::Starred,
            "2026-12-21 08:00:00",
            &[entry(4, "octocat/starred-again", None)],
            false,
        )
        .await
        .unwrap();
    }

    let starred = repo
        .list_repos(&account.id, AccountListKind::Starred, &query)
        .await
        .unwrap();
    assert_eq!(starred.1, 1);
    assert_eq!(starred.0[0].full_name, "octocat/starred-again");
    let watched = repo
        .list_repos(&account.id, AccountListKind::Watched, &query)
        .await
        .unwrap();
    assert_eq!(watched.1, 2);
    assert_eq!(
        by_lower_name(watched.0)
            .iter()
            .map(|(name, _)| name.clone())
            .collect::<Vec<_>>(),
        vec![
            "octocat/watched-only".to_string(),
            "octocat/watched-too".to_string()
        ]
    );
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists,
        vec![
            list_status(AccountListKind::Starred, "2026-12-21 08:00:00", 1, false),
            list_status(AccountListKind::Watched, "2026-12-20 08:05:00", 2, false),
        ]
    );
}

#[tokio::test]
async fn replacing_the_list_of_a_missing_account_writes_nothing() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let survivor = repo
        .upsert_account(&upsert("octocat", 2, TOKEN, None))
        .await
        .unwrap();
    repo.replace_list(
        &survivor.id,
        AccountListKind::Starred,
        "2026-12-20 08:00:00",
        &[entry(1, "octocat/kept", None)],
        false,
    )
    .await
    .unwrap();
    assert!(repo.delete_account(&account.id).await.unwrap());

    // The account was deleted while its list was being fetched.
    let result = repo
        .replace_list(
            &account.id,
            AccountListKind::Starred,
            "2026-12-23 10:00:00",
            &[entry(2, "octocat/late", None)],
            false,
        )
        .await;
    assert!(
        matches!(result, Err(DbError::NotFound(_))),
        "a missing account is reported as not found, got {result:?}"
    );

    for table in ["platform_account_lists", "platform_account_repos"] {
        assert_eq!(rows_of(&db.db, table, &account.id).await, 0);
    }
    assert_eq!(
        rows_of(&db.db, "platform_account_repos", &survivor.id).await,
        1
    );
}

#[tokio::test]
async fn a_repository_listed_twice_is_stored_once() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();

    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &[
            entry(7, "octocat/first-listing", None),
            entry(8, "octocat/other", None),
            entry(7, "octocat/repeated", None),
        ],
        false,
    )
    .await
    .unwrap();

    let (rows, total, _) = repo
        .list_repos(
            &account.id,
            AccountListKind::Starred,
            &AccountRepoQuery::default(),
        )
        .await
        .unwrap();
    assert_eq!(total, 2);
    assert_eq!(
        by_lower_name(rows),
        vec![
            ("octocat/first-listing".to_string(), AccountRepoState::New),
            ("octocat/other".to_string(), AccountRepoState::New),
        ],
        "the first listing of a repository wins"
    );
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists,
        vec![list_status(
            AccountListKind::Starred,
            "2026-12-23 10:00:00",
            2,
            false
        )]
    );
}

// T1-A5: ordering, paging and search.

/// The 250 rows the paging tests work with. The names mix upper and lower
/// case, so ordering by name has to ignore case; many rows share a listing
/// time, so the name has to break ties; the last 50 have no listing time
/// and belong at the end.
fn bulk_entries() -> Vec<AccountRepoEntry> {
    (0..250)
        .map(|i| {
            let owner = match i % 3 {
                0 => "ALPHA",
                1 => "bravo",
                _ => "Charlie",
            };
            let listed_at = (i < 200).then(|| format!("2026-{:02}-15T00:00:00Z", i % 12 + 1));
            entry(i, &format!("{owner}/repo-{i:03}"), listed_at.as_deref())
        })
        .collect()
}

/// The order of the contract, written out independently of the repository:
/// rows without a listing time last, the rest newest first, then by name.
fn expected_order(entries: &[AccountRepoEntry]) -> Vec<i64> {
    let mut rows: Vec<&AccountRepoEntry> = entries.iter().collect();
    rows.sort_by(|a, b| {
        a.listed_at
            .is_none()
            .cmp(&b.listed_at.is_none())
            .then_with(|| b.listed_at.cmp(&a.listed_at))
            .then_with(|| a.full_name.to_lowercase().cmp(&b.full_name.to_lowercase()))
    });
    rows.into_iter().map(|row| row.remote_id).collect()
}

async fn star_rows_of(
    db: &common::TestDb,
    account_id: &str,
    query: &AccountRepoQuery,
) -> (Vec<PlatformAccountRepo>, usize) {
    let (rows, total, _) = db
        .account_repo
        .list_repos(account_id, AccountListKind::Starred, query)
        .await
        .unwrap();
    (rows, total)
}

#[tokio::test]
async fn pages_are_disjoint_complete_and_in_contract_order() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let entries = bulk_entries();
    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &entries,
        false,
    )
    .await
    .unwrap();
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists[0].item_count,
        250
    );

    let mut paged: Vec<PlatformAccountRepo> = Vec::new();
    for (offset, size) in [(0, 100), (100, 100), (200, 50)] {
        let (rows, total) = star_rows_of(
            &db,
            &account.id,
            &AccountRepoQuery {
                offset,
                limit: 100,
                ..AccountRepoQuery::default()
            },
        )
        .await;
        assert_eq!(total, 250, "the total ignores paging");
        assert_eq!(rows.len(), size, "the pages hold 100, 100, then 50 rows");
        paged.extend(rows);
    }

    let ids: Vec<i64> = paged.iter().map(|row| row.remote_id).collect();
    let unique: std::collections::HashSet<i64> = ids.iter().copied().collect();
    assert_eq!(
        unique.len(),
        250,
        "the pages neither overlap nor leave rows out"
    );
    assert_eq!(
        ids,
        expected_order(&entries),
        "the pages follow the contract order"
    );
}

#[tokio::test]
async fn search_ignores_case_and_sets_the_total() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let entries = bulk_entries();
    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &entries,
        false,
    )
    .await
    .unwrap();
    let page = |q: &str| AccountRepoQuery {
        q: Some(q.to_string()),
        limit: 500,
        ..AccountRepoQuery::default()
    };

    // Filtering runs before paging: 84 of the 250 rows are ALPHA's, which
    // the unfiltered pages would have split across two of them.
    let (rows, total) = star_rows_of(&db, &account.id, &page("aLpHa")).await;
    assert_eq!(total, 84);
    assert_eq!(rows.len(), 84);
    assert!(rows.iter().all(|row| row.full_name.starts_with("ALPHA/")));
    let expected: Vec<i64> = expected_order(&entries)
        .into_iter()
        .filter(|id| id % 3 == 0)
        .collect();
    assert_eq!(
        rows.iter().map(|row| row.remote_id).collect::<Vec<_>>(),
        expected
    );

    let (rows, total) = star_rows_of(&db, &account.id, &page("REPO-12")).await;
    assert_eq!((total, rows.len()), (10, 10));

    let (rows, total) = star_rows_of(&db, &account.id, &page("   ")).await;
    assert_eq!(
        (total, rows.len()),
        (250, 250),
        "a blank search term filters nothing"
    );

    let (rows, total) = star_rows_of(&db, &account.id, &page("no-such-repository")).await;
    assert_eq!((total, rows.len()), (0, 0));
}

#[tokio::test]
async fn rows_are_newest_first_and_undated_last() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &[
            entry(1, "zeta/old", Some("2026-01-01T00:00:00Z")),
            entry(2, "Alpha/new", Some("2026-03-01T00:00:00Z")),
            entry(3, "Bravo/new", Some("2026-03-01T00:00:00Z")),
            entry(4, "charlie/undated", None),
            entry(5, "alpha/undated", None),
            entry(6, "Alpha/dup-new", Some("2026-03-01T00:00:00Z")),
        ],
        false,
    )
    .await
    .unwrap();

    let (rows, total) = star_rows_of(&db, &account.id, &AccountRepoQuery::default()).await;
    assert_eq!(total, 6);
    assert_eq!(
        rows.iter().map(|row| row.remote_id).collect::<Vec<_>>(),
        vec![6, 2, 3, 1, 5, 4],
        "the newest listing first; among equals the name (ignoring case); undated rows last by name"
    );
}

// T1-A6: matching the library by identity, whatever the case.

/// Library rows that give every state of the contract one representative.
struct Library {
    /// In the requested dock.
    in_requested_dock: GitRepository,
    /// The same identity as `in_requested_dock`, created earlier, docked nowhere.
    same_identity_older: GitRepository,
    in_other_dock: GitRepository,
    in_no_dock: GitRepository,
}

/// Seeds the library with one repository in the requested dock, an older
/// row of the same identity docked nowhere (inserted after it on purpose),
/// one in a second dock and one docked nowhere.
async fn seed_library(db: &common::TestDb, requested: &str, elsewhere: &str) -> Library {
    let in_requested_dock =
        library_repo(db, "https://github.com/OctoCat/InDock.git", &[requested]).await;
    let same_identity_older = library_repo(db, "https://github.com/octocat/InDock", &[]).await;
    set_created_at(&db.db, &same_identity_older.id, "2026-01-01 00:00:00").await;
    let in_other_dock =
        library_repo(db, "https://github.com/octocat/OtherDock.git", &[elsewhere]).await;
    let in_no_dock = library_repo(db, "https://github.com/OCTOCAT/NoDock.git", &[]).await;
    Library {
        in_requested_dock,
        same_identity_older,
        in_other_dock,
        in_no_dock,
    }
}

/// A star snapshot written in a casing of its own, so every match has to
/// ignore case: three rows exist in the library and one does not.
fn snapshot_rows() -> Vec<AccountRepoEntry> {
    vec![
        entry(101, "OCTOCAT/INDOCK", None),
        entry(102, "octocat/otherdock", None),
        entry(103, "OctoCat/NoDock", None),
        entry(104, "OctoCat/BrandNew", None),
    ]
}

async fn seeded_account(
    db: &common::TestDb,
) -> repoharbor_core::platform::account::PlatformAccount {
    let account = db
        .account_repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    db.account_repo
        .replace_list(
            &account.id,
            AccountListKind::Starred,
            "2026-12-23 10:00:00",
            &snapshot_rows(),
            false,
        )
        .await
        .unwrap();
    account
}

async fn dock(
    db: &common::TestDb,
    name: &str,
    root: &tempfile::TempDir,
) -> repoharbor_core::models::Dock {
    db.dock_repo
        .create(name, &root.path().to_string_lossy(), "{owner}/{repo}")
        .await
        .unwrap()
}

#[tokio::test]
async fn states_are_computed_against_the_requested_dock() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let root = tempfile::tempdir().unwrap();
    let requested = dock(&db, "requested", &root).await;
    let elsewhere = dock(&db, "elsewhere", &root).await;
    let library = seed_library(&db, &requested.id, &elsewhere.id).await;
    // Same names on another platform: it must not match a github snapshot row.
    library_repo(&db, "https://gitlab.com/octocat/InDock", &[]).await;
    let account = seeded_account(&db).await;
    let against_dock = AccountRepoQuery {
        dock_id: Some(requested.id.clone()),
        ..AccountRepoQuery::default()
    };

    let (rows, total, counts) = repo
        .list_repos(&account.id, AccountListKind::Starred, &against_dock)
        .await
        .unwrap();
    assert_eq!(total, 4);
    assert_eq!(
        counts,
        Some(AccountRepoCounts {
            new: 1,
            in_dock: 1,
            in_other_dock: 1,
            not_in_dock: 1,
        })
    );
    // Undated rows: ordered by name, ignoring case.
    let ids: Vec<Option<String>> = rows.iter().map(|row| row.repo_id.clone()).collect();
    assert_eq!(
        by_lower_name(rows.clone()),
        vec![
            ("octocat/brandnew".to_string(), AccountRepoState::New),
            ("octocat/indock".to_string(), AccountRepoState::InDock),
            ("octocat/nodock".to_string(), AccountRepoState::NotInDock),
            (
                "octocat/otherdock".to_string(),
                AccountRepoState::InOtherDock
            ),
        ]
    );
    assert_eq!(
        rows.iter().map(|row| row.in_dock).collect::<Vec<_>>(),
        vec![Some(false), Some(true), Some(false), Some(false)]
    );
    assert_eq!(
        ids,
        vec![
            None,
            Some(library.in_requested_dock.id.clone()),
            Some(library.in_no_dock.id.clone()),
            Some(library.in_other_dock.id.clone()),
        ],
        "the row in the requested dock is reported, not the older row of the same identity"
    );

    let actionable = AccountRepoQuery {
        only_actionable: true,
        ..against_dock.clone()
    };
    let (rows, total, counts) = repo
        .list_repos(&account.id, AccountListKind::Starred, &actionable)
        .await
        .unwrap();
    assert_eq!(
        by_lower_name(rows),
        vec![
            ("octocat/brandnew".to_string(), AccountRepoState::New),
            ("octocat/nodock".to_string(), AccountRepoState::NotInDock),
        ]
    );
    assert_eq!(total, 2);
    assert_eq!(
        counts,
        Some(AccountRepoCounts {
            new: 1,
            in_dock: 1,
            in_other_dock: 1,
            not_in_dock: 1,
        }),
        "the counts describe the whole list, whatever the filters keep"
    );

    let searched = AccountRepoQuery {
        q: Some("BRAND".to_string()),
        ..against_dock.clone()
    };
    let (rows, total, _) = repo
        .list_repos(&account.id, AccountListKind::Starred, &searched)
        .await
        .unwrap();
    assert_eq!(total, 1, "the search term sets the total");
    assert_eq!(rows[0].full_name, "OctoCat/BrandNew");

    let second_row = AccountRepoQuery {
        offset: 1,
        limit: 1,
        ..against_dock
    };
    let (rows, total, _) = repo
        .list_repos(&account.id, AccountListKind::Starred, &second_row)
        .await
        .unwrap();
    assert_eq!((rows.len(), total), (1, 4));
    assert_eq!(rows[0].state, AccountRepoState::InDock);
}

#[tokio::test]
async fn without_a_dock_existing_repositories_are_in_the_library() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let root = tempfile::tempdir().unwrap();
    let requested = dock(&db, "requested", &root).await;
    let elsewhere = dock(&db, "elsewhere", &root).await;
    let library = seed_library(&db, &requested.id, &elsewhere.id).await;
    let account = seeded_account(&db).await;

    let (rows, total, counts) = repo
        .list_repos(
            &account.id,
            AccountListKind::Starred,
            &AccountRepoQuery {
                // Without a dock the flag has nothing to act on and is ignored.
                only_actionable: true,
                ..AccountRepoQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!((total, counts), (4, None));
    assert_eq!(
        by_lower_name(rows.clone()),
        vec![
            ("octocat/brandnew".to_string(), AccountRepoState::New),
            ("octocat/indock".to_string(), AccountRepoState::InLibrary),
            ("octocat/nodock".to_string(), AccountRepoState::InLibrary),
            ("octocat/otherdock".to_string(), AccountRepoState::InLibrary),
        ]
    );
    assert!(rows.iter().all(|row| row.in_dock.is_none()));
    assert_eq!(
        rows.iter()
            .map(|row| row.repo_id.as_deref())
            .collect::<Vec<_>>(),
        vec![
            None,
            Some(library.same_identity_older.id.as_str()),
            Some(library.in_no_dock.id.as_str()),
            Some(library.in_other_dock.id.as_str()),
        ],
        "without a dock the oldest row of an identity is reported"
    );
}

#[tokio::test]
async fn listing_an_unknown_account_is_not_found() {
    let db = setup_test_db().await;
    let account = db
        .account_repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();

    // A list that was never synced is simply empty.
    let (rows, total, counts) = db
        .account_repo
        .list_repos(
            &account.id,
            AccountListKind::Watched,
            &AccountRepoQuery::default(),
        )
        .await
        .unwrap();
    assert_eq!((rows.len(), total, counts), (0, 0, None));

    let result = db
        .account_repo
        .list_repos(
            "00000000-0000-0000-0000-000000000000",
            AccountListKind::Starred,
            &AccountRepoQuery::default(),
        )
        .await;
    assert!(
        matches!(result, Err(DbError::NotFound(_))),
        "got {result:?}"
    );
}

#[tokio::test]
async fn an_empty_list_counts_nothing_against_a_dock() {
    let db = setup_test_db().await;
    let root = tempfile::tempdir().unwrap();
    let requested = dock(&db, "requested", &root).await;
    let account = db
        .account_repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();
    let against_dock = AccountRepoQuery {
        dock_id: Some(requested.id.clone()),
        ..AccountRepoQuery::default()
    };
    let kind = AccountListKind::Starred;

    // Never synced: the page is empty, and the counts answer the dock.
    let (rows, total, counts) = db
        .account_repo
        .list_repos(&account.id, kind, &against_dock)
        .await
        .unwrap();
    assert!(rows.is_empty());
    assert_eq!(total, 0);
    assert_eq!(
        counts,
        Some(AccountRepoCounts::default()),
        "a dock asked for counts, and an empty list has none to count"
    );

    // Synced to an empty list: the same answer.
    db.account_repo
        .replace_list(&account.id, kind, "2026-12-23 10:00:00", &[], false)
        .await
        .unwrap();
    let (_, total, counts) = db
        .account_repo
        .list_repos(&account.id, kind, &against_dock)
        .await
        .unwrap();
    assert_eq!((total, counts), (0, Some(AccountRepoCounts::default())));

    // Without a dock there are no counts, empty list or not.
    let (_, total, counts) = db
        .account_repo
        .list_repos(&account.id, kind, &AccountRepoQuery::default())
        .await
        .unwrap();
    assert_eq!((total, counts), (0, None));
}

#[tokio::test]
async fn find_identities_matches_lowercase_keys_within_the_platform() {
    let db = setup_test_db().await;
    let root = tempfile::tempdir().unwrap();
    let requested = dock(&db, "requested", &root).await;
    let elsewhere = dock(&db, "elsewhere", &root).await;
    let library = seed_library(&db, &requested.id, &elsewhere.id).await;
    let on_gitlab = library_repo(&db, "https://gitlab.com/octocat/InDock", &[]).await;
    let keys = vec![
        ("octocat".to_string(), "indock".to_string()),
        ("octocat".to_string(), "brandnew".to_string()),
    ];

    let github = db
        .account_repo
        .find_identities("github", &keys)
        .await
        .unwrap();
    assert_eq!(
        github.keys().collect::<Vec<_>>(),
        vec!["octocat/indock"],
        "a key without a match is absent"
    );
    let ids: Vec<&str> = github["octocat/indock"]
        .iter()
        .map(|repo| repo.id.as_str())
        .collect();
    assert_eq!(
        ids,
        vec![
            library.same_identity_older.id.as_str(),
            library.in_requested_dock.id.as_str()
        ],
        "every match is returned, oldest first although it was created last"
    );
    assert!(
        !ids.contains(&on_gitlab.id.as_str()),
        "a repository of another platform never matches"
    );

    let gitlab = db
        .account_repo
        .find_identities("gitlab", &keys)
        .await
        .unwrap();
    assert_eq!(
        gitlab.keys().collect::<Vec<_>>(),
        vec!["octocat/indock"],
        "the same names on another platform are a different identity"
    );

    assert!(db
        .account_repo
        .find_identities("github", &[])
        .await
        .unwrap()
        .is_empty());
}

#[tokio::test]
async fn find_identities_matches_when_either_part_differs_in_case() {
    let db = setup_test_db().await;
    let owner_lower = library_repo(&db, "https://github.com/octoCat/Linguist.git", &[]).await;
    let repo_lower = library_repo(&db, "https://github.com/octocat/linguist", &[]).await;
    let keys = vec![("octocat".to_string(), "linguist".to_string())];

    let found = db
        .account_repo
        .find_identities("github", &keys)
        .await
        .unwrap();
    assert_eq!(found.keys().collect::<Vec<_>>(), vec!["octocat/linguist"]);
    let ids: Vec<&str> = found["octocat/linguist"]
        .iter()
        .map(|repo| repo.id.as_str())
        .collect();
    assert_eq!(ids.len(), 2, "both repository rows match the same identity");
    assert!(ids.contains(&owner_lower.id.as_str()));
    assert!(ids.contains(&repo_lower.id.as_str()));
}

#[tokio::test]
async fn find_identities_orders_several_matches_by_creation_time() {
    let db = setup_test_db().await;
    let newest = library_repo(&db, "https://github.com/dup/app.git", &[]).await;
    let oldest = library_repo(&db, "https://github.com/Dup/App", &[]).await;
    let middle = library_repo(&db, "https://github.com/dup/APP", &[]).await;
    // Created within the same second: pin their order explicitly.
    set_created_at(&db.db, &newest.id, "2026-03-01 00:00:00").await;
    set_created_at(&db.db, &oldest.id, "2026-01-01 00:00:00").await;
    set_created_at(&db.db, &middle.id, "2026-02-01 00:00:00").await;

    let found = db
        .account_repo
        .find_identities("github", &[("dup".to_string(), "app".to_string())])
        .await
        .unwrap();
    assert_eq!(
        found["dup/app"]
            .iter()
            .map(|repo| repo.id.as_str())
            .collect::<Vec<_>>(),
        vec![oldest.id.as_str(), middle.id.as_str(), newest.id.as_str()],
        "all three rows are returned, oldest first"
    );
}

// Batch insert: verify that chunked batch INSERT produces the same result
// as individual inserts would.

#[tokio::test]
async fn batch_insert_writes_all_entries_across_chunk_boundaries() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();

    // 120 entries: more than two 50-row chunks, so the batch path splits
    // the work across at least three INSERT statements.
    let entries: Vec<AccountRepoEntry> = (0..120)
        .map(|i| entry(i, &format!("octocat/repo-{i:03}"), None))
        .collect();
    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &entries,
        false,
    )
    .await
    .unwrap();

    // The item_count is the number of rows actually written.
    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists[0].item_count,
        120
    );

    // Every entry is present and the total matches.
    let (_, total, _) = repo
        .list_repos(
            &account.id,
            AccountListKind::Starred,
            &AccountRepoQuery {
                limit: 500,
                ..AccountRepoQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(total, 120);

    // No rows were lost: the table holds exactly the 120 entries.
    assert_eq!(
        rows_of(&db.db, "platform_account_repos", &account.id).await,
        120
    );
}

#[tokio::test]
async fn batch_insert_deduplicates_by_remote_id_across_chunks() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let account = repo
        .upsert_account(&upsert("octocat", 1, TOKEN, None))
        .await
        .unwrap();

    // 60 unique entries (2 chunks) plus 10 duplicates of existing remote
    // ids scattered through the list: the first occurrence wins, and
    // the count is the number of unique remote ids.
    let mut entries: Vec<AccountRepoEntry> = (0..60)
        .map(|i| entry(i, &format!("octocat/repo-{i:03}"), None))
        .collect();
    for i in 0..10 {
        entries.push(entry(i, &format!("octocat/dup-{i:03}"), None));
    }
    // Shuffle the duplicates into the middle so they span chunks.
    entries.swap(50, 60);
    entries.swap(51, 61);

    repo.replace_list(
        &account.id,
        AccountListKind::Starred,
        "2026-12-23 10:00:00",
        &entries,
        false,
    )
    .await
    .unwrap();

    assert_eq!(
        repo.get_account(&account.id).await.unwrap().unwrap().lists[0].item_count,
        60,
        "duplicates are counted once"
    );
    assert_eq!(
        rows_of(&db.db, "platform_account_repos", &account.id).await,
        60
    );

    // The first occurrence of each remote id wins.
    let (rows, total, _) = repo
        .list_repos(
            &account.id,
            AccountListKind::Starred,
            &AccountRepoQuery {
                limit: 500,
                ..AccountRepoQuery::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(total, 60);
    let names: std::collections::HashSet<&str> =
        rows.iter().map(|r| r.full_name.as_str()).collect();
    assert!(
        names.contains("octocat/repo-000"),
        "the first occurrence of remote_id 0 is kept"
    );
    assert!(
        !names.contains("octocat/dup-000"),
        "the duplicate of remote_id 0 is dropped"
    );
}

// T1-A10

#[tokio::test]
async fn factory_reset_empties_the_account_tables() {
    let db = setup_test_db().await;
    let repo = &db.account_repo;
    let first = repo
        .upsert_account(&upsert("first", 1, TOKEN, None))
        .await
        .unwrap();
    let second = repo
        .upsert_account(&upsert("second", 2, TOKEN, None))
        .await
        .unwrap();
    for (account, kind) in [
        (&first, AccountListKind::Starred),
        (&first, AccountListKind::Watched),
        (&second, AccountListKind::Watched),
    ] {
        repo.replace_list(
            &account.id,
            kind,
            "2026-12-23 10:00:00",
            &[entry(1, "octocat/hello-world", None)],
            false,
        )
        .await
        .unwrap();
    }
    for table in [
        "platform_accounts",
        "platform_account_lists",
        "platform_account_repos",
    ] {
        assert!(
            scalar(&db.db, &format!("SELECT COUNT(*) AS value FROM {table}")).await > 0,
            "{table} is populated before the reset"
        );
    }

    db.settings_repo.factory_reset().await.unwrap();

    for table in [
        "platform_accounts",
        "platform_account_lists",
        "platform_account_repos",
    ] {
        assert_eq!(
            scalar(&db.db, &format!("SELECT COUNT(*) AS value FROM {table}")).await,
            0,
            "{table} is empty after the reset"
        );
    }
    assert!(repo.list_accounts().await.unwrap().is_empty());
}

// T1-A11

#[test]
fn only_github_has_an_account_provider() {
    assert_eq!(ACCOUNT_PLATFORMS, ["github"]);
    let config = AccountClientConfig::default();
    assert_eq!(
        create_account_provider("github", &config)
            .expect("github has an account implementation")
            .platform(),
        "github"
    );
    assert!(create_account_provider("gitlab", &config).is_none());
    assert!(create_account_provider("", &config).is_none());

    let broken_proxy = AccountClientConfig {
        proxy: Some("not a proxy address".to_string()),
        ..AccountClientConfig::default()
    };
    assert!(
        create_account_provider("github", &broken_proxy).is_none(),
        "a client that cannot be built is not handed out"
    );
}
