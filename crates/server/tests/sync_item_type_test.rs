mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::*;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tower::ServiceExt;

async fn setup_dock_and_repo(state: &Arc<AppState>) -> (String, String, tempfile::TempDir) {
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
    (dock.id, repo.id, dock_dir)
}

async fn add_repo_to_dock(state: &Arc<AppState>, dock_id: &str, repo_id: &str) -> StatusCode {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/docks/{dock_id}/repositories"))
        .header("content-type", "application/json")
        .body(Body::from(
            // The fixture repository carries no DB default_branch, so the
            // request names the branch explicitly — the route rejects a
            // branchless add for a repository without a default branch.
            serde_json::json!({
                "repo_id": repo_id,
                "create_default_sync_items": true,
                "default_branch": "main"
            })
            .to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    resp.status()
}

async fn list_items_for_repo(state: &Arc<AppState>, repo_id: &str) -> Vec<SyncItem> {
    state
        .sync_item_repo
        .list(ItemFilter {
            repo_id: Some(repo_id.to_string()),
            ..Default::default()
        })
        .await
        .unwrap()
}

async fn create_item_via_api(
    state: &Arc<AppState>,
    dock_id: &str,
    repo_id: &str,
    item_type: &str,
) -> (StatusCode, Option<SyncItem>) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/sync-items")
        .header("content-type", "application/json")
        .body(Body::from(
            serde_json::json!({
                "repo_id": repo_id,
                "dock_id": dock_id,
                "item_type": item_type,
                "branch": "main",
            })
            .to_string(),
        ))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status();
    if status == StatusCode::OK {
        let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let item: SyncItem = serde_json::from_slice(&body).unwrap();
        (status, Some(item))
    } else {
        (status, None)
    }
}

async fn patch_item(
    state: &Arc<AppState>,
    item_id: &str,
    patch: serde_json::Value,
) -> (StatusCode, Option<SyncItem>) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PATCH")
        .uri(format!("/api/sync-items/{item_id}"))
        .header("content-type", "application/json")
        .body(Body::from(patch.to_string()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status();
    if status == StatusCode::OK {
        let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let item: SyncItem = serde_json::from_slice(&body).unwrap();
        (status, Some(item))
    } else {
        (status, None)
    }
}

#[tokio::test]
async fn test_add_repo_to_dock_creates_default_source_item() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let status = add_repo_to_dock(&state, &dock_id, &repo_id).await;
    assert_eq!(status, StatusCode::OK, "adding repo to dock should succeed");

    let items = list_items_for_repo(&state, &repo_id).await;
    assert_eq!(
        items.len(),
        1,
        "one default sync item should be auto-created"
    );
    assert_eq!(
        items[0].item_type, "source",
        "auto-created default sync item must use the 'source' vocabulary"
    );
}

#[tokio::test]
async fn test_add_repo_to_dock_is_idempotent_for_default_item() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    add_repo_to_dock(&state, &dock_id, &repo_id).await;
    add_repo_to_dock(&state, &dock_id, &repo_id).await;

    let items = list_items_for_repo(&state, &repo_id).await;
    assert_eq!(
        items.len(),
        1,
        "re-adding the same repo must not duplicate the default sync item"
    );
}

#[tokio::test]
async fn test_add_repo_to_dock_dedups_legacy_repo_item() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, dock_dir) = setup_dock_and_repo(&state).await;

    // Simulate a legacy (pre-migration) default item typed "repo". The
    // local_path_override keeps its resolved path distinct from the
    // preflight mock's default path, so the route reaches the
    // find_by_repo_dock_type dedup check instead of failing the
    // path-conflict preflight.
    state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo_id.clone(),
            dock_id: dock_id.clone(),
            item_type: "repo".to_string(),
            branch: "main".to_string(),
            source_path: String::new(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: Some(
                dock_dir
                    .path()
                    .join("legacy-override")
                    .to_string_lossy()
                    .to_string(),
            ),
            sync_frequency: None,
            sync_timeout_seconds: None,
            dirty: false,
            dirty_old_path: None,
        })
        .await
        .unwrap();

    let status = add_repo_to_dock(&state, &dock_id, &repo_id).await;
    assert_eq!(status, StatusCode::OK);

    let items = list_items_for_repo(&state, &repo_id).await;
    assert_eq!(
        items.len(),
        1,
        "legacy 'repo' default item must still suppress duplicate auto-creation"
    );
}

