mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use chrono::Datelike;
use repoharbor_core::error::DbError;
use repoharbor_core::models::*;
use repoharbor_core::paths::{WalkProgress, WalkResult};
use repoharbor_core::repository::RepoStorageSnapshotRepository;
use repoharbor_server::event_broadcaster::SystemEvent;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::ConnectionTrait;
use std::collections::BTreeMap;
use std::path::Path;
use std::sync::Arc;
use std::sync::Mutex;
use std::time::Duration;
use tokio::sync::broadcast;
use tower::ServiceExt;
use tracing_subscriber::prelude::*;

#[tokio::test]
async fn test_global_stats_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["total_docks"], 0);
    assert_eq!(json["total_repos"], 0);
    assert_eq!(json["total_sync_items"], 0);
    assert_eq!(json["dock_path_size"]["files_count"], 0);
    assert_eq!(json["dock_path_size"]["total_size"], 0);
    assert_eq!(json["sync_items_size"]["total"], 0);
    assert_eq!(json["sync_items_size"]["source_size"], 0);
    assert_eq!(json["sync_items_size"]["release_size"], 0);
    assert_eq!(json["sync_items_size"]["source_count"], 0);
    assert_eq!(json["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_stats_with_dock() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("file1.txt"), "hello").unwrap();
    std::fs::write(dock_dir.path().join("file2.txt"), "world!").unwrap();

    state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["dock_path_size"]["files_count"], 2);
    assert_eq!(json["dock_path_size"]["total_size"], 11);
    assert_eq!(json["sync_items_size"]["source_size"], 0);
    assert_eq!(json["sync_items_size"]["release_size"], 0);
    assert_eq!(json["sync_items_size"]["source_count"], 0);
    assert_eq!(json["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_single_dock_stats_not_found() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage?dock_id=nonexistent")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn test_single_dock_stats() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("a.txt"), "aaa").unwrap();

    let dock = state
        .dock_repo
        .create(
            "my-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage?dock_id={}", dock.id))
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
    assert_eq!(json["total_docks"], 1);
    assert_eq!(json["docks"][0]["dock_name"], "my-dock");
    assert_eq!(json["docks"][0]["dock_path_size"]["files_count"], 1);
    assert_eq!(json["docks"][0]["dock_path_size"]["total_size"], 3);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 0);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 0);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_storage_stats_with_breakdown() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage?dock_id={}", dock_id))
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
    assert_eq!(json["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["sync_items_size"]["source_count"], 1);
    assert_eq!(json["sync_items_size"]["release_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

#[tokio::test]
async fn test_global_storage_stats_with_breakdown() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["sync_items_size"]["source_count"], 1);
    assert_eq!(json["sync_items_size"]["release_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_size"], 1000);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_size"], 2000);
    assert_eq!(json["docks"][0]["sync_items_size"]["source_count"], 1);
    assert_eq!(json["docks"][0]["sync_items_size"]["release_count"], 1);
    assert!(json["scanned_at"].is_string());
}

async fn setup_storage_test_data(state: &Arc<AppState>) -> (String, String, tempfile::TempDir) {
    let dock_dir = tempfile::tempdir().expect("failed to create temp dir for test");
    let dock = state
        .dock_repo
        .create(
            "test-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let git_repo = state
        .git_repo
        .create("https://github.com/owner1/repo1", &[])
        .await
        .unwrap();

    let item1 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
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
        .update_status(&item1.id, "success", None, Some(1000))
        .await
        .unwrap();

    let item2 = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: git_repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "release".to_string(),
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
        .update_status(&item2.id, "success", None, Some(2000))
        .await
        .unwrap();

    (dock.id, git_repo.id, dock_dir)
}

#[tokio::test]
async fn test_storage_analysis_global() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis")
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
    assert_eq!(json["total_size"], 3000);
    assert_eq!(json["source_size"], 1000);
    assert_eq!(json["release_size"], 2000);
    assert_eq!(json["source_count"], 1);
    assert_eq!(json["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_dock() {
    let state = common::setup_test_state().await;
    let (_dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=dock")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_repo() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=repository")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_analysis_by_dock_repo() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-analysis?group_by=dock_repository")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
}

#[tokio::test]
async fn test_storage_analysis_by_dock_with_filter() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/stats/storage-analysis?group_by=dock&dock_id={}",
                    dock_id
                ))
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["total_size"], 3000);
}

#[tokio::test]
async fn test_storage_overview_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["total_repos"], 0);
    assert!(json["program_data_size"].is_u64() || json["program_data_size"].is_i64());
    assert!(json["cache_size"].is_u64() || json["cache_size"].is_i64());
    assert!(json["disk_total_bytes"].is_u64() || json["disk_total_bytes"].is_i64());
    assert!(json["disk_used_bytes"].is_u64() || json["disk_used_bytes"].is_i64());
    assert!(json["disk_available_bytes"].is_u64() || json["disk_available_bytes"].is_i64());
}

#[tokio::test]
async fn test_storage_overview_with_repos() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["total_repos"], 1);
}

#[tokio::test]
async fn test_storage_trend_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_trend_with_data() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["date"], yesterday);
    assert_eq!(arr[1]["date"], today);
    assert_eq!(arr[0]["growth_rate"], serde_json::Value::Null);
    assert!(arr[1]["growth_rate"].is_f64());
    let rate = arr[1]["growth_rate"].as_f64().unwrap();
    let expected_rate = ((1800.0 - 1500.0) / 1500.0) * 100.0;
    assert!((rate - expected_rate).abs() < 0.01);
    assert_eq!(arr[0]["anomaly"], false);
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "growth");
}

#[tokio::test]
async fn test_storage_trend_anomaly() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 5000,
        sync_items_size: 3000,
        source_size: 2000,
        release_size: 1000,
        files_count: 500,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "growth");
}

#[tokio::test]
async fn test_storage_snapshot_conflict() {
    let state = common::setup_test_state().await;
    state
        .snapshot_in_progress
        .store(true, std::sync::atomic::Ordering::SeqCst);

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::CONFLICT);

    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(
        json["error_code"].as_str().unwrap(),
        "snapshot_in_progress",
        "a concurrent snapshot must triage as snapshot_in_progress, got: {json}"
    );
    assert_eq!(json["error_category"].as_str().unwrap(), "conflict");
}

#[tokio::test]
async fn test_storage_snapshot_accept() {
    let state = common::setup_test_state().await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();

    assert_eq!(response.status(), StatusCode::ACCEPTED);
}

// ---- Disk scan: progress, outcome and status (design 06b, SP-B2) ----

/// A dock whose folder holds `files` small files in a sub-folder, so a scan
/// has something to walk and to report.
async fn create_scanned_dock(
    state: &Arc<AppState>,
    name: &str,
    files: usize,
) -> (String, tempfile::TempDir) {
    let dock_dir = tempfile::tempdir().expect("failed to create temp dir for test");
    let sub = dock_dir.path().join("owner").join("repo");
    std::fs::create_dir_all(&sub).unwrap();
    for i in 0..files {
        std::fs::write(sub.join(format!("file-{i:04}.txt")), "x").unwrap();
    }
    let dock = state
        .dock_repo
        .create(name, dock_dir.path().to_str().unwrap(), "{owner}/{repo}")
        .await
        .unwrap();
    (dock.id, dock_dir)
}

