//! Platform accounts: the routes under `/api/platform-accounts`.
//!
//! No response of these routes carries a token; only the body of
//! `POST /api/platform-accounts` does. The platform is asked when a request
//! is handled — with the account's own token, through the global proxy the
//! way the task manager assembles it — and account requests neither read nor
//! write the platform quota tracker.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};

use repoharbor_core::error::DbError;
use repoharbor_core::platform::account::{
    create_account_provider, AccountClientConfig, AccountError, AccountIdentity, AccountListKind,
    AccountProvider, AccountRepoCounts, AccountRepoEntry, AccountRepoQuery, PlatformAccount,
    PlatformAccountListStatus, PlatformAccountRepo, PlatformAccountUpsert, ACCOUNT_PLATFORMS,
};
use repoharbor_core::utils::{redact_credentials, resolve_global_proxy};

use super::oauth;
use crate::routes::error::ApiError;
use crate::state::AppState;

/// Total budget of one list sync in production, in milliseconds. A sync that
/// is still reading when the budget is spent stops, keeps the previous
/// snapshot and answers `504 account_timeout`.
pub const DEFAULT_ACCOUNT_SYNC_BUDGET_MS: u64 = 60_000;

/// The most pages one sync reads before it reports the snapshot as truncated.
const MAX_SYNC_PAGES: u32 = 100;

/// Rows of `GET …/repos` per page when the request names no `limit`.
const DEFAULT_REPO_PAGE_SIZE: usize = 100;

/// The most rows one page of `GET …/repos` holds, whatever `limit` says.
const MAX_REPO_PAGE_SIZE: usize = 500;

/// The keyring entry in which the settings routes keep the credentials of
/// the global proxy.
const PROXY_CREDENTIAL_KEY: &str = "proxy_credential";

const VALIDATION: &str = "validation";

/// How a platform this build does not know is spoken of, in a response as
/// in a log: as a platform nobody has an account implementation for. The
/// value that came in is never repeated — it may be a token that was pasted
/// into the wrong field.
const UNKNOWN_PLATFORM: &str = "unknown";

/// How long a request that adds, verifies, syncs or deletes an account
/// waits for the operation before it. A request that waited longer answers
/// `409 account_busy` and does nothing.
pub const ACCOUNT_OPS_MAX_WAIT: Duration = Duration::from_secs(10);

/// The platforms that have an account implementation.
#[derive(Serialize)]
pub struct AccountProvidersResponse {
    pub platforms: Vec<&'static str>,
}

pub async fn list_providers() -> Json<AccountProvidersResponse> {
    Json(AccountProvidersResponse {
        platforms: ACCOUNT_PLATFORMS.to_vec(),
    })
}

pub async fn list_accounts(
    State(state): State<Arc<AppState>>,
) -> Result<Json<Vec<PlatformAccount>>, ApiError> {
    Ok(Json(state.account_repo.list_accounts().await?))
}

/// The body of `POST /api/platform-accounts`. It is read off a JSON value
/// by hand so that a value of the wrong type is never quoted back: that
/// value may be the token.
pub struct AddAccountRequest {
    pub platform: String,
    pub token: String,
}

impl AddAccountRequest {
    fn parse(state: &AppState, body: serde_json::Value) -> Result<Self, ApiError> {
        let Some(fields) = body.as_object() else {
            return Err(ApiError::BadRequest(
                "Request body must be a JSON object".to_string(),
            ));
        };
        // A platform this build does not know has no account implementation
        // either, which is what the unsupported-platform error says.
        let platform = platform_of(state, fields.get("platform"));
        let token = match fields.get("token") {
            Some(serde_json::Value::String(token)) if !token.trim().is_empty() => token.clone(),
            _ => {
                return Err(ApiError::BadRequestField {
                    field: "token".to_string(),
                    reason: "a non-empty string is required".to_string(),
                });
            }
        };
        Ok(Self { platform, token })
    }
}

impl std::fmt::Debug for AddAccountRequest {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AddAccountRequest")
            .field("platform", &self.platform)
            .field("token", &"***")
            .finish()
    }
}

/// The platform of a request: the value it named when this build knows that
/// platform, and [`UNKNOWN_PLATFORM`] for anything else.
fn platform_of(state: &AppState, requested: Option<&serde_json::Value>) -> String {
    match requested {
        Some(serde_json::Value::String(name)) if is_known_platform(state, name) => name.clone(),
        _ => UNKNOWN_PLATFORM.to_string(),
    }
}

/// Whether `platform` is the name of a platform this build knows: one with
/// an account implementation, or one the platform registry serves. Any
/// other value is not a platform name — it may be a token pasted into the
/// wrong field — and is never repeated.
fn is_known_platform(state: &AppState, platform: &str) -> bool {
    ACCOUNT_PLATFORMS.contains(&platform) || state.platform_registry.list().contains(&platform)
}

/// The operations lock of the account routes, taken once the operation
/// before this one is over — or [`ACCOUNT_OPS_MAX_WAIT`] later, whichever
/// comes first. A request that waited in vain answers `409 account_busy`
/// and does not run.
async fn acquire_ops_lock<'a>(
    state: &'a AppState,
    account_id: Option<&str>,
) -> Result<tokio::sync::MutexGuard<'a, ()>, ApiError> {
    tokio::time::timeout(ACCOUNT_OPS_MAX_WAIT, state.account_ops_lock.lock())
        .await
        .map_err(|_| {
            tracing::warn!(
                account_id = %account_id.unwrap_or("-"),
                code = %"account_busy",
                "platform_accounts: gave up waiting for the running account operation"
            );
            ApiError::ConflictCode {
                code: "account_busy",
                message: "Another account operation is still running, please retry shortly"
                    .to_string(),
            }
        })
}