#[tokio::test]
async fn test_add_repo_creates_source_default_alongside_release_item() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    // A manually created release item resolves to a ".../releases" path,
    // so adding the repo must not conflict with the default source item.
    let (status, _) = create_item_via_api(&state, &dock_id, &repo_id, "release").await;
    assert_eq!(status, StatusCode::OK);

    let status = add_repo_to_dock(&state, &dock_id, &repo_id).await;
    assert_eq!(status, StatusCode::OK);

    let items = list_items_for_repo(&state, &repo_id).await;
    assert_eq!(
        items.len(),
        2,
        "release item plus default source item expected"
    );
    assert!(items.iter().any(|i| i.item_type == "release"));
    assert!(items.iter().any(|i| i.item_type == "source"));
}

#[tokio::test]
async fn test_create_item_accepts_source_type() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item_via_api(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "creating a source item should be accepted"
    );
    assert_eq!(item.unwrap().item_type, "source");
}

#[tokio::test]
async fn test_create_item_accepts_release_type() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item_via_api(&state, &dock_id, &repo_id, "release").await;
    assert_eq!(
        status,
        StatusCode::OK,
        "creating a release item should be accepted"
    );
    assert_eq!(item.unwrap().item_type, "release");
}

#[tokio::test]
async fn test_create_item_rejects_repo_type() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item_via_api(&state, &dock_id, &repo_id, "repo").await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "legacy 'repo' item_type must be rejected at the creation entry"
    );
    assert!(item.is_none());
}

#[tokio::test]
async fn test_create_item_rejects_wiki_type() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item_via_api(&state, &dock_id, &repo_id, "wiki").await;
    assert_eq!(
        status,
        StatusCode::BAD_REQUEST,
        "phantom 'wiki' item_type must be rejected at the creation entry"
    );
    assert!(item.is_none());
}

#[tokio::test]
async fn test_patch_auto_created_item_persists_preset_and_custom_frequency() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    add_repo_to_dock(&state, &dock_id, &repo_id).await;
    let items = list_items_for_repo(&state, &repo_id).await;
    let item_id = items[0].id.clone();
    assert_eq!(items[0].item_type, "source");

    // Preset frequency (named schedule).
    let (status, updated) = patch_item(
        &state,
        &item_id,
        serde_json::json!({"sync_frequency": "daily"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        updated.as_ref().unwrap().sync_frequency.as_deref(),
        Some("daily")
    );

    let persisted = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(persisted.sync_frequency.as_deref(), Some("daily"));

    // Custom frequency (duration format).
    let (status, updated) = patch_item(
        &state,
        &item_id,
        serde_json::json!({"sync_frequency": "2h30m"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        updated.as_ref().unwrap().sync_frequency.as_deref(),
        Some("2h30m")
    );

    let persisted = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(persisted.sync_frequency.as_deref(), Some("2h30m"));
}

#[tokio::test]
async fn test_patch_tolerates_item_type_field_and_still_applies_other_fields() {
    // The frontend edit flow includes item_type in the PATCH body when the
    // user changes the type. ItemPatch intentionally has no item_type field,
    // so the body must be accepted (unknown fields ignored) and the other
    // patch fields (e.g. sync_frequency) must still be applied.
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    add_repo_to_dock(&state, &dock_id, &repo_id).await;
    let items = list_items_for_repo(&state, &repo_id).await;
    let item_id = items[0].id.clone();

    let (status, _) = patch_item(
        &state,
        &item_id,
        serde_json::json!({"item_type": "source", "sync_frequency": "weekly"}),
    )
    .await;
    assert_eq!(
        status,
        StatusCode::OK,
        "PATCH must not reject a body carrying item_type alongside other fields"
    );

    let persisted = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(persisted.sync_frequency.as_deref(), Some("weekly"));
    assert_eq!(persisted.item_type, "source");
}