/// `POST /api/stats/storage-snapshot`: asserts the 202 and returns its task id.
async fn trigger_storage_snapshot(state: Arc<AppState>) -> String {
    let response = routes::create_router(state)
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let json: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(json["status"], "accepted");
    json["task_id"]
        .as_str()
        .expect("the response names the task id of the scan")
        .to_string()
}

/// `GET /api/stats/storage-snapshot`.
async fn storage_snapshot_status(state: Arc<AppState>) -> serde_json::Value {
    let response = routes::create_router(state)
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    serde_json::from_slice(&body).unwrap()
}

/// Reads the events of a scan until the one that `is_last` accepts and returns
/// all of them.
async fn read_events_until(
    events: &mut broadcast::Receiver<SystemEvent>,
    is_last: fn(&SystemEvent) -> bool,
) -> Vec<SystemEvent> {
    tokio::time::timeout(Duration::from_secs(30), async {
        let mut collected = Vec::new();
        loop {
            let event = match events.recv().await {
                Ok(event) => event,
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(e) => panic!("the event stream closed: {e}"),
            };
            let finished = is_last(&event);
            collected.push(event);
            if finished {
                return collected;
            }
        }
    })
    .await
    .expect("the disk scan did not finish")
}

/// The last event of a scan that wrote its snapshot.
fn is_scan_completed(event: &SystemEvent) -> bool {
    event.event_type == "sync_completed" && event.data["item_id"] == "snapshot"
}

/// The last event of a scan that aborted without a snapshot.
fn is_scan_outcome_announced(event: &SystemEvent) -> bool {
    event.event_type == "operation_completed"
}

async fn read_events_until_scan_completed(
    events: &mut broadcast::Receiver<SystemEvent>,
) -> Vec<SystemEvent> {
    read_events_until(events, is_scan_completed).await
}

fn events_of_type<'a>(events: &'a [SystemEvent], event_type: &str) -> Vec<&'a SystemEvent> {
    events
        .iter()
        .filter(|event| event.event_type == event_type)
        .collect()
}

/// B-T6 and B-T7: a triggered scan reports its progress and its outcome under
/// the task id of the 202 response, with 4 to 6 progress events, next to the
/// dock-level events that older pages read; the status endpoint then reports
/// the finished scan under the same task id.
#[tokio::test]
async fn test_storage_snapshot_reports_progress_under_the_task_id_of_the_response() {
    let state = common::setup_test_state().await;
    let (dock_id, dock_dir) = create_scanned_dock(&state, "scan-dock", 300).await;
    let dock_root = dock_dir.path().to_str().unwrap().to_string();
    let mut events = state.event_broadcaster.subscribe();

    let task_id = trigger_storage_snapshot(state.clone()).await;
    let events = read_events_until_scan_completed(&mut events).await;

    let progress = events_of_type(&events, "operation_progress");
    let completed = events_of_type(&events, "operation_completed");
    assert_eq!(completed.len(), 1);
    for event in progress.iter().copied().chain(completed.iter().copied()) {
        assert_eq!(event.data["task_id"], task_id.as_str());
    }
    assert!(
        (4..=6).contains(&progress.len()),
        "{} progress events, expected 4 to 6",
        progress.len()
    );
    assert_eq!(completed[0].data["success"], true);
    assert_eq!(completed[0].data["summary"]["files_count"], 300);
    assert_eq!(completed[0].data["summary"]["docks_total"], 1);
    assert_eq!(completed[0].data["summary"]["docks_done"], 1);
    assert_eq!(completed[0].data["summary"]["errors"], 0);

    // The boundary events: waiting, the dock's start, its end, finalizing.
    assert_eq!(progress[0].data["phase"], "waiting");
    assert_eq!(progress[0].data["dock_id"], "");
    assert_eq!(progress.last().unwrap().data["phase"], "finalizing");
    let scanning: Vec<&SystemEvent> = progress
        .iter()
        .copied()
        .filter(|event| event.data["phase"] == "scanning")
        .collect();
    assert!(scanning.len() >= 2, "a dock start and a dock end event");
    for event in &scanning {
        assert_eq!(event.data["dock_id"], dock_id.as_str());
        assert_eq!(event.data["total"], 1);
        assert_eq!(event.data["scan"]["dock_name"], "scan-dock");
        assert_eq!(event.data["scan"]["dock_index"], 1);
        assert_eq!(
            event.data["scan"]["total_bytes_expected"],
            serde_json::Value::Null
        );
        if let Some(current_path) = event.data["scan"]["current_path"].as_str() {
            assert!(current_path.len() <= 120, "{current_path}");
            assert!(
                !current_path.contains(&dock_root),
                "the path is relative to the dock: {current_path}"
            );
        }
    }
    // The event of the dock's end carries its final numbers.
    let dock_end = scanning.last().unwrap();
    assert_eq!(dock_end.data["current"], 1);
    assert_eq!(dock_end.data["scan"]["files_scanned"], 300);
    assert_eq!(dock_end.data["scan"]["bytes_scanned"], 300);

    // The dock-level events older pages read are unchanged.
    assert_eq!(events_of_type(&events, "sync_progress").len(), 2);
    assert_eq!(events_of_type(&events, "sync_completed").len(), 1);

    // B-T7: the status endpoint reports the finished scan.
    let status = storage_snapshot_status(state).await;
    assert_eq!(status["state"], "completed");
    assert_eq!(status["task_id"], task_id.as_str());
    assert_eq!(status["outcome"]["files_count"], 300);
    assert_eq!(status["outcome"]["success"], true);
    assert_eq!(status["files_scanned"], 300);
    assert!(
        !status.to_string().contains(&dock_root),
        "no absolute path in {status}"
    );
}

/// B-T7: without a scan there is nothing to report.
#[tokio::test]
async fn test_storage_snapshot_status_is_idle_without_a_scan() {
    let state = common::setup_test_state().await;

    let status = storage_snapshot_status(state).await;

    assert_eq!(status, serde_json::json!({"state": "idle"}));
}

/// B-T7: a scan that was accepted but whose task has not started yet is
/// reported as waiting, so a page that reloads right after the 202 joins it.
#[tokio::test]
async fn test_storage_snapshot_status_reports_a_waiting_scan() {
    let state = common::setup_test_state().await;
    repoharbor_server::scan_progress::record_start(&state.scan_progress, "task-waiting");

    let status = storage_snapshot_status(state).await;

    assert_eq!(status["state"], "waiting");
    assert_eq!(status["task_id"], "task-waiting");
    assert_eq!(status["phase"], "waiting");
    assert_eq!(status["docks_total"], 0);
    assert_eq!(status["files_scanned"], 0);
    assert!(status["outcome"].is_null());
}