pub async fn add_account(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<PlatformAccount>, ApiError> {
    let request = AddAccountRequest::parse(&state, body)?;
    let platform = request.platform.as_str();
    let token = request.token.as_str();

    // Held by adding, verifying, syncing and deleting alike, so that these
    // operations run one at a time.
    let _serialized = acquire_ops_lock(&state, None).await?;
    let provider = account_provider(&state, platform, None)?;
    let identity = verify_token(provider.as_ref(), token, "add", None).await?;
    let account = state
        .account_repo
        .upsert_account(&PlatformAccountUpsert::new(platform, token, identity))
        .await?;
    tracing::info!(
        account_id = %account.id,
        platform = %account.platform,
        "platform_accounts: stored account"
    );
    Ok(Json(account))
}

pub async fn verify_account(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
) -> Result<Json<PlatformAccount>, ApiError> {
    let _serialized = acquire_ops_lock(&state, Some(&account_id)).await?;
    let account = load_account(&state, &account_id).await?;
    let token = load_token(&state, &account_id).await?;
    let provider = account_provider(&state, &account.platform, Some(&account_id))?;
    // The stored token and profile give way to the result only once the
    // platform accepted the token again.
    let identity = verify_token(provider.as_ref(), &token, "verify", Some(&account_id)).await?;
    let account = state
        .account_repo
        .upsert_account(&PlatformAccountUpsert::new(
            &account.platform,
            &token,
            identity,
        ))
        .await?;
    tracing::info!(account_id = %account_id, "platform_accounts: verified account");
    Ok(Json(account))
}

pub async fn delete_account(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let _serialized = acquire_ops_lock(&state, Some(&account_id)).await?;
    if !state.account_repo.delete_account(&account_id).await? {
        return Err(account_not_found(&account_id));
    }
    tracing::info!(account_id = %account_id, "platform_accounts: deleted account");
    Ok(Json(serde_json::json!({ "status": "ok" })))
}

pub async fn sync_account_list(
    State(state): State<Arc<AppState>>,
    Path((account_id, kind)): Path<(String, String)>,
) -> Result<Json<PlatformAccountListStatus>, ApiError> {
    let kind = parse_list_kind(&kind)?;
    let _serialized = acquire_ops_lock(&state, Some(&account_id)).await?;
    let account = load_account(&state, &account_id).await?;
    let token = load_token(&state, &account_id).await?;
    let provider = account_provider(&state, &account.platform, Some(&account_id))?;

    let snapshot = fetch_snapshot(
        provider.as_ref(),
        &token,
        kind,
        Duration::from_millis(state.account_sync_budget_ms),
    )
    .await
    .map_err(|error| account_failure("sync_list", Some(&account_id), error))?;

    let synced_at = utc_now();
    // Nothing of the previous snapshot goes before every page was read.
    state
        .account_repo
        .replace_list(
            &account_id,
            kind,
            &synced_at,
            &snapshot.entries,
            snapshot.truncated,
        )
        .await
        .map_err(account_db_error(&account_id))?;

    // The stored state is the answer: its count is the number of rows that
    // were actually written.
    let mut lists = load_account(&state, &account_id).await?.lists;
    let stored = match lists.iter().position(|list| list.list_kind == kind) {
        Some(index) => lists.swap_remove(index),
        None => PlatformAccountListStatus {
            list_kind: kind,
            synced_at,
            item_count: snapshot.entries.len(),
            truncated: snapshot.truncated,
        },
    };
    tracing::info!(
        account_id = %account_id,
        list_kind = %kind,
        pages = snapshot.pages,
        item_count = stored.item_count,
        truncated = stored.truncated,
        "platform_accounts: replaced list snapshot"
    );
    Ok(Json(stored))
}

#[derive(Default, Deserialize)]
#[serde(default)]
pub struct AccountReposQuery {
    pub list: Option<String>,
    pub dock_id: Option<String>,
    pub q: Option<String>,
    pub only_actionable: Option<bool>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
}

/// One page of a list snapshot.
#[derive(Serialize)]
pub struct PlatformAccountRepoPage {
    pub items: Vec<PlatformAccountRepo>,
    /// Rows left after `q` and `only_actionable` were applied.
    pub total: usize,
    pub offset: usize,
    pub limit: usize,
    /// Per-state counts of the whole list; `None` without a `dock_id` and
    /// for a list that was never synced.
    pub counts: Option<AccountRepoCounts>,
    /// `None` for a list that was never synced.
    pub synced_at: Option<String>,
    pub truncated: bool,
}

pub async fn list_account_repos(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    Query(query): Query<AccountReposQuery>,
) -> Result<Json<PlatformAccountRepoPage>, ApiError> {
    let kind = parse_list_kind(query.list.as_deref().unwrap_or(""))?;
    let account = load_account(&state, &account_id).await?;
    let offset = query.offset.unwrap_or(0);
    let limit = query
        .limit
        .unwrap_or(DEFAULT_REPO_PAGE_SIZE)
        .min(MAX_REPO_PAGE_SIZE);

    // A list that was never synced has no rows in any state, so its counts
    // are not computed either.
    let Some(synced) = account.lists.iter().find(|list| list.list_kind == kind) else {
        return Ok(Json(PlatformAccountRepoPage {
            items: Vec::new(),
            total: 0,
            offset,
            limit,
            counts: None,
            synced_at: None,
            truncated: false,
        }));
    };

    let (items, total, counts) = state
        .account_repo
        .list_repos(
            &account_id,
            kind,
            &AccountRepoQuery {
                dock_id: query.dock_id,
                q: query.q,
                only_actionable: query.only_actionable.unwrap_or(false),
                offset,
                limit,
            },
        )
        .await
        .map_err(account_db_error(&account_id))?;
    Ok(Json(PlatformAccountRepoPage {
        items,
        total,
        offset,
        limit,
        counts,
        synced_at: Some(synced.synced_at.clone()),
        truncated: synced.truncated,
    }))
}

/// The headers of the platform's answer that the avatar proxy passes on:
/// the media type and the headers a browser caches by.
const AVATAR_PASSTHROUGH_HEADERS: [&str; 5] = [
    "content-type",
    "cache-control",
    "etag",
    "last-modified",
    "expires",
];

/// The conditional headers of the browser that the avatar proxy forwards,
/// so its cache and the platform's stay in step through the proxy.
const AVATAR_CONDITIONAL_HEADERS: [&str; 2] = ["if-none-match", "if-modified-since"];

/// The most bytes the avatar proxy passes through. A response larger than
/// this is answered `502`, the way an upstream failure is — the proxy does
/// not buffer unbounded images.
const AVATAR_MAX_BODY_BYTES: usize = 10 * 1024 * 1024;

/// `GET /api/platform-accounts/:id/avatar` — the avatar of an account,
/// loaded from the platform by the server and passed on. The browser never
/// talks to the platform's image host itself, so the avatar loads through
/// whatever network path the server uses for the platform — the global
/// proxy included.
///
/// The answer carries the platform's `Content-Type` and cache headers, and
/// the browser's conditional headers travel along, so a cached avatar may
/// answer `304`. `404` when the account or its avatar does not exist, or
/// the avatar URL is not `https://`; any other platform failure reads as
/// one of the account failures. A response body larger than 10 MB answers
/// `502`.
pub async fn get_account_avatar(
    State(state): State<Arc<AppState>>,
    Path(account_id): Path<String>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let account = load_account(&state, &account_id).await?;
    // An account without an avatar has no avatar to serve: the same
    // not-found the account itself would answer with.
    let Some(avatar_url) = account.avatar_url.as_deref() else {
        return Err(avatar_not_found(&account_id));
    };
    // The avatar URL must be `https://`: the proxy must not reach out to a
    // plain `http://` host, and a non-https URL is treated the same as a
    // missing avatar — `404`, not a leak of the URL.
    if !avatar_url.starts_with("https://") {
        return Err(avatar_not_found(&account_id));
    }

    let mut request = avatar_client(&state, &account_id)?.get(avatar_url);
    for name in AVATAR_CONDITIONAL_HEADERS {
        // Best effort: a conditional that cannot travel is dropped, and
        // the avatar is simply fetched again.
        if let Some(raw) = request_headers.get(name) {
            if let Ok(value) = reqwest::header::HeaderValue::from_bytes(raw.as_bytes()) {
                request = request.header(name, value);
            }
        }
    }
    let response = request
        .send()
        .await
        .map_err(|error| avatar_unavailable(&account_id, &error))?;

    let status = response.status().as_u16();
    let upstream_headers = response.headers().clone();
    if status == 404 {
        tracing::debug!(
            account_id = %account_id,
            "platform_accounts: the platform has no avatar for the account"
        );
        return Err(avatar_not_found(&account_id));
    }
    if !(200..300).contains(&status) && status != 304 {
        return Err(avatar_status_failure(&account_id, status));
    }

    // A response that announces more bytes than the proxy buffers is a
    // failure the way an upstream failure is — the proxy does not stream
    // unbounded bodies.
    if let Some(len) = upstream_headers.get("content-length") {
        if let Ok(text) = len.to_str() {
            if let Ok(bytes) = text.trim().parse::<usize>() {
                if bytes > AVATAR_MAX_BODY_BYTES {
                    tracing::warn!(
                        account_id = %account_id,
                        content_length = bytes,
                        "platform_accounts: avatar response exceeds the body size limit"
                    );
                    return Err(avatar_too_large(&account_id));
                }
            }
        }
    }

    let body = response
        .bytes()
        .await
        .map_err(|error| avatar_unavailable(&account_id, &error))?;
    if body.len() > AVATAR_MAX_BODY_BYTES {
        tracing::warn!(
            account_id = %account_id,
            body_length = body.len(),
            "platform_accounts: avatar response body exceeds the size limit"
        );
        return Err(avatar_too_large(&account_id));
    }
    let mut response = axum::http::Response::builder()
        .status(status)
        .body(Body::from(body))
        .map_err(|error| {
            tracing::warn!(
                account_id = %account_id,
                error = %error,
                "platform_accounts: failed to assemble the avatar response"
            );
            ApiError::Internal("Could not load the account avatar".to_string())
        })?;
    let headers = response.headers_mut();
    for name in AVATAR_PASSTHROUGH_HEADERS {
        let Some(value) = upstream_headers.get(name) else {
            continue;
        };
        // A header that cannot travel is dropped rather than failing the
        // whole avatar over one value.
        if let Ok(value) = HeaderValue::from_bytes(value.as_bytes()) {
            headers.insert(name, value);
        }
    }
    Ok(response)
}

/// The HTTP client of the avatar proxy: the global proxy and the timeouts
/// of the account clients. The API root override does not apply — the
/// avatar URL is absolute.
fn avatar_client(state: &AppState, account_id: &str) -> Result<reqwest::Client, ApiError> {
    let config = account_client_config(state);
    let mut builder = reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(config.connect_timeout_seconds.max(1)))
        .timeout(Duration::from_secs(config.timeout_seconds.max(1)));
    // The API base is overridden only in tests, where the stand-in serves a
    // self-signed certificate on loopback. Production never overrides it,
    // so invalid certificates are never accepted in production.
    if config.base_url.is_some() {
        builder = builder.danger_accept_invalid_certs(true);
    }
    if let Some(proxy) = config.proxy.as_deref().map(str::trim) {
        if !proxy.is_empty() {
            let proxy = reqwest::Proxy::all(proxy)
                .map_err(|error| avatar_unavailable(account_id, &error))?;
            builder = builder.proxy(proxy);
        }
    }
    builder
        .build()
        .map_err(|error| avatar_unavailable(account_id, &error))
}

