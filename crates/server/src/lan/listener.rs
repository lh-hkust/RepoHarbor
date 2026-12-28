//! The LAN listener: the TLS accept loop, the connection registry that ties
//! connections to sessions, and the cancellation tokens that end event
//! streams when a session is revoked.
//!
//! The accept loop is built on `tokio-rustls` and `hyper`'s HTTP/1.1
//! connection builder, not on `axum::serve`: `axum::serve` only accepts a
//! `tokio::net::TcpListener`, and the LAN listener needs TLS. Every
//! connection is served with a `hyper::server::conn::http1::Builder` that
//! carries a `TokioTimer` and a `header_read_timeout` of 10 seconds. The
//! builder is never `hyper_util::server::conn::auto::Builder`, which would
//! pull in HTTP/2.
//!
//! Every request that goes through the accept loop has a
//! `ConnectInfo<SocketAddr>` inserted into its extensions, so the
//! middleware chain, the rate limiter and `require_localhost` all see the
//! peer address.
//!
//! The connection registry maps a session id to the set of connections that
//! authenticated that session. When a session is revoked, the registry
//! aborts every connection of that session within one second, and the
//! cancellation tokens of those connections fire so that event streams end
//! gracefully.

use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{header, HeaderValue, Request, Response, StatusCode};
use axum::response::IntoResponse;
use tokio::net::TcpListener;
use tokio::sync::{watch, RwLock};
use tokio_rustls::TlsAcceptor;
use tracing::{info, warn};

use crate::lan::dto::{LanErrorBody, LanErrorCode, POLL_TOKEN_HEADER, SESSION_COOKIE};
use crate::lan::pairing::{LanCredentialStore, MAX_PRESENTED_TOKEN_BYTES};
use crate::lan::session::AuthoritySet;

/// Maximum simultaneous connections the LAN listener accepts.
pub const MAX_CONNECTIONS: usize = 64;

/// The content security policy of the public pairing page.
const PAIRING_CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";

/// Path of the pairing script, one of the two files `/lan/assets` serves.
pub const PAIRING_SCRIPT_PATH: &str = "/lan/assets/pairing.js";

/// Path of the pairing stylesheet, the other file `/lan/assets` serves.
pub const PAIRING_STYLESHEET_PATH: &str = "/lan/assets/pairing.css";

// ---------------------------------------------------------------------------
// Cancellation tokens and connection handles
// ---------------------------------------------------------------------------

/// A cancellation token that ends the event streams of one session.
///
/// The token fires once, when `cancel()` is called, and every receiver sees
/// the same value. A token that has fired stays fired.
#[derive(Debug, Clone)]
pub struct CancelToken {
    sender: watch::Sender<bool>,
    /// Whether the token has fired. Stored separately from the watch
    /// channel because `watch::Sender::send` does not update
    /// `sender.borrow()` until a receiver is polled.
    fired: Arc<std::sync::atomic::AtomicBool>,
}

impl CancelToken {
    /// Creates a new, unfired token.
    #[must_use]
    pub fn new() -> Self {
        let (sender, _) = watch::channel(false);
        Self {
            sender,
            fired: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        }
    }

    /// Fires the token. Every subsequent call is a no-op.
    pub fn cancel(&self) {
        self.fired.store(true, std::sync::atomic::Ordering::Release);
        let _ = self.sender.send(true);
    }

    /// Whether the token has fired.
    #[must_use]
    pub fn is_cancelled(&self) -> bool {
        self.fired.load(std::sync::atomic::Ordering::Acquire)
    }

    /// A receiver that sees the token fire.
    #[must_use]
    pub fn subscribe(&self) -> watch::Receiver<bool> {
        self.sender.subscribe()
    }
}

impl Default for CancelToken {
    fn default() -> Self {
        Self::new()
    }
}