/// B-T8: a finished scan releases the flag that deduplicates the scans, so
/// the next trigger starts a new scan under a new task id.
#[tokio::test]
async fn test_storage_snapshot_can_be_triggered_again_after_a_scan_finished() {
    let state = common::setup_test_state().await;
    let (_dock_id, _dock_dir) = create_scanned_dock(&state, "again-dock", 3).await;
    let mut events = state.event_broadcaster.subscribe();
    let first_task_id = trigger_storage_snapshot(state.clone()).await;
    read_events_until_scan_completed(&mut events).await;

    let second_task_id = trigger_storage_snapshot(state.clone()).await;

    assert_ne!(first_task_id, second_task_id);
    read_events_until_scan_completed(&mut events).await;
    assert!(!state
        .snapshot_in_progress
        .load(std::sync::atomic::Ordering::SeqCst));
    let status = storage_snapshot_status(state).await;
    assert_eq!(status["task_id"], second_task_id.as_str());
    assert_eq!(status["state"], "completed");
}

/// A dock walk that fails the way a broken enumeration does: it panics before
/// measuring anything.
fn panicking_walk(_: &Path, _: &mut dyn FnMut(WalkProgress<'_>) -> bool) -> WalkResult {
    panic!("injected walk panic")
}

/// B-T9 (b): a dock walk that panics ends the scan as `walk_failed`. Nothing
/// is written for the dock or globally, the `sync_failed` of the aborted
/// round is still sent, and the completion event reports the failure.
#[tokio::test]
async fn test_storage_snapshot_fails_without_writing_when_a_dock_walk_panics() {
    let state = common::setup_test_state().await;
    let (dock_id, _dock_dir) = create_scanned_dock(&state, "panicking-dock", 5).await;
    let mut events = state.event_broadcaster.subscribe();
    let previous_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(|_| {}));

    repoharbor_server::snapshot::collect_snapshot_with(&state, "task-panicking", panicking_walk)
        .await;

    std::panic::set_hook(previous_hook);
    assert!(!state
        .snapshot_in_progress
        .load(std::sync::atomic::Ordering::SeqCst));
    assert!(
        state
            .storage_snapshot_repo
            .latest_snapshot(Some(&dock_id))
            .await
            .unwrap()
            .is_none(),
        "no snapshot row for the dock"
    );
    assert!(
        state
            .storage_snapshot_repo
            .latest_snapshot(None)
            .await
            .unwrap()
            .is_none(),
        "no global snapshot row"
    );

    let events: Vec<SystemEvent> = std::iter::from_fn(|| events.try_recv().ok()).collect();
    let failed = events_of_type(&events, "sync_failed");
    assert_eq!(failed.len(), 1);
    assert_eq!(failed[0].data["item_id"], "snapshot");
    assert_eq!(failed[0].data["dock_id"], dock_id.as_str());
    let completed = events_of_type(&events, "operation_completed");
    assert_eq!(completed.len(), 1);
    assert_eq!(completed[0].data["task_id"], "task-panicking");
    assert_eq!(completed[0].data["success"], false);
    assert_eq!(completed[0].data["summary"]["error_code"], "walk_failed");
    assert_eq!(
        completed[0].data["summary"]["docks_failed"],
        serde_json::json!([dock_id.clone()])
    );
    assert!(completed[0].data["summary"]["error"]
        .as_str()
        .unwrap()
        .contains("injected walk panic"));

    let status = storage_snapshot_status(state).await;
    assert_eq!(status["state"], "failed");
    assert_eq!(status["outcome"]["error_code"], "walk_failed");
    assert_eq!(status["outcome"]["success"], false);
}

/// A dock walk that measured the dock but could not read some of its entries.
fn partially_unreadable_walk(_: &Path, _: &mut dyn FnMut(WalkProgress<'_>) -> bool) -> WalkResult {
    WalkResult {
        files_count: 3,
        total_size: 30,
        errors: 2,
        root_unreadable: false,
        last_error: Some("owner/repo/locked: permission denied".to_string()),
    }
}

/// B-T9 (c): a dock folder that can be listed but holds entries that cannot
/// be read is still measured. The scan completes, writes what it counted and
/// warns that the sizes may be understated.
#[tokio::test]
async fn test_storage_snapshot_completes_with_a_warning_when_some_entries_are_unreadable() {
    let state = common::setup_test_state().await;
    let (dock_id, _dock_dir) = create_scanned_dock(&state, "partly-readable-dock", 5).await;
    let mut events = state.event_broadcaster.subscribe();

    repoharbor_server::snapshot::collect_snapshot_with(
        &state,
        "task-partly-readable",
        partially_unreadable_walk,
    )
    .await;

    let snapshot = state
        .storage_snapshot_repo
        .latest_snapshot(Some(&dock_id))
        .await
        .unwrap()
        .expect("the dock's snapshot is written with what could be read");
    assert_eq!((snapshot.files_count, snapshot.dock_path_size), (3, 30));
    assert!(
        state
            .storage_snapshot_repo
            .latest_snapshot(None)
            .await
            .unwrap()
            .is_some(),
        "the global snapshot is written"
    );

    let events: Vec<SystemEvent> = std::iter::from_fn(|| events.try_recv().ok()).collect();
    assert!(events_of_type(&events, "sync_failed").is_empty());
    let completed = events_of_type(&events, "operation_completed");
    assert_eq!(completed.len(), 1);
    assert_eq!(completed[0].data["task_id"], "task-partly-readable");
    assert_eq!(completed[0].data["success"], true);
    assert_eq!(completed[0].data["summary"]["errors"], 2);
    assert_eq!(
        completed[0].data["summary"]["last_error"],
        "owner/repo/locked: permission denied"
    );
    assert!(completed[0].data["summary"]["warning"]
        .as_str()
        .unwrap()
        .contains("understated"));

    let status = storage_snapshot_status(state).await;
    assert_eq!(status["state"], "completed");
    assert_eq!(status["errors"], 2);
}

/// B-T9 (c): a dock folder that cannot be read at all — here it is missing —
/// is not recorded as 0 bytes. The round aborts like a failed measurement: no
/// row for the dock and no global row, the `sync_failed` of the aborted
/// round, and a completion event that reports the failure.
#[tokio::test]
async fn test_storage_snapshot_fails_without_writing_for_an_unreadable_dock_root() {
    let state = common::setup_test_state().await;
    let gone = tempfile::tempdir().unwrap();
    let missing_root = gone.path().to_path_buf();
    drop(gone);
    assert!(!missing_root.exists());
    let dock = state
        .dock_repo
        .create(
            "missing-dock",
            missing_root.to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();
    let mut events = state.event_broadcaster.subscribe();

    trigger_storage_snapshot(state.clone()).await;
    let events = read_events_until(&mut events, is_scan_outcome_announced).await;

    assert!(
        state
            .storage_snapshot_repo
            .latest_snapshot(Some(&dock.id))
            .await
            .unwrap()
            .is_none(),
        "no snapshot row for the dock"
    );
    assert!(
        state
            .storage_snapshot_repo
            .latest_snapshot(None)
            .await
            .unwrap()
            .is_none(),
        "no global snapshot row"
    );
    assert!(state.last_snapshot_at.lock().unwrap().is_none());

    let failed = events_of_type(&events, "sync_failed");
    assert_eq!(failed.len(), 1, "the aborted round is announced");
    assert_eq!(failed[0].data["item_id"], "snapshot");
    assert_eq!(failed[0].data["dock_id"], dock.id.as_str());
    assert!(!failed[0].data["error"]
        .as_str()
        .unwrap()
        .contains(missing_root.to_str().unwrap()));
    let completed = events_of_type(&events, "operation_completed");
    assert_eq!(completed.len(), 1);
    assert_eq!(completed[0].data["success"], false);
    assert_eq!(completed[0].data["summary"]["error_code"], "walk_failed");
    assert_eq!(
        completed[0].data["summary"]["docks_failed"],
        serde_json::json!([dock.id.clone()])
    );
    assert!(
        !completed[0]
            .data
            .to_string()
            .contains(missing_root.to_str().unwrap()),
        "the events name no absolute path: {}",
        completed[0].data
    );

    let status = storage_snapshot_status(state).await;
    assert_eq!(status["state"], "failed");
    assert_eq!(status["outcome"]["error_code"], "walk_failed");
}

#[tokio::test]
async fn test_storage_by_platform_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-by-platform")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_by_platform_with_data() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-by-platform")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["total_size"], 3000);
    assert_eq!(arr[0]["source_size"], 1000);
    assert_eq!(arr[0]["release_size"], 2000);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
    assert_eq!(arr[0]["repo_count"], 1);
}

