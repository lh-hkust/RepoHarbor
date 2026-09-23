use axum::extract::ConnectInfo;
use axum::http::{Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::net::{IpAddr, SocketAddr};

pub async fn require_localhost(req: Request<axum::body::Body>, next: Next) -> Response {
    let is_loopback = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| {
            let ip = ci.0.ip();
            match ip {
                IpAddr::V4(v4) => v4.is_loopback(),
                IpAddr::V6(v6) => v6.is_loopback(),
            }
        })
        .unwrap_or(true);

    if !is_loopback {
        return (StatusCode::FORBIDDEN, "Only localhost requests are allowed").into_response();
    }
    next.run(req).await
}