/// A handle to a connection that can be aborted when its session is revoked.
///
/// The handle holds a `CancelToken` that ends event streams and an abort
/// signal that closes the connection itself. The abort signal is a
/// `oneshot::Sender` behind a `Mutex`, so that `abort()` can take and send
/// it immediately — without waiting for `Drop` — guaranteeing that a
/// revoked connection is closed within one second, whether or not the
/// client is reading the response body.
#[derive(Debug)]
pub struct ConnectionHandle {
    /// The session this connection belongs to, or `None` for a public request.
    session_id: Option<String>,
    /// Fires the event-stream wrap of this session.
    cancel: CancelToken,
    /// When taken and sent, the connection task shuts down. Behind a mutex
    /// so `abort()` can take it without `&mut self`.
    abort: Arc<std::sync::Mutex<Option<tokio::sync::oneshot::Sender<()>>>>,
    /// Whether the connection was retired by a revocation.
    retired: std::sync::atomic::AtomicBool,
}

impl ConnectionHandle {
    /// Creates a handle for a connection of `session_id`.
    pub fn new(session_id: Option<String>) -> (Self, tokio::sync::oneshot::Receiver<()>) {
        let (abort_tx, abort_rx) = tokio::sync::oneshot::channel();
        let handle = Self {
            session_id,
            cancel: CancelToken::new(),
            abort: Arc::new(std::sync::Mutex::new(Some(abort_tx))),
            retired: std::sync::atomic::AtomicBool::new(false),
        };
        (handle, abort_rx)
    }

    /// The session this connection belongs to.
    #[must_use]
    pub fn session_id(&self) -> Option<&str> {
        self.session_id.as_deref()
    }

    /// The cancellation token of this connection's session.
    #[must_use]
    pub fn cancel_token(&self) -> CancelToken {
        self.cancel.clone()
    }

    /// Whether the connection was retired by a revocation.
    #[must_use]
    pub fn is_retired(&self) -> bool {
        self.retired.load(std::sync::atomic::Ordering::Acquire)
    }

    /// Aborts the connection: fires the cancel token and sends the abort
    /// signal so the connection task shuts down immediately.
    ///
    /// This does not depend on `Drop`: the abort signal is sent now, so the
    /// connection is closed within one second whether or not the client is
    /// reading the response body.
    pub fn abort(&self) {
        self.retired
            .store(true, std::sync::atomic::Ordering::Release);
        self.cancel.cancel();
        if let Ok(mut guard) = self.abort.lock() {
            if let Some(sender) = guard.take() {
                let _ = sender.send(());
            }
        }
    }
}

/// The registry of connections that ties connections to sessions and lets a
/// revocation abort every connection of a session.
///
/// The registry is shared between the accept loop and the revocation
/// watcher. Every authenticated request binds its connection to its session;
/// a revocation of that session aborts the connection.
#[derive(Debug, Default)]
pub struct ConnectionRegistry {
    /// Session id → set of connection handles.
    connections: RwLock<HashMap<String, Vec<Arc<ConnectionHandle>>>>,
}

impl ConnectionRegistry {
    /// Creates an empty registry.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Binds `connection` to `session_id`.
    ///
    /// The connection is stored so that a revocation of `session_id` can
    /// abort it. The connection handle is wrapped in an `Arc` so that the
    /// accept loop keeps a reference to it.
    pub async fn bind(&self, connection: Arc<ConnectionHandle>, session_id: &str) {
        let mut map = self.connections.write().await;
        map.entry(session_id.to_string())
            .or_default()
            .push(connection);
    }

    /// Aborts every connection of `session_id` and removes them from the
    /// registry.
    pub async fn abort_session(&self, session_id: &str) {
        let handles = {
            let mut map = self.connections.write().await;
            map.remove(session_id).unwrap_or_default()
        };
        for handle in &handles {
            handle.abort();
        }
    }

    /// Aborts every connection of every session and clears the registry.
    pub async fn abort_all(&self) {
        let all: Vec<Vec<Arc<ConnectionHandle>>> = {
            let mut map = self.connections.write().await;
            std::mem::take(&mut *map).into_values().collect()
        };
        for handles in &all {
            for handle in handles {
                handle.abort();
            }
        }
    }

