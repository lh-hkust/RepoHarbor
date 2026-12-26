//! The OAuth login of a platform account: the sessions of GitHub's two
//! flows, and the calls to its OAuth endpoints.
//!
//! The web flow sends the browser to GitHub and back to the callback
//! route; the device flow has the user type a code at a page GitHub
//! names. Both end in the same place — an access token, which the account
//! routes verify and store through the same pipeline a pasted token goes
//! through. The sessions live in memory: a session that outlived the
//! process would be useless, its codes expire long before that.
//!
//! This module is declared with `#[path = "../oauth.rs"]` in
//! `crates/server/src/routes/mod.rs` and must NOT be re-declared as a
//! module in `crates/server/src/lib.rs` or any other module. The
//! `SESSIONS` static is a process-wide singleton: a second module
//! declaration would compile but silently produce a *second* static
//! table, so sessions started through one declaration would be invisible
//! to polls read through the other.

use std::collections::HashMap;
use std::sync::{LazyLock, RwLock};
use std::time::{Duration, Instant};

use axum::http::header::ACCEPT;
use serde_json::Value;
use uuid::Uuid;

use repoharbor_core::platform::account::PlatformAccount;
use repoharbor_core::utils::redact_credentials;

use crate::routes::platform_accounts::account_client_config;
use crate::state::AppState;

/// Client ID of RepoHarbor's GitHub OAuth app.
pub const GITHUB_OAUTH_CLIENT_ID: &str = "Ov23libhQFbdaocXsHoS";

/// Client secret of RepoHarbor's GitHub OAuth app.
pub const GITHUB_OAUTH_CLIENT_SECRET: &str = "83562de6f24990f40476b322f04da40b0aa05973";

/// Where GitHub sends the browser back to after the user approved the web
/// flow. The callback route is registered under this very path, without
/// the `/api` prefix: the browser follows the link, not the frontend.
pub const GITHUB_OAUTH_CALLBACK_URL: &str = "http://127.0.0.1:8427/oauth/callback";

/// The authorize endpoint of the web flow.
const AUTHORIZE_URL: &str = "https://github.com/login/oauth/authorize";

/// How long a session lives: fifteen minutes, the lifetime GitHub gives a
/// device code and a web-flow authorization alike.
const SESSION_TTL: Duration = Duration::from_secs(15 * 60);

/// The interval, in seconds, a device session is polled at when GitHub
/// announces none.
pub const DEFAULT_DEVICE_INTERVAL: u64 = 5;

/// By how many seconds a `slow_down` answer grows the polling interval.
const SLOW_DOWN_STEP: u64 = 5;

/// The code lifetime a session keeps when the endpoint announces none.
const DEFAULT_EXPIRES_IN: u64 = 900;

/// Longest slice of an upstream answer kept in an error detail.
const MAX_DETAIL_CHARS: usize = 512;

// ---------------------------------------------------------------------------
// The sessions
// ---------------------------------------------------------------------------

/// Which of the two OAuth flows a session belongs to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OAuthMethod {
    /// The browser flow: the user approves on GitHub, which redirects the
    /// browser back to [`GITHUB_OAUTH_CALLBACK_URL`].
    Web,
    /// The device flow: the user types a code at the page GitHub names.
    Device,
}

/// Where a session stands.
#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::large_enum_variant)] // the shape is the data contract's
pub enum OAuthStatus {
    /// The user has not approved yet.
    Pending,
    /// The login finished; this is the account it added.
    Success(PlatformAccount),
    /// The session expired.
    Expired,
    /// The user refused the login.
    Denied,
    /// The login failed; the string is the one-line reason, for the poll
    /// answer and the callback page. It is always a fixed sentence —
    /// never the token, never anything that came in.
    Error(String),
}

/// One OAuth login in progress: started by `oauth/start`, finished by the
/// browser callback (web flow) or by a poll that asked GitHub (device
/// flow).
///
/// [`std::fmt::Debug`] never shows `state`: for a web session it is the
/// CSRF token, for a device session the device code — neither belongs in
/// a log.
#[derive(Clone)]
pub struct OAuthSession {
    /// UUID, the handle the frontend polls with.
    pub id: String,
    pub method: OAuthMethod,
    /// Web flow: the CSRF random string. Device flow: the device code.
    pub state: String,
    pub status: OAuthStatus,
    /// When the session expires; a poll past this point is answered
    /// `expired` and the session is removed.
    pub expires_at: Instant,
    /// Device flow: the interval, in seconds, the frontend polls at.
    pub interval: u64,
}

