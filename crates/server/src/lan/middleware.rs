//! The LAN middleware chain around the regular application: the response
//! header, the authority and origin checks, session authentication with the
//! LAN rate limits, the control-plane refusal, CSRF, and the tie between a
//! connection and its session.
//!
//! The chain is one middleware, in the order the phase package fixes, and
//! it is applied to the router once with `Router::layer`, so that it covers
//! every route and the static fallback:
//!
//! 1. The peer address has to be known: a request without one is refused.
//! 2. `Host` has to name an authority of the listener. This runs before any
//!    session is consulted and is the defence against DNS rebinding: a request
//!    that reaches the listener under another name never gets further, valid
//!    session or not.
//! 3. For a non-idempotent request, `Origin` has to equal `https://<Host>`
//!    and `Sec-Fetch-Site` has to be `same-origin` or `none`. For any other
//!    request, a `Sec-Fetch-Site` of `cross-site` or `same-site` is refused,
//!    except for the navigation to the public pairing page.
//! 4. Then, and only then, the request is authenticated. It is public — the
//!    five public routes by exact path and method — and passes its rate
//!    limit; or it carries a valid session and is not rate-limited here; or
//!    it is refused with `401`, after the limit for unauthenticated requests.
//! 5. The control plane, `/api/lan` and everything below it by raw path, is
//!    refused to a session.
//! 6. A session that changes something has to present its CSRF token.
//! 7. The connection of an authenticated request is tied to its session, so
//!    that a revocation can close it, and an event stream is wrapped so that
//!    it ends when the session ends.
//!
//! Nothing here trusts a header to name the peer: the address comes from the
//! socket alone, and the forwarding headers a proxy might send are never read.

use std::net::SocketAddr;
use std::sync::Arc;
use std::time::Instant;

use axum::extract::{ConnectInfo, Request, State};
use axum::http::{header, HeaderMap, HeaderName, HeaderValue, Method};
use axum::middleware::{from_fn_with_state, Next};
use axum::response::{IntoResponse, Response};
use chrono::Utc;

use crate::lan::audit::{self, RemoteRefusal};
use crate::lan::config::LanConfig;

use crate::lan::dto::{
    LanErrorBody, LanErrorCode, CSRF_COOKIE, CSRF_HEADER, LAN_RESPONSE_HEADER, PAIRING_PAGE_PATH,
    PAIRING_REDEEM_PATH, PAIRING_STATUS_PATH, SESSION_COOKIE,
};
use crate::lan::listener::{
    self, CancelToken, ConnectionHandle, ConnectionRegistry, PAIRING_SCRIPT_PATH,
    PAIRING_STYLESHEET_PATH,
};
use crate::lan::pairing::{constant_time_eq, LanCredentialStore, MAX_PRESENTED_TOKEN_BYTES};
use crate::lan::rate_limit::{LanRateLimiter, PeerIp, RateLimitBucket, RateLimitDecision};
use crate::lan::session::{split_authority, AuthenticatedSession, AuthoritySet};
use crate::lan::sse;
use crate::middleware::require_localhost::LanAuthenticated;

/// Everything the chain needs to decide about a request.
///
/// It is built when the listener starts, from the configuration and the
/// certificate of that start. A change to the configuration therefore takes
/// effect with the next start.
pub struct LanPipeline {
    /// The pairing and session records.
    pub(crate) store: Arc<LanCredentialStore>,

    /// The authorities a `Host` may name: the certificate entries on the
    /// port that is actually bound.
    pub(crate) authority: AuthoritySet,

    /// The configuration of this start: the limits and lifetimes.
    pub(crate) config: LanConfig,

    /// The LAN rate limits, for requests without a session.
    pub(crate) limiter: LanRateLimiter,

    /// The connections of the running listener.
    pub(crate) registry: Arc<ConnectionRegistry>,
}

impl std::fmt::Debug for LanPipeline {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LanPipeline")
            .field("authority", &self.authority)
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

impl LanPipeline {
    /// A pipeline for a listener that serves `authority` under `config`.
    #[must_use]
    pub fn new(
        store: Arc<LanCredentialStore>,
        authority: AuthoritySet,
        config: LanConfig,
        registry: Arc<ConnectionRegistry>,
    ) -> Self {
        let limiter = LanRateLimiter::new(config.rate_limit);
        Self {
            store,
            authority,
            config,
            limiter,
            registry,
        }
    }

