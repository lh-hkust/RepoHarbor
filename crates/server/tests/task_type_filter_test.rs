mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::entity::sync_task;
use repoharbor_core::models::*;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::{EntityTrait, Set};
use std::sync::Arc;
use tower::ServiceExt;

struct TestFixture {
    state: Arc<AppState>,
    _dock_dir: tempfile::TempDir,
    source_item_id: String,
    source_task_id: String,
    release_task_id: String,
}

/// Creates one dock/repo pair with a source item and a release item, plus
/// one successful task per item. Task creation snapshots the item type into
/// runtime_config_snapshot, exactly like production task creation does.
async fn setup_source_and_release_tasks() -> TestFixture {
    let state = common::setup_test_state().await;
    let dock_dir = tempfile::tempdir().expect("failed to create temp dock dir");
    let dock = state
        .dock_repo
        .create(
            "type-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/typerepo.git", &[])
        .await
        .unwrap();

    let source_item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "source".to_string(),
            branch: "main".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    let release_item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "release".to_string(),
            branch: "".to_string(),
            source_path: "".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();

    let source_task = state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: source_item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 1,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();
    let release_task = state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: release_item.id.clone(),
            dock_id: Some(dock.id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 1,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    // The created tasks must carry the item type in their snapshots, exactly
    // like production task creation does; otherwise the filter tests below
    // would pass vacuously.
    assert_task_snapshot_item_type(&state, &source_item.id, &source_task.id, "source").await;
    assert_task_snapshot_item_type(&state, &release_item.id, &release_task.id, "release").await;

    TestFixture {
        state,
        _dock_dir: dock_dir,
        source_item_id: source_item.id,
        source_task_id: source_task.id,
        release_task_id: release_task.id,
    }
}

async fn assert_task_snapshot_item_type(
    state: &Arc<AppState>,
    item_id: &str,
    task_id: &str,
    expected: &str,
) {
    let tasks = state
        .sync_task_repo
        .list_by_item(item_id, 10)
        .await
        .unwrap();
    let task = tasks
        .iter()
        .find(|t| t.id == task_id)
        .unwrap_or_else(|| panic!("task {task_id} not found for item {item_id}"));
    let snapshot: serde_json::Value =
        serde_json::from_str(task.runtime_config_snapshot.as_deref().unwrap_or("null")).unwrap();
    assert_eq!(
        snapshot["item_type"].as_str(),
        Some(expected),
        "created task snapshot must record item_type {expected}"
    );
}

async fn list_tasks(state: &Arc<AppState>, query: &str) -> Vec<serde_json::Value> {
    let app = routes::create_router(state.clone());
    let uri = if query.is_empty() {
        "/api/sync-tasks".to_string()
    } else {
        format!("/api/sync-tasks?{query}")
    };
    let response = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(uri)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    json.get("tasks")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default()
}

/// Same as `list_tasks` but also surfaces the `total` field, so tests can
/// assert that the task_id deep-link filter scopes the count the pagination
/// UI displays, not just the returned rows.
async fn list_tasks_with_total(
    state: &Arc<AppState>,
    query: &str,
) -> (Vec<serde_json::Value>, i64) {
    let app = routes::create_router(state.clone());
    let uri = if query.is_empty() {
        "/api/sync-tasks".to_string()
    } else {
        format!("/api/sync-tasks?{query}")
    };
    let response = app
        .oneshot(
            Request::builder()
                .method("GET")
                .uri(uri)
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let tasks = json
        .get("tasks")
        .and_then(|t| t.as_array())
        .cloned()
        .unwrap_or_default();
    let total = json.get("total").and_then(|t| t.as_i64()).unwrap_or(-1);
    (tasks, total)
}

#[tokio::test]
async fn test_task_type_migrate_filter_returns_only_release_task() {
    let fixture = setup_source_and_release_tasks().await;
    let tasks = list_tasks(&fixture.state, "task_type=migrate").await;

    assert_eq!(
        tasks.len(),
        1,
        "migrate filter must return only the release task"
    );
    assert_eq!(tasks[0]["id"].as_str().unwrap(), fixture.release_task_id);
}

#[tokio::test]
async fn test_task_type_sync_filter_returns_only_source_task() {
    let fixture = setup_source_and_release_tasks().await;
    let tasks = list_tasks(&fixture.state, "task_type=sync").await;

    assert_eq!(
        tasks.len(),
        1,
        "sync filter must return only the source task"
    );
    assert_eq!(tasks[0]["id"].as_str().unwrap(), fixture.source_task_id);
}

#[tokio::test]
async fn test_task_type_raw_vocabulary_filters() {
    let fixture = setup_source_and_release_tasks().await;

    let source_tasks = list_tasks(&fixture.state, "task_type=source").await;
    assert_eq!(source_tasks.len(), 1);
    assert_eq!(
        source_tasks[0]["id"].as_str().unwrap(),
        fixture.source_task_id
    );

    let release_tasks = list_tasks(&fixture.state, "task_type=release").await;
    assert_eq!(release_tasks.len(), 1);
    assert_eq!(
        release_tasks[0]["id"].as_str().unwrap(),
        fixture.release_task_id
    );
}

#[tokio::test]
async fn test_task_type_filter_combines_with_status_filter() {
    let fixture = setup_source_and_release_tasks().await;

    // The source task is the only failed one, so the combined filter must
    // narrow down to exactly it.
    fixture
        .state
        .sync_task_repo
        .update_task_status(
            &fixture.source_task_id,
            "failed",
            Some(&chrono::Utc::now().to_rfc3339()),
            None,
            None,
            None,
            None,
            None,
            None,
        )
        .await
        .unwrap();

    let tasks = list_tasks(&fixture.state, "task_type=sync&status=failed").await;
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0]["id"].as_str().unwrap(), fixture.source_task_id);

    let migrate_failed = list_tasks(&fixture.state, "task_type=migrate&status=failed").await;
    assert!(
        migrate_failed.is_empty(),
        "no failed release task exists, migrate+failed must be empty"
    );
}

