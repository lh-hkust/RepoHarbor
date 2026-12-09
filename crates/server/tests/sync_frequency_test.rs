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
            "frequency-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap();
    let repo = state
        .git_repo
        .create("https://github.com/owner/freqrepo.git", &[])
        .await
        .unwrap();
    (dock.id, repo.id, dock_dir)
}

async fn set_dock_default_frequency(state: &Arc<AppState>, dock_id: &str, frequency: Option<&str>) {
    state
        .dock_repo
        .update(
            dock_id,
            DockPatch {
                default_sync_frequency: Some(frequency.map(|f| f.to_string())),
                ..Default::default()
            },
        )
        .await
        .unwrap();
}

async fn create_item_with_body(
    state: &Arc<AppState>,
    body: serde_json::Value,
) -> (StatusCode, Option<SyncItem>) {
    let app = routes::create_router(state.clone());
    let req = Request::builder()
        .method("POST")
        .uri("/api/sync-items")
        .header("content-type", "application/json")
        .body(Body::from(body.to_string()))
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

async fn create_item(
    state: &Arc<AppState>,
    dock_id: &str,
    repo_id: &str,
    item_type: &str,
    sync_frequency: Option<serde_json::Value>,
) -> (StatusCode, Option<SyncItem>) {
    let mut body = serde_json::json!({
        "repo_id": repo_id,
        "dock_id": dock_id,
        "item_type": item_type,
        "branch": "main",
    });
    if let Some(freq) = sync_frequency {
        body["sync_frequency"] = freq;
    }
    create_item_with_body(state, body).await
}

async fn create_item_without_frequency(
    state: &Arc<AppState>,
    dock_id: &str,
    repo_id: &str,
    item_type: &str,
) -> (StatusCode, Option<SyncItem>) {
    create_item(state, dock_id, repo_id, item_type, None).await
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

async fn persisted_frequency(state: &Arc<AppState>, item_id: &str) -> Option<String> {
    state
        .sync_item_repo
        .get(item_id)
        .await
        .unwrap()
        .expect("item must exist")
        .sync_frequency
}

#[tokio::test]
async fn test_create_without_frequency_falls_back_to_dock_default() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("daily")).await;

    // The JSON body carries no sync_frequency key at all (field absent).
    let (status, item) = create_item_without_frequency(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        item.as_ref().unwrap().sync_frequency.as_deref(),
        Some("daily"),
        "a missing sync_frequency field must fall back to the dock default"
    );
    assert_eq!(
        persisted_frequency(&state, &item.unwrap().id)
            .await
            .as_deref(),
        Some("daily")
    );
}

#[tokio::test]
async fn test_create_with_null_frequency_is_manual_without_dock_fallback() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("weekly")).await;

    // An explicit null selects manual directly and must NOT be swallowed
    // by the dock-default fallback: the user explicitly opted out.
    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!(null)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        item.as_ref().unwrap().sync_frequency,
        None,
        "explicit null sync_frequency must create a manual item"
    );
    let item_id = item.unwrap().id;
    assert_eq!(
        persisted_frequency(&state, &item_id).await,
        None,
        "explicit null must stay manual even though the dock default is set"
    );
}

#[tokio::test]
async fn test_create_with_null_frequency_and_no_dock_default_is_manual() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!(null)),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        persisted_frequency(&state, &item.unwrap().id).await,
        None,
        "explicit null with no dock default must stay manual"
    );
}

#[tokio::test]
async fn test_create_with_empty_frequency_falls_back_to_dock_default() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("12h")).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        item.as_ref().unwrap().sync_frequency.as_deref(),
        Some("12h"),
        "empty-string sync_frequency is treated as not provided and falls back"
    );
}

#[tokio::test]
async fn test_create_without_frequency_and_no_dock_default_is_manual() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item_without_frequency(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;
    assert_eq!(
        persisted_frequency(&state, &item_id).await,
        None,
        "no request frequency and no dock default must stay manual (null)"
    );
}

