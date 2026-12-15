mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::models::*;
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use sea_orm::ConnectionTrait;
use std::sync::Arc;
use tower::ServiceExt;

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