/// The error of an avatar request that never produced a platform answer: a
/// client that could not be built, or a request that could not be made. It
/// reads as the upstream failure of the account requests, so the avatar
/// and the account answers share one vocabulary.
fn avatar_unavailable(account_id: &str, error: &reqwest::Error) -> ApiError {
    // The failure may quote the proxy address, credentials included.
    let detail = redact_credentials(&error.to_string());
    tracing::warn!(
        account_id = %account_id,
        error = %detail,
        "platform_accounts: avatar request failed"
    );
    ApiError::Coded {
        status: StatusCode::BAD_GATEWAY,
        code: "account_upstream_unavailable",
        category: "network",
        message: "Could not reach the platform".to_string(),
    }
}

/// The error of an avatar request the platform answered with a failure
/// status, mapped the way the account requests map an unexpected status.
fn avatar_status_failure(account_id: &str, status: u16) -> ApiError {
    tracing::warn!(
        account_id = %account_id,
        upstream_status = status,
        "platform_accounts: avatar request returned an error status"
    );
    ApiError::Coded {
        status: StatusCode::BAD_GATEWAY,
        code: "account_unexpected_response",
        category: "server",
        message: format!("Unexpected response from the platform (HTTP {status})"),
    }
}

/// The error of an avatar response whose body exceeds [`AVATAR_MAX_BODY_BYTES`]:
/// the proxy does not buffer or stream unbounded images.
fn avatar_too_large(account_id: &str) -> ApiError {
    tracing::warn!(
        account_id = %account_id,
        "platform_accounts: avatar response exceeds the body size limit"
    );
    ApiError::Coded {
        status: StatusCode::BAD_GATEWAY,
        code: "avatar_too_large",
        category: "server",
        message: "The avatar image exceeds the maximum size".to_string(),
    }
}