impl std::fmt::Debug for OAuthSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("OAuthSession")
            .field("id", &self.id)
            .field("method", &self.method)
            .field("state", &"***")
            .field("status", &self.status)
            .field("expires_at", &self.expires_at)
            .field("interval", &self.interval)
            .finish()
    }
}

/// The sessions that were started and are not finished yet, keyed by id.
static SESSIONS: LazyLock<RwLock<HashMap<String, OAuthSession>>> =
    LazyLock::new(|| RwLock::new(HashMap::new()));

/// Removes every session whose time is up. Every function of the table
/// below calls it, so a session nobody asks about again still goes away
/// the moment any other login is started, polled or answered.
pub fn sweep_expired_sessions() {
    let now = Instant::now();
    SESSIONS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .retain(|_, session| session.expires_at > now);
}

/// Puts a session in the table, sweeping the expired ones first. Tests
/// use it to place a session in a state no endpoint can produce.
pub fn store_session(session: OAuthSession) {
    sweep_expired_sessions();
    SESSIONS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .insert(session.id.clone(), session);
}

/// Starts a pending session of the web flow and returns its id for the
/// frontend and its CSRF state for GitHub. The state is a fresh UUID in
/// its 32-character form: random, and without a hyphen that could be
/// dropped when it travels in a URL.
pub fn start_web_session() -> (String, String) {
    let session = OAuthSession {
        id: Uuid::new_v4().to_string(),
        method: OAuthMethod::Web,
        state: Uuid::new_v4().simple().to_string(),
        status: OAuthStatus::Pending,
        expires_at: Instant::now() + SESSION_TTL,
        interval: DEFAULT_DEVICE_INTERVAL,
    };
    let (id, state) = (session.id.clone(), session.state.clone());
    store_session(session);
    (id, state)
}

/// Starts a pending session of the device flow around the code GitHub
/// issued, and returns its id.
pub fn start_device_session(device: &DeviceCode) -> String {
    let session = OAuthSession {
        id: Uuid::new_v4().to_string(),
        method: OAuthMethod::Device,
        state: device.device_code.clone(),
        status: OAuthStatus::Pending,
        expires_at: Instant::now() + Duration::from_secs(device.expires_in.max(1)),
        interval: device.interval.max(1),
    };
    let id = session.id.clone();
    store_session(session);
    id
}

/// The pending web-flow session whose CSRF state is `state`: its id, or
/// `None` when no pending web session matches — the link the browser
/// followed is stale, expired, or not ours.
pub fn pending_web_session_by_state(state: &str) -> Option<String> {
    sweep_expired_sessions();
    SESSIONS
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .values()
        .find(|session| {
            session.method == OAuthMethod::Web
                && session.status == OAuthStatus::Pending
                && session.state == state
        })
        .map(|session| session.id.clone())
}

/// Sets the status of the session `id`, as the browser callback ended it.
///
/// The transition is conditional: a terminal status (`Success`, `Error`,
/// `Denied`, `Expired`) is only written when the session is still
/// `Pending`. Once a session reaches a terminal state a concurrent
/// callback — the same state read twice, or a late poll arriving after the
/// callback — cannot overwrite it. `Pending` is always accepted: the
/// callback and the poll both write it as a keep-alive before the real
/// answer arrives, and overwriting one `Pending` with another is harmless.
pub fn set_session_status(id: &str, status: OAuthStatus) {
    if let Some(session) = SESSIONS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get_mut(id)
    {
        if session.status == OAuthStatus::Pending || status == OAuthStatus::Pending {
            session.status = status;
        }
    }
}

/// Grows the polling interval of the session `id`, as a `slow_down`
/// answer told the frontend to.
pub fn slow_down_session(id: &str) {
    if let Some(session) = SESSIONS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get_mut(id)
    {
        session.interval += SLOW_DOWN_STEP;
    }
}

/// Removes the session `id` — the answer of a poll that finished a login.
pub fn remove_session(id: &str) {
    SESSIONS
        .write()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .remove(id);
}

