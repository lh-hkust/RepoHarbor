// CT1 collections-core acceptance tests (scenarios C1-A2 .. C1-A10 of
// the repo-collections-20261230 package).
//
// Everything runs against an in-memory SQLite database with the full
// migration chain applied: no backend, no network, no file system
// writes (INV-RC-1). The git repositories, sync items and docks the
// scenarios need are inserted through raw SQL so the assertions stay
// independent of the code under test.

use repoharbor_core::config::{Config, ConfigLlm, ConfigSettings, GroupPresence, MergeMode};
use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    CollectionRepo, ConfigRepo, GitRepoRepo, SettingsRepo, SyncItemRepo,
};
use repoharbor_core::error::DbError;
// The bound names come from the facade — the import path CT2 and CT3
// will use for the collection domain types.
use repoharbor_core::repository::{AddReposOutcome, CollectionPatch};
use repoharbor_core::repository::{
    CollectionRepository, ConfigRepository, GitRepoRepository, SettingsRepository,
    SyncItemRepository,
};
use sea_orm::{ConnectionTrait, Database, DatabaseConnection, Statement};
use sea_orm_migration::MigratorTrait;

async fn setup() -> DatabaseConnection {
    let db = Database::connect("sqlite::memory:").await.unwrap();
    Migrator::up(&db, None).await.unwrap();
    db
}

fn ids(values: &[&str]) -> Vec<String> {
    values.iter().map(|v| v.to_string()).collect()
}

fn patch_name(name: &str) -> CollectionPatch {
    CollectionPatch {
        name: Some(name.to_string()),
        ..Default::default()
    }
}

fn patch_parent(parent: Option<&str>) -> CollectionPatch {
    CollectionPatch {
        parent_id: Some(parent.map(str::to_string)),
        ..Default::default()
    }
}

fn patch_position(position: i32) -> CollectionPatch {
    CollectionPatch {
        position: Some(position),
        ..Default::default()
    }
}

fn utc(year: i32, month: u32, day: u32, hour: u32, minute: u32) -> chrono::DateTime<chrono::Utc> {
    use chrono::TimeZone;
    chrono::Utc
        .with_ymd_and_hms(year, month, day, hour, minute, 0)
        .unwrap()
}

async fn insert_repo(db: &DatabaseConnection, id: &str) {
    db.execute_unprepared(&format!(
        "INSERT INTO git_repositories (id, url, owner, repo) \
         VALUES ('{id}', 'https://github.com/owner/{id}', 'owner', '{id}')"
    ))
    .await
    .unwrap();
}

fn sql_opt(value: Option<&str>) -> String {
    match value {
        Some(v) => format!("'{v}'"),
        None => "NULL".to_string(),
    }
}

#[allow(clippy::too_many_arguments)]
async fn insert_item(
    db: &DatabaseConnection,
    id: &str,
    repo_id: &str,
    last_status: Option<&str>,
    last_synced_at: Option<&str>,
    storage_size: i64,
    paused: bool,
) {
    let status = sql_opt(last_status);
    let synced = sql_opt(last_synced_at);
    db.execute_unprepared(&format!(
        "INSERT INTO sync_items (id, source_url, repo_url, repo_id, last_status, last_synced_at, storage_size, paused) \
         VALUES ('{id}', 'https://github.com/owner/{repo_id}.git', 'https://github.com/owner/{repo_id}.git', \
         '{repo_id}', {status}, {synced}, {storage_size}, {})",
        i64::from(paused)
    ))
    .await
    .unwrap();
}

async fn insert_running_task(db: &DatabaseConnection, id: &str, item_id: &str) {
    db.execute_unprepared(&format!(
        "INSERT INTO sync_tasks (id, sync_item_id, status, started_at) \
         VALUES ('{id}', '{item_id}', 'running', '2026-12-30 00:00:00')"
    ))
    .await
    .unwrap();
}

async fn insert_dock_membership(db: &DatabaseConnection, dock_id: &str, repo_id: &str) {
    db.execute_unprepared(&format!(
        "INSERT INTO docks (id, name, root_path) VALUES ('{dock_id}', 'dock {dock_id}', '/tmp/repoharbor-{dock_id}')"
    ))
    .await
    .unwrap();
    db.execute_unprepared(&format!(
        "INSERT INTO dock_repositories (dock_id, repo_id) VALUES ('{dock_id}', '{repo_id}')"
    ))
    .await
    .unwrap();
}

async fn count_where(db: &DatabaseConnection, table: &str, condition: &str) -> i64 {
    let rows = db
        .query_all_raw(Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            format!("SELECT COUNT(*) AS cnt FROM {table} WHERE {condition}"),
        ))
        .await
        .unwrap();
    rows[0].try_get("", "cnt").unwrap()
}

async fn count_all(db: &DatabaseConnection, table: &str) -> i64 {
    count_where(db, table, "1 = 1").await
}

/// Every row of `table` as its debug rendering, in a deterministic
/// order — used to prove content, not just counts, survived an
/// operation.
async fn dump_rows(db: &DatabaseConnection, table: &str, order_by: &str) -> Vec<String> {
    db.query_all_raw(Statement::from_string(
        sea_orm::DatabaseBackend::Sqlite,
        format!("SELECT * FROM {table} ORDER BY {order_by}"),
    ))
    .await
    .unwrap()
    .into_iter()
    .map(|row| format!("{row:?}"))
    .collect()
}

async fn total_changes(db: &DatabaseConnection) -> i64 {
    let rows = db
        .query_all_raw(Statement::from_string(
            sea_orm::DatabaseBackend::Sqlite,
            "SELECT total_changes() AS cnt".to_string(),
        ))
        .await
        .unwrap();
    rows[0].try_get("", "cnt").unwrap()
}