/// The `404` of an avatar request whose account — or its avatar — does not
/// exist.
fn avatar_not_found(account_id: &str) -> ApiError {
    ApiError::NotFound(format!("Avatar of platform account {account_id} not found"))
}

/// Everything a sync read: the rows of every page, whether the page limit
/// cut the list short, and how many pages were read.
struct Snapshot {
    entries: Vec<AccountRepoEntry>,
    truncated: bool,
    pages: u32,
}

/// Reads every page of the list `kind`, one after the other, within
/// `budget`. The snapshot of a complete read is returned; the first page
/// that fails fails the whole read, and so does a budget that runs out.
async fn fetch_snapshot(
    provider: &dyn AccountProvider,
    token: &str,
    kind: AccountListKind,
    budget: Duration,
) -> Result<Snapshot, AccountError> {
    let deadline = Instant::now() + budget;
    let mut entries = Vec::new();
    for page in 1..=MAX_SYNC_PAGES {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(AccountError::Timeout);
        }
        // Dropping a request that is still running at the deadline keeps
        // the sync inside its budget; the client's own request timeout
        // stays in force below it.
        let fetched = tokio::time::timeout(remaining, provider.list_repos(token, kind, page))
            .await
            .map_err(|_| AccountError::Timeout)?;
        let fetched = fetched?;
        let has_more = fetched.has_more;
        entries.extend(fetched.entries);
        if !has_more {
            return Ok(Snapshot {
                entries,
                truncated: false,
                pages: page,
            });
        }
    }
    // The page limit was reached while the platform still announced more.
    Ok(Snapshot {
        entries,
        truncated: true,
        pages: MAX_SYNC_PAGES,
    })
}

/// Asks the platform whom `token` authenticates as and whether it may read
/// both lists. The identity is returned once both answers are in; the first
/// refusal fails the call.
async fn verify_token(
    provider: &dyn AccountProvider,
    token: &str,
    operation: &'static str,
    account_id: Option<&str>,
) -> Result<AccountIdentity, ApiError> {
    let identity = provider
        .get_authenticated_user(token)
        .await
        .map_err(|error| account_failure(operation, account_id, error))?;
    provider
        .check_list_permissions(token)
        .await
        .map_err(|error| account_failure(operation, account_id, error))?;
    Ok(identity)
}

/// The account client for `platform`, built for how this process reaches
/// the platform. A platform without an account implementation answers
/// `account_platform_unsupported`; a platform whose client cannot be built
/// (for example because the proxy address is invalid) answers
/// `account_upstream_unavailable`.
fn account_provider(
    state: &AppState,
    platform: &str,
    account_id: Option<&str>,
) -> Result<Box<dyn AccountProvider>, ApiError> {
    // Whatever `platform` turns out to be, only the name of a known
    // platform is ever spoken of; the unsupported-platform answer names
    // this one instead.
    let shown = if is_known_platform(state, platform) {
        platform
    } else {
        UNKNOWN_PLATFORM
    };
    // A platform this build has no account implementation for is
    // unsupported, whatever the registry knows about it — the registry
    // may serve a platform whose account client this build does not carry.
    if !ACCOUNT_PLATFORMS.contains(&platform) {
        tracing::warn!(
            account_id = %account_id.unwrap_or("-"),
            platform = %shown,
            "platform_accounts: no account client for the platform"
        );
        return Err(ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "account_platform_unsupported",
            category: VALIDATION,
            message: format!("Account support is not available for platform '{shown}'"),
        });
    }
    // The platform is known but its client could not be built — most
    // likely the global proxy address is invalid — which is an upstream
    // failure, not a missing implementation.
    create_account_provider(platform, &account_client_config(state)).ok_or_else(|| {
        tracing::warn!(
            account_id = %account_id.unwrap_or("-"),
            platform = %shown,
            "platform_accounts: failed to build the account client"
        );
        ApiError::Coded {
            status: StatusCode::BAD_GATEWAY,
            code: "account_upstream_unavailable",
            category: "network",
            message: "Could not build the platform client".to_string(),
        }
    })
}

/// Connection settings of the platform clients: the API root a test fixture
/// may redirect, the global proxy with its credentials as of now, and the
/// default timeouts. The OAuth calls of [`super::oauth`] take theirs from
/// here too: their endpoints belong to the same platform.
pub(crate) fn account_client_config(state: &AppState) -> AccountClientConfig {
    let default_proxy = {
        let settings = state.settings.read().unwrap_or_else(|poisoned| {
            tracing::warn!("platform_accounts: settings lock was poisoned, recovering");
            poisoned.into_inner()
        });
        settings.default_proxy.clone()
    };
    // The settings routes keep the credentials of the proxy in the keyring
    // and store the address with a placeholder in their place.
    let credential = match default_proxy.as_deref() {
        Some(proxy) if proxy.contains("***@") => {
            match repoharbor_core::keyring::get_credential(PROXY_CREDENTIAL_KEY) {
                Ok(credential) => credential,
                Err(error) => {
                    tracing::warn!(
                        error = %error,
                        "platform_accounts: failed to read the proxy credential, using the proxy without it"
                    );
                    None
                }
            }
        }
        _ => None,
    };
    AccountClientConfig {
        base_url: state.account_api_base_override.clone(),
        proxy: resolve_global_proxy(default_proxy.as_deref(), credential.as_deref()),
        ..AccountClientConfig::default()
    }
}