#[tokio::test]
async fn test_no_task_type_filter_returns_all_tasks() {
    let fixture = setup_source_and_release_tasks().await;
    let tasks = list_tasks(&fixture.state, "").await;

    let ids: Vec<&str> = tasks.iter().filter_map(|t| t["id"].as_str()).collect();
    assert_eq!(ids.len(), 2);
    assert!(ids.contains(&fixture.source_task_id.as_str()));
    assert!(ids.contains(&fixture.release_task_id.as_str()));
}

#[tokio::test]
async fn test_unknown_task_type_value_matches_nothing() {
    let fixture = setup_source_and_release_tasks().await;
    let tasks = list_tasks(&fixture.state, "task_type=wiki").await;

    assert!(
        tasks.is_empty(),
        "unknown task_type must yield an empty result instead of being silently ignored"
    );
}

// H17a (US-24a): the /tasks?task_id= deep link must filter the list down to
// exactly the referenced task row, scoping both the rows and the total the
// pagination UI displays, regardless of where the task sits.
#[tokio::test]
async fn test_task_id_filter_returns_exactly_that_task() {
    let fixture = setup_source_and_release_tasks().await;

    let (tasks, total) = list_tasks_with_total(
        &fixture.state,
        &format!("task_id={}", fixture.source_task_id),
    )
    .await;
    assert_eq!(
        tasks.len(),
        1,
        "task_id filter must return exactly the referenced task"
    );
    assert_eq!(tasks[0]["id"].as_str().unwrap(), fixture.source_task_id);
    assert_eq!(total, 1, "task_id filter must also scope the total count");

    let (tasks, total) = list_tasks_with_total(
        &fixture.state,
        &format!("task_id={}", fixture.release_task_id),
    )
    .await;
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0]["id"].as_str().unwrap(), fixture.release_task_id);
    assert_eq!(total, 1);
}

#[tokio::test]
async fn test_task_id_unknown_value_returns_nothing() {
    let fixture = setup_source_and_release_tasks().await;
    let (tasks, total) = list_tasks_with_total(&fixture.state, "task_id=no-such-task").await;

    assert!(
        tasks.is_empty(),
        "unknown task_id must yield an empty result so the deep link is honest about a missing task"
    );
    assert_eq!(total, 0);
}