/// All user tables, for whole-database row-count snapshots.
const ALL_TABLES: [&str; 21] = [
    "collections",
    "repo_collections",
    "destinations",
    "dock_repositories",
    "docks",
    "folder_groups",
    "git_repositories",
    "notifications",
    "platform_account_lists",
    "platform_account_repos",
    "platform_accounts",
    "platform_tokens",
    "repo_storage_snapshots",
    "root_directories",
    "run_logs",
    "schedules",
    "settings",
    "storage_snapshots",
    "storage_stats_cache",
    "sync_items",
    "sync_tasks",
];

async fn snapshot_row_counts(db: &DatabaseConnection) -> Vec<(String, i64)> {
    let mut counts = Vec::new();
    for table in ALL_TABLES {
        counts.push((table.to_string(), count_all(db, table).await));
    }
    counts
}

// ---------------------------------------------------------------------------
// C1-A2: creation validation
// ---------------------------------------------------------------------------

#[tokio::test]
async fn create_validates_name_bounds_and_stores_trimmed() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let empty = repo.create("", None).await;
    assert!(
        matches!(empty, Err(DbError::Validation(_))),
        "an empty name must be rejected"
    );
    let blank = repo.create("   ", None).await;
    assert!(
        matches!(blank, Err(DbError::Validation(_))),
        "a name that trims to nothing must be rejected"
    );
    let too_long = repo.create(&"a".repeat(65), None).await;
    assert!(
        matches!(too_long, Err(DbError::Validation(_))),
        "a 65-character name must be rejected"
    );

    // 64 characters survive trimming and are stored trimmed.
    let raw = format!("{}  ", "b".repeat(62));
    let created = repo.create(&raw, None).await.unwrap();
    assert_eq!(created.name, "b".repeat(62));
    assert_eq!(created.parent_id, None);
    assert_eq!(created.position, 0, "the first root appends at slot 0");
}

#[tokio::test]
async fn create_rejects_case_insensitive_sibling_conflict() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    repo.create("Alpha", None).await.unwrap();
    let exact = repo.create("Alpha", None).await;
    assert!(
        matches!(exact, Err(DbError::Conflict(_))),
        "an exact sibling name must conflict"
    );
    let case_flipped = repo.create("alpha", None).await;
    assert!(
        matches!(case_flipped, Err(DbError::Conflict(_))),
        "a case-flipped sibling name must conflict"
    );

    // The same name is fine under a different parent.
    let other = repo.create("Beta", None).await.unwrap();
    repo.create("alpha", Some(&other.id)).await.unwrap();
}

#[tokio::test]
async fn create_rejects_unknown_parent() {
    let db = setup().await;
    let repo = CollectionRepo::new(db);

    let result = repo.create("orphan", Some("no-such-fleet")).await;
    assert!(
        matches!(result, Err(DbError::NotFound(_))),
        "a missing parent must be rejected with NotFound"
    );
}

#[tokio::test]
async fn create_rejects_depth_beyond_ten() {
    let db = setup().await;
    let repo = CollectionRepo::new(db);

    // The root sits at depth 0; ten nested children reach depth 10.
    let mut parent: Option<String> = None;
    for level in 0..=10 {
        let created = repo
            .create(&format!("level-{level}"), parent.as_deref())
            .await
            .unwrap();
        parent = Some(created.id);
    }

    let too_deep = repo.create("level-11", parent.as_deref()).await;
    assert!(
        matches!(too_deep, Err(DbError::Validation(_))),
        "depth 11 must be rejected"
    );
}

// ---------------------------------------------------------------------------
// C1-A3: hierarchy safety
// ---------------------------------------------------------------------------

#[tokio::test]
async fn update_rejects_self_and_descendant_parents() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let root = repo.create("root", None).await.unwrap();
    let child = repo.create("child", Some(&root.id)).await.unwrap();
    let grandchild = repo.create("grandchild", Some(&child.id)).await.unwrap();

    let self_parent = repo.update(&root.id, patch_parent(Some(&root.id))).await;
    assert!(
        matches!(self_parent, Err(DbError::Validation(_))),
        "parent = self must be rejected"
    );
    let child_parent = repo.update(&root.id, patch_parent(Some(&child.id))).await;
    assert!(
        matches!(child_parent, Err(DbError::Validation(_))),
        "parent = direct child must be rejected"
    );
    let descendant_parent = repo
        .update(&root.id, patch_parent(Some(&grandchild.id)))
        .await;
    assert!(
        matches!(descendant_parent, Err(DbError::Validation(_))),
        "parent = deeper descendant must be rejected"
    );

    // The tree is unchanged after the rejections.
    assert_eq!(repo.get(&root.id).await.unwrap().unwrap().parent_id, None);
    assert_eq!(
        repo.get(&child.id)
            .await
            .unwrap()
            .unwrap()
            .parent_id
            .as_deref(),
        Some(root.id.as_str())
    );
    assert_eq!(
        repo.get(&grandchild.id)
            .await
            .unwrap()
            .unwrap()
            .parent_id
            .as_deref(),
        Some(child.id.as_str())
    );
}