#[tokio::test]
async fn test_storage_top_repos_empty() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 0);
}

#[tokio::test]
async fn test_storage_top_repos_with_data() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["repo_owner"], "owner1");
    assert_eq!(arr[0]["dock_name"], "test-dock");
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["storage_size"], 3000);
    assert_eq!(arr[0]["sync_items_count"], 2);
    assert_eq!(arr[0]["source_count"], 1);
    assert_eq!(arr[0]["release_count"], 1);
}

#[tokio::test]
async fn test_storage_top_repos_with_limit() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=20")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
}

#[tokio::test]
async fn test_storage_trend_stale_data_gap() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let ten_days_ago = (chrono::Utc::now().date_naive() - chrono::Duration::days(10))
        .format("%Y-%m-%d")
        .to_string();

    let snap_old = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: ten_days_ago.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", ten_days_ago),
    };
    state.storage_snapshot_repo.upsert(snap_old).await.unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["anomaly"], false);
}

#[tokio::test]
async fn test_storage_trend_divide_by_zero() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 0,
        sync_items_size: 0,
        source_size: 0,
        release_size: 0,
        files_count: 0,
        sync_items_count: 0,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[1]["growth_rate"], serde_json::Value::Null);
    assert_eq!(arr[1]["anomaly"], false);
}

#[tokio::test]
async fn test_storage_trend_shrink_anomaly() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: yesterday.clone(),
        dock_path_size: 5000,
        sync_items_size: 5000,
        source_size: 3000,
        release_size: 2000,
        files_count: 500,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: None,
        snapshot_date: today.clone(),
        dock_path_size: 1000,
        sync_items_size: 1000,
        source_size: 500,
        release_size: 500,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-trend")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[1]["anomaly"], true);
    assert_eq!(arr[1]["anomaly_type"], "shrink");
}

#[tokio::test]
async fn test_storage_by_platform_with_dock_filter() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!(
                    "/api/stats/storage-by-platform?dock_id={}",
                    dock_id
                ))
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["platform"], "github");
    assert_eq!(arr[0]["total_size"], 3000);
}

#[tokio::test]
async fn test_storage_top_repos_with_dock_filter() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage-top-repos?dock_id={}", dock_id))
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
    assert_eq!(arr[0]["repo_name"], "repo1");
    assert_eq!(arr[0]["storage_size"], 3000);
}

#[tokio::test]
async fn test_storage_trend_with_dock_filter() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    let yesterday = (chrono::Utc::now().date_naive() - chrono::Duration::days(1))
        .format("%Y-%m-%d")
        .to_string();

    let snap_yesterday = StorageSnapshot {
        id: 0,
        dock_id: Some(dock_id.clone()),
        snapshot_date: yesterday.clone(),
        dock_path_size: 1000,
        sync_items_size: 500,
        source_size: 300,
        release_size: 200,
        files_count: 100,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", yesterday),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_yesterday)
        .await
        .unwrap();

    let snap_today = StorageSnapshot {
        id: 0,
        dock_id: Some(dock_id.clone()),
        snapshot_date: today.clone(),
        dock_path_size: 1200,
        sync_items_size: 600,
        source_size: 400,
        release_size: 200,
        files_count: 120,
        sync_items_count: 10,
        created_at: format!("{} 00:00:00", today),
    };
    state
        .storage_snapshot_repo
        .upsert(snap_today)
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage-trend?dock_id={}", dock_id))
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 2);
    assert_eq!(arr[0]["date"], yesterday);
    assert_eq!(arr[1]["date"], today);
}

#[tokio::test]
async fn test_storage_top_repos_limit_50() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=50")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
}

#[tokio::test]
async fn test_storage_top_repos_invalid_limit() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=999")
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
    let arr = json.as_array().unwrap();
    assert_eq!(arr.len(), 1);
}

#[tokio::test]
async fn test_storage_stats_dock_path_size_taken_from_snapshot() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("file1.txt"), "hello").unwrap();

    let dock = state
        .dock_repo
        .create(
            "snapshot-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    // A stale value in `docks.path_size` that must not be read anymore,
    // written straight to the table because no repository method writes
    // this column anymore.
    state
        .db
        .execute_unprepared(&format!(
            "UPDATE docks SET path_size = 111, path_files_count = 2 WHERE id = '{}'",
            dock.id
        ))
        .await
        .unwrap();

    // The snapshot value wins over both the stale column and the directory.
    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    state
        .storage_snapshot_repo
        .upsert(StorageSnapshot {
            id: 0,
            dock_id: Some(dock.id.clone()),
            snapshot_date: today.clone(),
            dock_path_size: 4096,
            sync_items_size: 0,
            source_size: 0,
            release_size: 0,
            files_count: 7,
            sync_items_count: 0,
            created_at: format!("{} 08:00:00", today),
        })
        .await
        .unwrap();

    let app = routes::create_router(state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["docks"][0]["dock_path_size"]["total_size"], 4096);
    assert_eq!(json["docks"][0]["dock_path_size"]["files_count"], 7);
    assert_eq!(json["dock_path_size"]["total_size"], 4096);
    assert_eq!(json["dock_path_size"]["files_count"], 7);

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage?dock_id={}", dock.id))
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
    assert_eq!(json["docks"][0]["dock_path_size"]["total_size"], 4096);
    assert_eq!(json["docks"][0]["dock_path_size"]["files_count"], 7);
}

#[tokio::test]
async fn test_storage_stats_fallback_without_snapshot() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("f1.txt"), "hello").unwrap();
    std::fs::write(dock_dir.path().join("f2.txt"), "world!").unwrap();

    state
        .dock_repo
        .create(
            "fallback-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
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
    assert_eq!(json["dock_path_size"]["files_count"], 2);
    assert_eq!(json["dock_path_size"]["total_size"], 11);
}

#[tokio::test]
async fn test_storage_stats_fallback_does_not_write_back_path_size() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    std::fs::write(dock_dir.path().join("f1.txt"), "hello").unwrap();

    let dock = state
        .dock_repo
        .create(
            "fallback-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    let app = routes::create_router(state.clone());
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);

    let dock_after = state.dock_repo.get(&dock.id).await.unwrap().unwrap();
    assert_eq!(dock_after.path_size, None);
    assert_eq!(dock_after.path_files_count, None);
}

