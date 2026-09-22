use axum::http::{Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};

pub async fn require_localhost(req: Request<axum::body::Body>, next: Next) -> Response {
    let host = req
        .headers()
        .get("host")
        .and_then(|h| h.to_str().ok())
        .unwrap_or("");
    let hostname = host.split(':').next().unwrap_or("");
    if hostname != "localhost" && hostname != "127.0.0.1" {
        return (StatusCode::FORBIDDEN, "Only localhost requests are allowed").into_response();
    }
    next.run(req).await
}