#[tokio::test]
async fn test_create_explicit_frequency_overrides_dock_default() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("daily")).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("12h")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        item.as_ref().unwrap().sync_frequency.as_deref(),
        Some("12h"),
        "an explicit request frequency must win over the dock default"
    );
}

#[tokio::test]
async fn test_create_ignores_invalid_dock_default_and_stays_manual() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    // Docks do not validate default_sync_frequency on write, so a legacy
    // invalid value can be stored; item creation must not inherit it.
    set_dock_default_frequency(&state, &dock_id, Some("not-a-frequency")).await;

    let (status, item) = create_item_without_frequency(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        persisted_frequency(&state, &item.unwrap().id).await,
        None,
        "an invalid dock default must be ignored: item stays manual"
    );
}

#[tokio::test]
async fn test_create_rejects_invalid_request_frequency() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("daily")).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("every-blue-moon")),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(item.is_none());
}

#[tokio::test]
async fn test_patch_null_clears_frequency_without_dock_fallback() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("daily")).await;

    let (status, item) = create_item_without_frequency(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;
    assert_eq!(
        persisted_frequency(&state, &item_id).await.as_deref(),
        Some("daily")
    );

    // PATCH null means "clear to manual" — it must NOT re-apply the dock
    // default (that fallback is creation-time only).
    let (status, updated) = patch_item(
        &state,
        &item_id,
        serde_json::json!({"sync_frequency": null}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        updated.as_ref().unwrap().sync_frequency,
        None,
        "PATCH null must clear the frequency to manual"
    );
    assert_eq!(
        persisted_frequency(&state, &item_id).await,
        None,
        "PATCH null must persist manual (null) even though the dock default is set"
    );
}

#[tokio::test]
async fn test_patch_empty_string_clears_frequency() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("daily")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;

    let (status, updated) =
        patch_item(&state, &item_id, serde_json::json!({"sync_frequency": ""})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        updated.as_ref().unwrap().sync_frequency,
        None,
        "PATCH empty string is normalized to manual (null)"
    );
    assert_eq!(persisted_frequency(&state, &item_id).await, None);
}

#[tokio::test]
async fn test_patch_absent_frequency_keeps_existing_value() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("daily")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;

    let (status, _) = patch_item(&state, &item_id, serde_json::json!({"paused": true})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        persisted_frequency(&state, &item_id).await.as_deref(),
        Some("daily"),
        "an absent sync_frequency field must leave the stored value unchanged"
    );
}

#[tokio::test]
async fn test_patch_rejects_invalid_frequency_and_keeps_old_value() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;

    let (status, item) = create_item(
        &state,
        &dock_id,
        &repo_id,
        "source",
        Some(serde_json::json!("daily")),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;

    let (status, updated) = patch_item(
        &state,
        &item_id,
        serde_json::json!({"sync_frequency": "nonsense"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert!(updated.is_none());
    assert_eq!(
        persisted_frequency(&state, &item_id).await.as_deref(),
        Some("daily"),
        "a rejected PATCH must not alter the stored frequency"
    );
}

#[tokio::test]
async fn test_changing_dock_default_does_not_retroactively_apply() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _dock_dir) = setup_dock_and_repo(&state).await;
    set_dock_default_frequency(&state, &dock_id, Some("daily")).await;

    let (status, item) = create_item_without_frequency(&state, &dock_id, &repo_id, "source").await;
    assert_eq!(status, StatusCode::OK);
    let item_id = item.unwrap().id;
    assert_eq!(
        persisted_frequency(&state, &item_id).await.as_deref(),
        Some("daily")
    );

    set_dock_default_frequency(&state, &dock_id, Some("weekly")).await;

    assert_eq!(
        persisted_frequency(&state, &item_id).await.as_deref(),
        Some("daily"),
        "changing the dock default must not retroactively change existing items"
    );

    // New items created afterwards pick up the new default. A release item
    // is used so its resolved path cannot collide with the source item.
    let (status, new_item) =
        create_item_without_frequency(&state, &dock_id, &repo_id, "release").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        new_item.as_ref().unwrap().sync_frequency.as_deref(),
        Some("weekly"),
        "items created after the dock default change must use the new default"
    );
}
