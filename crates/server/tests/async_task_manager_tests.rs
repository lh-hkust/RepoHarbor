mod common;

use repoharbor_core::models::*;
use repoharbor_core::task_manager::{TaskError, TaskEvent, TaskSource};
use repoharbor_server::scheduler_loop::{cleanup_orphaned_tasks, scheduler_tick};
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tokio::sync::broadcast;
use tokio::time::{timeout_at, Duration, Instant};

async fn setup_test_state(max_concurrent: usize) -> Arc<AppState> {
    let state = common::setup_test_state_with_concurrency(max_concurrent).await;
    common::create_standard_test_data(&state).await;
    state
}

async fn get_item_id(state: &Arc<AppState>) -> String {
    let items = state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap();
    items[0].id.clone()
}

async fn get_dock_id(state: &Arc<AppState>) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    docks[0].id.clone()
}

async fn create_extra_item(state: &Arc<AppState>, branch: &str) -> String {
    let docks = state.dock_repo.list().await.unwrap();
    let repos = state.git_repo.list().await.unwrap();
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repos[0].id.clone(),
            dock_id: docks[0].id.clone(),
            item_type: "branch".to_string(),
            branch: branch.to_string(),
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
    item.id
}

fn make_new_task(item_id: &str, dock_id: &str, status: &str) -> NewSyncTask {
    NewSyncTask {
        sync_item_id: item_id.to_string(),
        dock_id: Some(dock_id.to_string()),
        status: status.to_string(),
        commit: None,
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        error_message: None,
        error_category: None,
        source: "manual".to_string(),
    }
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
    timeout_secs: u64,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    loop {
        match timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id && matches!(event, TaskEvent::TaskCompleted { .. }) {
                    return event;
                }
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => {
                panic!(
                    "broadcast channel closed before TaskCompleted for task {}",
                    task_id
                );
            }
            Err(_) => {
                panic!(
                    "timeout waiting for TaskCompleted event for task {}",
                    task_id
                );
            }
        }
    }
}

#[tokio::test]
async fn test_manual_source_sync_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    // This end-to-end case needs a longer wait when the machine is under
    // heavy load (for example during a full `cargo test` run), so allow up
    // to 30 seconds for the TaskCompleted event.
    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(status, "failed", "task should fail (fake repo URL)");
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "failed");

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "error");
}

/// Spawns a local mock of the GitHub REST API used by the release sync
/// pipeline:
/// - `GET /repos/{owner}/{repo}/releases` returns one release with a single
///   asset whose `browser_download_url` points back at this server
/// - `GET /releases/download/{tag}/{asset}` serves the given bytes
///
/// Returns the server's base URL (e.g. `http://127.0.0.1:41235`). The
/// release worker reaches this server because `create_platform("github",
/// Some(base_url))` reroutes the GitHub API root, so the test exercises the
/// real fetch -> filter -> download -> manifest chain without touching
/// api.github.com.
async fn spawn_github_release_mock(asset_bytes: Vec<u8>) -> String {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("failed to bind mock listener");
    let addr = listener
        .local_addr()
        .expect("failed to read mock listener address");
    let base = format!("http://{addr}");

    let releases_json = serde_json::json!([{
        "tag_name": "v1.0.0",
        "name": "v1.0.0",
        "assets": [{
            "name": "artifact.bin",
            "browser_download_url": format!("{base}/releases/download/v1.0.0/artifact.bin"),
            "size": asset_bytes.len(),
        }],
        "published_at": "2026-12-01T00:00:00Z",
    }]);

    let app = axum::Router::new()
        .route(
            "/repos/:owner/:repo/releases",
            axum::routing::get(move || {
                let json = releases_json.clone();
                async move { axum::Json(json) }
            }),
        )
        .route(
            "/releases/download/:tag/:asset",
            axum::routing::get(move || {
                let bytes = asset_bytes.clone();
                async move { axum::body::Body::from(bytes) }
            }),
        );
    tokio::spawn(async move {
        if let Err(e) = axum::serve(listener, app).await {
            panic!("mock github server failed: {e}");
        }
    });
    base
}

/// reqwest clients honor HTTP(S)_PROXY/ALL_PROXY by default. Tests that talk
/// to a loopback mock must never be routed through a corporate proxy, so
/// make sure NO_PROXY covers loopback for this test process. Other tests in
/// this binary do not use reqwest, so the process-wide adjustment is safe.
fn ensure_no_proxy_covers_loopback() {
    let loopback = "127.0.0.1,localhost,::1";
    let current = std::env::var("NO_PROXY").unwrap_or_default();
    if current.is_empty() {
        std::env::set_var("NO_PROXY", loopback);
    } else if !current.contains("127.0.0.1") {
        std::env::set_var("NO_PROXY", format!("{current},{loopback}"));
    }
}