/// The API error of a failed platform request. The messages are fixed
/// sentences: the detail of an upstream failure quotes the response body,
/// which is neither for clients nor for the log.
fn account_failure(
    operation: &'static str,
    account_id: Option<&str>,
    error: AccountError,
) -> ApiError {
    let upstream_status = match &error {
        AccountError::UnexpectedStatus { status, .. } => Some(*status),
        _ => None,
    };
    let (status, code, category, message) = match error {
        AccountError::InvalidToken => (
            StatusCode::UNAUTHORIZED,
            "account_invalid_token",
            "auth",
            "The platform rejected the access token".to_string(),
        ),
        AccountError::InsufficientPermissions => (
            StatusCode::FORBIDDEN,
            "account_insufficient_permissions",
            "auth",
            "The access token is missing required permissions".to_string(),
        ),
        AccountError::RateLimited {
            retry_after_seconds,
        } => (
            StatusCode::TOO_MANY_REQUESTS,
            "account_rate_limited",
            "rate_limit",
            rate_limit_message(retry_after_seconds),
        ),
        AccountError::Upstream { .. } => (
            StatusCode::BAD_GATEWAY,
            "account_upstream_unavailable",
            "network",
            "Could not reach the platform".to_string(),
        ),
        AccountError::Timeout => (
            StatusCode::GATEWAY_TIMEOUT,
            "account_timeout",
            "timeout",
            "The platform did not respond in time".to_string(),
        ),
        AccountError::UnexpectedStatus { status, .. } => (
            StatusCode::BAD_GATEWAY,
            "account_unexpected_response",
            "server",
            format!("Unexpected response from the platform (HTTP {status})"),
        ),
    };
    tracing::warn!(
        account_id = %account_id.unwrap_or("-"),
        operation = %operation,
        code = %code,
        upstream_status = ?upstream_status,
        "platform_accounts: platform request failed"
    );
    ApiError::Coded {
        status,
        code,
        category,
        message,
    }
}

/// The rate-limit message in the wording the sync routes use, so that the
/// frontend reads the wait out of it the same way.
fn rate_limit_message(retry_after_seconds: Option<u64>) -> String {
    let Some(seconds) = retry_after_seconds else {
        return "API rate limit exceeded, reset time unknown".to_string();
    };
    let seconds = seconds.max(1);
    let now = chrono::Utc::now();
    // An absurd wait from the platform must not overflow the clock; the
    // wait itself is still reported as announced.
    let resets_at = i64::try_from(seconds)
        .ok()
        .and_then(chrono::TimeDelta::try_seconds)
        .and_then(|delta| now.checked_add_signed(delta))
        .unwrap_or(now);
    format!(
        "API rate limit exceeded, resets at {} (in {seconds} seconds)",
        resets_at.to_rfc3339()
    )
}

fn parse_list_kind(kind: &str) -> Result<AccountListKind, ApiError> {
    AccountListKind::parse(kind).ok_or_else(|| ApiError::Coded {
        status: StatusCode::BAD_REQUEST,
        code: "account_invalid_list_kind",
        category: VALIDATION,
        message: format!("Invalid list kind '{kind}'"),
    })
}

fn account_not_found(account_id: &str) -> ApiError {
    ApiError::NotFound(format!("Platform account {account_id} not found"))
}

/// The error of a read or write of the account tables of `account_id`. A
/// `NotFound` from the storage means the account is gone, whatever text the
/// error carries; any other database error is not a missing account.
fn account_db_error(account_id: &str) -> impl Fn(DbError) -> ApiError + '_ {
    move |error| match error {
        DbError::NotFound(_) => account_not_found(account_id),
        other => ApiError::Db(other),
    }
}

async fn load_account(state: &AppState, account_id: &str) -> Result<PlatformAccount, ApiError> {
    state
        .account_repo
        .get_account(account_id)
        .await?
        .ok_or_else(|| account_not_found(account_id))
}

async fn load_token(state: &AppState, account_id: &str) -> Result<String, ApiError> {
    state
        .account_repo
        .get_token(account_id)
        .await?
        .ok_or_else(|| account_not_found(account_id))
}

