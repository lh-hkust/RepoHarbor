//! Who may ask for a local-only operation: the `require_localhost` guard of
//! the `/api/settings/*` control routes, and the `Origin` guard of
//! `/api/fs/open`.
//!
//! Every request is built in memory and sent with `oneshot`, so nothing
//! listens on a socket. The `fs/open` requests carry an empty path: a request
//! that gets past the `Origin` guard is refused for that empty path, before
//! it can reach the native folder opener.

mod common;

use axum::{
    body::Body,
    extract::ConnectInfo,
    http::{header, Request, StatusCode},
    routing::post,
    Router,
};
use repoharbor_server::middleware::require_localhost::{require_localhost, LanAuthenticated};
use repoharbor_server::{routes, state::AppState};
use std::net::SocketAddr;
use std::sync::Arc;
use tower::ServiceExt;

/// A request to a handler that sits behind `require_localhost`.
struct GuardCase {
    name: &'static str,
    /// The peer address the listener reported, as `ConnectInfo` carries it.
    peer: Option<&'static str>,
    /// Whether the LAN pipeline authenticated the remote session.
    lan_authenticated: bool,
    /// Extra headers: what a client might send to pose as authenticated.
    headers: &'static [(&'static str, &'static str)],
}

impl GuardCase {
    const fn new(name: &'static str, peer: Option<&'static str>, lan_authenticated: bool) -> Self {
        Self {
            name,
            peer,
            lan_authenticated,
            headers: &[],
        }
    }

    const fn with_headers(
        name: &'static str,
        headers: &'static [(&'static str, &'static str)],
    ) -> Self {
        Self {
            name,
            peer: Some(LAN_PEER),
            lan_authenticated: false,
            headers,
        }
    }
}

/// A device on the LAN, as the listener reports its connection.
const LAN_PEER: &str = "192.168.1.20:51000";

/// Builds the `POST` request described by `case`: an empty body, the extra
/// headers, and the peer address and the LAN marker in the extensions.
fn request_to(uri: &'static str, case: &GuardCase) -> Request<Body> {
    let mut builder = Request::builder().method("POST").uri(uri);
    for (name, value) in case.headers {
        builder = builder.header(*name, *value);
    }
    let mut request = builder
        .body(Body::empty())
        .expect("the case describes a valid request");
    if let Some(peer) = case.peer {
        let address: SocketAddr = peer.parse().expect("peer is a socket address");
        request.extensions_mut().insert(ConnectInfo(address));
    }
    if case.lan_authenticated {
        request.extensions_mut().insert(LanAuthenticated);
    }
    request
}

async fn guarded_status(case: &GuardCase) -> StatusCode {
    let app = Router::new()
        .route("/guarded", post(|| async { StatusCode::NO_CONTENT }))
        .layer(axum::middleware::from_fn(require_localhost));
    app.oneshot(request_to("/guarded", case))
        .await
        .expect("the router answers")
        .status()
}

/// `/api/settings/cache/clear` is the one guarded control route whose handler
/// touches nothing beyond the cache directory of the test state, so it is the
/// one used to watch the guard work on a real route.
async fn clear_cache_status(state: &Arc<AppState>, case: &GuardCase) -> StatusCode {
    routes::create_router(state.clone())
        .oneshot(request_to("/api/settings/cache/clear", case))
        .await
        .expect("the router answers")
        .status()
}

/// Checks each case against the guard alone and against the real route it
/// protects: the handler answers `204` (the test route) or `200` (the real
/// route) when the request passes, and the guard answers `403` when not.
async fn assert_guard(state: &Arc<AppState>, cases: &[(GuardCase, StatusCode)]) {
    for (case, expected) in cases {
        let name = case.name;
        assert_eq!(guarded_status(case).await, *expected, "test route: {name}");
        let passes = *expected == StatusCode::NO_CONTENT;
        let expected_on_route = if passes { StatusCode::OK } else { *expected };
        assert_eq!(
            clear_cache_status(state, case).await,
            expected_on_route,
            "/api/settings/cache/clear: {name}"
        );
    }
}