    /// The authorities a `Host` may name.
    #[must_use]
    pub fn authority(&self) -> &AuthoritySet {
        &self.authority
    }

    /// The configuration of the running listener.
    #[must_use]
    pub fn config(&self) -> &LanConfig {
        &self.config
    }

    /// The pairing and session records.
    #[must_use]
    pub fn store(&self) -> &Arc<LanCredentialStore> {
        &self.store
    }

    /// The connections of the running listener.
    #[must_use]
    pub fn registry(&self) -> &Arc<ConnectionRegistry> {
        &self.registry
    }
}

/// The LAN middleware chain, for `Router::layer`.
///
/// Apply it once, after every route is registered, so that it covers the
/// routes, the static fallback and every error a route produces.
pub fn lan_chain(
    pipeline: Arc<LanPipeline>,
) -> impl tower::Layer<
    axum::routing::Route,
    Service: tower::Service<
        Request,
        Response = Response,
        Error = std::convert::Infallible,
        Future: std::future::Future<Output = Result<Response, std::convert::Infallible>> + Send,
    > + Clone
                 + Send
                 + 'static,
> + Clone
       + Send
       + 'static {
    from_fn_with_state(pipeline, lan_middleware)
}

/// Boxed version of `lan_middleware` for use as a fn pointer.
#[allow(dead_code)]
fn lan_middleware_boxed(
    state: State<Arc<LanPipeline>>,
    request: Request,
    next: Next,
) -> std::pin::Pin<Box<dyn std::future::Future<Output = Response> + Send>> {
    Box::pin(lan_middleware(state, request, next))
}

/// The LAN middleware function.
///
/// This is the function that `from_fn_with_state` calls for every request.
/// It runs the full chain and delegates to the inner router for authenticated
/// requests.
async fn lan_middleware(
    State(pipeline): State<Arc<LanPipeline>>,
    request: Request,
    next: Next,
) -> Response {
    let registry = Arc::clone(&pipeline.registry);
    let mut response = admit(pipeline, registry, request, next).await;
    // Every response carries the mark, the ones this chain produces
    // itself included.
    response
        .headers_mut()
        .insert(LAN_RESPONSE_HEADER, HeaderValue::from_static("1"));
    response
}

/// What the chain established about a request it lets through.
enum Access {
    /// One of the five public routes.
    Public,
    /// A request with a valid session.
    Session(Authenticated),
}

/// A request that authenticated, as the later steps of the chain see it.
struct Authenticated {
    session: AuthenticatedSession,
    /// The value of the `lan_csrf` cookie, for the double submit.
    csrf_cookie: String,
}

/// One of the five public routes, by method and exact path.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PublicRoute {
    Page,
    Script,
    Stylesheet,
    Redeem,
    Status,
}

impl PublicRoute {
    /// The rate limit bucket of the route.
    const fn bucket(self) -> RateLimitBucket {
        match self {
            Self::Redeem => RateLimitBucket::PairingRedeem,
            Self::Status => RateLimitBucket::PairingStatus,
            Self::Page | Self::Script | Self::Stylesheet => RateLimitBucket::Unauthenticated,
        }
    }
}

/// The public route a request goes to, if it goes to one.
///
/// The path is compared as it arrived, undecoded; a query string is not part
/// of it. The method has to match as well: a `POST` to the pairing page is
/// not a public request.
fn public_route(method: &Method, path: &str) -> Option<PublicRoute> {
    match (method, path) {
        (&Method::GET, PAIRING_PAGE_PATH) => Some(PublicRoute::Page),
        (&Method::GET, PAIRING_SCRIPT_PATH) => Some(PublicRoute::Script),
        (&Method::GET, PAIRING_STYLESHEET_PATH) => Some(PublicRoute::Stylesheet),
        (&Method::POST, PAIRING_REDEEM_PATH) => Some(PublicRoute::Redeem),
        (&Method::POST, PAIRING_STATUS_PATH) => Some(PublicRoute::Status),
        _ => None,
    }
}

/// Whether a raw path is the control plane itself or anything below it.
///
/// The path is taken as it arrived. Decoding it first would turn
/// `/api/lan%2Fsettings` into a match here and not in the router, or the
/// other way round; comparing the raw path and refusing the match keeps the
/// router from ever seeing a request the router would route to a handler.
#[must_use]
pub fn is_control_plane_path(path: &str) -> bool {
    path == crate::lan::dto::OWNER_PATH_PREFIX || path.starts_with("/api/lan/")
}