async fn write_dock_snapshots(state: &Arc<AppState>, dock_id: &str, sizes: &[(i64, i64)]) {
    for (days_back, size) in sizes {
        let date = (chrono::Utc::now().date_naive() - chrono::Duration::days(*days_back))
            .format("%Y-%m-%d")
            .to_string();
        state
            .storage_snapshot_repo
            .upsert(StorageSnapshot {
                id: 0,
                dock_id: Some(dock_id.to_string()),
                snapshot_date: date.clone(),
                dock_path_size: *size,
                sync_items_size: 0,
                source_size: 0,
                release_size: 0,
                files_count: 0,
                sync_items_count: 0,
                created_at: format!("{} 08:00:00", date),
            })
            .await
            .unwrap();
    }
}

#[tokio::test]
async fn test_storage_overview_days_until_full_positive_growth() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "trend-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    // Three points: 0 -> 1000 -> 2000 over two calendar days (growth 1000/day).
    write_dock_snapshots(&state, &dock.id, &[(2, 0), (1, 1000), (0, 2000)]).await;

    state
        .storage_stats_cache_repo
        .upsert(StorageStatsCache {
            disk_available_bytes: 5_000,
            data_dir_path: dock_dir.path().to_string_lossy().to_string(),
            ..Default::default()
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["days_until_full"], 5);
}

