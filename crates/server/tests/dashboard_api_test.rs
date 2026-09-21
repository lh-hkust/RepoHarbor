mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::*;
use repoharbor_server::routes;
use tower::ServiceExt;

#[tokio::test]
async fn test_dashboard_summary_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["status_counts"]["total"], 0);
    assert_eq!(json["status_counts"]["success"], 0);
    assert_eq!(json["status_counts"]["failed"], 0);
    assert!(json["recent_tasks"].is_array());
    assert_eq!(json["recent_tasks"].as_array().unwrap().len(), 0);
    assert_eq!(json["storage_summary"]["total_size"], 0);
    assert!(json["storage_summary"]["per_platform"].is_array());
    assert_eq!(json["sync_success_rate"], 0.0);
    assert!(json["avg_sync_duration_secs"].is_null());
    assert!(json["sync_frequency"].is_null());
}

#[tokio::test]
async fn test_dashboard_summary_with_data() {
    let state = common::setup_test_state_with_data().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["status_counts"]["total"], 1);
    assert!(json["recent_tasks"].is_array());
    assert_eq!(json["recent_tasks"].as_array().unwrap().len(), 0);
    assert_eq!(json["storage_summary"]["total_size"], 0);
    assert!(json["storage_summary"]["per_platform"].is_array());
    assert_eq!(json["sync_success_rate"], 0.0);
    assert!(json["sync_frequency"].is_null());
}

#[tokio::test]
async fn test_dashboard_summary_sync_success_rate() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    state
        .sync_item_repo
        .update_status(&item.id, "success", None, None)
        .await
        .unwrap();

    state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock_id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["status_counts"]["total"], 1);
    assert_eq!(json["status_counts"]["success"], 1);
    assert_eq!(json["sync_success_rate"], 100.0);
    assert!(json["recent_tasks"].is_array());
    assert_eq!(json["recent_tasks"].as_array().unwrap().len(), 1);
    assert_eq!(json["recent_tasks"][0]["status"], "success");
    assert_eq!(json["recent_tasks"][0]["repo_name"], "test/test");
}

#[tokio::test]
async fn test_dashboard_summary_sync_frequency() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    for _ in 0..3 {
        state
            .sync_task_repo
            .create(NewSyncTask {
                sync_item_id: item.id.clone(),
                dock_id: Some(dock_id.clone()),
                status: "success".to_string(),
                commit: None,
                files_added: 0,
                files_modified: 0,
                files_deleted: 0,
                error_message: None,
                error_category: None,
                source: "manual".to_string(),
            })
            .await
            .unwrap();
    }

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert!(json["sync_frequency"].is_number());
    let freq = json["sync_frequency"].as_f64().unwrap();
    assert!(freq > 0.0);
}

#[tokio::test]
async fn test_dashboard_summary_storage_with_platform() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    state
        .sync_item_repo
        .update_storage_size(&item.id, 5000)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["storage_summary"]["total_size"], 5000);
    assert!(json["storage_summary"]["per_platform"].is_array());
    let platforms = json["storage_summary"]["per_platform"].as_array().unwrap();
    assert!(!platforms.is_empty());
    assert_eq!(platforms[0]["size"], 5000);
    assert_eq!(platforms[0]["percentage"], 100.0);
}

#[tokio::test]
async fn test_dashboard_summary_avg_sync_duration() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    let task = state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock_id.clone()),
            status: "success".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    let now = chrono::Utc::now();
    let finished = now + chrono::Duration::seconds(120);
    state
        .sync_task_repo
        .update_task_status(
            &task.id,
            "success",
            Some(&finished.to_rfc3339()),
            Some(0),
            Some(0),
            Some(0),
            None,
            None,
            None,
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert!(json["avg_sync_duration_secs"].is_number());
}

#[tokio::test]
async fn test_dashboard_summary_recent_task_repo_name() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock_id.clone()),
            status: "running".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    let tasks = json["recent_tasks"].as_array().unwrap();
    assert_eq!(tasks.len(), 1);
    assert_eq!(tasks[0]["repo_name"], "test/test");
    assert!(tasks[0]["task_id"].is_string());
    assert!(tasks[0]["executed_at"].is_string());
}

#[tokio::test]
async fn test_dashboard_summary_failed_sync_rate() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    state
        .sync_item_repo
        .update_status(&item.id, "failed", None, None)
        .await
        .unwrap();

    state
        .sync_task_repo
        .create(NewSyncTask {
            sync_item_id: item.id.clone(),
            dock_id: Some(dock_id.clone()),
            status: "failed".to_string(),
            commit: None,
            files_added: 0,
            files_modified: 0,
            files_deleted: 0,
            error_message: None,
            error_category: None,
            source: "manual".to_string(),
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["status_counts"]["total"], 1);
    assert_eq!(json["status_counts"]["failed"], 1);
    assert_eq!(json["sync_success_rate"], 0.0);
}

#[tokio::test]
async fn test_dashboard_summary_mixed_status_counts() {
    let state = common::setup_test_state_with_data().await;

    let dock = state.dock_repo.list().await.unwrap();
    let dock_id = dock[0].id.clone();
    let items = state
        .sync_item_repo
        .list(ItemFilter {
            dock_id: Some(dock_id.clone()),
            ..Default::default()
        })
        .await
        .unwrap();
    let item = &items[0];

    state
        .sync_item_repo
        .update_status(&item.id, "success", None, None)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/dashboard/summary")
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
    assert_eq!(json["status_counts"]["total"], 1);
    assert_eq!(json["status_counts"]["success"], 1);
    assert_eq!(json["sync_success_rate"], 100.0);
}