#[tokio::test]
async fn test_manual_release_sync_e2e() {
    ensure_no_proxy_covers_loopback();

    let state = common::setup_test_state().await;

    // Local stand-in for api.github.com so the release pipeline (fetch
    // releases, filter, download assets, write manifest) runs end-to-end
    // without external network access.
    let asset_bytes = b"repoharbor-e2e-release-asset-payload".to_vec();
    let mock_base = spawn_github_release_mock(asset_bytes.clone()).await;

    let dock_dir = tempfile::tempdir().expect("failed to create temp dock dir");
    let dock = state
        .dock_repo
        .create(
            "release-e2e-dock",
            dock_dir.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap();
    // Host-based platform detection cannot recognize the mock host, so the
    // repo is created with platform "unknown" and corrected explicitly; the
    // release worker then derives api base = mock_base from the repo URL.
    let repo = state
        .git_repo
        .create(&format!("{mock_base}/test/test.git"), &[])
        .await
        .unwrap();
    state
        .git_repo
        .update_platform(&repo.id, "github")
        .await
        .unwrap();

    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo.id.clone(),
            dock_id: dock.id.clone(),
            item_type: "release".to_string(),
            branch: String::new(),
            source_path: String::new(),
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

    let mut rx = state.task_manager.subscribe();
    let task_id = state
        .task_manager
        .submit_release(item.id.clone(), TaskSource::Manual, None, None)
        .await
        .unwrap();

    let event = wait_for_task_completed(&mut rx, &task_id, 30).await;
    match event {
        TaskEvent::TaskCompleted { status, .. } => {
            assert_eq!(
                status, "success",
                "release sync against the local mock must succeed"
            );
        }
        _ => unreachable!(),
    }

    let tasks = state
        .sync_task_repo
        .list_by_item(&item.id, 1)
        .await
        .unwrap();
    assert_eq!(tasks[0].status, "success");

    // The asset must have been downloaded into the dock under the resolved
    // release layout, byte-for-byte.
    let dest_dir = dock_dir.path().join("test").join("test").join("releases");
    let asset_path = dest_dir.join("v1.0.0").join("artifact.bin");
    let downloaded = std::fs::read(&asset_path)
        .unwrap_or_else(|e| panic!("asset not downloaded to {}: {}", asset_path.display(), e));
    assert_eq!(downloaded, asset_bytes);

    // Checksum protection is enabled by default, so the sync must leave a
    // manifest recording the downloaded asset.
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    let manifest: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(&manifest_path)
            .unwrap_or_else(|e| panic!("manifest missing at {}: {}", manifest_path.display(), e)),
    )
    .unwrap();
    let entry = &manifest["files"][0];
    assert_eq!(entry["path"].as_str().unwrap(), "v1.0.0/artifact.bin");
    assert_eq!(entry["size"].as_u64().unwrap(), asset_bytes.len() as u64);
}

#[tokio::test]
async fn test_concurrency_limit() {
    let state = setup_test_state(0).await;

    let mut item_ids = vec![get_item_id(&state).await];
    item_ids.push(create_extra_item(&state, "dev").await);
    item_ids.push(create_extra_item(&state, "feature").await);

    for item_id in &item_ids {
        let _ = state
            .task_manager
            .submit(item_id.clone(), TaskSource::Manual)
            .await
            .unwrap();
    }

    assert_eq!(state.task_manager.running_count().await, 3);
    assert_eq!(state.task_manager.available_permits(), 0);
}

#[tokio::test]
async fn test_cancel_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let task_id = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    state.task_manager.cancel(&task_id).await.unwrap();

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 1)
        .await
        .unwrap();
    assert!(
        tasks[0].cancel_requested,
        "cancel_requested should be true after cancel()"
    );
}

#[tokio::test]
async fn test_duplicate_submission_409_e2e() {
    let state = setup_test_state(0).await;
    let item_id = get_item_id(&state).await;

    let _first = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await
        .unwrap();

    let second = state
        .task_manager
        .submit(item_id.clone(), TaskSource::Manual)
        .await;

    assert!(
        matches!(second, Err(TaskError::AlreadyRunning(_))),
        "second submission for same item should return AlreadyRunning"
    );
}

#[tokio::test]
async fn test_scheduler_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;

    state
        .sync_item_repo
        .update(
            &item_id,
            ItemPatch {
                sync_frequency: Some(Some("1d".to_string())),
                ..Default::default()
            },
        )
        .await
        .unwrap();

    scheduler_tick(&state).await;

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_ne!(
        item.current_state, "idle",
        "current_state should have changed from idle after scheduler tick"
    );
}

#[tokio::test]
async fn test_orphan_cleanup_e2e() {
    let state = setup_test_state(4).await;
    let item_id = get_item_id(&state).await;
    let dock_id = get_dock_id(&state).await;

    let _pending = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "pending"))
        .await
        .unwrap();
    let _running = state
        .sync_task_repo
        .create(make_new_task(&item_id, &dock_id, "running"))
        .await
        .unwrap();

    state
        .sync_item_repo
        .update_current_state(&item_id, "queued")
        .await
        .unwrap();

    let orphaned_before = state.sync_task_repo.find_orphaned().await.unwrap();
    assert_eq!(orphaned_before.len(), 2);

    cleanup_orphaned_tasks(&state).await;

    let orphaned_after = state.sync_task_repo.find_orphaned().await.unwrap();
    assert!(orphaned_after.is_empty());

    let tasks = state
        .sync_task_repo
        .list_by_item(&item_id, 10)
        .await
        .unwrap();
    for t in &tasks {
        assert_eq!(t.status, "interrupted");
    }

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(item.current_state, "idle");
}