#[tokio::test]
async fn update_rejects_move_exceeding_depth_limit() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    // Chain A: a0..a9, so a9 sits at depth 9.
    let mut a_tip = repo.create("a0", None).await.unwrap();
    for level in 1..=9 {
        a_tip = repo
            .create(&format!("a{level}"), Some(&a_tip.id))
            .await
            .unwrap();
    }
    // Chain B: b0 with one child, so the subtree height is 1.
    let b0 = repo.create("b0", None).await.unwrap();
    let b1 = repo.create("b1", Some(&b0.id)).await.unwrap();

    // Under a9 the deepest node (b1) would land at depth 11.
    let rejected = repo.update(&b0.id, patch_parent(Some(&a_tip.id))).await;
    assert!(
        matches!(rejected, Err(DbError::Validation(_))),
        "a move that pushes a descendant past depth 10 must be rejected"
    );

    // Under a8 b1 lands exactly at depth 10 and the move succeeds.
    let parent_of_a9 = repo
        .get(&a_tip.id)
        .await
        .unwrap()
        .unwrap()
        .parent_id
        .unwrap();
    let moved = repo
        .update(&b0.id, patch_parent(Some(&parent_of_a9)))
        .await
        .unwrap();
    assert_eq!(moved.parent_id.as_deref(), Some(parent_of_a9.as_str()));
    assert_eq!(
        repo.get(&b1.id)
            .await
            .unwrap()
            .unwrap()
            .parent_id
            .as_deref(),
        Some(b0.id.as_str()),
        "descendants follow the moved node"
    );
}

#[tokio::test]
async fn update_move_keeps_descendant_hierarchy_and_counts() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    for id in ["r-c", "r-b", "r-d"] {
        insert_repo(&db, id).await;
    }
    // A > B > D, plus the standalone C. B holds r-b, D holds r-d, C
    // holds r-c.
    let a = repo.create("A", None).await.unwrap();
    let b = repo.create("B", Some(&a.id)).await.unwrap();
    let d = repo.create("D", Some(&b.id)).await.unwrap();
    let c = repo.create("C", None).await.unwrap();
    repo.add_repos(&b.id, &ids(&["r-b"])).await.unwrap();
    repo.add_repos(&d.id, &ids(&["r-d"])).await.unwrap();
    repo.add_repos(&c.id, &ids(&["r-c"])).await.unwrap();

    // Move B (with its child) under C.
    let moved = repo.update(&b.id, patch_parent(Some(&c.id))).await.unwrap();
    assert_eq!(moved.parent_id.as_deref(), Some(c.id.as_str()));

    let b_after = repo.get(&b.id).await.unwrap().unwrap();
    assert_eq!(b_after.repo_count, 1, "B keeps its direct member");
    assert_eq!(
        b_after.repo_count_recursive, 2,
        "B's recursive membership still includes D's member"
    );
    let d_after = repo.get(&d.id).await.unwrap().unwrap();
    assert_eq!(d_after.parent_id.as_deref(), Some(b.id.as_str()));
    assert_eq!(d_after.repo_count, 1);

    let c_after = repo.get(&c.id).await.unwrap().unwrap();
    assert_eq!(c_after.repo_count, 1, "C's direct member is still r-c");
    assert_eq!(
        c_after.repo_count_recursive, 3,
        "C now counts r-c, r-b and r-d recursively"
    );
    let a_after = repo.get(&a.id).await.unwrap().unwrap();
    assert_eq!(
        a_after.repo_count_recursive, 0,
        "A lost its whole subtree to the move"
    );
}

#[tokio::test]
async fn update_rejects_sibling_name_conflict_at_target_parent() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let p1 = repo.create("P1", None).await.unwrap();
    let p2 = repo.create("P2", None).await.unwrap();
    let mover = repo.create("Shared", Some(&p1.id)).await.unwrap();
    repo.create("shared", Some(&p2.id)).await.unwrap();

    let conflict = repo.update(&mover.id, patch_parent(Some(&p2.id))).await;
    assert!(
        matches!(conflict, Err(DbError::Conflict(_))),
        "moving onto a case-flipped sibling name must conflict"
    );

    // Renaming onto a sibling name of the same parent conflicts too.
    repo.create("Taken", Some(&p1.id)).await.unwrap();
    let rename = repo.update(&mover.id, patch_name("TAKEN")).await;
    assert!(
        matches!(rename, Err(DbError::Conflict(_))),
        "renaming onto a case-flipped sibling name must conflict"
    );
    // Renaming to a free name works.
    repo.update(&mover.id, patch_name("Renamed")).await.unwrap();
}

// ---------------------------------------------------------------------------
// C1-A4: batch membership
// ---------------------------------------------------------------------------

#[tokio::test]
async fn add_repos_is_idempotent_and_reports_added_and_skipped() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    for id in ["r1", "r2", "r3"] {
        insert_repo(&db, id).await;
    }
    let fleet = repo.create("fleet", None).await.unwrap();

    let first = repo
        .add_repos(&fleet.id, &ids(&["r1", "r2"]))
        .await
        .unwrap();
    assert_eq!(
        first,
        AddReposOutcome {
            added: 2,
            skipped: 0
        }
    );

    let again = repo
        .add_repos(&fleet.id, &ids(&["r1", "r2"]))
        .await
        .unwrap();
    assert_eq!(
        again,
        AddReposOutcome {
            added: 0,
            skipped: 2
        },
        "re-adding must skip both and write nothing"
    );

    let mixed = repo
        .add_repos(&fleet.id, &ids(&["r1", "r3"]))
        .await
        .unwrap();
    assert_eq!(
        mixed,
        AddReposOutcome {
            added: 1,
            skipped: 1
        }
    );

    assert_eq!(count_all(&db, "repo_collections").await, 3);
}

#[tokio::test]
async fn add_repos_rejects_batch_over_100_without_residue() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let batch: Vec<String> = (0..101).map(|i| format!("r{i}")).collect();
    let fleet = repo.create("fleet", None).await.unwrap();

    let result = repo.add_repos(&fleet.id, &batch).await;
    assert!(
        matches!(result, Err(DbError::Validation(_))),
        "101 repo ids must be rejected"
    );
    assert_eq!(
        count_all(&db, "repo_collections").await,
        0,
        "a rejected batch must leave no rows behind"
    );
}

