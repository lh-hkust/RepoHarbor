mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::Dock;
use repoharbor_server::routes;
use std::sync::Arc;
use tower::ServiceExt;

use repoharbor_server::state::AppState;

async fn create_dock(state: &Arc<AppState>) -> Dock {
    let dir = tempfile::tempdir().expect("failed to create temp dock dir");
    state
        .dock_repo
        .create(
            "recovery-dock",
            dir.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap()
}

async fn post_recover(state: &Arc<AppState>, dock_id: &str) -> (StatusCode, Option<Dock>) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri(format!("/api/docks/{dock_id}/recover"))
        .body(Body::empty())
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status();
    if status == StatusCode::OK {
        let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
            .await
            .unwrap();
        let dock: Dock = serde_json::from_slice(&body).unwrap();
        (status, Some(dock))
    } else {
        (status, None)
    }
}

async fn patch_dock_name(
    state: &Arc<AppState>,
    dock_id: &str,
    name: &str,
) -> (StatusCode, Option<serde_json::Value>) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("PATCH")
        .uri(format!("/api/docks/{dock_id}"))
        .header("content-type", "application/json")
        .body(Body::from(serde_json::json!({ "name": name }).to_string()))
        .unwrap();
    let resp = app.oneshot(req).await.unwrap();
    let status = resp.status();
    let body = axum::body::to_bytes(resp.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, serde_json::from_slice(&body).ok())
}

#[tokio::test]
async fn test_recover_migration_failed_dock_clears_state_and_unlocks_editing() {
    let state = common::setup_test_state().await;
    let dock = create_dock(&state).await;
    state
        .dock_repo
        .update_migration_state(&dock.id, "migration_failed")
        .await
        .unwrap();

    // Before recovery the migration_failed guard rejects every update.
    let (blocked_status, blocked_body) = patch_dock_name(&state, &dock.id, "blocked-rename").await;
    assert_eq!(
        blocked_status,
        StatusCode::CONFLICT,
        "migration_failed dock must reject PATCH with 409 before recovery"
    );
    let blocked_body = blocked_body.expect("blocked PATCH carries a JSON body");
    assert_eq!(
        blocked_body["error_code"].as_str().unwrap(),
        "migration_failed",
        "the migration-state guard must triage as migration_failed, got: {blocked_body}"
    );
    assert_eq!(blocked_body["error_category"].as_str().unwrap(), "conflict");

    let (status, recovered) = post_recover(&state, &dock.id).await;
    assert_eq!(status, StatusCode::OK, "recovery must return 200");
    let recovered = recovered.expect("200 response must carry the dock body");
    assert_ne!(
        recovered.migration_state.as_deref(),
        Some("migration_failed"),
        "recovery must clear the failure marker"
    );
    assert_eq!(recovered.id, dock.id);
    assert_eq!(
        recovered.root_path, dock.root_path,
        "recovery keeps the stored layout"
    );

    // The failure marker is persisted, not just absent from the response.
    let stored = state.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_ne!(stored.migration_state.as_deref(), Some("migration_failed"));

    // After recovery the normal edit path works again.
    let (edit_status, body) = patch_dock_name(&state, &dock.id, "renamed-dock").await;
    assert_eq!(
        edit_status,
        StatusCode::OK,
        "dock must be editable again after recovery"
    );
    assert_eq!(
        body.expect("edit response body")["dock"]["name"]
            .as_str()
            .unwrap(),
        "renamed-dock"
    );
}

#[tokio::test]
async fn test_recover_normal_dock_returns_conflict() {
    let state = common::setup_test_state().await;
    let dock = create_dock(&state).await;

    let (status, body) = post_recover(&state, &dock.id).await;
    assert_eq!(status, StatusCode::CONFLICT);
    assert!(body.is_none());
    // The dock is untouched by the rejected recovery attempt.
    let stored = state.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_eq!(stored.migration_state.as_deref(), Some("idle"));
}

#[tokio::test]
async fn test_recover_missing_dock_returns_not_found() {
    let state = common::setup_test_state().await;
    let (status, _) = post_recover(&state, "00000000-0000-0000-0000-000000000000").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_recover_migrating_dock_returns_conflict() {
    let state = common::setup_test_state().await;
    let dock = create_dock(&state).await;
    state
        .dock_repo
        .update_migration_state(&dock.id, "migrating")
        .await
        .unwrap();

    let (status, _) = post_recover(&state, &dock.id).await;
    assert_eq!(
        status,
        StatusCode::CONFLICT,
        "a dock that is currently migrating must not be recoverable"
    );
    let stored = state.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_eq!(
        stored.migration_state.as_deref(),
        Some("migrating"),
        "the migrating state must be preserved"
    );
}
