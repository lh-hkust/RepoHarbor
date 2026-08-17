mod state;
mod routes;
mod embed;

use std::sync::Arc;
use tower_http::cors::CorsLayer;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port: u16 = std::env::args().position(|a| a == "--port")
        .and_then(|i| std::env::args().nth(i + 1))
        .and_then(|s| s.parse().ok()).unwrap_or(8080);
    let state = Arc::new(state::AppState::new().await?);
    let app = routes::create_router(state).layer(CorsLayer::permissive());
    let addr = format!("0.0.0.0:{}", port);
    println!("repomirror-server listening on http://{}", addr);
    let listener = tokio::net::TcpListener::bind(&addr).await?;
    axum::serve(listener, app).await?;
    Ok(())
}