/// The current polling interval, in seconds, of the session `id` — the
/// value a `pending` poll answer carries so the frontend can adjust its
/// cadence. `None` when the session is gone.
pub fn session_interval(id: &str) -> Option<u64> {
    SESSIONS
        .read()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .get(id)
        .map(|session| session.interval)
}

/// What a poll of the session works with.
///
/// [`std::fmt::Debug`] never shows `device_code`: the device code mints
/// tokens and belongs in no log.
#[derive(Clone, PartialEq)]
pub enum PollRead {
    /// The session is live. For a device session, `device_code` is the
    /// code to ask GitHub about; a web session carries none. The status
    /// is boxed: it is the size of the account it may hold, which dwarfs
    /// the variant that carries nothing.
    Live {
        method: OAuthMethod,
        status: Box<OAuthStatus>,
        device_code: Option<String>,
    },
    /// The session existed, but its time was up; it is removed.
    Expired,
}

impl std::fmt::Debug for PollRead {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PollRead::Live {
                method,
                status,
                device_code,
            } => f
                .debug_struct("Live")
                .field("method", method)
                .field("status", status)
                .field("device_code", &device_code.as_ref().map(|_| "***"))
                .finish(),
            PollRead::Expired => f.write_str("Expired"),
        }
    }
}

/// Reads the session `id` for a poll: live, expired (and then removed), or
/// missing altogether. A session whose own time is up is answered expired
/// however it is found; the sweep of the other expired sessions runs
/// after, so it cannot take the answer out of the poller's mouth.
pub fn read_for_poll(id: &str) -> Option<PollRead> {
    let read = {
        let mut sessions = SESSIONS
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        let session = sessions.get(id)?;
        if session.expires_at <= Instant::now() {
            sessions.remove(id);
            return Some(PollRead::Expired);
        }
        Some(PollRead::Live {
            method: session.method,
            status: Box::new(session.status.clone()),
            device_code: (session.method == OAuthMethod::Device).then(|| session.state.clone()),
        })
    };
    sweep_expired_sessions();
    read
}

/// The authorize URL the browser is sent to: the app, the callback, and
/// this session's CSRF state. `login`, when given, is GitHub's `login`
/// parameter — the username of the account to sign in as. GitHub then
/// offers that account's login instead of silently approving the one the
/// browser is already signed in as, which is how a second account of the
/// platform is added without signing the first one out.
///
/// Constraint: starting 2027-02-01 GitHub will reject `redirect_uri`
/// values that contain a URL fragment (the `#section` part). The callback
/// URL (`GITHUB_OAUTH_CALLBACK_URL`) currently carries no fragment, so the
/// web flow is safe today. This note exists so that any future change to
/// the callback URL — or a wrapper that appends a fragment — is caught
/// before it breaks the login.
pub fn authorize_url(state: &str, login: Option<&str>) -> String {
    let mut url = format!(
        "{AUTHORIZE_URL}?client_id={GITHUB_OAUTH_CLIENT_ID}&redirect_uri={GITHUB_OAUTH_CALLBACK_URL}&state={state}"
    );
    // A hint that is empty says nothing; `authorize_url` owes its callers
    // that `Some("")` and `None` build the same URL.
    if let Some(login) = login.filter(|login| !login.is_empty()) {
        url.push_str("&login=");
        url.push_str(&percent_encode_query_value(login));
    }
    url
}

/// Encodes a value for one parameter of a query string: every byte
/// outside the unreserved set travels percent-encoded. A `login` value
/// the frontend sent must never be able to reshape the authorize URL —
/// a `&`, `=` or `#` in it would add or cut parameters GitHub reads —
/// while a well-formed username, alphanumerics and hyphens, is its own
/// encoding and crosses unchanged.
fn percent_encode_query_value(value: &str) -> String {
    let mut encoded = String::with_capacity(value.len());
    for byte in value.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                encoded.push(byte as char);
            }
            _ => encoded.push_str(&format!("%{byte:02X}")),
        }
    }
    encoded
}

// ---------------------------------------------------------------------------
// The calls to GitHub's OAuth endpoints
// ---------------------------------------------------------------------------

/// Why an OAuth request to GitHub did not produce a token.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OAuthHttpError {
    /// GitHub answered, but refused: it did not accept the code or the
    /// device code. Not a transport failure.
    Refused,
    /// GitHub could not be reached, answered with a server error, or sent
    /// something that could not be understood. `detail` carries what the
    /// log needs, scrubbed of every value the request sent.
    Upstream { detail: String },
    /// GitHub did not answer within the request timeout.
    Timeout,
}