    /// Re-checks every connection: aborts and removes those whose session is
    /// no longer live, according to `is_live`.
    ///
    /// This is called after a `Lagged` event on the revocation stream, when
    /// the events that were missed are not repeated.
    pub async fn reap_dead<F>(&self, mut is_live: F)
    where
        F: FnMut(&str) -> bool,
    {
        let mut map = self.connections.write().await;
        let mut dead = Vec::new();
        for (session_id, handles) in map.iter_mut() {
            if !is_live(session_id) {
                dead.push(session_id.clone());
                for handle in handles.iter() {
                    handle.abort();
                }
            }
        }
        for session_id in &dead {
            map.remove(session_id);
        }
    }

    /// The stream-end token for `session_id`, or a fresh token if the
    /// session has no connections. The token fires when any connection of
    /// the session is aborted.
    #[must_use]
    pub async fn stream_end_token(&self, session_id: &str) -> CancelToken {
        let map = self.connections.read().await;
        if let Some(handles) = map.get(session_id) {
            if let Some(handle) = handles.last() {
                return handle.cancel_token();
            }
        }
        CancelToken::new()
    }
}

// ---------------------------------------------------------------------------
// The accept loop
// ---------------------------------------------------------------------------

/// Everything the accept loop needs to run.
#[allow(dead_code)]
pub struct AcceptLoop {
    /// The TLS acceptor built from the server configuration.
    acceptor: TlsAcceptor,
    /// The TCP listener bound to the LAN address.
    listener: TcpListener,
    /// The full axum Router (with lan_chain already applied), converted to
    /// a Tower service.
    app: axum::Router,
    /// The connection registry shared with the revocation watcher.
    registry: Arc<ConnectionRegistry>,
}

impl std::fmt::Debug for AcceptLoop {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AcceptLoop")
            .field("listener", &self.listener)
            .finish_non_exhaustive()
    }
}

/// Runs the accept loop.
///
/// The loop accepts TLS connections and serves each one with a
/// `hyper::server::conn::http1::Builder` that has a `TokioTimer` and a
/// `header_read_timeout` of 10 seconds. Every request gets a
/// `ConnectInfo<SocketAddr>` and an `Arc<ConnectionHandle>` inserted into
/// its extensions, so the middleware chain and `require_localhost` see the
/// peer address and the connection registry can abort the connection.
///
/// The loop stops when the `shutdown` receiver fires. Up to
/// [`MAX_CONNECTIONS`] connections are served at the same time; a connection
/// that arrives over the limit is accepted and immediately closed.
pub async fn run_accept_loop(
    listener: TcpListener,
    acceptor: TlsAcceptor,
    app: axum::Router,
    registry: Arc<ConnectionRegistry>,
    mut shutdown: tokio::sync::oneshot::Receiver<()>,
) {
    let listen_addr = match listener.local_addr() {
        Ok(addr) => addr,
        Err(error) => {
            warn!(error = %error, "lan: failed to read listener local address");
            return;
        }
    };
    info!(listen_addr = %listen_addr, "lan: accept loop started");

    let mut connections: tokio::task::JoinSet<()> = tokio::task::JoinSet::new();

    loop {
        tokio::select! {
            biased;
            _ = &mut shutdown => {
                break;
            }
            accept_result = listener.accept() => {
                let (tcp_stream, peer) = match accept_result {
                    Ok((stream, addr)) => (stream, addr),
                    Err(error) => {
                        warn!(error = %error, "lan: failed to accept a TCP connection");
                        continue;
                    }
                };
                if connections.len() >= MAX_CONNECTIONS {
                    warn!(
                        active = connections.len(),
                        max = MAX_CONNECTIONS,
                        "lan: connection limit reached, closing new connection"
                    );
                    drop(tcp_stream);
                    continue;
                }
                let tls_acceptor = acceptor.clone();
                let app = app.clone();
                let _registry = Arc::clone(&registry);
                connections.spawn(async move {
                    let tls_stream = match tls_acceptor.accept(tcp_stream).await {
                        Ok(stream) => stream,
                        Err(error) => {
                            warn!(error = %error, peer = %peer, "lan: TLS handshake failed");
                            return;
                        }
                    };
                    let (handle, abort_rx) = ConnectionHandle::new(None);
                    let handle = Arc::new(handle);
                    let service = ConnectionService {
                        app: app.clone(),
                        connection: Arc::clone(&handle),
                        peer,
                    };
                    let hyper_service =
                        hyper_util::service::TowerToHyperService::new(service);
                    let mut builder = hyper::server::conn::http1::Builder::new();
                    builder
                        .timer(hyper_util::rt::TokioTimer::new())
                        .header_read_timeout(Duration::from_secs(10));
                    let io = hyper_util::rt::TokioIo::new(tls_stream);
                    let conn = builder.serve_connection(io, hyper_service);
                    tokio::pin!(conn);
                    tokio::select! {
                        biased;
                        _ = abort_rx => {
                            conn.as_mut().graceful_shutdown();
                        }
                        result = &mut conn => {
                            if let Err(error) = result {
                                warn!(error = %error, peer = %peer, "lan: connection error");
                            }
                        }
                    }
                    let _ = handle; // keep the handle alive for the connection
                });
            }
        }
    }

    // Drain: ask every connection to shut down and wait up to the drain limit.
    info!("lan: accept loop draining connections");
    let drain = tokio::time::timeout(crate::lan::context::STOP_DRAIN_LIMIT, async {
        connections.shutdown().await;
    })
    .await;
    if drain.is_err() {
        warn!(
            remaining = connections.len(),
            "lan: drain timeout, aborting remaining connections"
        );
        connections.abort_all();
        // Wait briefly for the aborted tasks to finish.
        let _ = tokio::time::timeout(Duration::from_millis(500), async {
            while !connections.is_empty() {
                connections.join_next().await;
            }
        })
        .await;
    }
    info!("lan: accept loop stopped");
}