/// Runs the steps of the chain and returns the response.
async fn admit(
    pipeline: Arc<LanPipeline>,
    _registry: Arc<ConnectionRegistry>,
    mut request: Request,
    next: Next,
) -> Response {
    // 1. The peer address, from the socket.
    let Some(ConnectInfo(peer)) = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .copied()
    else {
        return lan_error(LanErrorCode::Forbidden);
    };
    let method = request.method().clone();
    // The path as it arrived, for every decision of this chain.
    let path = request.uri().path().to_string();

    // 2. The authority.
    let host = match single_header(request.headers(), header::HOST) {
        Some(host) => host,
        None => return refused(peer, RemoteRefusal::Forbidden),
    };
    if !host_is_authority(host, &pipeline.authority) {
        return refused(peer, RemoteRefusal::Forbidden);
    }

    // 3. Origin and Fetch Metadata.
    let route = public_route(&method, &path);
    if let Some(response) = origin_and_fetch_site(request.headers(), &method, &path, host, peer) {
        return response;
    }

    // 4. Authentication and the LAN rate limits.
    let access = match route {
        Some(route) => {
            if let Some(response) = rate_limited(&pipeline, peer, route.bucket()) {
                return response;
            }
            Access::Public
        }
        None => {
            let unauthenticated = || {
                if let Some(response) =
                    rate_limited(&pipeline, peer, RateLimitBucket::Unauthenticated)
                {
                    return response;
                }
                refused(peer, RemoteRefusal::Unauthenticated)
            };
            // The namespace of the pairing page never reaches the
            // application, whatever session the request carries.
            if (path == "/lan" || path.starts_with("/lan/")) && route.is_none() {
                return unauthenticated();
            }
            match authenticate(&pipeline, request.headers(), host).await {
                AuthOutcome::Session(auth) => {
                    // Lazy hostname resolution: when a session has no hostname
                    // yet (created by an older version, or a resolution that
                    // has not yet succeeded), trigger a background resolution
                    // at most once per CACHE_TTL. The request path is never
                    // blocked: the resolution runs in a `tokio::spawn` and a
                    // failure is a debug log line, nothing more.
                    if !auth.session.has_hostname {
                        if let Some(peer_ip_text) = &auth.session.peer_ip {
                            if let Ok(peer_ip) = peer_ip_text.parse::<std::net::IpAddr>() {
                                let store = std::sync::Arc::clone(&pipeline.store);
                                let session_id = auth.session.id.clone();
                                let cache = store.hostname_cache();
                                // The cache gates the resolution: when a fresh
                                // entry exists (success or failure within the
                                // TTL), `resolve` returns it at once and the
                                // spawn is cheap. When no entry exists, the
                                // resolution runs in the background.
                                tokio::spawn(async move {
                                    let info = cache.resolve(peer_ip).await;
                                    if info.is_empty() {
                                        return;
                                    }
                                    let now = chrono::Utc::now();
                                    let _ = store.update_session_hostname(
                                        &session_id,
                                        info.hostname.clone(),
                                        info.user_name.clone(),
                                        now,
                                    );
                                });
                            }
                        }
                    }
                    Access::Session(auth)
                }
                AuthOutcome::Unauthenticated => return unauthenticated(),
                AuthOutcome::Unavailable => return lan_error(LanErrorCode::LanUnavailable),
            }
        }
    };

    // 5. The control plane is not served here.
    if matches!(access, Access::Session(_)) && is_control_plane_path(&path) {
        return refused(peer, RemoteRefusal::Forbidden);
    }

    // 6. CSRF for a session that changes something.
    if let Access::Session(auth) = &access {
        if !is_idempotent(&method) && !csrf_is_valid(&pipeline, request.headers(), auth).await {
            return refused(peer, RemoteRefusal::Forbidden);
        }
    }

    // 7. The tie between the connection and its session.
    let stream_end = match &access {
        Access::Session(auth) => {
            let connection_handle = request.extensions().get::<Arc<ConnectionHandle>>().cloned();
            let Some(stream_end) =
                tie_to_session(&pipeline, connection_handle, &auth.session).await
            else {
                return refused(peer, RemoteRefusal::Unauthenticated);
            };
            if !is_idempotent(&method) {
                audit::remote_request(peer.ip(), Some(&auth.session.id), method.as_str(), &path);
            }
            Some(stream_end)
        }
        Access::Public => {
            if !is_idempotent(&method) {
                audit::remote_request(peer.ip(), None, method.as_str(), &path);
            }
            None
        }
    };

    // Handle public routes inline, or delegate to the inner router.
    let mut response = match &access {
        Access::Public => {
            // Serve the public route.
            match route {
                Some(PublicRoute::Page) => listener::serve_pairing_page(),
                Some(PublicRoute::Script) => listener::serve_public_asset(&path)
                    .unwrap_or_else(|| lan_error(LanErrorCode::Forbidden)),
                Some(PublicRoute::Stylesheet) => listener::serve_public_asset(&path)
                    .unwrap_or_else(|| lan_error(LanErrorCode::Forbidden)),
                Some(PublicRoute::Redeem) => {
                    let store = Arc::clone(&pipeline.store);
                    let config = pipeline.config.clone();
                    let authority = pipeline.authority.clone();
                    let headers = request.headers().clone();
                    let body = axum::body::to_bytes(request.into_body(), 1024 * 1024)
                        .await
                        .unwrap_or_default();
                    listener::handle_redeem(store, &authority, &config, peer, &headers, body).await
                }
                Some(PublicRoute::Status) => {
                    let store = Arc::clone(&pipeline.store);
                    let config = pipeline.config.clone();
                    let authority = pipeline.authority.clone();
                    let headers = request.headers().clone();
                    let body = axum::body::to_bytes(request.into_body(), 1024 * 1024)
                        .await
                        .unwrap_or_default();
                    listener::handle_status(store, &authority, &config, &headers, body).await
                }
                None => lan_error(LanErrorCode::Forbidden),
            }
        }
        Access::Session(auth) => {
            // Inject the LanAuthenticated marker for require_localhost.
            request.extensions_mut().insert(LanAuthenticated);

            let mut response = next.run(request).await;

            // A session's response is never framed by another page.
            let headers = response.headers_mut();
            headers.insert(
                header::CONTENT_SECURITY_POLICY,
                HeaderValue::from_static("frame-ancestors 'none'"),
            );
            headers.insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));

            if let Some(stream_end) = stream_end {
                if sse::is_event_stream(&response) {
                    response = sse::end_with_session(response, stream_end, auth.session.id.clone());
                }
            }
            response
        }
    };
    let _ = &mut response;
    response
}