impl std::fmt::Display for OAuthHttpError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            OAuthHttpError::Refused => f.write_str("github refused the oauth request"),
            OAuthHttpError::Upstream { detail } => write!(f, "could not reach github: {detail}"),
            OAuthHttpError::Timeout => f.write_str("github did not respond in time"),
        }
    }
}

impl std::error::Error for OAuthHttpError {}

/// The answer of the device-code endpoint: what the user types, where,
/// and how the token is polled.
#[derive(Clone, PartialEq, Eq)]
pub struct DeviceCode {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    /// Lifetime of the device code, in seconds.
    pub expires_in: u64,
    /// The interval, in seconds, the token endpoint is polled at.
    pub interval: u64,
}

impl std::fmt::Debug for DeviceCode {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // The device code mints tokens; it belongs in no log.
        f.debug_struct("DeviceCode")
            .field("device_code", &"***")
            .field("user_code", &self.user_code)
            .field("verification_uri", &self.verification_uri)
            .field("expires_in", &self.expires_in)
            .field("interval", &self.interval)
            .finish()
    }
}

/// The token and its lifetime, as GitHub's token endpoint returned them.
///
/// `expires_in` and `refresh_token` are `None` when the endpoint did not
/// include them — classic OAuth apps whose tokens never expire carry none
/// of either. They are stored verbatim so a future automatic-refresh step
/// can use them without re-deriving them.
///
/// [`std::fmt::Debug`] never shows `access_token` or `refresh_token`.
#[derive(Clone, PartialEq, Eq)]
pub struct TokenResponse {
    pub access_token: String,
    /// Seconds until the access token expires, when the endpoint said so.
    pub expires_in: Option<u64>,
    /// A refresh token for obtaining a new access token, when the endpoint
    /// issued one.
    pub refresh_token: Option<String>,
}

impl std::fmt::Debug for TokenResponse {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TokenResponse")
            .field("access_token", &"***")
            .field("expires_in", &self.expires_in)
            .field("refresh_token", &self.refresh_token.as_ref().map(|_| "***"))
            .finish()
    }
}

/// The answer of one poll of the device token endpoint.
#[derive(Clone, PartialEq, Eq)]
pub enum DeviceTokenPoll {
    /// The access token arrived.
    Token(TokenResponse),
    /// The user has not approved yet.
    AuthorizationPending,
    /// Poll less often.
    SlowDown,
    /// The device code expired.
    ExpiredToken,
    /// The user refused the login.
    AccessDenied,
}

impl std::fmt::Debug for DeviceTokenPoll {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            DeviceTokenPoll::Token(response) => f
                .debug_struct("Token")
                .field("access_token", &"***")
                .field("expires_in", &response.expires_in)
                .field(
                    "refresh_token",
                    &response.refresh_token.as_ref().map(|_| "***"),
                )
                .finish(),
            DeviceTokenPoll::AuthorizationPending => f.write_str("AuthorizationPending"),
            DeviceTokenPoll::SlowDown => f.write_str("SlowDown"),
            DeviceTokenPoll::ExpiredToken => f.write_str("ExpiredToken"),
            DeviceTokenPoll::AccessDenied => f.write_str("AccessDenied"),
        }
    }
}

/// Asks GitHub for a device code: what the user types, where, and how the
/// token is polled.
pub async fn request_device_code(state: &AppState) -> Result<DeviceCode, OAuthHttpError> {
    let form = [("client_id", GITHUB_OAUTH_CLIENT_ID)];
    let document = oauth_post(state, "login/device/code", &form).await?;
    Ok(DeviceCode {
        device_code: string_field(&document, "device_code")?,
        user_code: string_field(&document, "user_code")?,
        verification_uri: string_field(&document, "verification_uri")?,
        expires_in: number_field(&document, "expires_in", DEFAULT_EXPIRES_IN),
        interval: number_field(&document, "interval", DEFAULT_DEVICE_INTERVAL),
    })
}

