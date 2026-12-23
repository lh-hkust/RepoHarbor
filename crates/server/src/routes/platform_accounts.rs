//! Platform accounts: the routes under `/api/platform-accounts`.
//!
//! No response of these routes carries a token; only the body of
//! `POST /api/platform-accounts` does. The platform is asked when a request
//! is handled — with the account's own token, through the global proxy the
//! way the task manager assembles it — and account requests neither read nor
//! write the platform quota tracker.

use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::Json;
use serde::{Deserialize, Serialize};

use repoharbor_core::error::DbError;
use repoharbor_core::platform::account::{
    create_account_provider, AccountClientConfig, AccountError, AccountIdentity, AccountListKind,
    AccountProvider, AccountRepoCounts, AccountRepoEntry, AccountRepoQuery, PlatformAccount,
    PlatformAccountListStatus, PlatformAccountRepo, PlatformAccountUpsert, ACCOUNT_PLATFORMS,
};
use repoharbor_core::utils::resolve_global_proxy;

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
/// the platform. The request fails with the unsupported-platform error when
/// the platform has no account implementation or its client cannot be built.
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
    create_account_provider(platform, &account_client_config(state)).ok_or_else(|| {
        tracing::warn!(
            account_id = %account_id.unwrap_or("-"),
            platform = %shown,
            "platform_accounts: no account client for the platform"
        );
        ApiError::Coded {
            status: StatusCode::BAD_REQUEST,
            code: "account_platform_unsupported",
            category: VALIDATION,
            message: format!("Account support is not available for platform '{shown}'"),
        }
    })
}

/// Connection settings of the platform clients: the API root a test fixture
/// may redirect, the global proxy with its credentials as of now, and the
/// default timeouts.
fn account_client_config(state: &AppState) -> AccountClientConfig {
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