#[tokio::test]
async fn test_storage_overview_days_until_full_null_without_growth() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "flat-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    // Three points with no growth: the last point is not greater than the first.
    write_dock_snapshots(&state, &dock.id, &[(2, 2000), (1, 2000), (0, 2000)]).await;

    state
        .storage_stats_cache_repo
        .upsert(StorageStatsCache {
            disk_available_bytes: 5_000,
            data_dir_path: dock_dir.path().to_string_lossy().to_string(),
            ..Default::default()
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert!(json["days_until_full"].is_null());
}

#[tokio::test]
async fn test_storage_overview_days_until_full_null_without_snapshots() {
    let state = common::setup_test_state().await;

    let dock_dir = tempfile::tempdir().unwrap();
    state
        .dock_repo
        .create(
            "empty-trend-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap();

    state
        .storage_stats_cache_repo
        .upsert(StorageStatsCache {
            disk_available_bytes: 5_000,
            data_dir_path: dock_dir.path().to_string_lossy().to_string(),
            ..Default::default()
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert!(json["days_until_full"].is_null());
}

#[cfg(windows)]
#[tokio::test]
async fn test_storage_overview_days_until_full_null_on_other_disk() {
    // Skips silently when the test data dir has no drive prefix or when no
    // drive other than the data dir drive is available.
    let state = common::setup_test_state().await;

    let data_drive = match std::path::Path::new(&state.data_dir).components().next() {
        Some(std::path::Component::Prefix(p)) => p.as_os_str().to_string_lossy().to_lowercase(),
        _ => return,
    };
    let other_drive = (b'C'..=b'Z')
        .map(|c| format!("{}:\\", c as char))
        .find(|p| !p[..2].eq_ignore_ascii_case(&data_drive) && std::path::Path::new(p).exists());
    let Some(other_drive) = other_drive else {
        return;
    };

    let dock_root = format!(
        "{}\\repoharbor-other-disk-{}",
        other_drive.trim_end_matches('\\'),
        uuid::Uuid::new_v4()
    );
    let dock = state
        .dock_repo
        .create("other-disk-dock", &dock_root, "{owner}/{repo}")
        .await
        .unwrap();

    // The dock has growth, but it sits on a different volume than the data
    // dir the cache reports, so it must not be counted.
    write_dock_snapshots(&state, &dock.id, &[(2, 0), (1, 1000), (0, 2000)]).await;

    state
        .storage_stats_cache_repo
        .upsert(StorageStatsCache {
            disk_available_bytes: 5_000,
            data_dir_path: state.data_dir.to_string_lossy().to_string(),
            ..Default::default()
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert!(json["days_until_full"].is_null());
}

#[tokio::test]
async fn test_storage_overview_snapshot_taken_at_with_snapshot() {
    let state = common::setup_test_state().await;

    let today = chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string();
    state
        .storage_snapshot_repo
        .upsert(StorageSnapshot {
            id: 0,
            dock_id: None,
            snapshot_date: today.clone(),
            dock_path_size: 1000,
            sync_items_size: 0,
            source_size: 0,
            release_size: 0,
            files_count: 0,
            sync_items_count: 0,
            created_at: "2026-12-13 08:00:00".to_string(),
        })
        .await
        .unwrap();

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(json["snapshot_taken_at"], "2026-12-13 08:00:00");
}

#[tokio::test]
async fn test_storage_overview_snapshot_taken_at_null_without_snapshot() {
    let state = common::setup_test_state().await;

    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-overview")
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
    assert_eq!(
        json.get("snapshot_taken_at"),
        Some(&serde_json::Value::Null)
    );
}

// ---- `with_growth` on GET /api/stats/storage-top-repos (GR-10 to GR-21) ----

/// Latest snapshot day D of the growth scenarios: a Friday, so that the
/// weekend gap of GR-17 can be expressed.
fn latest_snapshot_day() -> chrono::NaiveDate {
    chrono::NaiveDate::from_ymd_opt(2026, 12, 18).unwrap()
}

/// The day `offset` days before D, in the table's `YYYY-MM-DD` form.
fn snapshot_day(offset: i64) -> String {
    (latest_snapshot_day() + chrono::Duration::days(offset))
        .format("%Y-%m-%d")
        .to_string()
}

fn repo_snapshot_row(
    date: &str,
    repo_id: &str,
    dock_id: &str,
    storage_size: i64,
) -> RepoStorageSnapshot {
    RepoStorageSnapshot {
        id: 0,
        snapshot_date: date.to_string(),
        repo_id: repo_id.to_string(),
        dock_id: dock_id.to_string(),
        storage_size,
        source_size: storage_size,
        release_size: 0,
        created_at: format!("{date} 00:00:00"),
    }
}

/// Replaces the snapshot rows of the day `offset` days before D with one row
/// of the given size per `(repo_id, dock_id)` pair.
async fn write_repo_snapshot_day(state: &Arc<AppState>, offset: i64, combos: &[(&str, &str, i64)]) {
    let date = snapshot_day(offset);
    let rows = combos
        .iter()
        .map(|(repo_id, dock_id, size)| repo_snapshot_row(&date, repo_id, dock_id, *size))
        .collect();
    state
        .repo_storage_snapshot_repo
        .replace_date(&date, rows)
        .await
        .unwrap();
}

fn source_item(repo_id: &str, dock_id: &str) -> NewSyncItem {
    NewSyncItem {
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
    }
}

/// Adds a repository with one synced source item of `storage_size` bytes in
/// the dock, which makes it one more row of the ranking.
async fn add_ranked_repo(
    state: &Arc<AppState>,
    dock_id: &str,
    name: &str,
    storage_size: i64,
) -> String {
    let repo = state
        .git_repo
        .create(&format!("https://github.com/owner1/{name}"), &[])
        .await
        .unwrap();
    let item = state
        .sync_item_repo
        .create(source_item(&repo.id, dock_id))
        .await
        .unwrap();
    state
        .sync_item_repo
        .update_storage_size(&item.id, storage_size)
        .await
        .unwrap();
    repo.id
}

/// Sends `GET /api/stats/storage-top-repos{query}` and returns the status
/// and the raw body.
async fn fetch_top_repos(state: Arc<AppState>, query: &str) -> (StatusCode, String) {
    let app = routes::create_router(state);
    let response = app
        .oneshot(
            Request::builder()
                .uri(format!("/api/stats/storage-top-repos{query}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, String::from_utf8(body.to_vec()).unwrap())
}

async fn fetch_top_repo_rows(state: Arc<AppState>, query: &str) -> Vec<serde_json::Value> {
    let (status, body) = fetch_top_repos(state, query).await;
    assert_eq!(status, StatusCode::OK, "body: {body}");
    serde_json::from_str(&body).unwrap()
}

/// The `growth` object of a row whose windows are both `null`.
const NULL_GROWTH: &str = r#","growth":{"7d":null,"30d":null}"#;

/// The row of the fixture repository exactly as the endpoint serializes it,
/// with `growth` appended verbatim.
fn fixture_row_json(repo_id: &str, dock_id: &str, growth: &str) -> String {
    format!(
        "{{\"repo_id\":\"{repo_id}\",\"repo_name\":\"repo1\",\"repo_owner\":\"owner1\",\
         \"dock_id\":\"{dock_id}\",\"dock_name\":\"test-dock\",\"platform\":\"github\",\
         \"storage_size\":3000,\"sync_items_count\":2,\"source_count\":1,\
         \"release_count\":1{growth}}}"
    )
}

/// `(delta, rate_pct, from_date, to_date, calendar_days)` of one serialized
/// window, or `None` when the window is `null`.
fn window_fields(window: &serde_json::Value) -> Option<(i64, Option<f64>, String, String, i64)> {
    if window.is_null() {
        return None;
    }
    Some((
        window["delta"].as_i64().unwrap(),
        window["rate_pct"].as_f64(),
        window["from_date"].as_str().unwrap().to_string(),
        window["to_date"].as_str().unwrap().to_string(),
        window["calendar_days"].as_i64().unwrap(),
    ))
}

fn row_of<'a>(rows: &'a [serde_json::Value], repo_name: &str) -> &'a serde_json::Value {
    rows.iter()
        .find(|row| row["repo_name"] == repo_name)
        .expect("the row is part of the ranking")
}

/// GR-10: without `with_growth`, and with it set to `false`, the response is
/// byte for byte the ten-field array the endpoint produced before.
#[tokio::test]
async fn test_storage_top_repos_without_with_growth_is_unchanged() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let expected = format!("[{}]", fixture_row_json(&repo_id, &dock_id, ""));

    for query in ["?limit=1000", "?limit=1000&with_growth=false"] {
        let (status, body) = fetch_top_repos(state.clone(), query).await;
        assert_eq!(status, StatusCode::OK, "query {query}");
        assert_eq!(body, expected, "query {query}");
    }
}

/// GR-11: with an empty snapshot table every row reports both windows as `null`.
#[tokio::test]
async fn test_storage_top_repos_growth_is_null_on_an_empty_snapshot_table() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;

    let (status, body) = fetch_top_repos(state, "?limit=1000&with_growth=true").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        format!("[{}]", fixture_row_json(&repo_id, &dock_id, NULL_GROWTH))
    );
}

/// GR-12: rows of the latest day alone give every row `null` windows.
#[tokio::test]
async fn test_storage_top_repos_growth_is_null_with_only_the_latest_day() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    write_repo_snapshot_day(&state, 0, &[(&repo_id, &dock_id, 3000)]).await;

    let (status, body) = fetch_top_repos(state, "?limit=1000&with_growth=true").await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        format!("[{}]", fixture_row_json(&repo_id, &dock_id, NULL_GROWTH))
    );
}

/// GR-13: sizes 1000 and 1500 on the two latest days give `delta` 500 and
/// `rate_pct` 50 for both windows, and the rows keep their `storage_size` order.
#[tokio::test]
async fn test_storage_top_repos_growth_reports_the_delta_and_rate() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let larger = add_ranked_repo(&state, &dock_id, "repo2", 9000).await;
    write_repo_snapshot_day(
        &state,
        -1,
        &[(&repo_id, &dock_id, 1000), (&larger, &dock_id, 1000)],
    )
    .await;
    write_repo_snapshot_day(
        &state,
        0,
        &[(&repo_id, &dock_id, 1500), (&larger, &dock_id, 1500)],
    )
    .await;

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    let sizes: Vec<i64> = rows
        .iter()
        .map(|row| row["storage_size"].as_i64().unwrap())
        .collect();
    assert_eq!(sizes, [9000, 3000], "rows stay ordered by storage_size");
    let expected = Some((500, Some(50.0), snapshot_day(-1), snapshot_day(0), 2));
    for row in &rows {
        assert_eq!(window_fields(&row["growth"]["7d"]), expected);
        assert_eq!(window_fields(&row["growth"]["30d"]), expected);
    }
}

/// GR-14 and GR-15: shrinking from 1000 to 900 gives `delta` -100 and
/// `rate_pct` -10; growing from 0 bytes gives `rate_pct` null.
#[tokio::test]
async fn test_storage_top_repos_growth_reports_shrink_and_zero_baseline() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let from_nothing = add_ranked_repo(&state, &dock_id, "repo2", 500).await;
    write_repo_snapshot_day(
        &state,
        -1,
        &[(&repo_id, &dock_id, 1000), (&from_nothing, &dock_id, 0)],
    )
    .await;
    write_repo_snapshot_day(
        &state,
        0,
        &[(&repo_id, &dock_id, 900), (&from_nothing, &dock_id, 500)],
    )
    .await;

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    assert_eq!(
        window_fields(&row_of(&rows, "repo1")["growth"]["7d"]),
        Some((-100, Some(-10.0), snapshot_day(-1), snapshot_day(0), 2))
    );
    assert_eq!(
        window_fields(&row_of(&rows, "repo2")["growth"]["30d"]),
        Some((500, None, snapshot_day(-1), snapshot_day(0), 2))
    );
}

/// GR-16: with a row on every day each window starts on its nominal start
/// date and spans exactly its own length.
#[tokio::test]
async fn test_storage_top_repos_growth_daily_rows_start_at_the_window_start() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    for offset in -40..=0 {
        let size = if offset == 0 { 1500 } else { 1000 };
        write_repo_snapshot_day(&state, offset, &[(&repo_id, &dock_id, size)]).await;
    }

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    let growth = &rows[0]["growth"];
    assert_eq!(
        window_fields(&growth["7d"]),
        Some((500, Some(50.0), snapshot_day(-6), snapshot_day(0), 7))
    );
    assert_eq!(
        window_fields(&growth["30d"]),
        Some((500, Some(50.0), snapshot_day(-29), snapshot_day(0), 30))
    );
}