/// The fixed body of an error response of the LAN listener.
#[must_use]
pub fn lan_error(code: LanErrorCode) -> Response {
    let mut response = (code.http_status(), JsonBody(code.body())).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

/// The body of an error response as JSON, without a content type of its own.
struct JsonBody(LanErrorBody);

impl IntoResponse for JsonBody {
    fn into_response(self) -> Response {
        let body = self.0.to_json();
        ([(header::CONTENT_TYPE, "application/json")], body).into_response()
    }
}

/// A refusal with its audit line. The line carries the peer and the reason,
/// never the path or anything else the requester chose.
fn refused(peer: SocketAddr, reason: RemoteRefusal) -> Response {
    audit::remote_request_rejected(peer.ip(), reason);
    lan_error(match reason {
        RemoteRefusal::Unauthenticated => LanErrorCode::Unauthenticated,
        RemoteRefusal::PairingRejected => LanErrorCode::PairingRejected,
        RemoteRefusal::Forbidden => LanErrorCode::Forbidden,
        RemoteRefusal::RateLimited => LanErrorCode::RateLimited,
        RemoteRefusal::InvalidRequest => LanErrorCode::InvalidRequest,
    })
}

/// Passes a limited request, or answers it with `429` and `Retry-After`.
fn rate_limited(
    pipeline: &LanPipeline,
    peer: SocketAddr,
    bucket: RateLimitBucket,
) -> Option<Response> {
    let decision = pipeline
        .limiter
        .check(PeerIp::Known(peer.ip()), bucket, Instant::now());
    match decision {
        RateLimitDecision::Allowed => None,
        RateLimitDecision::Limited { retry_after } => {
            let seconds = retry_after.as_secs().max(1);
            audit::rate_limited(peer.ip(), bucket.name(), seconds);
            let mut response = lan_error(LanErrorCode::RateLimited);
            if let Ok(value) = HeaderValue::from_str(&seconds.to_string()) {
                response.headers_mut().insert(header::RETRY_AFTER, value);
            }
            Some(response)
        }
        // Unreachable here: the peer address is known at this point. It is
        // still a refusal, so a future change cannot turn it into a pass.
        RateLimitDecision::PeerUnknown => Some(lan_error(LanErrorCode::Forbidden)),
    }
}

enum AuthOutcome {
    Session(Authenticated),
    Unauthenticated,
    Unavailable,
}

/// Authenticates a request by its session cookie, and only by that.
///
/// The session has to accept the `Host` of this request as well: a session
/// is issued for the authorities of its time, and a request under another
/// authority is not served by it.
async fn authenticate(pipeline: &LanPipeline, headers: &HeaderMap, host: &str) -> AuthOutcome {
    let Some(token) = cookie_value(headers, SESSION_COOKIE) else {
        return AuthOutcome::Unauthenticated;
    };
    if token.is_empty() || token.len() > MAX_PRESENTED_TOKEN_BYTES {
        return AuthOutcome::Unauthenticated;
    }
    // Parse the client metadata from the request headers, so a session
    // created by an older version is backfilled on the next request.
    let client = crate::lan::client_info::parse_client_info(headers);
    let store = Arc::clone(&pipeline.store);
    let authenticated = match tokio::task::spawn_blocking(move || {
        store.authenticate(&token, Utc::now(), Some(&client))
    })
    .await
    {
        Ok(Ok(authenticated)) => authenticated,
        Ok(Err(_)) => return AuthOutcome::Unavailable,
        // The task was cancelled or panicked: nothing is known about the
        // session, which is not a pass.
        Err(_) => return AuthOutcome::Unavailable,
    };
    let Some(session) = authenticated else {
        return AuthOutcome::Unauthenticated;
    };
    if !session.authority.allows_authority(host) {
        return AuthOutcome::Unauthenticated;
    }
    AuthOutcome::Session(Authenticated {
        session,
        csrf_cookie: cookie_value(headers, CSRF_COOKIE).unwrap_or_default(),
    })
}

/// Whether a method changes nothing on its own.
fn is_idempotent(method: &Method) -> bool {
    matches!(*method, Method::GET | Method::HEAD)
}

/// The value of the one cookie named `name`, or `None` when there is none.
///
/// Two cookies of one name are ambiguous and count as none: a requester
/// could otherwise add a second cookie to see which one is taken.
fn cookie_value(headers: &HeaderMap, name: &str) -> Option<String> {
    let mut found: Option<String> = None;
    for value in headers.get_all(header::COOKIE) {
        let text = value.to_str().ok()?;
        for part in text.split(';') {
            let (key, value) = part.trim().split_once('=')?;
            if key.trim() == name {
                if found.is_some() {
                    return None;
                }
                found = Some(value.trim().to_string());
            }
        }
    }
    found
}

/// The one value of a header, when it is present once and is text.
fn single_header(headers: &HeaderMap, name: HeaderName) -> Option<&str> {
    let mut values = headers.get_all(name).iter();
    let value = values.next()?;
    if values.next().is_some() {
        return None;
    }
    value.to_str().ok()
}

/// Whether the authority the request was sent to is one this listener
/// serves.
///
/// The host is compared lower-cased and without a trailing dot; an IPv6
/// address has to stand in brackets; and the port has to be the port of the
/// listener. A `Host` without a port names port 443, which is the port of
/// `https`, and therefore matches only when the listener is on 443.
fn host_is_authority(host: &str, authority: &AuthoritySet) -> bool {
    let Some((host, port)) = split_authority(host) else {
        return false;
    };
    let port = port.unwrap_or(443);
    authority.allows(host, port)
}

/// Checks the `Origin` and `Sec-Fetch-Site` of a request, and returns the
/// refusal when there is one.
fn origin_and_fetch_site(
    headers: &HeaderMap,
    method: &Method,
    path: &str,
    host: &str,
    peer: SocketAddr,
) -> Option<Response> {
    let fetch_site = single_header(headers, HeaderName::from_static("sec-fetch-site"));
    if !is_idempotent(method) {
        // Check the origin first: without a matching origin the request
        // is refused, and the origin has to be present.
        if !origin_matches(headers, host) {
            return Some(refused(peer, RemoteRefusal::Forbidden));
        }
        return match fetch_site {
            Some("same-origin") | Some("none") => None,
            // Missing is unknown, and unknown does not change anything.
            _ => Some(refused(peer, RemoteRefusal::Forbidden)),
        };
    }
    // A request that changes nothing: an origin that is present has to
    // match, and a request from another site is refused, unless it is the
    // navigation to the pairing page.
    if headers.contains_key("origin") && !origin_matches(headers, host) {
        return Some(refused(peer, RemoteRefusal::Forbidden));
    }
    match fetch_site {
        Some("cross-site") | Some("same-site") => {
            let pairing_page = matches!(*method, Method::GET) && path == PAIRING_PAGE_PATH;
            if pairing_page {
                // A link from a chat or a mail opens the pairing page: the
                // page is public, and the navigation is allowed and audited.
                audit::remote_request(peer.ip(), None, "GET", PAIRING_PAGE_PATH);
                None
            } else {
                Some(refused(peer, RemoteRefusal::Forbidden))
            }
        }
        _ => None,
    }
}

/// Whether the `Origin` of a request is the origin of its `Host`: `https` on
/// the same host and the same port.
fn origin_matches(headers: &HeaderMap, host_header: &str) -> bool {
    let Some(rest) = single_header(headers, HeaderName::from_static("origin"))
        .and_then(|origin| origin.strip_prefix("https://"))
    else {
        return false;
    };
    let Some((origin_host, origin_port)) = split_authority(rest) else {
        return false;
    };
    let Some((host, port)) = split_authority(host_header) else {
        return false;
    };
    origin_host
        .trim_end_matches('.')
        .eq_ignore_ascii_case(host.trim_end_matches('.'))
        && origin_port == port
}

/// Whether the `X-CSRF-Token` of a request is the token of its session.
///
/// The header has to equal the `lan_csrf` cookie and the token of the
/// session, and both comparisons run in constant time.
async fn csrf_is_valid(pipeline: &LanPipeline, headers: &HeaderMap, auth: &Authenticated) -> bool {
    let Some(token) = single_header(
        headers,
        HeaderName::from_lowercase(CSRF_HEADER.as_bytes())
            .unwrap_or_else(|_| HeaderName::from_static("x-csrf-token")),
    ) else {
        return false;
    };
    if token.is_empty() || token.len() > MAX_PRESENTED_TOKEN_BYTES {
        return false;
    }
    let cookie = auth.csrf_cookie.as_bytes();
    if !constant_time_eq(token.as_bytes(), cookie) {
        return false;
    }
    let store = Arc::clone(&pipeline.store);
    let session_id = auth.session.id.clone();
    let token = token.to_string();
    let verified =
        tokio::task::spawn_blocking(move || store.verify_csrf(&session_id, &token, Utc::now()))
            .await;
    matches!(verified, Ok(Ok(true)))
}

/// Ties the connection of an authenticated request to its session and
/// returns the token that ends the event streams of the session.
///
/// `None` refuses the request: the connection was retired by a revocation, or
/// the session ended between the authentication and this moment. The
/// connection is closed then, since it cannot serve this session anymore.
async fn tie_to_session(
    pipeline: &LanPipeline,
    connection: Option<Arc<ConnectionHandle>>,
    session: &AuthenticatedSession,
) -> Option<CancelToken> {
    if let Some(connection) = &connection {
        if connection.is_retired() {
            connection.abort();
            return None;
        }
        pipeline
            .registry
            .bind(Arc::clone(connection), &session.id)
            .await;
    }
    // The session was live when the request authenticated. A revocation may
    // have ended it since, before the connection was bound: the registry
    // would not know this connection when it closed the others. So the
    // session is checked again, now that the connection is bound.
    let store = Arc::clone(&pipeline.store);
    let session_id = session.id.clone();
    let live = tokio::task::spawn_blocking(move || {
        store
            .session_is_live(&session_id, Utc::now())
            .unwrap_or(false)
    })
    .await
    .unwrap_or(false);
    if !live {
        if let Some(connection) = &connection {
            connection.abort();
        }
        return None;
    }
    Some(pipeline.registry.stream_end_token(&session.id).await)
}