#[tokio::test]
async fn remove_repos_rejects_batch_over_100() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());
    let fleet = repo.create("fleet", None).await.unwrap();

    let batch: Vec<String> = (0..101).map(|i| format!("r{i}")).collect();
    let result = repo.remove_repos(&fleet.id, &batch).await;
    assert!(
        matches!(result, Err(DbError::Validation(_))),
        "101 repo ids must be rejected on removal too"
    );
}

#[tokio::test]
async fn add_repos_rejects_unknown_repo_with_whole_batch_rollback() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    insert_repo(&db, "r1").await;
    let fleet = repo.create("fleet", None).await.unwrap();

    let result = repo.add_repos(&fleet.id, &ids(&["r1", "missing"])).await;
    assert!(
        matches!(result, Err(DbError::NotFound(_))),
        "an unknown repository must fail the whole batch"
    );
    assert_eq!(
        count_all(&db, "repo_collections").await,
        0,
        "the known repo id must not survive the rejected batch"
    );
}

#[tokio::test]
async fn membership_operations_reject_unknown_collection() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());
    insert_repo(&db, "r1").await;

    let add = repo.add_repos("no-such-fleet", &ids(&["r1"])).await;
    assert!(matches!(add, Err(DbError::NotFound(_))));
    let remove = repo.remove_repos("no-such-fleet", &ids(&["r1"])).await;
    assert!(matches!(remove, Err(DbError::NotFound(_))));
    let delete = repo.delete("no-such-fleet").await;
    assert!(matches!(delete, Err(DbError::NotFound(_))));
    let stats = repo.stats("no-such-fleet", &Default::default()).await;
    assert!(matches!(stats, Err(DbError::NotFound(_))));
}

#[tokio::test]
async fn remove_repos_treats_non_members_as_harmless() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    for id in ["r1", "r2"] {
        insert_repo(&db, id).await;
    }
    let fleet = repo.create("fleet", None).await.unwrap();
    repo.add_repos(&fleet.id, &ids(&["r1", "r2"]))
        .await
        .unwrap();

    // r3 was never a member; the removal still reports the one row it
    // deleted.
    let removed = repo
        .remove_repos(&fleet.id, &ids(&["r2", "r3"]))
        .await
        .unwrap();
    assert_eq!(removed, 1);
    assert_eq!(
        count_where(&db, "repo_collections", "repo_id = 'r2'").await,
        0
    );

    // Removing again is a harmless no-op.
    let again = repo.remove_repos(&fleet.id, &ids(&["r2"])).await.unwrap();
    assert_eq!(again, 0);
}

#[tokio::test]
async fn remove_repos_never_cascades_into_repos_or_sync_items() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    insert_repo(&db, "r1").await;
    insert_repo(&db, "r2").await;
    insert_item(
        &db,
        "i1",
        "r1",
        Some("success"),
        Some("2026-12-28 10:00:00"),
        120,
        false,
    )
    .await;
    insert_item(&db, "i2", "r1", Some("success"), None, 30, false).await;

    let fleet = repo.create("fleet", None).await.unwrap();
    let other = repo.create("other", None).await.unwrap();
    repo.add_repos(&fleet.id, &ids(&["r1"])).await.unwrap();
    repo.add_repos(&other.id, &ids(&["r1"])).await.unwrap();

    let repos_before = dump_rows(&db, "git_repositories", "id").await;
    let items_before = dump_rows(&db, "sync_items", "id").await;

    repo.remove_repos(&fleet.id, &ids(&["r1"])).await.unwrap();

    // INV-RC-5: only the membership row went away.
    assert_eq!(dump_rows(&db, "git_repositories", "id").await, repos_before);
    assert_eq!(dump_rows(&db, "sync_items", "id").await, items_before);
    assert_eq!(
        count_where(&db, "repo_collections", "repo_id = 'r1'").await,
        1,
        "the other fleet's membership must survive"
    );
}

// ---------------------------------------------------------------------------
// C1-A5: delete with child promotion (INV-RC-2)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn delete_collection_promotes_children_and_releases_members() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    for id in ["r-x", "r-c1", "r-c2", "r-keep"] {
        insert_repo(&db, id).await;
    }
    insert_item(
        &db,
        "i-x",
        "r-x",
        Some("success"),
        Some("2026-12-28 10:00:00"),
        100,
        false,
    )
    .await;
    insert_dock_membership(&db, "dock-1", "r-keep").await;

    // P is the root; X and S are its children; C1, C2 are X's children.
    let p = repo.create("P", None).await.unwrap();
    let x = repo.create("X", Some(&p.id)).await.unwrap();
    let s = repo.create("S", Some(&p.id)).await.unwrap();
    let c1 = repo.create("C1", Some(&x.id)).await.unwrap();
    let c2 = repo.create("C2", Some(&x.id)).await.unwrap();

    repo.add_repos(&x.id, &ids(&["r-x"])).await.unwrap();
    repo.add_repos(&c1.id, &ids(&["r-c1", "r-x"]))
        .await
        .unwrap();
    repo.add_repos(&c2.id, &ids(&["r-c2"])).await.unwrap();

    let repos_before = dump_rows(&db, "git_repositories", "id").await;
    let items_before = dump_rows(&db, "sync_items", "id").await;
    let docks_before = dump_rows(&db, "dock_repositories", "dock_id, repo_id").await;

    repo.delete(&x.id).await.unwrap();

    // X is gone together with its own membership rows.
    assert!(repo.get(&x.id).await.unwrap().is_none());
    assert_eq!(
        count_where(
            &db,
            "repo_collections",
            &format!("collection_id = '{}'", x.id)
        )
        .await,
        0,
        "the deleted fleet's membership rows must be released"
    );

    // Children were promoted to P, appended after P's remaining child S.
    let s_after = repo.get(&s.id).await.unwrap().unwrap();
    assert_eq!(s_after.parent_id.as_deref(), Some(p.id.as_str()));
    assert_eq!(s_after.position, 0);
    let c1_after = repo.get(&c1.id).await.unwrap().unwrap();
    assert_eq!(c1_after.parent_id.as_deref(), Some(p.id.as_str()));
    assert_eq!(c1_after.position, 1, "promoted children append at the end");
    let c2_after = repo.get(&c2.id).await.unwrap().unwrap();
    assert_eq!(c2_after.parent_id.as_deref(), Some(p.id.as_str()));
    assert_eq!(c2_after.position, 2);

    // The promoted children keep their own members.
    assert_eq!(c1_after.repo_count, 2, "C1 keeps both of its members");
    assert_eq!(c2_after.repo_count, 1);

    // INV-RC-2: repositories, sync items and dock memberships are
    // untouched, in content, not just in count.
    assert_eq!(dump_rows(&db, "git_repositories", "id").await, repos_before);
    assert_eq!(dump_rows(&db, "sync_items", "id").await, items_before);
    assert_eq!(
        dump_rows(&db, "dock_repositories", "dock_id, repo_id").await,
        docks_before
    );
}