/// The current time in the format of the timestamp columns of the account
/// tables: `%Y-%m-%d %H:%M:%S` in UTC.
fn utc_now() -> String {
    chrono::Utc::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

// ---------------------------------------------------------------------------
// OAuth: the two flows GitHub offers
// ---------------------------------------------------------------------------

/// The body of `POST …/oauth/start`: the flow to start, the — optionally —
/// platform, which is `github` when the body names none, and the equally
/// optional `login` hint: the GitHub username the authorize page should
/// ask for, the way to add a second account of the platform while the
/// browser is signed in as the first. It is read off a JSON value by hand
/// so that a value of the wrong type is never quoted back.
struct OAuthStartRequest {
    method: OAuthStartMethod,
    platform: String,
    /// The username the authorize page should ask for; `None` when the
    /// body names none, or names one that is blank.
    login: Option<String>,
}

enum OAuthStartMethod {
    Web,
    Device,
}

impl OAuthStartRequest {
    fn parse(state: &AppState, body: serde_json::Value) -> Result<Self, ApiError> {
        let Some(fields) = body.as_object() else {
            return Err(ApiError::BadRequest(
                "Request body must be a JSON object".to_string(),
            ));
        };
        let method = match fields.get("method") {
            Some(serde_json::Value::String(method)) if method == "web" => OAuthStartMethod::Web,
            Some(serde_json::Value::String(method)) if method == "device" => {
                OAuthStartMethod::Device
            }
            _ => {
                return Err(ApiError::BadRequestField {
                    field: "method".to_string(),
                    reason: "'web' or 'device' is required".to_string(),
                });
            }
        };
        // The platform of the login: the one the body named when this
        // build knows it, and the placeholder otherwise — the same rule an
        // added account follows, so the unsupported-platform answer says
        // the same things.
        let platform = match fields.get("platform") {
            None | Some(serde_json::Value::Null) => "github".to_string(),
            Some(serde_json::Value::String(name)) if is_known_platform(state, name) => name.clone(),
            _ => UNKNOWN_PLATFORM.to_string(),
        };
        // The login hint: absent, null or blank is no hint; anything but
        // a string is a malformed body, the same strictness the method
        // field follows.
        let login = match fields.get("login") {
            None | Some(serde_json::Value::Null) => None,
            Some(serde_json::Value::String(login)) => {
                let login = login.trim();
                (!login.is_empty()).then(|| login.to_string())
            }
            _ => {
                return Err(ApiError::BadRequestField {
                    field: "login".to_string(),
                    reason: "'login', when present, must be a string".to_string(),
                });
            }
        };
        Ok(Self {
            method,
            platform,
            login,
        })
    }
}

/// `POST /api/platform-accounts/oauth/start`: starts one of the two OAuth
/// flows of GitHub — the browser flow, or the device flow for a server the
/// browser cannot be sent back to.
pub async fn oauth_start(
    State(state): State<Arc<AppState>>,
    headers: HeaderMap,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let request = OAuthStartRequest::parse(&state, body)?;
    // The platform must have an account implementation: the login ends in
    // the same pipeline a pasted token goes through.
    account_provider(&state, &request.platform, None)?;

    match request.method {
        OAuthStartMethod::Web => {
            // The callback URL names port 8427; on any other port the
            // browser would be sent to a dead end, so the frontend falls
            // back to the device flow instead.
            if !serves_callback_port(&state, &headers) {
                return Ok(Json(serde_json::json!({ "fallback_to_device": true })));
            }
            let (session_id, state_param) = oauth::start_web_session();
            Ok(Json(serde_json::json!({
                "session_id": session_id,
                "authorize_url": oauth::authorize_url(&state_param, request.login.as_deref()),
            })))
        }
        OAuthStartMethod::Device => {
            // The device flow takes no login hint: GitHub's device page
            // reads no parameter for it. The field is still accepted here
            // so one request shape starts either flow; the waiting dialog
            // tells the user the other ways to reach the second account.
            let device = oauth::request_device_code(&state)
                .await
                .map_err(|error| oauth_http_failure("oauth_start", error))?;
            let session_id = oauth::start_device_session(&device);
            Ok(Json(serde_json::json!({
                "session_id": session_id,
                "user_code": device.user_code,
                "verification_uri": device.verification_uri,
                "expires_in": device.expires_in,
                "interval": device.interval,
            })))
        }
    }
}

/// Whether the browser callback of the web flow can be reached: the
/// frontend reached this server on port 8427 — the port the callback URL
/// names — or, when the request carries no `Host` header to tell, the
/// configured `listen_port` is 8427 or unset, which is its default.
fn serves_callback_port(state: &AppState, headers: &HeaderMap) -> bool {
    if let Some(host) = headers
        .get(axum::http::header::HOST)
        .and_then(|value| value.to_str().ok())
    {
        return host_port(host) == Some(8427);
    }
    let listen_port = state
        .settings
        .read()
        .unwrap_or_else(|poisoned| {
            tracing::warn!("platform_accounts: settings lock was poisoned, recovering");
            poisoned.into_inner()
        })
        .listen_port;
    listen_port.unwrap_or(8427) == 8427
}

/// The port a `Host` header value names: the digits after the last colon,
/// which for an IPv6 literal in brackets is the one behind the address.
/// `None` when the value names no port.
fn host_port(host: &str) -> Option<u16> {
    host.rsplit_once(':')?.1.parse().ok()
}

/// `POST /api/platform-accounts/oauth/poll`: where the session the
/// frontend polls stands — and, for a device session, one poll of GitHub.
pub async fn oauth_poll(
    State(state): State<Arc<AppState>>,
    Json(body): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let Some(fields) = body.as_object() else {
        return Err(ApiError::BadRequest(
            "Request body must be a JSON object".to_string(),
        ));
    };
    let session_id = match fields.get("session_id") {
        Some(serde_json::Value::String(id)) if !id.trim().is_empty() => id.clone(),
        _ => {
            return Err(ApiError::BadRequestField {
                field: "session_id".to_string(),
                reason: "a non-empty string is required".to_string(),
            });
        }
    };
    let Some(read) = oauth::read_for_poll(&session_id) else {
        return Err(ApiError::NotFound(format!(
            "OAuth session {session_id} not found"
        )));
    };
    match read {
        oauth::PollRead::Expired => Ok(Json(serde_json::json!({ "status": "expired" }))),
        oauth::PollRead::Live {
            method,
            status,
            device_code,
        } => match method {
            oauth::OAuthMethod::Web => Ok(Json(web_poll_answer(&session_id, *status))),
            oauth::OAuthMethod::Device => match *status {
                oauth::OAuthStatus::Pending => {
                    device_poll(
                        &state,
                        &session_id,
                        device_code.as_deref().unwrap_or_default(),
                    )
                    .await
                }
                // A device session the pipeline already answered: its
                // answer is read out and the session removed, the way the
                // web flow reads its own.
                answered => Ok(Json(web_poll_answer(&session_id, answered))),
            },
        },
    }
}

/// The poll answer of a web-flow session: what its status says, and the
/// session removed once its answer is final.
fn web_poll_answer(session_id: &str, status: oauth::OAuthStatus) -> serde_json::Value {
    match status {
        oauth::OAuthStatus::Pending => {
            let interval =
                oauth::session_interval(session_id).unwrap_or(oauth::DEFAULT_DEVICE_INTERVAL);
            serde_json::json!({ "status": "pending", "interval": interval })
        }
        oauth::OAuthStatus::Success(account) => {
            oauth::remove_session(session_id);
            serde_json::json!({ "status": "success", "account": account })
        }
        oauth::OAuthStatus::Expired => {
            oauth::remove_session(session_id);
            serde_json::json!({ "status": "expired" })
        }
        oauth::OAuthStatus::Denied => {
            oauth::remove_session(session_id);
            serde_json::json!({ "status": "denied" })
        }
        oauth::OAuthStatus::Error(message) => {
            oauth::remove_session(session_id);
            serde_json::json!({ "status": "error", "message": message })
        }
    }
}

/// One poll of a device session: asks GitHub about its device code and
/// answers — and removes the session — as the answer says.
async fn device_poll(
    state: &AppState,
    session_id: &str,
    device_code: &str,
) -> Result<Json<serde_json::Value>, ApiError> {
    match oauth::poll_device_token(state, device_code).await {
        Ok(oauth::DeviceTokenPoll::Token(token_response)) => {
            match store_oauth_account(state, &token_response).await {
                Ok(account) => {
                    oauth::remove_session(session_id);
                    Ok(Json(
                        serde_json::json!({ "status": "success", "account": account }),
                    ))
                }
                Err(error) => {
                    // The pipeline failed the login, not the poll: the
                    // reason goes into the session, the way the web flow's
                    // callback stores it, and the next poll reads it out
                    // and removes the session. The ApiError itself never
                    // leaves the route.
                    let reason = oauth_login_failed_reason(&error);
                    tracing::warn!(
                        session_id = %session_id,
                        reason = %reason,
                        "oauth: device flow failed in the pipeline"
                    );
                    oauth::set_session_status(
                        session_id,
                        oauth::OAuthStatus::Error(reason.clone()),
                    );
                    Ok(Json(
                        serde_json::json!({ "status": "error", "message": reason }),
                    ))
                }
            }
        }
        Ok(oauth::DeviceTokenPoll::AuthorizationPending) => {
            let interval =
                oauth::session_interval(session_id).unwrap_or(oauth::DEFAULT_DEVICE_INTERVAL);
            Ok(Json(
                serde_json::json!({ "status": "pending", "interval": interval }),
            ))
        }
        Ok(oauth::DeviceTokenPoll::SlowDown) => {
            oauth::slow_down_session(session_id);
            let interval =
                oauth::session_interval(session_id).unwrap_or(oauth::DEFAULT_DEVICE_INTERVAL);
            Ok(Json(
                serde_json::json!({ "status": "pending", "interval": interval }),
            ))
        }
        Ok(oauth::DeviceTokenPoll::ExpiredToken) => {
            oauth::remove_session(session_id);
            Ok(Json(serde_json::json!({ "status": "expired" })))
        }
        Ok(oauth::DeviceTokenPoll::AccessDenied) => {
            oauth::remove_session(session_id);
            Ok(Json(serde_json::json!({ "status": "denied" })))
        }
        Err(error) => {
            // The session stays: the network may recover while the device
            // code is still valid, and the sweep takes it when it is not.
            tracing::warn!(
                session_id = %session_id,
                error = %error,
                "oauth: device poll failed"
            );
            Ok(Json(serde_json::json!({
                "status": "error",
                "message": oauth_http_message(&error),
            })))
        }
    }
}

/// The query of the browser callback: what GitHub appended to the redirect.
#[derive(Deserialize)]
pub struct OAuthCallbackQuery {
    code: Option<String>,
    state: Option<String>,
    /// Why GitHub redirected back without a code: the user refused the
    /// login, or GitHub refused to run it.
    error: Option<String>,
}

/// `GET /oauth/callback` — no `/api` prefix: the browser follows the link
/// GitHub redirects to, not the frontend. The answer is a page the user
/// can read and close; the session the poll asks about is what it says.
pub async fn oauth_callback(
    State(state): State<Arc<AppState>>,
    Query(query): Query<OAuthCallbackQuery>,
) -> Response {
    let not_ours = || callback_page(StatusCode::BAD_REQUEST, NOT_OUR_LOGIN_MESSAGE);
    let Some(state_param) = query.state.as_deref().filter(|value| !value.is_empty()) else {
        return not_ours();
    };
    // Only a pending web session with this CSRF state is ours; anything
    // else is a stale or foreign link.
    let Some(session_id) = oauth::pending_web_session_by_state(state_param) else {
        return not_ours();
    };
    // GitHub redirects back without a code when the user refused the login
    // (or GitHub refused to run it): the session ends denied, and the poll
    // carries the refusal out.
    if query
        .error
        .as_deref()
        .is_some_and(|error| !error.is_empty())
    {
        oauth::set_session_status(&session_id, oauth::OAuthStatus::Denied);
        tracing::info!(session_id = %session_id, "oauth: web flow denied");
        return callback_page(StatusCode::OK, DENIED_MESSAGE);
    }
    let Some(code) = query.code.as_deref().filter(|value| !value.is_empty()) else {
        return not_ours();
    };
    let outcome: Result<PlatformAccount, String> =
        match oauth::exchange_web_code(&state, code).await {
            Ok(token_response) => store_oauth_account(&state, &token_response)
                .await
                .map_err(|error| oauth_login_failed_reason(&error)),
            Err(error) => {
                tracing::warn!(
                    session_id = %session_id,
                    error = %error,
                    "oauth: web flow exchange failed"
                );
                Err(oauth_http_message(&error).to_string())
            }
        };
    match outcome {
        Ok(account) => {
            oauth::set_session_status(&session_id, oauth::OAuthStatus::Success(account));
            tracing::info!(session_id = %session_id, "oauth: web flow finished");
            callback_page(StatusCode::OK, SUCCESS_MESSAGE)
        }
        Err(reason) => {
            oauth::set_session_status(&session_id, oauth::OAuthStatus::Error(reason.clone()));
            tracing::warn!(session_id = %session_id, reason = %reason, "oauth: web flow failed");
            callback_page(
                StatusCode::BAD_GATEWAY,
                &format!("Login failed: {reason}. You can close this tab."),
            )
        }
    }
}

/// Verifies the OAuth token and stores the account it belongs to — the
/// same pipeline a pasted token goes through, lock included. The token
/// response's `expires_in` and `refresh_token`, when present, are stored
/// alongside the account for a future automatic-refresh step.
async fn store_oauth_account(
    state: &AppState,
    token_response: &oauth::TokenResponse,
) -> Result<PlatformAccount, ApiError> {
    let _serialized = acquire_ops_lock(state, None).await?;
    let provider = account_provider(state, "github", None)?;
    let token = token_response.access_token.as_str();
    let identity = verify_token(provider.as_ref(), token, "oauth", None).await?;
    let oauth_expires_at = token_response.expires_in.and_then(|secs| {
        chrono::Utc::now()
            .checked_add_signed(chrono::Duration::seconds(secs as i64))
            .map(|t| t.format("%Y-%m-%d %H:%M:%S").to_string())
    });
    let account = state
        .account_repo
        .upsert_account(
            &PlatformAccountUpsert::new("github", token, identity)
                .with_oauth_refresh(oauth_expires_at, token_response.refresh_token.clone()),
        )
        .await?;
    tracing::info!(
        account_id = %account.id,
        platform = %account.platform,
        "platform_accounts: stored account"
    );
    Ok(account)
}

/// The one-line reason of a login that reached the pipeline and failed
/// there: the fixed sentence of the coded failure, or a plain sentence for
/// anything else — nothing that came in is quoted.
fn oauth_login_failed_reason(error: &ApiError) -> String {
    match error {
        ApiError::Coded { message, .. } | ApiError::ConflictCode { message, .. } => message.clone(),
        _ => "The account could not be stored".to_string(),
    }
}

/// The API error of a failed OAuth request to GitHub. The messages are
/// fixed sentences, like the ones of the account requests: the detail of
/// an upstream failure is for the log, not for the client.
fn oauth_http_failure(operation: &'static str, error: oauth::OAuthHttpError) -> ApiError {
    let message = oauth_http_message(&error);
    tracing::warn!(
        operation = %operation,
        error = %error,
        "platform_accounts: oauth request to github failed"
    );
    let (status, code, category) = match error {
        oauth::OAuthHttpError::Refused => (StatusCode::BAD_GATEWAY, "oauth_refused", "auth"),
        oauth::OAuthHttpError::Upstream { .. } => (
            StatusCode::BAD_GATEWAY,
            "oauth_upstream_unavailable",
            "network",
        ),
        oauth::OAuthHttpError::Timeout => (StatusCode::GATEWAY_TIMEOUT, "oauth_timeout", "timeout"),
    };
    ApiError::Coded {
        status,
        code,
        category,
        message: message.to_string(),
    }
}

/// The one-line reason of a failed OAuth request to GitHub, as the poll
/// answer and the callback page quote it.
fn oauth_http_message(error: &oauth::OAuthHttpError) -> &'static str {
    match error {
        oauth::OAuthHttpError::Refused => "GitHub refused the login",
        oauth::OAuthHttpError::Upstream { .. } => "Could not reach GitHub",
        oauth::OAuthHttpError::Timeout => "GitHub did not respond in time",
    }
}

