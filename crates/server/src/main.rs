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

    repoharbor_server::scheduler_loop::cleanup_orphaned_tasks(&state).await;

    let sched_state = state.clone();
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(tokio::time::Duration::from_secs(60));
        loop {
            interval.tick().await;
            repoharbor_server::scheduler_loop::scheduler_tick(&sched_state).await;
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