/// GR-17: when D is a Friday and the weekend has no rows, the 7-day window
/// starts on the previous Friday and spans 8 days.
#[tokio::test]
async fn test_storage_top_repos_growth_skips_a_weekend_without_rows() {
    assert_eq!(latest_snapshot_day().weekday(), chrono::Weekday::Fri);
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    // The working days of both weeks: -7 is the previous Friday, -6 and -5
    // the weekend without rows.
    for offset in [-11, -10, -9, -8, -7, -4, -3, -2, -1, 0] {
        let size = if offset == 0 { 900 } else { 1000 };
        write_repo_snapshot_day(&state, offset, &[(&repo_id, &dock_id, size)]).await;
    }

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    let growth = &rows[0]["growth"];
    assert_eq!(
        window_fields(&growth["7d"]),
        Some((-100, Some(-10.0), snapshot_day(-7), snapshot_day(0), 8))
    );
    // The nominal 30-day start lies before every row, so the baseline is the
    // oldest row inside the slack.
    assert_eq!(
        window_fields(&growth["30d"]),
        Some((-100, Some(-10.0), snapshot_day(-11), snapshot_day(0), 12))
    );
}

/// GR-18: a window is `null` when only the latest day exists or when the only
/// earlier row lies four days before the window's nominal start.
#[tokio::test]
async fn test_storage_top_repos_growth_is_null_without_a_row_in_the_slack() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let late = add_ranked_repo(&state, &dock_id, "repo2", 2000).await;
    let old = add_ranked_repo(&state, &dock_id, "repo3", 1000).await;
    write_repo_snapshot_day(&state, -10, &[(&late, &dock_id, 1000)]).await;
    write_repo_snapshot_day(&state, -33, &[(&old, &dock_id, 1000)]).await;
    write_repo_snapshot_day(
        &state,
        0,
        &[
            (&repo_id, &dock_id, 3000),
            (&late, &dock_id, 1000),
            (&old, &dock_id, 1000),
        ],
    )
    .await;

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    let only_latest = &row_of(&rows, "repo1")["growth"];
    assert!(only_latest["7d"].is_null());
    assert!(only_latest["30d"].is_null());
    // Four days before the 7-day start: outside that window's slack, but the
    // nearest row of the 30-day window.
    let late = &row_of(&rows, "repo2")["growth"];
    assert!(late["7d"].is_null());
    assert_eq!(
        window_fields(&late["30d"]),
        Some((0, Some(0.0), snapshot_day(-10), snapshot_day(0), 11))
    );
    // Four days before the 30-day start.
    let old = &row_of(&rows, "repo3")["growth"];
    assert!(old["7d"].is_null());
    assert!(old["30d"].is_null());
}

/// GR-18, the other side of the edge: the slack ends three days before the
/// nominal start `S`, so a row dated exactly `S - 3` is still adopted as the
/// baseline.
#[tokio::test]
async fn test_storage_top_repos_growth_adopts_a_row_at_the_slack_edge() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let long_window_repo = add_ranked_repo(&state, &dock_id, "repo2", 2000).await;
    // `S - 3` lies nine days before D for the 7-day window and 32 days before
    // D for the 30-day window.
    write_repo_snapshot_day(&state, -9, &[(&repo_id, &dock_id, 1000)]).await;
    write_repo_snapshot_day(&state, -32, &[(&long_window_repo, &dock_id, 800)]).await;
    write_repo_snapshot_day(
        &state,
        0,
        &[
            (&repo_id, &dock_id, 1500),
            (&long_window_repo, &dock_id, 1000),
        ],
    )
    .await;

    let rows = fetch_top_repo_rows(state, "?limit=1000&with_growth=true").await;

    let short = &row_of(&rows, "repo1")["growth"];
    let expected = Some((500, Some(50.0), snapshot_day(-9), snapshot_day(0), 10));
    assert_eq!(window_fields(&short["7d"]), expected);
    // No row lies closer to the 30-day start, so the same row is its baseline.
    assert_eq!(window_fields(&short["30d"]), expected);
    let long = &row_of(&rows, "repo2")["growth"];
    assert!(long["7d"].is_null());
    assert_eq!(
        window_fields(&long["30d"]),
        Some((200, Some(25.0), snapshot_day(-32), snapshot_day(0), 33))
    );
}

/// GR-19: `with_growth` accepts only `true` or `false`; any other value is
/// rejected with the endpoint's JSON error body in the `validation` category.
#[tokio::test]
async fn test_storage_top_repos_rejects_an_invalid_with_growth() {
    let state = common::setup_test_state().await;
    let (_, _, _guard) = setup_storage_test_data(&state).await;

    for value in ["abc", "TRUE", "1", ""] {
        let (status, body) = fetch_top_repos(state.clone(), &format!("?with_growth={value}")).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "with_growth={value:?}");
        let json: serde_json::Value = serde_json::from_str(&body).unwrap();
        assert_eq!(json["error_category"], "validation");
        assert_eq!(json["error"], "with_growth must be true or false");
        assert_eq!(json["status"], 400);
    }
}

/// GR-20: `limit=9999` still returns at most 1000 rows, now each with `growth`.
#[tokio::test]
async fn test_storage_top_repos_growth_keeps_the_limit_cap() {
    let state = common::setup_test_state().await;
    let (dock_id, _, _guard) = setup_storage_test_data(&state).await;
    // Together with the fixture repository these exceed the cap of 1000 rows.
    for i in 0..1000 {
        add_ranked_repo(&state, &dock_id, &format!("bulk{i}"), 1000 + i).await;
    }

    let rows = fetch_top_repo_rows(state, "?limit=9999&with_growth=true").await;

    assert_eq!(rows.len(), 1000);
    assert!(rows.iter().all(|row| row["growth"]["7d"].is_null()));
    assert!(rows.iter().all(|row| row["growth"]["30d"].is_null()));
}

/// GR-20, the lower edge: `limit=1` together with `with_growth=true` answers
/// exactly one row, and that row still carries its own growth.
#[tokio::test]
async fn test_storage_top_repos_growth_with_limit_one_returns_one_row() {
    let state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    let larger = add_ranked_repo(&state, &dock_id, "repo2", 9000).await;
    write_repo_snapshot_day(
        &state,
        -1,
        &[(&repo_id, &dock_id, 1000), (&larger, &dock_id, 1000)],
    )
    .await;
    write_repo_snapshot_day(
        &state,
        0,
        &[(&repo_id, &dock_id, 1500), (&larger, &dock_id, 1200)],
    )
    .await;

    let rows = fetch_top_repo_rows(state, "?limit=1&with_growth=true").await;

    assert_eq!(rows.len(), 1);
    assert_eq!(
        rows[0]["repo_name"], "repo2",
        "the largest row wins the limit"
    );
    assert_eq!(
        window_fields(&rows[0]["growth"]["7d"]),
        Some((200, Some(20.0), snapshot_day(-1), snapshot_day(0), 2))
    );
}