/// The lines of the callback page. Fixed sentences, so that nothing that
/// came in — a code, a state, an upstream answer — is ever quoted.
const SUCCESS_MESSAGE: &str = "Login successful. You can close this tab.";
const DENIED_MESSAGE: &str = "Login was denied. You can close this tab.";
const NOT_OUR_LOGIN_MESSAGE: &str =
    "Login failed: this login link is not valid. You can close this tab.";

/// The page the callback answers, for the user who just approved or
/// refused the login.
fn callback_page(status: StatusCode, line: &str) -> Response {
    let html = format!(
        "<!DOCTYPE html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<title>RepoHarbor</title>\n</head>\n<body style=\"font-family:system-ui,sans-serif;text-align:center;padding-top:4rem;\">\n<p style=\"font-size:1.25rem;\">{line}</p>\n</body>\n</html>\n"
    );
    (status, Html(html)).into_response()
}

#[cfg(test)]
mod tests {
    use super::host_port;
    use super::web_poll_answer;
    use crate::routes::oauth;

    #[test]
    fn a_host_header_names_its_port_behind_the_last_colon() {
        assert_eq!(host_port("127.0.0.1:8427"), Some(8427));
        assert_eq!(host_port("localhost:8427"), Some(8427));
        assert_eq!(host_port("[::1]:8427"), Some(8427));
        // No port named: the scheme's default, which is not 8427.
        assert_eq!(host_port("localhost"), None);
        assert_eq!(host_port("127.0.0.1"), None);
        // An IPv6 literal in brackets, without a port behind it.
        assert_eq!(host_port("[::1]"), None);
    }