// The no-task_id baseline must stay identical to the pre-H17a behavior.
#[tokio::test]
async fn test_no_task_id_param_returns_all_tasks() {
    let fixture = setup_source_and_release_tasks().await;
    let (tasks, total) = list_tasks_with_total(&fixture.state, "").await;

    let ids: Vec<&str> = tasks.iter().filter_map(|t| t["id"].as_str()).collect();
    assert_eq!(ids.len(), 2);
    assert_eq!(total, 2);
    assert!(ids.contains(&fixture.source_task_id.as_str()));
    assert!(ids.contains(&fixture.release_task_id.as_str()));
}

#[tokio::test]
async fn test_task_type_sync_includes_missing_snapshot_and_legacy_repo_values() {
    let fixture = setup_source_and_release_tasks().await;
    let dock_id = {
        let docks = fixture.state.dock_repo.list().await.unwrap();
        docks[0].id.clone()
    };

    // Insert raw rows that task creation can no longer produce today but
    // that still exist in real databases: a task whose snapshot was written
    // before the m20261209 item-type unification (legacy "repo" value) and
    // a task without any snapshot at all.
    insert_raw_task(
        &fixture.state,
        "legacy-repo-snapshot-task",
        &fixture.source_item_id,
        &dock_id,
        Some(r#"{"root_path":"/d","item_type":"repo"}"#.to_string()),
    )
    .await;
    insert_raw_task(
        &fixture.state,
        "null-snapshot-task",
        &fixture.source_item_id,
        &dock_id,
        None,
    )
    .await;

    // UI semantics: everything that is not a release task displays as
    // "sync", including legacy and snapshot-less history.
    let sync_tasks = list_tasks(&fixture.state, "task_type=sync").await;
    let ids: Vec<String> = sync_tasks
        .iter()
        .filter_map(|t| t["id"].as_str().map(String::from))
        .collect();
    assert!(
        ids.contains(&fixture.source_task_id),
        "source task counts as sync"
    );
    assert!(
        ids.contains(&"legacy-repo-snapshot-task".to_string()),
        "legacy 'repo' snapshot counts as sync"
    );
    assert!(
        ids.contains(&"null-snapshot-task".to_string()),
        "missing snapshot counts as sync"
    );
    assert!(!ids.contains(&fixture.release_task_id));

    // Raw 'source' vocabulary: strict source-or-legacy-repo match, the
    // snapshot-less task must not match.
    let source_tasks = list_tasks(&fixture.state, "task_type=source").await;
    let ids: Vec<String> = source_tasks
        .iter()
        .filter_map(|t| t["id"].as_str().map(String::from))
        .collect();
    assert!(ids.contains(&fixture.source_task_id));
    assert!(ids.contains(&"legacy-repo-snapshot-task".to_string()));
    assert!(!ids.contains(&"null-snapshot-task".to_string()));

    // Neither may leak into the release/migrate filters.
    let migrate_tasks = list_tasks(&fixture.state, "task_type=migrate").await;
    assert_eq!(migrate_tasks.len(), 1);
    assert_eq!(
        migrate_tasks[0]["id"].as_str().unwrap(),
        fixture.release_task_id
    );
}

async fn insert_raw_task(
    state: &Arc<AppState>,
    id: &str,
    item_id: &str,
    dock_id: &str,
    snapshot: Option<String>,
) {
    let now = chrono::Utc::now().to_rfc3339();
    let active = sync_task::ActiveModel {
        id: Set(id.to_string()),
        sync_item_id: Set(item_id.to_string()),
        dock_id: Set(Some(dock_id.to_string())),
        status: Set("success".to_string()),
        commit: Set(None),
        files_added: Set(0),
        files_modified: Set(0),
        files_deleted: Set(0),
        error_message: Set(None),
        started_at: Set(now.clone()),
        finished_at: Set(None),
        source: Set("manual".to_string()),
        cancel_requested: Set(false),
        progress_phase: Set(None),
        progress_current: Set(0),
        progress_total: Set(0),
        error_category: Set(None),
        runtime_config_snapshot: Set(snapshot),
        repo_name: Set(None),
        created_at: Set(now),
    };
    sync_task::Entity::insert(active)
        .exec(&state.db)
        .await
        .unwrap();
}