#[tokio::test]
async fn missing_connect_info_is_rejected() {
    let state = common::setup_test_state().await;
    assert_guard(
        &state,
        &[
            (
                GuardCase::new("no peer address", None, false),
                StatusCode::FORBIDDEN,
            ),
            (
                GuardCase::new("no peer address, LAN marker", None, true),
                StatusCode::FORBIDDEN,
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn loopback_is_allowed() {
    let state = common::setup_test_state().await;
    assert_guard(
        &state,
        &[
            (
                GuardCase::new("127.0.0.1", Some("127.0.0.1:50000"), false),
                StatusCode::NO_CONTENT,
            ),
            (
                GuardCase::new("another loopback address", Some("127.8.150.9:50000"), false),
                StatusCode::NO_CONTENT,
            ),
            (
                GuardCase::new("IPv6 ::1", Some("[::1]:50000"), false),
                StatusCode::NO_CONTENT,
            ),
            (
                GuardCase::new(
                    "loopback with the LAN marker",
                    Some("127.0.0.1:50000"),
                    true,
                ),
                StatusCode::NO_CONTENT,
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn non_loopback_is_rejected() {
    let state = common::setup_test_state().await;
    assert_guard(
        &state,
        &[
            (
                GuardCase::new("LAN peer", Some(LAN_PEER), false),
                StatusCode::FORBIDDEN,
            ),
            (
                GuardCase::new("IPv6 peer", Some("[2001:db8::20]:50000"), false),
                StatusCode::FORBIDDEN,
            ),
            (
                GuardCase::new("unspecified address", Some("0.0.0.0:0"), false),
                StatusCode::FORBIDDEN,
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn lan_authenticated_marker_is_accepted() {
    let state = common::setup_test_state().await;
    assert_guard(
        &state,
        &[
            (
                GuardCase::new("LAN peer", Some(LAN_PEER), true),
                StatusCode::NO_CONTENT,
            ),
            (
                GuardCase::new("IPv6 peer", Some("[2001:db8::20]:50000"), true),
                StatusCode::NO_CONTENT,
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn lan_marker_is_not_injectable_by_client() {
    let state = common::setup_test_state().await;
    const ATTEMPTS: &[(&str, &[(&str, &str)])] = &[
        ("header named after the type", &[("LanAuthenticated", "1")]),
        ("hyphenated header", &[("X-Lan-Authenticated", "1")]),
        (
            "name of the LAN response header",
            &[("X-RepoHarbor-Lan", "1")],
        ),
        (
            "cookie named after the type",
            &[("Cookie", "LanAuthenticated=1; lan_authenticated=1")],
        ),
    ];
    for (name, headers) in ATTEMPTS {
        let case = GuardCase::with_headers(name, headers);
        assert_eq!(
            guarded_status(&case).await,
            StatusCode::FORBIDDEN,
            "test route: {name}"
        );
        assert_eq!(
            clear_cache_status(&state, &case).await,
            StatusCode::FORBIDDEN,
            "/api/settings/cache/clear: {name}"
        );
    }
    // The same headers pass only once the server-side marker is there too.
    let marked = GuardCase {
        lan_authenticated: true,
        ..GuardCase::with_headers("headers plus the marker", ATTEMPTS[0].1)
    };
    assert_eq!(
        guarded_status(&marked).await,
        StatusCode::NO_CONTENT,
        "the marker itself is what the guard looks at"
    );
}

/// A `POST /api/fs/open` request with the body `{"path":""}`.
struct OpenCase {
    name: &'static str,
    origin: Option<&'static str>,
    host: Option<&'static str>,
    lan_authenticated: bool,
}

impl OpenCase {
    fn new(name: &'static str, origin: Option<&'static str>, host: Option<&'static str>) -> Self {
        Self {
            name,
            origin,
            host,
            lan_authenticated: false,
        }
    }

    /// The same request, arriving from an authenticated LAN session.
    fn with_lan_marker(mut self) -> Self {
        self.lan_authenticated = true;
        self
    }
}

/// What the `Origin` guard must do with an `fs/open` request.
#[derive(Debug, PartialEq, Eq)]
enum Expected {
    /// Refuse it with this message, as HTTP 403.
    Refused(&'static str),
    /// Let it through, after which the handler refuses the empty path as HTTP
    /// 400 and returns before the native folder opener is ever called.
    PassedGuard,
}

async fn open_folder_response(
    state: &Arc<AppState>,
    case: &OpenCase,
) -> (StatusCode, serde_json::Value) {
    let mut builder = Request::builder()
        .method("POST")
        .uri("/api/fs/open")
        .header(header::CONTENT_TYPE, "application/json");
    if let Some(origin) = case.origin {
        builder = builder.header(header::ORIGIN, origin);
    }
    if let Some(host) = case.host {
        builder = builder.header(header::HOST, host);
    }
    let mut request = builder
        .body(Body::from(r#"{"path":""}"#))
        .expect("the case describes a valid request");
    if case.lan_authenticated {
        request.extensions_mut().insert(LanAuthenticated);
    }
    let response = routes::create_router(state.clone())
        .oneshot(request)
        .await
        .expect("the router answers");
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("the body is readable");
    let body = serde_json::from_slice(&bytes).expect("the handler answers with JSON");
    (status, body)
}

async fn assert_open_guard(state: &Arc<AppState>, cases: &[(OpenCase, Expected)]) {
    for (case, expected) in cases {
        let name = case.name;
        let (status, body) = open_folder_response(state, case).await;
        let error = body["error"].as_str().unwrap_or_default();
        match expected {
            Expected::Refused(message) => {
                assert_eq!(status, StatusCode::FORBIDDEN, "{name}: got {error:?}");
                assert_eq!(error, *message, "{name}");
            }
            Expected::PassedGuard => {
                assert_eq!(status, StatusCode::BAD_REQUEST, "{name}: got {error:?}");
                assert_eq!(error, "Path cannot be empty", "{name}");
            }
        }
    }
}

#[tokio::test]
async fn fs_open_keeps_loopback_guard() {
    let state = common::setup_test_state().await;
    let loopback = Some("127.0.0.1:8427");
    assert_open_guard(
        &state,
        &[
            (
                OpenCase::new("no origin header", None, loopback),
                Expected::Refused("Missing origin header"),
            ),
            (
                OpenCase::new(
                    "dev server on localhost",
                    Some("http://localhost:5173"),
                    loopback,
                ),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new(
                    "dev server on 127.0.0.1",
                    Some("http://127.0.0.1:5173"),
                    loopback,
                ),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new("https localhost", Some("https://localhost:8427"), loopback),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new("https 127.0.0.1", Some("https://127.0.0.1:8427"), loopback),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new(
                    "localhost without a port",
                    Some("http://localhost"),
                    loopback,
                ),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new("some other site", Some("https://example.com"), loopback),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("opaque origin", Some("null"), loopback),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new(
                    "a subdomain of localhost",
                    Some("http://localhost.example.com"),
                    loopback,
                ),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("uppercase host", Some("http://LOCALHOST:5173"), loopback),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("IPv6 loopback", Some("http://[::1]:5173"), loopback),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new(
                    "a LAN origin without the marker",
                    Some("https://192.168.1.10:8428"),
                    Some("192.168.1.10:8428"),
                ),
                Expected::Refused("Invalid origin"),
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn fs_open_accepts_lan_authenticated_with_lan_origin() {
    let state = common::setup_test_state().await;
    assert_open_guard(
        &state,
        &[
            (
                OpenCase::new(
                    "IPv4 address",
                    Some("https://192.168.1.10:8428"),
                    Some("192.168.1.10:8428"),
                )
                .with_lan_marker(),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new(
                    "host name in another case",
                    Some("https://Harbor.Lan:8428"),
                    Some("harbor.lan:8428"),
                )
                .with_lan_marker(),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new(
                    "IPv6 address in brackets",
                    Some("https://[2001:db8::10]:8428"),
                    Some("[2001:db8::10]:8428"),
                )
                .with_lan_marker(),
                Expected::PassedGuard,
            ),
            (
                OpenCase::new(
                    "IPv6 address in another case",
                    Some("https://[2001:DB8::10]:8428"),
                    Some("[2001:db8::10]:8428"),
                )
                .with_lan_marker(),
                Expected::PassedGuard,
            ),
        ],
    )
    .await;
}

#[tokio::test]
async fn fs_open_rejects_marker_without_lan_origin() {
    let state = common::setup_test_state().await;
    let lan_host = Some("192.168.1.10:8428");
    assert_open_guard(
        &state,
        &[
            (
                OpenCase::new("no origin header", None, lan_host).with_lan_marker(),
                Expected::Refused("Missing origin header"),
            ),
            (
                OpenCase::new("no host header", Some("https://192.168.1.10:8428"), None)
                    .with_lan_marker(),
                Expected::Refused("Missing host header"),
            ),
            (
                OpenCase::new("plain http", Some("http://192.168.1.10:8428"), lan_host)
                    .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("empty authority", Some("https://"), Some("")).with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("opaque origin", Some("null"), lan_host).with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("another port", Some("https://192.168.1.10:9999"), lan_host)
                    .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("another host", Some("https://192.168.1.11:8428"), lan_host)
                    .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new("another site", Some("https://example.com"), lan_host)
                    .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            (
                OpenCase::new(
                    "IPv6 address without brackets",
                    Some("https://2001:db8::10:8428"),
                    Some("[2001:db8::10]:8428"),
                )
                .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
            // The marker replaces the loopback rule, it does not add to it.
            (
                OpenCase::new(
                    "loopback origin over http",
                    Some("http://localhost:5173"),
                    Some("127.0.0.1:8427"),
                )
                .with_lan_marker(),
                Expected::Refused("Invalid origin"),
            ),
        ],
    )
    .await;
}