// ---------------------------------------------------------------------------
// The per-connection service
// ---------------------------------------------------------------------------

/// The service that serves one TLS connection.
///
/// It wraps the full axum Router and inserts `ConnectInfo<SocketAddr>` and
/// `Arc<ConnectionHandle>` into every request's extensions, so the
/// middleware and `require_localhost` see the peer address and the
/// connection registry can abort the connection.
#[derive(Clone)]
struct ConnectionService {
    app: axum::Router,
    connection: Arc<ConnectionHandle>,
    peer: SocketAddr,
}

impl<B> tower::Service<Request<B>> for ConnectionService
where
    B: axum::body::HttpBody<Data = axum::body::Bytes> + Send + 'static,
    B::Error: Into<Box<dyn std::error::Error + Send + Sync>>,
{
    type Response = Response<Body>;
    type Error = std::convert::Infallible;
    type Future = std::pin::Pin<
        Box<dyn std::future::Future<Output = Result<Self::Response, Self::Error>> + Send>,
    >;

    fn poll_ready(
        &mut self,
        _cx: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Result<(), Self::Error>> {
        std::task::Poll::Ready(Ok(()))
    }

    fn call(&mut self, mut request: Request<B>) -> Self::Future {
        let mut app = self.app.clone();
        let connection = Arc::clone(&self.connection);
        let peer = self.peer;

        Box::pin(async move {
            // Insert ConnectInfo so the middleware chain, the rate limiter
            // and require_localhost all see the peer address.
            request.extensions_mut().insert(ConnectInfo(peer));
            request.extensions_mut().insert(connection);

            let response = app.call(request).await.unwrap_or_else(|_| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    "Internal Server Error",
                )
                    .into_response()
            });
            Ok(response)
        })
    }
}

/// Re-exported `ConnectInfo` so the accept loop can insert it.
use axum::extract::ConnectInfo;

// ---------------------------------------------------------------------------
// Pairing page and public assets
// ---------------------------------------------------------------------------

/// Serves the public pairing page.
///
/// The page is a static HTML template; no request data is reflected into it.
/// The response carries a full content security policy and the headers that
/// prevent framing and MIME sniffing.
pub fn serve_pairing_page() -> Response<Body> {
    let html = include_str!("assets/pairing.html");
    let mut response = Response::new(Body::from(html));
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("text/html; charset=utf-8"),
    );
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static(PAIRING_CSP),
    );
    headers.insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// Serves one of the two public asset files, or `None` when the path is not
