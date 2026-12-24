use axum::extract::ConnectInfo;
use axum::http::{Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::net::SocketAddr;

/// Marker that the LAN pipeline inserts into the request extensions once a
/// remote session has been authenticated.
///
/// The type is publicly constructible so that code outside this crate (the
/// integration tests, for one) can insert it into a request. That does not
/// widen the trust boundary: request extensions are server-side state, and
/// no HTTP header, cookie or query parameter can ever place a value in them.
///
/// The loopback listener never inserts this marker, so an endpoint guarded by
/// [`require_localhost`] stays a pure loopback check for every request that
/// arrives on it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct LanAuthenticated;

pub async fn require_localhost(req: Request<axum::body::Body>, next: Next) -> Response {
    // Fail closed when the peer address is unknown. A request without
    // `ConnectInfo` cannot be shown to come from loopback, and allowing it
    // would turn a listener that forgot to inject the peer address into one
    // that treats every client as local. The LAN marker does not lift this:
    // it only replaces the loopback requirement for a request whose peer
    // address is known.
    let allowed = match req.extensions().get::<ConnectInfo<SocketAddr>>().copied() {
        Some(ConnectInfo(peer)) => {
            peer.ip().is_loopback() || req.extensions().get::<LanAuthenticated>().is_some()
        }
        None => false,
    };

    if !allowed {
        return (StatusCode::FORBIDDEN, "Only localhost requests are allowed").into_response();
    }
    next.run(req).await
}