/// GR-21: when the latest snapshot date cannot be read, the ranking still
/// answers 200 with `null` windows and logs one `stats:` warning that
/// carries the error.
#[tokio::test]
async fn test_storage_top_repos_growth_latest_date_read_failure_warns() {
    let mut state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    Arc::get_mut(&mut state)
        .expect("the test state is not shared yet")
        .repo_storage_snapshot_repo = Arc::new(ReadFailingRepo {
        fail_latest_date: true,
    });

    let logs = LogCapture::default();
    let (status, body) = {
        let _log_guard = logs.install();
        fetch_top_repos(state, "?with_growth=true").await
    };

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        format!("[{}]", fixture_row_json(&repo_id, &dock_id, NULL_GROWTH))
    );
    let warning = logs.single_warning();
    assert_eq!(warning.target, "repoharbor_server::routes::stats");
    assert!(warning.message.starts_with("stats: "), "{warning:?}");
    assert!(
        warning.fields["error"].contains("injected read failure"),
        "{warning:?}"
    );
    assert!(
        !warning.fields.contains_key("dock_id"),
        "no dock filter was requested: {warning:?}"
    );
}

/// GR-21: the same degradation when the date is readable but the rows are
/// not; the warning then carries the `dock_id` filter of the request.
#[tokio::test]
async fn test_storage_top_repos_growth_range_read_failure_warns() {
    let mut state = common::setup_test_state().await;
    let (dock_id, repo_id, _guard) = setup_storage_test_data(&state).await;
    Arc::get_mut(&mut state)
        .expect("the test state is not shared yet")
        .repo_storage_snapshot_repo = Arc::new(ReadFailingRepo {
        fail_latest_date: false,
    });

    let logs = LogCapture::default();
    let (status, body) = {
        let _log_guard = logs.install();
        fetch_top_repos(state, &format!("?dock_id={dock_id}&with_growth=true")).await
    };

    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        body,
        format!("[{}]", fixture_row_json(&repo_id, &dock_id, NULL_GROWTH))
    );
    let warning = logs.single_warning();
    assert!(
        warning.fields["error"].contains("injected read failure"),
        "{warning:?}"
    );
    assert_eq!(warning.fields["dock_id"], dock_id, "{warning:?}");
}

/// `dock_id` keeps narrowing the rows, and each row carries the growth of its
/// own "repository × dock" combination.
#[tokio::test]
async fn test_storage_top_repos_growth_with_dock_filter() {
    let state = common::setup_test_state().await;
    let (dock_a, repo_id, _guard) = setup_storage_test_data(&state).await;
    let second_dock_dir = tempfile::tempdir().unwrap();
    let dock_b = state
        .dock_repo
        .create(
            "other-dock",
            second_dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}",
        )
        .await
        .unwrap()
        .id;
    let item_in_b = state
        .sync_item_repo
        .create(source_item(&repo_id, &dock_b))
        .await
        .unwrap();
    state
        .sync_item_repo
        .update_storage_size(&item_in_b.id, 5000)
        .await
        .unwrap();
    write_repo_snapshot_day(
        &state,
        -1,
        &[(&repo_id, &dock_a, 1000), (&repo_id, &dock_b, 1000)],
    )
    .await;
    write_repo_snapshot_day(
        &state,
        0,
        &[(&repo_id, &dock_a, 1500), (&repo_id, &dock_b, 900)],
    )
    .await;

    let rows = fetch_top_repo_rows(
        state.clone(),
        &format!("?dock_id={dock_a}&with_growth=true"),
    )
    .await;
    assert_eq!(rows.len(), 1);
    assert_eq!(
        window_fields(&rows[0]["growth"]["7d"]),
        Some((500, Some(50.0), snapshot_day(-1), snapshot_day(0), 2))
    );

    let rows = fetch_top_repo_rows(state, &format!("?dock_id={dock_b}&with_growth=true")).await;
    assert_eq!(rows.len(), 1);
    assert_eq!(
        window_fields(&rows[0]["growth"]["7d"]),
        Some((-100, Some(-10.0), snapshot_day(-1), snapshot_day(0), 2))
    );
}

/// Stands in for a snapshot table whose reads fail. With `fail_latest_date`
/// unset the latest date is readable, which moves the failure to the row read.
struct ReadFailingRepo {
    fail_latest_date: bool,
}

#[async_trait::async_trait]
impl RepoStorageSnapshotRepository for ReadFailingRepo {
    async fn replace_date(
        &self,
        _date: &str,
        _rows: Vec<RepoStorageSnapshot>,
    ) -> Result<(), DbError> {
        Ok(())
    }

    async fn query_range(
        &self,
        _from_date: &str,
        _to_date: &str,
    ) -> Result<Vec<RepoStorageSnapshot>, DbError> {
        Err(DbError::Validation("injected read failure".to_string()))
    }

    async fn latest_date(&self) -> Result<Option<String>, DbError> {
        if self.fail_latest_date {
            Err(DbError::Validation("injected read failure".to_string()))
        } else {
            Ok(Some(snapshot_day(0)))
        }
    }

    async fn delete_before_date(&self, _date: &str) -> Result<u64, DbError> {
        Ok(0)
    }
}

/// Every `tracing` event emitted on the thread the capture is installed on.
#[derive(Clone, Default)]
struct LogCapture(Arc<Mutex<Vec<CapturedLog>>>);

#[derive(Debug)]
struct CapturedLog {
    level: tracing::Level,
    target: String,
    message: String,
    fields: BTreeMap<String, String>,
}

impl LogCapture {
    /// Captures the events of the current thread until the guard is dropped.
    fn install(&self) -> tracing::subscriber::DefaultGuard {
        tracing::subscriber::set_default(tracing_subscriber::registry().with(self.clone()))
    }

    /// The only warning captured so far.
    fn single_warning(self) -> CapturedLog {
        let warnings: Vec<CapturedLog> = self
            .0
            .lock()
            .unwrap()
            .drain(..)
            .filter(|log| log.level == tracing::Level::WARN)
            .collect();
        assert_eq!(warnings.len(), 1, "exactly one warning: {warnings:?}");
        warnings.into_iter().next().unwrap()
    }
}

impl<S> tracing_subscriber::Layer<S> for LogCapture
where
    S: tracing::Subscriber + for<'a> tracing_subscriber::registry::LookupSpan<'a>,
{
    fn on_event(
        &self,
        event: &tracing::Event<'_>,
        _ctx: tracing_subscriber::layer::Context<'_, S>,
    ) {
        let mut collector = FieldCollector::default();
        event.record(&mut collector);
        self.0.lock().unwrap().push(CapturedLog {
            level: *event.metadata().level(),
            target: event.metadata().target().to_string(),
            message: collector.message,
            fields: collector.fields,
        });
    }
}

#[derive(Default)]
struct FieldCollector {
    message: String,
    fields: BTreeMap<String, String>,
}

impl tracing::field::Visit for FieldCollector {
    fn record_str(&mut self, field: &tracing::field::Field, value: &str) {
        self.store(field.name(), value.to_string());
    }

    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        self.store(field.name(), format!("{value:?}"));
    }
}

impl FieldCollector {
    fn store(&mut self, name: &str, value: String) {
        if name == "message" {
            // A message recorded through `Debug` carries surrounding quotes.
            self.message = value.trim_matches('"').to_string();
        } else {
            self.fields.insert(name.to_string(), value);
        }
    }
}