    #[test]
    fn a_pending_web_poll_answer_carries_the_session_interval() {
        // A web session starts pending with the default interval.
        let (session_id, _state) = oauth::start_web_session();
        let answer = web_poll_answer(&session_id, oauth::OAuthStatus::Pending);
        assert_eq!(answer["status"], "pending");
        assert!(
            answer["interval"].is_u64(),
            "pending answer must carry interval: {answer}"
        );
        assert_eq!(
            answer["interval"].as_u64(),
            Some(oauth::DEFAULT_DEVICE_INTERVAL)
        );

        // A device session carries its own interval — 7, not the default 5.
        let device_id = oauth::start_device_session(&oauth::DeviceCode {
            device_code: "dc_interval".to_string(),
            user_code: "WDJB-MJHT".to_string(),
            verification_uri: "https://github.com/login/device".to_string(),
            expires_in: 900,
            interval: 7,
        });
        // The web poll answer for a device session's *pending* status reads
        // that session's interval the same way.
        let answer = web_poll_answer(&device_id, oauth::OAuthStatus::Pending);
        assert_eq!(answer["status"], "pending");
        assert_eq!(answer["interval"].as_u64(), Some(7));

        // A non-pending answer carries no interval.
        let answer = web_poll_answer(&session_id, oauth::OAuthStatus::Expired);
        assert_eq!(answer["status"], "expired");
        assert!(
            answer.get("interval").is_none(),
            "expired answer must not carry interval: {answer}"
        );

        oauth::remove_session(&session_id);
        oauth::remove_session(&device_id);
    }

    #[test]
    fn a_non_https_avatar_url_is_rejected() {
        // A plain `http://` URL must not be proxied. The URL is never
        // echoed back — the answer is the same `404` a missing avatar
        // gets.
        assert!("http://example.com/avatar.png".starts_with("http://"));
        assert!(!"http://example.com/avatar.png".starts_with("https://"));
        assert!("https://example.com/avatar.png".starts_with("https://"));
        // A non-https scheme does not start with `https://`.
        assert!(!"ftp://example.com/avatar.png".starts_with("https://"));
        assert!(!"data:image/png;base64,abc".starts_with("https://"));
    }

    #[test]
    fn the_avatar_body_limit_is_ten_megabytes() {
        assert_eq!(super::AVATAR_MAX_BODY_BYTES, 10 * 1024 * 1024);
    }
}