/// one of them.
pub fn serve_public_asset(path: &str) -> Option<Response<Body>> {
    let (content_type, body) = match path {
        PAIRING_SCRIPT_PATH => (
            "text/javascript; charset=utf-8",
            include_str!("assets/pairing.js"),
        ),
        PAIRING_STYLESHEET_PATH => (
            "text/css; charset=utf-8",
            include_str!("assets/pairing.css"),
        ),
        _ => return None,
    };
    let mut response = Response::new(Body::from(body));
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_str(content_type).unwrap(),
    );
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("public, max-age=3600"),
    );
    Some(response)
}

/// Handles `POST /lan/pairing/redeem`.
///
/// Reads the invite code and device name from the request body, redeems the
/// code through the credential store — which approves the pairing and
/// issues the session in one step — and returns `200` with the
/// `lan_session` and `lan_csrf` cookies set. The body reports the
/// `approved` state; the session tokens exist only in the cookies.
pub async fn handle_redeem(
    store: Arc<LanCredentialStore>,
    authority: &AuthoritySet,
    config: &crate::lan::config::LanConfig,
    peer: SocketAddr,
    headers: &axum::http::HeaderMap,
    body: axum::body::Bytes,
) -> Response<Body> {
    let request: Result<crate::lan::dto::RedeemRequest, _> = serde_json::from_slice(&body);
    let request = match request {
        Ok(request) => request,
        Err(_) => return lan_error_response(LanErrorCode::InvalidRequest),
    };
    // Parse the client metadata from the request headers, so the session
    // record carries a more informative name than `<Platform> browser`.
    let client = crate::lan::client_info::parse_client_info(headers);
    let store_clone = Arc::clone(&store);
    let session_config = config.session;
    let authority_clone = authority.clone();
    let peer_ip = peer.ip();
    let client_clone = client.clone();
    let result = tokio::task::spawn_blocking(move || {
        store_clone.redeem(
            &session_config,
            &authority_clone,
            &request.invite,
            &request.device_name,
            peer_ip,
            chrono::Utc::now(),
            Some(client_clone),
        )
    })
    .await;
    match result {
        Ok(Ok(redeemed)) => {
            let session_id = redeemed.session.id.clone();
            let peer_ip_for_resolve = peer.ip();
            let store_for_resolve = Arc::clone(&store);
            // Resolve the peer hostname in the background, best-effort. The
            // request path is never blocked: the resolution runs in a
            // `tokio::spawn` and writes the hostname to the session record
            // when it finishes. A failure is a debug log line, nothing more.
            tokio::spawn(async move {
                let cache = store_for_resolve.hostname_cache();
                let info = cache.resolve(peer_ip_for_resolve).await;
                if info.is_empty() {
                    return;
                }
                let now = chrono::Utc::now();
                let _ = store_for_resolve.update_session_hostname(
                    &session_id,
                    info.hostname.clone(),
                    info.user_name.clone(),
                    now,
                );
            });
            let mut response =
                json_response(StatusCode::OK, &crate::lan::dto::RedeemResponse::approved());
            set_session_cookies(
                &mut response,
                redeemed.session_token.expose(),
                redeemed.csrf_token.expose(),
                config.session.absolute_ttl_secs,
            );
            response
        }
        Ok(Err(error)) => lan_error_response(error.error_code()),
        Err(_) => lan_error_response(LanErrorCode::LanUnavailable),
    }
}

