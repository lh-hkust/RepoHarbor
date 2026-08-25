use std::sync::Arc;
use repoharbor_server::{state::AppState, routes};
use tower_http::cors::CorsLayer;
use tower_http::trace::TraceLayer;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(tracing_subscriber::EnvFilter::from_default_env()
            .add_directive("repoharbor_server=debug".parse()?)
            .add_directive("tower_http=debug".parse()?))
        .init();
    let port: u16 = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok()).unwrap_or(8080);
    let state = Arc::new(AppState::new().await?);

    let sched_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(tokio::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            if !*sched_state.scheduler_enabled.read().unwrap() {
                continue;
            }
            let db: &dyn repoharbor_core::repository::SyncItemRepository = &*sched_state.db;
            let items = match db.list_with_frequency().await {
                Ok(items) => items,
                Err(e) => {
                    tracing::error!("scheduler: failed to list items: {}", e);
                    continue;
                }
            };
            let now = chrono::Utc::now();
            for item in items {
                if !repoharbor_core::scheduler::should_sync_now(&item, now) {
                    continue;
                }
                let is_syncing = {
                    let cache = sched_state.preview_cache.lock().await;
                    cache.values().any(|c| c.item_id == item.id)
                };
                if is_syncing {
                    continue;
                }
                tracing::info!("scheduler: auto-syncing item {}", item.id);
                match repoharbor_server::routes::sync::execute_sync_for_item(&sched_state, &item.id, false).await {
                    Ok(result) => {
                        tracing::info!(
                            "scheduler: completed sync for item {} (added={}, modified={}, deleted={})",
                            item.id, result.files_added, result.files_modified, result.files_deleted
                        );
                    }
                    Err(e) => {
                        tracing::error!("scheduler: sync failed for item {}: {:?}", item.id, e);
                    }
                }
            }
        }
    });

    let app = routes::create_router(state)
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());
    let addr = format!("0.0.0.0:{}", port);
    println!("repoharbor-server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}