#[tokio::test]
async fn delete_root_collection_promotes_children_to_root() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    // Two roots, R0 and X; X carries two children.
    let r0 = repo.create("R0", None).await.unwrap();
    let x = repo.create("X", None).await.unwrap();
    let c1 = repo.create("C1", Some(&x.id)).await.unwrap();
    let c2 = repo.create("C2", Some(&x.id)).await.unwrap();

    repo.delete(&x.id).await.unwrap();

    let r0_after = repo.get(&r0.id).await.unwrap().unwrap();
    assert_eq!(r0_after.position, 0, "the remaining root is first");
    let c1_after = repo.get(&c1.id).await.unwrap().unwrap();
    assert_eq!(
        c1_after.parent_id, None,
        "children of a deleted root become roots"
    );
    assert_eq!(c1_after.position, 1);
    let c2_after = repo.get(&c2.id).await.unwrap().unwrap();
    assert_eq!(c2_after.parent_id, None);
    assert_eq!(c2_after.position, 2);
}

// ---------------------------------------------------------------------------
// C1-A6: repository deletion cascade (INV-RC-3)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn git_repo_delete_clears_only_that_repositories_memberships() {
    let db = setup().await;
    let collections = CollectionRepo::new(db.clone());

    for id in ["r1", "r2"] {
        insert_repo(&db, id).await;
    }
    let fleet_a = collections.create("fleet-a", None).await.unwrap();
    let fleet_b = collections.create("fleet-b", None).await.unwrap();

    // r1 joins both fleets; r2 joins only fleet-a.
    collections
        .add_repos(&fleet_a.id, &ids(&["r1", "r2"]))
        .await
        .unwrap();
    collections
        .add_repos(&fleet_b.id, &ids(&["r1"]))
        .await
        .unwrap();

    let git_repo = GitRepoRepo::new(db.clone());
    git_repo.delete("r1").await.unwrap();

    assert_eq!(
        count_where(&db, "repo_collections", "repo_id = 'r1'").await,
        0,
        "every membership of the deleted repository must be gone (INV-RC-3)"
    );
    assert_eq!(
        count_where(&db, "repo_collections", "repo_id = 'r2'").await,
        1,
        "other repositories' memberships must be untouched"
    );
    assert_eq!(
        count_all(&db, "git_repositories").await,
        1,
        "only the deleted repository row is gone"
    );

    // Deleting a repository with no memberships stays a plain delete.
    git_repo.delete("r2").await.unwrap();
    assert_eq!(count_all(&db, "repo_collections").await, 0);
}

// ---------------------------------------------------------------------------
// C1-A7: direct and recursive counts with cross membership
// ---------------------------------------------------------------------------

#[tokio::test]
async fn counts_direct_and_recursive_with_cross_membership() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    for id in ["r-a", "r-b", "r-c"] {
        insert_repo(&db, id).await;
    }
    let c1 = repo.create("c1", None).await.unwrap();
    let c2 = repo.create("c2", Some(&c1.id)).await.unwrap();
    let c3 = repo.create("c3", Some(&c2.id)).await.unwrap();

    // r-a joins c1 and (through the nesting) also c3; r-b joins c2;
    // r-c joins c1 only.
    repo.add_repos(&c1.id, &ids(&["r-a", "r-c"])).await.unwrap();
    repo.add_repos(&c2.id, &ids(&["r-b"])).await.unwrap();
    repo.add_repos(&c3.id, &ids(&["r-a"])).await.unwrap();

    let c1_counted = repo.get(&c1.id).await.unwrap().unwrap();
    assert_eq!(c1_counted.repo_count, 2, "c1 directly holds r-a and r-c");
    assert_eq!(
        c1_counted.repo_count_recursive, 3,
        "c1 recursively holds r-a, r-c and r-b (distinct, cross membership collapsed)"
    );
    let c2_counted = repo.get(&c2.id).await.unwrap().unwrap();
    assert_eq!(c2_counted.repo_count, 1);
    assert_eq!(c2_counted.repo_count_recursive, 2);
    let c3_counted = repo.get(&c3.id).await.unwrap().unwrap();
    assert_eq!(c3_counted.repo_count, 1);
    assert_eq!(c3_counted.repo_count_recursive, 1);

    // list() reports the same counts.
    let listed = repo.list().await.unwrap();
    let listed_c1 = listed.iter().find(|c| c.id == c1.id).unwrap();
    assert_eq!(listed_c1.repo_count, 2);
    assert_eq!(listed_c1.repo_count_recursive, 3);
    assert_eq!(listed.len(), 3);
}