/// Exchanges the code of the web flow for the access token, together with
/// its expiry and refresh token when GitHub's token endpoint included them.
pub async fn exchange_web_code(
    state: &AppState,
    code: &str,
) -> Result<TokenResponse, OAuthHttpError> {
    let form = [
        ("client_id", GITHUB_OAUTH_CLIENT_ID),
        ("client_secret", GITHUB_OAUTH_CLIENT_SECRET),
        ("code", code),
        ("grant_type", "authorization_code"),
        ("redirect_uri", GITHUB_OAUTH_CALLBACK_URL),
    ];
    let document = oauth_post(state, "login/oauth/access_token", &form).await?;
    parse_token_response(&document).ok_or(OAuthHttpError::Refused)
}

/// Asks GitHub about the device code: approved, refused, or still
/// waiting.
pub async fn poll_device_token(
    state: &AppState,
    device_code: &str,
) -> Result<DeviceTokenPoll, OAuthHttpError> {
    let form = [
        ("client_id", GITHUB_OAUTH_CLIENT_ID),
        ("device_code", device_code),
        ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
    ];
    let document = oauth_post(state, "login/oauth/access_token", &form).await?;
    if let Some(response) = parse_token_response(&document) {
        return Ok(DeviceTokenPoll::Token(response));
    }
    match document.get("error").and_then(Value::as_str) {
        Some("authorization_pending") => Ok(DeviceTokenPoll::AuthorizationPending),
        Some("slow_down") => Ok(DeviceTokenPoll::SlowDown),
        Some("expired_token") => Ok(DeviceTokenPoll::ExpiredToken),
        Some("access_denied") => Ok(DeviceTokenPoll::AccessDenied),
        Some(_) => Err(OAuthHttpError::Refused),
        None => Err(OAuthHttpError::Upstream {
            detail: "the answer has neither a token nor an error".to_string(),
        }),
    }
}

/// The root of GitHub's OAuth endpoints. Production talks to `github.com`;
/// when the API root of the platform clients is overridden — a test
/// points it at a loopback stand-in — the same override stands in for all
/// of GitHub, its OAuth endpoints included.
fn oauth_root(state: &AppState) -> String {
    match state.account_api_base_override.as_deref().map(str::trim) {
        Some(base) if !base.is_empty() => format!("{}/", base.trim_end_matches('/')),
        _ => "https://github.com/".to_string(),
    }
}

/// The HTTP client of the OAuth calls, with the connection settings of
/// the account clients: the OAuth endpoints belong to the same platform,
/// the global proxy included.
fn oauth_http(state: &AppState) -> Result<reqwest::Client, OAuthHttpError> {
    let config = account_client_config(state);
    // Mirrors `GitHubAccountClient::new`, which keeps its client private.
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(config.connect_timeout_seconds.max(1)))
        .timeout(Duration::from_secs(config.timeout_seconds.max(1)));
    if let Some(proxy) = config.proxy.as_deref().map(str::trim) {
        if !proxy.is_empty() {
            let proxy = reqwest::Proxy::all(proxy).map_err(|error| OAuthHttpError::Upstream {
                detail: format!(
                    "invalid proxy configuration: {}",
                    redact_credentials(&error.to_string())
                ),
            })?;
            builder = builder.proxy(proxy);
        }
    }
    builder.build().map_err(|error| OAuthHttpError::Upstream {
        detail: format!(
            "failed to build the http client: {}",
            redact_credentials(&error.to_string())
        ),
    })
}

fn oauth_transport_error(error: reqwest::Error, path: &str) -> OAuthHttpError {
    let detail = redact_credentials(&error.to_string());
    if error.is_timeout() {
        tracing::debug!(error = %detail, path = %path, "oauth: request timed out");
        return OAuthHttpError::Timeout;
    }
    tracing::debug!(error = %detail, path = %path, "oauth: request failed");
    OAuthHttpError::Upstream { detail }
}

/// POSTs `form` to the OAuth endpoint `path` — a form body, as GitHub's
/// OAuth endpoints take it — and answers the JSON document GitHub sent.
/// A server error is reported as the upstream failure it is; any other
/// status reaches the caller with its answer in the body, as GitHub
/// reports most refusals of these endpoints with an error document, not
/// with a status.
async fn oauth_post(
    state: &AppState,
    path: &str,
    form: &[(&str, &str)],
) -> Result<Value, OAuthHttpError> {
    let client = oauth_http(state)?;
    let response = client
        .post(format!("{}{}", oauth_root(state), path))
        .header(ACCEPT, "application/json")
        .header("User-Agent", "RepoHarbor")
        .form(&form)
        .send()
        .await
        .map_err(|error| oauth_transport_error(error, path))?;
    let status = response.status().as_u16();
    let body = response
        .text()
        .await
        .map_err(|error| oauth_transport_error(error, path))?;
    if (500..600).contains(&status) {
        tracing::debug!(
            status = status,
            path = %path,
            "oauth: request answered with a server error"
        );
        return Err(OAuthHttpError::Upstream {
            detail: scrub(
                &format!("http status {status}: {}", answer_excerpt(&body)),
                form,
            ),
        });
    }
    serde_json::from_str(&body).map_err(|error| OAuthHttpError::Upstream {
        detail: scrub(&format!("response is not the expected JSON: {error}"), form),
    })
}

