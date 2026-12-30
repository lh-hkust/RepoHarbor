//! CT2 acceptance tests for the fleet (collection) routes — design 02
//! §4, scenarios C2-A1..C2-A9, plus the R7 delete-preview fleet count
//! (C4-A8). Everything runs against the real router with an in-memory
//! schema; no sync is ever triggered, which the delete test asserts as
//! INV-RC-1.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::{GitRepository, NewSyncItem};
use repoharbor_core::repository::{Collection, GitRepoRepository, SyncTaskRepository};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tower::ServiceExt;

/// Sends one request through a fresh router and returns status plus raw
/// body bytes (byte-level assertions are the point of the regression
/// red lines).
async fn send(
    state: &Arc<AppState>,
    method: &str,
    uri: &str,
    body: Option<String>,
) -> (StatusCode, Vec<u8>) {
    let app = routes::create_router(Arc::clone(state));
    let mut builder = Request::builder().method(method).uri(uri);
    if body.is_some() {
        builder = builder.header("content-type", "application/json");
    }
    let request = builder.body(Body::from(body.unwrap_or_default())).unwrap();
    let response = app.oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap()
        .to_vec();
    (status, bytes)
}

fn json_of(bytes: &[u8]) -> serde_json::Value {
    serde_json::from_slice(bytes).unwrap()
}

async fn create_fleet(state: &Arc<AppState>, name: &str, parent: Option<&str>) -> Collection {
    state.collection_repo.create(name, parent).await.unwrap()
}

async fn create_repo(state: &Arc<AppState>, url: &str) -> GitRepository {
    state.git_repo.create(url, &[]).await.unwrap()
}

/// Creates one synced sync item of `repo` in `dock` with the given size;
/// `update_status("success", ...)` also stamps `last_synced_at`.
async fn create_synced_item(
    state: &Arc<AppState>,
    repo_id: &str,
    dock_id: &str,
    size: i64,
) -> repoharbor_core::models::SyncItem {
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo_id.to_string(),
            dock_id: dock_id.to_string(),
            item_type: "source".to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: true,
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
    state
        .sync_item_repo
        .update_status(&item.id, "success", None, Some(size))
        .await
        .unwrap();
    state.sync_item_repo.get(&item.id).await.unwrap().unwrap()
}

fn error_code_of(json: &serde_json::Value) -> String {
    json["error_code"].as_str().unwrap().to_string()
}

fn category_of(json: &serde_json::Value) -> String {
    json["error_category"].as_str().unwrap().to_string()
}

// === C2-A1: GET /api/collections ===

#[tokio::test]
async fn list_collections_empty_library_answers_200_empty_array() {
    let state = common::setup_test_state().await;
    let (status, body) = send(&state, "GET", "/api/collections", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"[]".to_vec());
}

#[tokio::test]
async fn list_collections_returns_all_fields_and_both_counts() {
    let state = common::setup_test_state().await;
    let parent = create_fleet(&state, "Firmware", None).await;
    let child = create_fleet(&state, "Bootloader", Some(&parent.id)).await;
    let r1 = create_repo(&state, "https://github.com/o/firmware").await;
    let r2 = create_repo(&state, "https://github.com/o/bootloader").await;
    state
        .collection_repo
        .add_repos(&parent.id, std::slice::from_ref(&r1.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&child.id, std::slice::from_ref(&r2.id))
        .await
        .unwrap();

    let (status, body) = send(&state, "GET", "/api/collections", None).await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);

    let by_id: std::collections::HashMap<&str, &serde_json::Value> =
        arr.iter().map(|c| (c["id"].as_str().unwrap(), c)).collect();
    let parent_json = by_id.get(parent.id.as_str()).unwrap();
    let child_json = by_id.get(child.id.as_str()).unwrap();

    for (entry, fleet) in [(parent_json, &parent), (child_json, &child)] {
        assert_eq!(entry["id"].as_str().unwrap(), fleet.id);
        assert_eq!(entry["name"].as_str().unwrap(), fleet.name);
        assert_eq!(
            entry["position"].as_i64().unwrap(),
            i64::from(fleet.position)
        );
        assert!(
            entry["created_at"].is_string(),
            "created_at must be present"
        );
        assert!(
            entry["updated_at"].is_string(),
            "updated_at must be present"
        );
    }
    assert_eq!(parent_json["parent_id"].as_null(), Some(()));
    assert_eq!(child_json["parent_id"].as_str().unwrap(), parent.id);
    assert_eq!(parent_json["repo_count"].as_i64().unwrap(), 1);
    assert_eq!(parent_json["repo_count_recursive"].as_i64().unwrap(), 2);
    assert_eq!(child_json["repo_count"].as_i64().unwrap(), 1);
    assert_eq!(child_json["repo_count_recursive"].as_i64().unwrap(), 1);
}