// ---------------------------------------------------------------------------
// C1-A8: sibling ordering
// ---------------------------------------------------------------------------

#[tokio::test]
async fn create_appends_and_positions_stay_stable() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let a = repo.create("a", None).await.unwrap();
    let b = repo.create("b", None).await.unwrap();
    let c = repo.create("c", None).await.unwrap();
    assert_eq!((a.position, b.position, c.position), (0, 1, 2));

    // Renaming a sibling must not reshuffle positions.
    repo.update(&b.id, patch_name("b-renamed")).await.unwrap();
    assert_eq!(repo.get(&a.id).await.unwrap().unwrap().position, 0);
    assert_eq!(repo.get(&b.id).await.unwrap().unwrap().position, 1);
    assert_eq!(repo.get(&c.id).await.unwrap().unwrap().position, 2);

    // Sibling positions are scoped to the parent: another parent's
    // children start at 0 again.
    let child = repo.create("child", Some(&a.id)).await.unwrap();
    assert_eq!(child.position, 0);
}

#[tokio::test]
async fn reorder_within_parent_inserts_and_shifts() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let a = repo.create("a", None).await.unwrap();
    let b = repo.create("b", None).await.unwrap();
    let c = repo.create("c", None).await.unwrap();

    // Move c to slot 0: c, a, b.
    repo.update(&c.id, patch_position(0)).await.unwrap();
    assert_eq!(repo.get(&c.id).await.unwrap().unwrap().position, 0);
    assert_eq!(repo.get(&a.id).await.unwrap().unwrap().position, 1);
    assert_eq!(repo.get(&b.id).await.unwrap().unwrap().position, 2);

    // Move a to the end (slot past the last index is clamped).
    repo.update(&a.id, patch_position(99)).await.unwrap();
    assert_eq!(repo.get(&c.id).await.unwrap().unwrap().position, 0);
    assert_eq!(repo.get(&b.id).await.unwrap().unwrap().position, 1);
    assert_eq!(repo.get(&a.id).await.unwrap().unwrap().position, 2);

    // Positions stay gapless after each rewrite.
    let positions: Vec<i32> = repo
        .list()
        .await
        .unwrap()
        .iter()
        .filter(|x| x.parent_id.is_none())
        .map(|x| x.position)
        .collect();
    assert_eq!(positions, vec![0, 1, 2]);
}

#[tokio::test]
async fn move_to_another_parent_appends_at_target_end() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let p1 = repo.create("p1", None).await.unwrap();
    let p2 = repo.create("p2", None).await.unwrap();
    let a = repo.create("a", Some(&p1.id)).await.unwrap();
    let b = repo.create("b", Some(&p1.id)).await.unwrap();
    let x = repo.create("x", Some(&p2.id)).await.unwrap();

    let moved = repo
        .update(&a.id, patch_parent(Some(&p2.id)))
        .await
        .unwrap();
    assert_eq!(moved.parent_id.as_deref(), Some(p2.id.as_str()));
    assert_eq!(moved.position, 1, "a appends after x");
    assert_eq!(repo.get(&x.id).await.unwrap().unwrap().position, 0);
    assert_eq!(
        repo.get(&b.id).await.unwrap().unwrap().position,
        0,
        "the vacated slot in the old parent closes up"
    );

    // An explicit slot takes effect on a cross-parent move too: a
    // returns to p2 at the head, shifting x back.
    let combined = CollectionPatch {
        parent_id: Some(Some(p2.id.clone())),
        position: Some(0),
        ..Default::default()
    };
    let moved_slot = repo.update(&a.id, combined).await.unwrap();
    assert_eq!(moved_slot.parent_id.as_deref(), Some(p2.id.as_str()));
    assert_eq!(
        moved_slot.position, 0,
        "the explicit slot inserts at the target parent's head"
    );
    assert_eq!(repo.get(&x.id).await.unwrap().unwrap().position, 1);
}

// ---------------------------------------------------------------------------
// C1-A9: factory reset
// ---------------------------------------------------------------------------

#[tokio::test]
async fn factory_reset_clears_both_collection_tables() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let fleet = repo.create("fleet", None).await.unwrap();
    insert_repo(&db, "r1").await;
    repo.add_repos(&fleet.id, &ids(&["r1"])).await.unwrap();
    assert_eq!(count_all(&db, "collections").await, 1);
    assert_eq!(count_all(&db, "repo_collections").await, 1);

    let settings = SettingsRepo::new(db.clone());
    settings.factory_reset().await.unwrap();

    assert_eq!(
        count_all(&db, "collections").await,
        0,
        "factory reset must empty collections"
    );
    assert_eq!(
        count_all(&db, "repo_collections").await,
        0,
        "factory reset must empty repo_collections"
    );
}

// ---------------------------------------------------------------------------
// C1-A10: stats aggregation
// ---------------------------------------------------------------------------

/// The C1-A10 fixture: a three-level nesting with cross membership.
///
/// ```text
/// c1
/// └─ c2
///    └─ c3
/// ```
///
/// - r_ok: member of c1 AND c3 — two successful items (150 bytes),
///   last synced 2026-12-28 13:00
/// - r_bad: member of c2 — one failed item (200 bytes), last synced
///   2026-12-29 08:00
/// - r_paused: member of c3 — one paused, never-synced item (10 bytes)
/// - r_active: member of c3 — one item with a running task (40 bytes),
///   last synced 2026-12-27 06:00
/// - r_empty: member of c3 — no sync items at all
struct StatsFixture {
    c1: String,
    c2: String,
    c3: String,
}