/// The access token of the answer, when it has one.
fn access_token_of(document: &Value) -> Option<String> {
    document
        .get("access_token")
        .and_then(Value::as_str)
        .filter(|token| !token.is_empty())
        .map(str::to_string)
}

/// Parses the token exchange response into a [`TokenResponse`]: the
/// access token, its lifetime in seconds, and the refresh token (when the
/// endpoint issued one). `expires_in` and `refresh_token` are `None` when
/// the response omits them — classic OAuth apps whose tokens never expire
/// carry neither. Returns `None` when the response has no usable access
/// token.
fn parse_token_response(document: &Value) -> Option<TokenResponse> {
    let access_token = access_token_of(document)?;
    let expires_in = document.get("expires_in").and_then(Value::as_u64);
    let refresh_token = document
        .get("refresh_token")
        .and_then(Value::as_str)
        .filter(|token| !token.is_empty())
        .map(str::to_string);
    Some(TokenResponse {
        access_token,
        expires_in,
        refresh_token,
    })
}

/// A non-empty string field of the answer.
fn string_field(document: &Value, name: &str) -> Result<String, OAuthHttpError> {
    document
        .get(name)
        .and_then(Value::as_str)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .ok_or_else(|| OAuthHttpError::Upstream {
            detail: format!("the answer has no '{name}'"),
        })
}

/// A number field of the answer, or `fallback` when the answer has none.
fn number_field(document: &Value, name: &str, fallback: u64) -> u64 {
    document
        .get(name)
        .and_then(Value::as_u64)
        .unwrap_or(fallback)
}

/// The `message` of a GitHub error document, or a bounded excerpt of
/// whatever else the endpoint sent.
fn answer_excerpt(body: &str) -> String {
    let message = serde_json::from_str::<Value>(body).ok().and_then(|value| {
        value
            .get("message")
            .and_then(Value::as_str)
            .map(str::to_string)
    });
    let detail = message.unwrap_or_else(|| body.trim().to_string());
    if detail.is_empty() {
        return "(empty body)".to_string();
    }
    match detail.char_indices().nth(MAX_DETAIL_CHARS) {
        Some((cut, _)) => detail[..cut].to_string(),
        None => detail,
    }
}