// === C2-A2: POST /api/collections ===

#[tokio::test]
async fn create_collection_root_returns_201_with_body() {
    let state = common::setup_test_state().await;
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(r#"{"name":"Firmware"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let json = json_of(&body);
    assert!(!json["id"].as_str().unwrap().is_empty());
    assert_eq!(json["name"].as_str().unwrap(), "Firmware");
    assert_eq!(json["parent_id"].as_null(), Some(()));
    assert_eq!(json["position"].as_i64().unwrap(), 0);
    assert_eq!(json["repo_count"].as_i64().unwrap(), 0);
    assert_eq!(json["repo_count_recursive"].as_i64().unwrap(), 0);
}

#[tokio::test]
async fn create_collection_honors_parent_and_position() {
    let state = common::setup_test_state().await;
    let parent = create_fleet(&state, "parent", None).await;
    create_fleet(&state, "a", None).await;
    create_fleet(&state, "b", None).await;

    // A root create with an explicit position 0 lands in front of the
    // existing root siblings.
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(r#"{"name":"c","position":0}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(json_of(&body)["position"].as_i64().unwrap(), 0);

    // A nested create with parent_id lands under that fleet.
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(format!(
            r#"{{"name":"child","parent_id":"{}","position":0}}"#,
            parent.id
        )),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let json = json_of(&body);
    assert_eq!(json["parent_id"].as_str().unwrap(), parent.id);
    assert_eq!(json["position"].as_i64().unwrap(), 0);

    let (_, list) = send(&state, "GET", "/api/collections", None).await;
    let arr = json_of(&list).as_array().unwrap().clone();
    let roots: Vec<&serde_json::Value> = arr.iter().filter(|c| c["parent_id"].is_null()).collect();
    let names: Vec<&str> = roots.iter().map(|c| c["name"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["c", "parent", "a", "b"]);
    let positions: Vec<i64> = roots
        .iter()
        .map(|c| c["position"].as_i64().unwrap())
        .collect();
    assert_eq!(positions, vec![0, 1, 2, 3]);
}

#[tokio::test]
async fn create_collection_duplicate_sibling_name_conflicts_case_insensitively() {
    let state = common::setup_test_state().await;
    create_fleet(&state, "Alpha", None).await;
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(r#"{"name":"alpha"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_name_conflict");
    assert_eq!(category_of(&json), "conflict");
    assert_eq!(json["status"].as_u64().unwrap(), 409);
}

#[tokio::test]
async fn create_collection_missing_parent_answers_404() {
    let state = common::setup_test_state().await;
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(r#"{"name":"orphan","parent_id":"no-such-parent"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_parent_not_found");
    assert_eq!(category_of(&json), "not_found");
    assert_eq!(json["status"].as_u64().unwrap(), 404);
}

/// Builds the deepest legal chain c1 (root, depth 0) … c11 (depth 10)
/// and returns its two ends: the root and the deepest fleet.
async fn deepest_chain(state: &Arc<AppState>) -> (Collection, Collection) {
    let root = create_fleet(state, "c1", None).await;
    let mut cursor = root.clone();
    for n in 2..=11 {
        cursor = create_fleet(state, &format!("c{n}"), Some(&cursor.id)).await;
    }
    (root, cursor)
}

#[tokio::test]
async fn create_collection_beyond_depth_answers_400() {
    let state = common::setup_test_state().await;
    let (_root, deepest) = deepest_chain(&state).await;
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections",
        Some(format!(r#"{{"name":"c12","parent_id":"{}"}}"#, deepest.id)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_depth_exceeded");
    assert_eq!(category_of(&json), "validation");
    assert_eq!(json["status"].as_u64().unwrap(), 400);
}

#[tokio::test]
async fn create_collection_invalid_name_answers_400() {
    let state = common::setup_test_state().await;
    for name in ["", "   ", &"x".repeat(65)] {
        let (status, body) = send(
            &state,
            "POST",
            "/api/collections",
            Some(serde_json::json!({ "name": name }).to_string()),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "name {name:?}");
        let json = json_of(&body);
        assert_eq!(category_of(&json), "validation");
        assert_eq!(json["field"].as_str().unwrap(), "name");
        assert!(
            json.get("error_code").is_none(),
            "plain invalid names carry no error code"
        );
    }
    // 64 characters still pass.
    let (status, _) = send(
        &state,
        "POST",
        "/api/collections",
        Some(serde_json::json!({ "name": "y".repeat(64) }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}

// === C2-A3: PATCH /api/collections/:id ===

#[tokio::test]
async fn patch_collection_renames_and_returns_updated_fleet() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "old", None).await;
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", fleet.id),
        Some(r#"{"name":"renamed"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    assert_eq!(json["id"].as_str().unwrap(), fleet.id);
    assert_eq!(json["name"].as_str().unwrap(), "renamed");
    assert_eq!(json["parent_id"].as_null(), Some(()));
    // The name is persisted.
    let (_, list) = send(&state, "GET", "/api/collections", None).await;
    assert!(json_of(&list)
        .as_array()
        .unwrap()
        .iter()
        .any(|c| c["name"].as_str() == Some("renamed")));
}

#[tokio::test]
async fn patch_collection_moves_under_new_parent_and_back_to_root() {
    let state = common::setup_test_state().await;
    let a = create_fleet(&state, "a", None).await;
    let b = create_fleet(&state, "b", None).await;

    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", b.id),
        Some(format!(r#"{{"parent_id":"{}"}}"#, a.id)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["parent_id"].as_str().unwrap(), a.id);

    // An explicit null moves the fleet back to the root (double-Option).
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", b.id),
        Some(r#"{"parent_id":null}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["parent_id"].as_null(), Some(()));
}

#[tokio::test]
async fn patch_collection_reorders_siblings() {
    let state = common::setup_test_state().await;
    create_fleet(&state, "a", None).await;
    create_fleet(&state, "b", None).await;
    let c = create_fleet(&state, "c", None).await;
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", c.id),
        Some(r#"{"position":0}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["position"].as_i64().unwrap(), 0);

    let (_, list) = send(&state, "GET", "/api/collections", None).await;
    let arr = json_of(&list).as_array().unwrap().clone();
    let roots: Vec<&serde_json::Value> = arr.iter().filter(|x| x["parent_id"].is_null()).collect();
    let names: Vec<&str> = roots.iter().map(|x| x["name"].as_str().unwrap()).collect();
    assert_eq!(names, vec!["c", "a", "b"]);
}

#[tokio::test]
async fn patch_collection_cycle_answers_400() {
    let state = common::setup_test_state().await;
    let a = create_fleet(&state, "a", None).await;
    let b = create_fleet(&state, "b", Some(&a.id)).await;

    // Under its own descendant.
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", a.id),
        Some(format!(r#"{{"parent_id":"{}"}}"#, b.id)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_cycle");
    assert_eq!(category_of(&json), "validation");

    // Under itself.
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", a.id),
        Some(format!(r#"{{"parent_id":"{}"}}"#, a.id)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code_of(&json_of(&body)), "collection_cycle");
}

#[tokio::test]
async fn patch_collection_missing_answers_404() {
    let state = common::setup_test_state().await;
    let (status, body) = send(
        &state,
        "PATCH",
        "/api/collections/no-such",
        Some(r#"{"name":"x"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code_of(&json_of(&body)), "collection_not_found");
}

#[tokio::test]
async fn patch_collection_name_conflict_answers_409() {
    let state = common::setup_test_state().await;
    create_fleet(&state, "alpha", None).await;
    let b = create_fleet(&state, "beta", None).await;
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", b.id),
        Some(r#"{"name":"ALPHA"}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_name_conflict");
    assert_eq!(category_of(&json), "conflict");
}

#[tokio::test]
async fn patch_collection_deep_move_answers_depth_exceeded() {
    let state = common::setup_test_state().await;
    // c1 (root, height 10) … c11: moving c1 under anything adds a level.
    let (root, _deepest) = deepest_chain(&state).await;
    let target = create_fleet(&state, "target", None).await;
    let (status, body) = send(
        &state,
        "PATCH",
        &format!("/api/collections/{}", root.id),
        Some(format!(r#"{{"parent_id":"{}"}}"#, target.id)),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code_of(&json_of(&body)), "collection_depth_exceeded");
}

// === C2-A4: DELETE /api/collections/:id ===

#[tokio::test]
async fn delete_collection_answers_204_lifts_children_and_releases_members() {
    let state = common::setup_test_state().await;
    // One dock, two repositories, one synced item: the data the INV-RC-1
    // comparison snapshots.
    let dock = state
        .dock_repo
        .create("inv-dock", "C:/tmp/inv-dock", "flat")
        .await
        .unwrap();
    let r1 = create_repo(&state, "https://github.com/o/inv-one").await;
    let r2 = create_repo(&state, "https://github.com/o/inv-two").await;
    state.git_repo.add_to_dock(&dock.id, &r1.id).await.unwrap();
    state.git_repo.add_to_dock(&dock.id, &r2.id).await.unwrap();
    let item = create_synced_item(&state, &r1.id, &dock.id, 900).await;

    let root = create_fleet(&state, "root", None).await;
    let mid = create_fleet(&state, "mid", Some(&root.id)).await;
    let leaf = create_fleet(&state, "leaf", Some(&mid.id)).await;
    create_fleet(&state, "keep", Some(&root.id)).await;
    state
        .collection_repo
        .add_repos(&mid.id, std::slice::from_ref(&r1.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&leaf.id, std::slice::from_ref(&r2.id))
        .await
        .unwrap();

    // INV-RC-1: docks and sync items must not change one bit.
    let (_, docks_before) = send(&state, "GET", "/api/docks", None).await;
    let (_, items_before) = send(&state, "GET", "/api/sync-items", None).await;
    assert!(!docks_before.is_empty());
    assert!(!items_before.is_empty());

    let (status, body) = send(
        &state,
        "DELETE",
        &format!("/api/collections/{}", mid.id),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(body.is_empty(), "204 must carry no body");

    let (_, docks_after) = send(&state, "GET", "/api/docks", None).await;
    assert_eq!(docks_after, docks_before, "docks response changed");
    let (_, items_after) = send(&state, "GET", "/api/sync-items", None).await;
    assert_eq!(items_after, items_before, "sync items response changed");

    // No sync task ever appeared.
    let tasks = SyncTaskRepository::list_recent(&*state.sync_task_repo, 100)
        .await
        .unwrap();
    assert!(tasks.is_empty(), "collection delete must not create tasks");

    // INV-RC-2: mid is gone, leaf was lifted under root (appended after
    // the remaining children), memberships of mid released.
    let (_, list) = send(&state, "GET", "/api/collections", None).await;
    let arr = json_of(&list).as_array().unwrap().clone();
    assert!(!arr
        .iter()
        .any(|c| c["id"].as_str() == Some(mid.id.as_str())));
    let by_name: std::collections::HashMap<&str, &serde_json::Value> = arr
        .iter()
        .map(|c| (c["name"].as_str().unwrap(), c))
        .collect();
    assert_eq!(by_name["leaf"]["parent_id"].as_str().unwrap(), root.id);
    assert_eq!(by_name["leaf"]["position"].as_i64().unwrap(), 1);
    assert_eq!(by_name["keep"]["position"].as_i64().unwrap(), 0);
    assert_eq!(by_name["keep"]["parent_id"].as_str().unwrap(), root.id);

    // Members: r1 lost its only fleet, r2 keeps leaf.
    let (_, detail) = send(&state, "GET", &format!("/api/repositories/{}", r1.id), None).await;
    assert_eq!(
        json_of(&detail)["collections"].as_array().unwrap().len(),
        0,
        "membership of the deleted fleet is released"
    );
    let (_, detail) = send(&state, "GET", &format!("/api/repositories/{}", r2.id), None).await;
    let collections = json_of(&detail)["collections"].as_array().unwrap().clone();
    assert_eq!(collections.len(), 1);
    assert_eq!(collections[0]["id"].as_str().unwrap(), leaf.id);
    assert_eq!(collections[0]["name"].as_str().unwrap(), "leaf");

    // The dock association and the sync item survive untouched.
    let repos = GitRepoRepository::list_by_dock(&*state.git_repo, &dock.id)
        .await
        .unwrap();
    assert_eq!(repos.len(), 2);
    let stored = state.sync_item_repo.get(&item.id).await.unwrap().unwrap();
    assert_eq!(stored.last_status.as_deref(), Some("success"));
    assert_eq!(stored.storage_size, 900);
}

#[tokio::test]
async fn delete_collection_missing_answers_404() {
    let state = common::setup_test_state().await;
    let (status, body) = send(&state, "DELETE", "/api/collections/no-such", None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_not_found");
    assert_eq!(category_of(&json), "not_found");
}

// === C2-A5: POST /api/collections/:id/repos ===

#[tokio::test]
async fn add_repos_is_idempotent_and_reports_added_and_skipped() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let r1 = create_repo(&state, "https://github.com/o/one").await;
    let r2 = create_repo(&state, "https://github.com/o/two").await;

    let (status, body) = send(
        &state,
        "POST",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, r2.id] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    assert_eq!(json["added"].as_u64().unwrap(), 2);
    assert_eq!(json["skipped"].as_u64().unwrap(), 0);

    // Repeating the batch skips both.
    let (status, body) = send(
        &state,
        "POST",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, r2.id] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    assert_eq!(json["added"].as_u64().unwrap(), 0);
    assert_eq!(json["skipped"].as_u64().unwrap(), 2);

    // Duplicates inside one batch count once.
    let (status, body) = send(
        &state,
        "POST",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, r1.id, r2.id] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["skipped"].as_u64().unwrap(), 2);

    let fleet_now = state.collection_repo.get(&fleet.id).await.unwrap().unwrap();
    assert_eq!(fleet_now.repo_count, 2);
}

#[tokio::test]
async fn add_repos_over_limit_answers_400() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let ids: Vec<String> = (0..101).map(|n| format!("r{n}")).collect();
    let (status, body) = send(
        &state,
        "POST",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": ids }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "collection_batch_limit");
    assert_eq!(category_of(&json), "validation");
}

#[tokio::test]
async fn add_repos_unknown_repo_rejects_whole_batch_without_residue() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let r1 = create_repo(&state, "https://github.com/o/one").await;

    let (status, body) = send(
        &state,
        "POST",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, "missing-repo"] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    let json = json_of(&body);
    assert_eq!(error_code_of(&json), "repo_not_found");
    assert_eq!(category_of(&json), "not_found");

    // The whole batch was refused: no membership row survived.
    let fleet_now = state.collection_repo.get(&fleet.id).await.unwrap().unwrap();
    assert_eq!(fleet_now.repo_count, 0, "no partial residue");
    let (_, filtered) = send(
        &state,
        "GET",
        &format!("/api/repositories?collection_id={}", fleet.id),
        None,
    )
    .await;
    assert_eq!(filtered, b"[]".to_vec());
}

#[tokio::test]
async fn add_repos_unknown_collection_answers_404() {
    let state = common::setup_test_state().await;
    let (status, body) = send(
        &state,
        "POST",
        "/api/collections/no-such/repos",
        Some(r#"{"repo_ids":[]}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code_of(&json_of(&body)), "collection_not_found");
}

// === C2-A6: DELETE /api/collections/:id/repos ===

#[tokio::test]
async fn remove_repos_reports_removed_and_is_idempotent() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let r1 = create_repo(&state, "https://github.com/o/one").await;
    let r2 = create_repo(&state, "https://github.com/o/two").await;
    state
        .collection_repo
        .add_repos(&fleet.id, &[r1.id.clone(), r2.id.clone()])
        .await
        .unwrap();

    let (status, body) = send(
        &state,
        "DELETE",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, r2.id] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["removed"].as_u64().unwrap(), 2);

    // Idempotent: removing again removes nothing and harms nothing.
    let (status, body) = send(
        &state,
        "DELETE",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": [r1.id, r2.id] }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["removed"].as_u64().unwrap(), 0);

    let fleet_now = state.collection_repo.get(&fleet.id).await.unwrap().unwrap();
    assert_eq!(fleet_now.repo_count, 0);
}

#[tokio::test]
async fn remove_repos_unknown_ids_are_harmless() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let (status, body) = send(
        &state,
        "DELETE",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(r#"{"repo_ids":["never-was-there"]}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["removed"].as_u64().unwrap(), 0);
}

#[tokio::test]
async fn remove_repos_unknown_collection_answers_404() {
    let state = common::setup_test_state().await;
    let (status, body) = send(
        &state,
        "DELETE",
        "/api/collections/no-such/repos",
        Some(r#"{"repo_ids":[]}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(error_code_of(&json_of(&body)), "collection_not_found");
}

#[tokio::test]
async fn remove_repos_over_limit_answers_400() {
    let state = common::setup_test_state().await;
    let fleet = create_fleet(&state, "fw", None).await;
    let ids: Vec<String> = (0..101).map(|n| format!("r{n}")).collect();
    let (status, body) = send(
        &state,
        "DELETE",
        &format!("/api/collections/{}/repos", fleet.id),
        Some(serde_json::json!({ "repo_ids": ids }).to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(error_code_of(&json_of(&body)), "collection_batch_limit");
}

// === C2-A7: GET /api/repositories?collection_id= ===

/// Parent fleet `c` with child `cc`; r1 direct member of `c` in dock1,
/// r2 member of `cc` in dock2, r3 member of nothing.
async fn fleet_filter_fixture(
    state: &Arc<AppState>,
) -> (
    Collection,
    Collection,
    GitRepository,
    GitRepository,
    GitRepository,
    String,
    String,
) {
    let dock1 = state
        .dock_repo
        .create("dock-one", "C:/tmp/dock-one", "flat")
        .await
        .unwrap();
    let dock2 = state
        .dock_repo
        .create("dock-two", "C:/tmp/dock-two", "flat")
        .await
        .unwrap();
    let parent = create_fleet(state, "parent", None).await;
    let child = create_fleet(state, "child", Some(&parent.id)).await;
    let r1 = create_repo(state, "https://github.com/o/r1").await;
    let r2 = create_repo(state, "https://github.com/o/r2").await;
    let r3 = create_repo(state, "https://github.com/o/r3").await;
    state.git_repo.add_to_dock(&dock1.id, &r1.id).await.unwrap();
    state.git_repo.add_to_dock(&dock2.id, &r2.id).await.unwrap();
    state
        .collection_repo
        .add_repos(&parent.id, std::slice::from_ref(&r1.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&child.id, std::slice::from_ref(&r2.id))
        .await
        .unwrap();
    create_synced_item(state, &r1.id, &dock1.id, 100).await;
    create_synced_item(state, &r2.id, &dock2.id, 5000).await;
    (parent, child, r1, r2, r3, dock1.id, dock2.id)
}

fn repo_names(json: &serde_json::Value) -> Vec<&str> {
    json.as_array()
        .unwrap()
        .iter()
        .map(|item| item["repo"].as_str().unwrap())
        .collect()
}

#[tokio::test]
async fn repositories_fleet_filter_defaults_to_the_recursive_subtree() {
    let state = common::setup_test_state().await;
    let (parent, child, _r1, _r2, _r3, _, _) = fleet_filter_fixture(&state).await;

    let (status, body) = send(
        &state,
        "GET",
        &format!("/api/repositories?collection_id={}", parent.id),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(repo_names(&json_of(&body)), vec!["r1", "r2"]);

    // Direct members only.
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&include_descendants=false",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r1"]);

    // An explicit true behaves like the default.
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&include_descendants=true",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r1", "r2"]);

    // The child alone.
    let (_, body) = send(
        &state,
        "GET",
        &format!("/api/repositories?collection_id={}", child.id),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r2"]);
}

#[tokio::test]
async fn repositories_fleet_filter_ands_with_dock_size_and_sort() {
    let state = common::setup_test_state().await;
    let (parent, _child, _r1, _r2, _r3, dock1, dock2) = fleet_filter_fixture(&state).await;

    // AND with dock_id.
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&dock_id={dock1}",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r1"]);
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&dock_id={dock2}",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r2"]);

    // AND with size_min.
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&size_min=1000",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r2"]);

    // AND with size_min + sort (desc keeps the big one first).
    let (_, body) = send(
        &state,
        "GET",
        &format!(
            "/api/repositories?collection_id={}&size_min=1000&sort_by=size&sort_order=desc",
            parent.id
        ),
        None,
    )
    .await;
    assert_eq!(repo_names(&json_of(&body)), vec!["r2"]);
}

#[tokio::test]
async fn repositories_fleet_filter_unknown_collection_matches_nothing() {
    let state = common::setup_test_state().await;
    fleet_filter_fixture(&state).await;
    let (status, body) = send(
        &state,
        "GET",
        "/api/repositories?collection_id=never-heard-of",
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"[]".to_vec());
}

#[tokio::test]
async fn repositories_list_without_collection_id_matches_legacy_bytes() {
    let state = common::setup_test_state().await;
    let dock = state
        .dock_repo
        .create("test-dock", "C:/tmp/golden", "flat")
        .await
        .unwrap();
    let repo = create_repo(&state, "https://github.com/owner1/repo1").await;
    state
        .git_repo
        .add_to_dock(&dock.id, &repo.id)
        .await
        .unwrap();
    create_synced_item(&state, &repo.id, &dock.id, 300).await;

    let (status, body) = send(&state, "GET", "/api/repositories", None).await;
    assert_eq!(status, StatusCode::OK);

    // Regression red line (design §4.3): the fleet-free response keeps
    // the exact legacy bytes — the sixteen legacy fields, in their
    // declaration order, and nothing more. The two dynamic values (id,
    // created_at) are spliced from the record itself, created_at through
    // the same JSON serializer the handler uses.
    let created_at_json = serde_json::to_string(&repo.created_at).unwrap();
    let expected = format!(
        concat!(
            r#"[{{"id":"{}","url":"{}","protocol":"{}","platform":"{}","#,
            r#""owner":"{}","repo":"{}","repo_created_at":null,"repo_updated_at":null,"#,
            r#""created_at":{},"total_size":300,"sync_item_count":1,"#,
            r#""dock_names":["test-dock"],"aggregated_status":"synced","#,
            r#""has_dirty_items":false,"has_active_tasks":false,"all_paused":false}}]"#
        ),
        repo.id, repo.url, repo.protocol, repo.platform, repo.owner, repo.repo, created_at_json
    );
    let raw = std::str::from_utf8(&body).unwrap();
    assert_eq!(raw, expected, "the fleet-free list changed its bytes");
}

// === C2-A8: GET /api/repositories/:id collections field ===

#[tokio::test]
async fn repository_detail_lists_direct_collections_only() {
    let state = common::setup_test_state().await;
    let parent = create_fleet(&state, "parent", None).await;
    let child = create_fleet(&state, "child", Some(&parent.id)).await;
    let repo = create_repo(&state, "https://github.com/o/multi").await;
    // Memberships are N:N: a repository may sit in the parent and the
    // child at once — both are direct fleets of the repository.
    state
        .collection_repo
        .add_repos(&parent.id, std::slice::from_ref(&repo.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&child.id, std::slice::from_ref(&repo.id))
        .await
        .unwrap();

    let (status, body) = send(
        &state,
        "GET",
        &format!("/api/repositories/{}", repo.id),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    // The legacy fields are still there.
    assert_eq!(json["id"].as_str().unwrap(), repo.id);
    assert_eq!(json["url"].as_str().unwrap(), repo.url);
    let mut collections = json["collections"].as_array().unwrap().clone();
    collections.sort_by_key(|entry| entry["name"].as_str().unwrap().to_string());
    assert_eq!(collections.len(), 2, "every direct membership is listed");
    let names: Vec<&str> = collections
        .iter()
        .map(|entry| entry["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["child", "parent"]);
    let ids: Vec<&str> = collections
        .iter()
        .map(|entry| entry["id"].as_str().unwrap())
        .collect();
    assert!(ids.contains(&child.id.as_str()));
    assert!(ids.contains(&parent.id.as_str()));
    assert!(
        collections[0].as_object().unwrap().len() == 2,
        "each entry is exactly {{ id, name }}"
    );

    // A repository without fleets answers an empty array.
    let lone = create_repo(&state, "https://github.com/o/lone").await;
    let (_, body) = send(
        &state,
        "GET",
        &format!("/api/repositories/{}", lone.id),
        None,
    )
    .await;
    assert_eq!(json_of(&body)["collections"].as_array().unwrap().len(), 0);
}

// === C2-A9: GET /api/collections/stats ===

#[tokio::test]
async fn stats_endpoint_empty_library_answers_200_empty_array() {
    let state = common::setup_test_state().await;
    let (status, body) = send(&state, "GET", "/api/collections/stats", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"[]".to_vec());
}

#[tokio::test]
async fn stats_endpoint_returns_contract_fields_consistent_with_the_list() {
    let state = common::setup_test_state().await;
    let dock = state
        .dock_repo
        .create("stats-dock", "C:/tmp/stats-dock", "flat")
        .await
        .unwrap();
    let parent = create_fleet(&state, "parent", None).await;
    let child = create_fleet(&state, "child", Some(&parent.id)).await;
    let r1 = create_repo(&state, "https://github.com/o/stats-one").await;
    let r2 = create_repo(&state, "https://github.com/o/stats-two").await;
    state.git_repo.add_to_dock(&dock.id, &r1.id).await.unwrap();
    state
        .collection_repo
        .add_repos(&parent.id, std::slice::from_ref(&r1.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&child.id, std::slice::from_ref(&r2.id))
        .await
        .unwrap();
    let item = create_synced_item(&state, &r1.id, &dock.id, 300).await;

    let (status, body) = send(&state, "GET", "/api/collections/stats", None).await;
    assert_eq!(status, StatusCode::OK);
    let arr = json_of(&body).as_array().unwrap().clone();
    assert_eq!(arr.len(), 2);

    let by_id: std::collections::HashMap<&str, &serde_json::Value> =
        arr.iter().map(|s| (s["id"].as_str().unwrap(), s)).collect();
    let parent_stats = by_id.get(parent.id.as_str()).unwrap();
    let child_stats = by_id.get(child.id.as_str()).unwrap();

    // Contract §3.3 structure of the parent fleet.
    assert_eq!(parent_stats["repo_count"].as_i64().unwrap(), 1);
    assert_eq!(parent_stats["repo_count_recursive"].as_i64().unwrap(), 2);
    assert_eq!(parent_stats["total_size"].as_i64().unwrap(), 300);
    assert_eq!(parent_stats["item_count"].as_i64().unwrap(), 1);
    let breakdown = parent_stats["status_breakdown"].as_object().unwrap();
    assert_eq!(breakdown.len(), 5);
    assert_eq!(breakdown["success"].as_i64().unwrap(), 1);
    assert_eq!(breakdown["failed"].as_i64().unwrap(), 0);
    assert_eq!(breakdown["paused"].as_i64().unwrap(), 0);
    assert_eq!(breakdown["in_progress"].as_i64().unwrap(), 0);
    // r2 has no sync items: bucket `other` (R4).
    assert_eq!(breakdown["other"].as_i64().unwrap(), 1);
    // The synced item's completion time is the fleet's last sync. The
    // expected side goes through the same JSON serializer the handler
    // uses, so the RFC 3339 spelling compares exactly.
    assert_eq!(
        parent_stats["last_sync_at"],
        serde_json::to_value(item.last_synced_at).unwrap(),
        "last_sync_at mirrors MAX(last_synced_at) of the recursive members"
    );

    // The child fleet aggregates only its own member.
    assert_eq!(child_stats["repo_count"].as_i64().unwrap(), 1);
    assert_eq!(child_stats["repo_count_recursive"].as_i64().unwrap(), 1);
    assert_eq!(child_stats["total_size"].as_i64().unwrap(), 0);
    assert_eq!(child_stats["item_count"].as_i64().unwrap(), 0);
    assert_eq!(
        child_stats["status_breakdown"]["other"].as_i64().unwrap(),
        1
    );
    assert_eq!(child_stats["last_sync_at"].as_null(), Some(()));

    // C1-A10 consistency: the same data, the same counts on both
    // endpoints.
    let (_, list_body) = send(&state, "GET", "/api/collections", None).await;
    let list = json_of(&list_body).as_array().unwrap().clone();
    let list_by_id: std::collections::HashMap<&str, &serde_json::Value> = list
        .iter()
        .map(|c| (c["id"].as_str().unwrap(), c))
        .collect();
    for stats in &arr {
        let fleet = list_by_id.get(stats["id"].as_str().unwrap()).unwrap();
        assert_eq!(
            stats["repo_count"].as_i64().unwrap(),
            fleet["repo_count"].as_i64().unwrap()
        );
        assert_eq!(
            stats["repo_count_recursive"].as_i64().unwrap(),
            fleet["repo_count_recursive"].as_i64().unwrap()
        );
    }
}

// === C4-A8 (R7): GET /api/repositories/:id/delete-preview collection_count ===

#[tokio::test]
async fn delete_preview_counts_the_repository_fleets() {
    let state = common::setup_test_state().await;
    let firmware = create_fleet(&state, "Firmware", None).await;
    let tools = create_fleet(&state, "Tools", None).await;
    let member = create_repo(&state, "https://github.com/o/member").await;
    let lone = create_repo(&state, "https://github.com/o/lone").await;
    // N:N: the member sits in two fleets at once — deleting it would
    // release both memberships (INV-RC-3).
    state
        .collection_repo
        .add_repos(&firmware.id, std::slice::from_ref(&member.id))
        .await
        .unwrap();
    state
        .collection_repo
        .add_repos(&tools.id, std::slice::from_ref(&member.id))
        .await
        .unwrap();

    let (status, body) = send(
        &state,
        "GET",
        &format!("/api/repositories/{}/delete-preview", member.id),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let json = json_of(&body);
    // The legacy preview fields stay as they were.
    assert_eq!(json["sync_item_count"].as_i64().unwrap(), 0);
    assert_eq!(json["task_count"].as_i64().unwrap(), 0);
    assert_eq!(json["total_size"].as_i64().unwrap(), 0);
    // The fleet count is always present and counts every membership.
    assert_eq!(json["collection_count"].as_i64().unwrap(), 2);

    // A repository in no fleet answers 0 — the field never goes missing.
    let (status, body) = send(
        &state,
        "GET",
        &format!("/api/repositories/{}/delete-preview", lone.id),
        None,
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(json_of(&body)["collection_count"].as_i64().unwrap(), 0);
}
