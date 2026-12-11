//! Terminal sync events end to end (T19): a worker panic must not leave an
//! item stuck in `syncing`, so it can be synced again right away.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::error::DbError;
use repoharbor_core::models::ItemFilter;
use repoharbor_core::repository::PlatformTokenRepository;
use repoharbor_core::task_manager::{TaskEvent, ERROR_CATEGORY_PANIC};
use repoharbor_server::routes;
use repoharbor_server::state::AppState;
use std::sync::Arc;
use tokio::sync::broadcast;
use tokio::time::{timeout_at, Duration, Instant};
use tower::ServiceExt;

/// Token repository whose lookup always panics. The lookup is the first
/// repository call a preview or sync worker makes before any network or git
/// I/O, so this injects a panic inside the worker task.
struct PanickingTokenRepo;

#[async_trait::async_trait]
impl PlatformTokenRepository for PanickingTokenRepo {
    async fn get_token(&self, _platform: &str) -> Result<Option<String>, DbError> {
        panic!("injected token lookup panic");
    }

    async fn upsert_token(&self, _platform: &str, _token: &str) -> Result<(), DbError> {
        Ok(())
    }

    async fn delete_token(&self, _platform: &str) -> Result<(), DbError> {
        Ok(())
    }
}

async fn only_item_id(state: &AppState) -> String {
    state
        .sync_item_repo
        .list(ItemFilter::default())
        .await
        .unwrap()
        .remove(0)
        .id
}

async fn post_preview(state: &Arc<AppState>, item_id: &str) -> axum::response::Response {
    let app = routes::create_router(state.clone());
    app.oneshot(
        Request::builder()
            .method("POST")
            .uri("/api/sync/preview")
            .header("content-type", "application/json")
            .body(Body::from(
                serde_json::json!({ "item_ids": [item_id] }).to_string(),
            ))
            .unwrap(),
    )
    .await
    .unwrap()
}

async fn wait_for_task_completed(
    rx: &mut broadcast::Receiver<TaskEvent>,
    task_id: &str,
) -> TaskEvent {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match timeout_at(deadline, rx.recv()).await {
            Ok(Ok(event)) => {
                if event.task_id() == task_id && matches!(event, TaskEvent::TaskCompleted { .. }) {
                    return event;
                }
            }
            Ok(Err(broadcast::error::RecvError::Lagged(_))) => continue,
            Ok(Err(broadcast::error::RecvError::Closed)) => {
                panic!("broadcast channel closed before TaskCompleted for task {task_id}")
            }
            Err(_) => panic!("timeout waiting for TaskCompleted event for task {task_id}"),
        }
    }
}

#[tokio::test]
async fn preview_is_not_rejected_with_409_after_worker_panic() {
    let state = common::setup_test_state_with_token_repo(Arc::new(PanickingTokenRepo)).await;
    let item_id = only_item_id(&state).await;
    let mut rx = state.task_manager.subscribe();

    let first = post_preview(&state, &item_id).await;
    assert_eq!(first.status(), StatusCode::ACCEPTED);
    let body = axum::body::to_bytes(first.into_body(), usize::MAX)
        .await
        .unwrap();
    let task_id = serde_json::from_slice::<serde_json::Value>(&body).unwrap()[0]["task_id"]
        .as_str()
        .unwrap()
        .to_string();

    let TaskEvent::TaskCompleted {
        status, category, ..
    } = wait_for_task_completed(&mut rx, &task_id).await
    else {
        panic!("a panicked worker must still settle with a TaskCompleted event");
    };
    assert_eq!(status, "failed");
    assert_eq!(category.as_deref(), Some(ERROR_CATEGORY_PANIC));

    let item = state.sync_item_repo.get(&item_id).await.unwrap().unwrap();
    assert_eq!(
        item.current_state, "error",
        "the item must leave the syncing state after a worker panic (ER-23)"
    );

    // The preview route answers 409 `sync_in_progress` for any item that is
    // not `idle` or `error`: an immediate retry proves the state was reset.
    let retry = post_preview(&state, &item_id).await;
    assert_eq!(
        retry.status(),
        StatusCode::ACCEPTED,
        "an item recovered from a worker panic must be syncable again"
    );
}