/// Keeps every value of the request out of an error detail: an upstream
/// that quotes the request back — in a body excerpt or a parse error —
/// must not leak the secret, the code, or anything else that was sent.
fn scrub(text: &str, form: &[(&str, &str)]) -> String {
    let mut scrubbed = redact_credentials(text);
    for (_, value) in form {
        if !value.trim().is_empty() {
            scrubbed = scrubbed.replace(*value, "***");
        }
    }
    scrubbed
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The session table is one for the whole process; this test is the
    /// only one in this binary that touches it, so it can shape sessions
    /// directly.
    #[test]
    fn the_session_table_tracks_and_clears_its_sessions() {
        // A web session starts pending, with a 32-character CSRF state.
        let (web_id, web_state) = start_web_session();
        assert_eq!(web_state.len(), 32, "the CSRF state: {web_state}");
        assert!(web_state.chars().all(|c| c.is_ascii_hexdigit()));
        assert_eq!(
            pending_web_session_by_state(&web_state).as_deref(),
            Some(web_id.as_str()),
            "the state matches the pending session it started"
        );

        // A device session keeps the code GitHub issued.
        let device_id = start_device_session(&DeviceCode {
            device_code: "dc_unit".to_string(),
            user_code: "WDJB-MJHT".to_string(),
            verification_uri: "https://github.com/login/device".to_string(),
            expires_in: 900,
            interval: 7,
        });
        match read_for_poll(&device_id) {
            Some(PollRead::Live {
                method,
                device_code,
                ..
            }) => {
                assert_eq!(method, OAuthMethod::Device);
                assert_eq!(device_code.as_deref(), Some("dc_unit"));
            }
            other => panic!("the device session is live: {other:?}"),
        }
        // The poll view never prints the device code either.
        let debug = format!("{:?}", read_for_poll(&device_id));
        assert!(debug.contains("Live"), "{debug}");
        assert!(
            !debug.contains("dc_unit"),
            "the poll view's Debug shows the device code: {debug}"
        );
        assert!(debug.contains("***"), "{debug}");

        // A slow_down answer grows the interval by five seconds.
        slow_down_session(&device_id);
        slow_down_session(&device_id);
        assert_eq!(
            SESSIONS
                .read()
                .unwrap_or_else(|poisoned| poisoned.into_inner())[&device_id]
                .interval,
            17
        );

        // A session past its time is answered expired once, then it is
        // gone — and the sweep takes it without being asked about it
        // again.
        let expired = OAuthSession {
            id: "unit-expired".to_string(),
            method: OAuthMethod::Web,
            state: "unit_expired_state".to_string(),
            status: OAuthStatus::Pending,
            expires_at: Instant::now() - SESSION_TTL,
            interval: DEFAULT_DEVICE_INTERVAL,
        };
        store_session(expired.clone());
        assert!(matches!(
            read_for_poll("unit-expired"),
            Some(PollRead::Expired)
        ));
        assert!(read_for_poll("unit-expired").is_none());
        store_session(expired);
        sweep_expired_sessions();
        assert!(
            read_for_poll("unit-expired").is_none(),
            "the sweep takes the expired session"
        );
        assert!(
            read_for_poll(&web_id).is_some(),
            "the sweep keeps the live session"
        );

        // The authorize URL names the app, the callback and the state;
        // without a login hint it is the URL it always was.
        assert_eq!(
            authorize_url("cafebabe1234cafebabe1234cafebabe12", None),
            format!(
                "https://github.com/login/oauth/authorize?client_id={GITHUB_OAUTH_CLIENT_ID}\
                 &redirect_uri={GITHUB_OAUTH_CALLBACK_URL}&state=cafebabe1234cafebabe1234cafebabe12"
            )
        );

        remove_session(&web_id);
        remove_session(&device_id);
    }

    /// A login hint appends itself to the authorize URL, encoded so it
    /// cannot reshape the query; an empty hint is no hint at all.
    #[test]
    fn the_authorize_url_carries_a_login_hint_encoded() {
        let state = "cafebabe1234cafebabe1234cafebabe12";
        let base = authorize_url(state, None);

        // A username crosses unchanged: alphanumerics and hyphens are
        // their own encoding.
        assert_eq!(
            authorize_url(state, Some("user-b")),
            format!("{base}&login=user-b")
        );

        // An empty hint is the same URL as no hint.
        assert_eq!(authorize_url(state, Some("")), base);

        // A value with characters a query carries only encoded cannot
        // add, cut or end a parameter of the URL.
        assert_eq!(
            authorize_url(state, Some("octo&cat=1#frag")),
            format!("{base}&login=octo%26cat%3D1%23frag"),
            "the hint travels as one encoded value"
        );

        // The hint leaves the state and every other parameter alone.
        let hinted = authorize_url(state, Some("user-b"));
        assert!(hinted.starts_with(&base), "{hinted}");
        assert!(hinted.ends_with("&login=user-b"), "{hinted}");
    }

    /// A terminal status written once cannot be overwritten by a later
    /// concurrent callback: `Success` stays `Success` even when an `Error`
    /// arrives afterwards. This is the PollRead concurrency guard.
    #[test]
    fn a_terminal_status_cannot_be_overwritten() {
        let (id, _state) = start_web_session();

        // Success is terminal: once it is written, a later Error from a
        // concurrent callback or a stale poll must not overwrite it.
        set_session_status(&id, OAuthStatus::Pending);
        assert!(
            matches!(read_for_poll(&id), Some(PollRead::Live { status, .. }) if *status == OAuthStatus::Pending)
        );

        // Write Success, then try to overwrite with Error.
        set_session_status(
            &id,
            OAuthStatus::Success(PlatformAccount {
                id: "test-lp10".to_string(),
                platform: "github".to_string(),
                login: "octocat".to_string(),
                display_name: None,
                avatar_url: None,
                profile_url: None,
                account_type: repoharbor_core::platform::account::AccountType::User,
                created_at: "2026-12-25 00:00:00".to_string(),
                updated_at: "2026-12-25 00:00:00".to_string(),
                last_verified_at: None,
                lists: vec![],
            }),
        );
        set_session_status(&id, OAuthStatus::Error("concurrent error".to_string()));

        match read_for_poll(&id) {
            Some(PollRead::Live { status, .. }) => {
                assert!(
                    matches!(*status, OAuthStatus::Success(_)),
                    "Success must survive a concurrent Error, got {status:?}"
                );
            }
            other => panic!("the session is still live: {other:?}"),
        }

        // Denied and Expired are terminal too.
        let (id2, _) = start_web_session();
        set_session_status(&id2, OAuthStatus::Denied);
        set_session_status(&id2, OAuthStatus::Error("late error".to_string()));
        match read_for_poll(&id2) {
            Some(PollRead::Live { status, .. }) => {
                assert!(
                    *status == OAuthStatus::Denied,
                    "Denied must survive a concurrent Error, got {status:?}"
                );
            }
            other => panic!("the session is still live: {other:?}"),
        }

        // Pending can always overwrite Pending (a keep-alive write).
        let (id3, _) = start_web_session();
        set_session_status(&id3, OAuthStatus::Pending);
        set_session_status(&id3, OAuthStatus::Pending);
        assert!(
            matches!(read_for_poll(&id3), Some(PollRead::Live { status, .. }) if *status == OAuthStatus::Pending),
            "Pending stays Pending"
        );

        remove_session(&id);
        remove_session(&id2);
        remove_session(&id3);
    }

    /// `parse_token_response` extracts the access token, the expiry, and the
    /// refresh token from a GitHub token exchange response. Fields the
    /// response omits — as classic OAuth apps omit `expires_in` and
    /// `refresh_token` — read as `None`.
    #[test]
    fn parse_token_response_extracts_all_optional_fields() {
        // A full response: access token, expiry, and refresh token.
        let doc = serde_json::json!({
            "access_token": "gho_full_token",
            "expires_in": 28800,
            "refresh_token": "ghr_refresh",
            "token_type": "bearer",
            "scope": "repo"
        });
        let parsed = parse_token_response(&doc).expect("a full response parses");
        assert_eq!(parsed.access_token, "gho_full_token");
        assert_eq!(parsed.expires_in, Some(28800));
        assert_eq!(parsed.refresh_token.as_deref(), Some("ghr_refresh"));

        // A classic OAuth app response: token only, no expiry, no refresh.
        let doc = serde_json::json!({
            "access_token": "ghp_classic_token",
            "token_type": "bearer",
            "scope": "repo"
        });
        let parsed = parse_token_response(&doc).expect("a classic response parses");
        assert_eq!(parsed.access_token, "ghp_classic_token");
        assert!(parsed.expires_in.is_none(), "classic tokens never expire");
        assert!(
            parsed.refresh_token.is_none(),
            "classic tokens carry no refresh token"
        );

        // No access token: the response is a refusal, not a token response.
        let doc = serde_json::json!({"error": "bad_verification_code"});
        assert!(parse_token_response(&doc).is_none());

        // An empty access token is the same as no token.
        let doc = serde_json::json!({"access_token": ""});
        assert!(parse_token_response(&doc).is_none());

        // An empty refresh token is treated as absent.
        let doc = serde_json::json!({"access_token": "gho_token", "refresh_token": ""});
        let parsed = parse_token_response(&doc).expect("a token without refresh parses");
        assert!(
            parsed.refresh_token.is_none(),
            "an empty refresh token is absent"
        );

        // Debug output never leaks the tokens.
        let doc = serde_json::json!({
            "access_token": "gho_secret",
            "refresh_token": "ghr_secret",
            "expires_in": 3600
        });
        let parsed = parse_token_response(&doc).unwrap();
        let debug = format!("{parsed:?}");
        assert!(
            !debug.contains("gho_secret"),
            "debug leaks access_token: {debug}"
        );
        assert!(
            !debug.contains("ghr_secret"),
            "debug leaks refresh_token: {debug}"
        );
        assert!(debug.contains("3600"), "debug shows expires_in: {debug}");
    }
}