async fn stats_fixture(db: &DatabaseConnection, repo: &CollectionRepo) -> StatsFixture {
    for id in ["r-ok", "r-bad", "r-paused", "r-active", "r-empty"] {
        insert_repo(db, id).await;
    }
    let c1 = repo.create("c1", None).await.unwrap();
    let c2 = repo.create("c2", Some(&c1.id)).await.unwrap();
    let c3 = repo.create("c3", Some(&c2.id)).await.unwrap();

    repo.add_repos(&c1.id, &ids(&["r-ok"])).await.unwrap();
    repo.add_repos(&c2.id, &ids(&["r-bad"])).await.unwrap();
    // Cross membership: r-ok joins the deepest fleet as well.
    repo.add_repos(&c3.id, &ids(&["r-paused", "r-active", "r-empty", "r-ok"]))
        .await
        .unwrap();

    insert_item(
        db,
        "i-ok-1",
        "r-ok",
        Some("success"),
        Some("2026-12-28 12:00:00"),
        100,
        false,
    )
    .await;
    insert_item(
        db,
        "i-ok-2",
        "r-ok",
        Some("success"),
        Some("2026-12-28 13:00:00"),
        50,
        false,
    )
    .await;
    insert_item(
        db,
        "i-bad",
        "r-bad",
        Some("failed"),
        Some("2026-12-29 08:00:00"),
        200,
        false,
    )
    .await;
    insert_item(db, "i-paused", "r-paused", None, None, 10, true).await;
    insert_item(
        db,
        "i-active",
        "r-active",
        None,
        Some("2026-12-27 06:00:00"),
        40,
        false,
    )
    .await;
    insert_running_task(db, "t-active", "i-active").await;

    StatsFixture {
        c1: c1.id,
        c2: c2.id,
        c3: c3.id,
    }
}

async fn repo_summaries(
    db: &DatabaseConnection,
) -> std::collections::HashMap<String, repoharbor_core::models::RepoSummary> {
    let sync_items = SyncItemRepo::new(db.clone());
    SyncItemRepository::get_repo_summaries(&sync_items)
        .await
        .unwrap()
}

#[tokio::test]
async fn stats_aggregates_recursively_with_cross_membership() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());
    let fixture = stats_fixture(&db, &repo).await;
    let summaries = repo_summaries(&db).await;

    // The summaries come from the existing sync-item aggregation and
    // cover exactly the repositories with items.
    assert_eq!(summaries.len(), 4);
    assert!(!summaries.contains_key("r-empty"));

    let root = repo.stats(&fixture.c1, &summaries).await.unwrap();
    assert_eq!(root.id, fixture.c1);
    assert_eq!(root.repo_count, 1, "c1 directly holds r-ok");
    assert_eq!(
        root.repo_count_recursive, 5,
        "c1 recursively holds all five repositories, once each"
    );
    assert_eq!(root.total_size, 400, "100 + 50 + 200 + 10 + 40");
    assert_eq!(root.item_count, 5);
    assert_eq!(root.status_breakdown.success, 1);
    assert_eq!(root.status_breakdown.failed, 1);
    assert_eq!(root.status_breakdown.paused, 1);
    assert_eq!(root.status_breakdown.in_progress, 1);
    assert_eq!(root.status_breakdown.other, 1);
    assert_eq!(
        root.last_sync_at,
        Some(utc(2026, 12, 29, 8, 0)),
        "the latest completion across the subtree wins"
    );

    // The middle fleet holds r-bad directly; through c3 (its child) it
    // also reaches the leaf members, cross membership included.
    let middle = repo.stats(&fixture.c2, &summaries).await.unwrap();
    assert_eq!(middle.repo_count, 1);
    assert_eq!(
        middle.repo_count_recursive, 5,
        "c2 reaches all five repositories through c3, r-ok included once"
    );
    assert_eq!(middle.total_size, 400);
    assert_eq!(middle.item_count, 5);
    assert_eq!(
        middle.status_breakdown.success, 1,
        "r-ok joins c3, so c2 counts it recursively"
    );
    assert_eq!(middle.status_breakdown.failed, 1);
    assert_eq!(middle.status_breakdown.paused, 1);
    assert_eq!(middle.status_breakdown.in_progress, 1);
    assert_eq!(middle.status_breakdown.other, 1);
    assert_eq!(middle.last_sync_at, Some(utc(2026, 12, 29, 8, 0)));

    // The leaf counts its direct members directly: cross membership
    // brings r-ok in, counted once with all of its items.
    let leaf = repo.stats(&fixture.c3, &summaries).await.unwrap();
    assert_eq!(leaf.repo_count, 4);
    assert_eq!(leaf.repo_count_recursive, 4);
    assert_eq!(leaf.total_size, 200, "150 + 10 + 40");
    assert_eq!(leaf.item_count, 4);
    assert_eq!(leaf.status_breakdown.success, 1);
    assert_eq!(leaf.status_breakdown.paused, 1);
    assert_eq!(leaf.status_breakdown.in_progress, 1);
    assert_eq!(leaf.status_breakdown.other, 1);
    assert_eq!(leaf.status_breakdown.failed, 0);
    assert_eq!(leaf.last_sync_at, Some(utc(2026, 12, 28, 13, 0)));
}