/// Handles `POST /lan/pairing/status`.
///
/// Reads the `poll_token` from the `X-Lan-Poll-Token` header or the request
/// body, polls the credential store, and returns `200` with the state. When
/// the state is `approved`, the session and CSRF cookies are set.
/// The endpoint serves the legacy decision flow: a state file of an earlier
/// version may hold a pending record that still waits for the owner.
pub async fn handle_status(
    store: Arc<LanCredentialStore>,
    authority: &AuthoritySet,
    config: &crate::lan::config::LanConfig,
    headers: &axum::http::HeaderMap,
    body: axum::body::Bytes,
) -> Response<Body> {
    // The poll token from the header or the body. The header has priority.
    let poll_token = headers
        .get(POLL_TOKEN_HEADER)
        .and_then(|value| value.to_str().ok())
        .map(|s| s.to_string())
        .or_else(|| {
            serde_json::from_slice::<crate::lan::dto::StatusPollRequest>(&body)
                .ok()
                .map(|request| request.poll_token)
        });
    let Some(poll_token) = poll_token else {
        return lan_error_response(LanErrorCode::PairingRejected);
    };
    if poll_token.is_empty() || poll_token.len() > MAX_PRESENTED_TOKEN_BYTES {
        return lan_error_response(LanErrorCode::PairingRejected);
    }
    let store_clone = Arc::clone(&store);
    let session_config = config.session;
    let authority_clone = authority.clone();
    let result = tokio::task::spawn_blocking(move || {
        store_clone.poll(
            &session_config,
            &authority_clone,
            &poll_token,
            chrono::Utc::now(),
        )
    })
    .await;
    match result {
        Ok(Ok(crate::lan::pairing::PollOutcome::Pending)) => json_response(
            StatusCode::OK,
            &crate::lan::dto::StatusPollResponse::new(crate::lan::dto::PairingState::Pending),
        ),
        Ok(Ok(crate::lan::pairing::PollOutcome::Rejected)) => json_response(
            StatusCode::OK,
            &crate::lan::dto::StatusPollResponse::new(crate::lan::dto::PairingState::Rejected),
        ),
        Ok(Ok(crate::lan::pairing::PollOutcome::Approved(collected))) => {
            let mut response = json_response(
                StatusCode::OK,
                &crate::lan::dto::StatusPollResponse::new(crate::lan::dto::PairingState::Approved),
            );
            set_session_cookies(
                &mut response,
                collected.session_token.expose(),
                collected.csrf_token.expose(),
                config.session.absolute_ttl_secs,
            );
            response
        }
        Ok(Err(error)) => lan_error_response(error.error_code()),
        Err(_) => lan_error_response(LanErrorCode::LanUnavailable),
    }
}

/// Sets the `lan_session` and `lan_csrf` cookies on `response`.
fn set_session_cookies(
    response: &mut Response<Body>,
    session_token: &str,
    csrf_token: &str,
    max_age_secs: u32,
) {
    let max_age = format!("Max-Age={max_age_secs}");
    let expires = chrono::Utc::now()
        .checked_add_signed(chrono::TimeDelta::seconds(i64::from(max_age_secs)))
        .map(|time| time.format("%a, %d %b %Y %H:%M:%S GMT").to_string())
        .unwrap_or_default();
    let session_cookie = format!(
        "{SESSION_COOKIE}={session_token}; HttpOnly; Secure; SameSite=Strict; Path=/; {max_age}; Expires={expires}"
    );
    let csrf_cookie = format!(
        "{}={csrf_token}; Secure; SameSite=Strict; Path=/; {max_age}; Expires={expires}",
        crate::lan::dto::CSRF_COOKIE
    );
    let headers = response.headers_mut();
    headers.append(
        header::SET_COOKIE,
        HeaderValue::from_str(&session_cookie).unwrap_or_else(|_| HeaderValue::from_static("")),
    );
    headers.append(
        header::SET_COOKIE,
        HeaderValue::from_str(&csrf_cookie).unwrap_or_else(|_| HeaderValue::from_static("")),
    );
}

/// Builds a JSON response with `status` and the serialized `body`.
fn json_response<T: serde::Serialize>(status: StatusCode, body: &T) -> Response<Body> {
    let json = serde_json::to_vec(body).unwrap_or_else(|_| b"{}".to_vec());
    let mut response = Response::new(Body::from(json));
    *response.status_mut() = status;
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// The fixed body of a LAN error response.
fn lan_error_response(code: LanErrorCode) -> Response<Body> {
    let body = LanErrorBody::new(code);
    let json = body.to_json();
    let mut response = Response::new(Body::from(json));
    *response.status_mut() = code.http_status();
    let headers = response.headers_mut();
    headers.insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json"),
    );
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}