#[tokio::test]
async fn stats_for_a_fleet_without_members_is_all_zeros() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    let fleet = repo.create("empty-fleet", None).await.unwrap();
    let stats = repo.stats(&fleet.id, &Default::default()).await.unwrap();

    assert_eq!(stats.id, fleet.id);
    assert_eq!(stats.repo_count, 0);
    assert_eq!(stats.repo_count_recursive, 0);
    assert_eq!(stats.total_size, 0);
    assert_eq!(stats.item_count, 0);
    assert_eq!(stats.status_breakdown.success, 0);
    assert_eq!(stats.status_breakdown.failed, 0);
    assert_eq!(stats.status_breakdown.paused, 0);
    assert_eq!(stats.status_breakdown.in_progress, 0);
    assert_eq!(stats.status_breakdown.other, 0);
    assert_eq!(stats.last_sync_at, None);
}

#[tokio::test]
async fn stats_performs_no_writes() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());
    let fixture = stats_fixture(&db, &repo).await;
    let summaries = repo_summaries(&db).await;

    let changes_before = total_changes(&db).await;
    let counts_before = snapshot_row_counts(&db).await;

    // Aggregate the whole subtree repeatedly.
    for id in [&fixture.c1, &fixture.c2, &fixture.c3] {
        repo.stats(id, &summaries).await.unwrap();
    }

    assert_eq!(
        total_changes(&db).await,
        changes_before,
        "stats must not modify a single row"
    );
    assert_eq!(
        snapshot_row_counts(&db).await,
        counts_before,
        "every table holds the same rows after the stats queries"
    );
}

// ---------------------------------------------------------------------------
// C1-A11: full config import clears membership rows (INV-RC-3)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn full_config_import_clears_repo_collections() {
    let db = setup().await;
    let collections = CollectionRepo::new(db.clone());

    // Fleet memberships exist before the import.
    for id in ["r1", "r2"] {
        insert_repo(&db, id).await;
    }
    let fleet = collections.create("fleet", None).await.unwrap();
    let other = collections.create("other", None).await.unwrap();
    collections
        .add_repos(&fleet.id, &ids(&["r1"]))
        .await
        .unwrap();
    collections
        .add_repos(&other.id, &ids(&["r2"]))
        .await
        .unwrap();
    assert_eq!(count_all(&db, "repo_collections").await, 2);

    // Rows of the tables the full import already cleans, so the
    // neighboring deletes are proven not to regress.
    insert_item(&db, "i-1", "r1", None, None, 0, false).await;
    insert_dock_membership(&db, "dock-1", "r1").await;
    db.execute_unprepared(
        "INSERT INTO run_logs (id, item_id, status, files_added, files_modified, files_deleted, started_at, created_at) \
         VALUES ('log-1', 'i-1', 'success', 0, 0, 0, '2026-12-30 00:00:00', '2026-12-30 00:00:00')",
    )
    .await
    .unwrap();

    // A full import rebuilds the repository set from scratch.
    let config = Config {
        schema_version: 4,
        settings: ConfigSettings::default(),
        root_directories: vec![],
        folder_groups: vec![],
        items: vec![],
        llm: ConfigLlm::default(),
        exported_at: None,
    };
    let config_repo = ConfigRepo::new(db.clone());
    config_repo
        .import_config(&config, MergeMode::Full, &GroupPresence::all_true())
        .await
        .unwrap();

    // INV-RC-3: no membership row survives the repositories it pointed
    // at.
    assert_eq!(
        count_all(&db, "repo_collections").await,
        0,
        "a full import must clear repo_collections with the repositories"
    );
    // The pre-existing cleanup behavior is unchanged.
    assert_eq!(count_all(&db, "git_repositories").await, 0);
    assert_eq!(count_all(&db, "dock_repositories").await, 0);
    assert_eq!(count_all(&db, "run_logs").await, 0);
    assert_eq!(count_all(&db, "sync_items").await, 0);
}

// ---------------------------------------------------------------------------
// C1-A12: promoted children keep their sibling order
// ---------------------------------------------------------------------------

#[tokio::test]
async fn delete_promotes_children_in_their_sibling_order() {
    let db = setup().await;
    let repo = CollectionRepo::new(db.clone());

    // X carries three children, created a, b, c — then reordered into
    // c, b, a so the user's order differs from the insertion order.
    let x = repo.create("X", None).await.unwrap();
    let a = repo.create("a", Some(&x.id)).await.unwrap();
    let b = repo.create("b", Some(&x.id)).await.unwrap();
    let c = repo.create("c", Some(&x.id)).await.unwrap();
    assert_eq!((a.position, b.position, c.position), (0, 1, 2));

    repo.update(&c.id, patch_position(0)).await.unwrap();
    repo.update(&a.id, patch_position(2)).await.unwrap();
    let shuffled = repo.get(&c.id).await.unwrap().unwrap().position;
    assert_eq!(shuffled, 0, "fixture: the children now run c, b, a");

    // A root sibling the promoted children must be appended after.
    let keep = repo.create("keep", None).await.unwrap();

    repo.delete(&x.id).await.unwrap();

    let keep_after = repo.get(&keep.id).await.unwrap().unwrap();
    assert_eq!(keep_after.position, 0);
    let c_after = repo.get(&c.id).await.unwrap().unwrap();
    let b_after = repo.get(&b.id).await.unwrap().unwrap();
    let a_after = repo.get(&a.id).await.unwrap().unwrap();
    assert_eq!(
        (c_after.position, b_after.position, a_after.position),
        (1, 2, 3),
        "the promoted children keep the reordered c, b, a sequence, not the insertion order"
    );
    for promoted in [c_after, b_after, a_after] {
        assert_eq!(promoted.parent_id, None);
    }
}
