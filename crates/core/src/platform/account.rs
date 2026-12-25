//! Platform accounts: an identity on a Git hosting platform, added by pasting
//! an access token, whose star / watch lists RepoHarbor can read.
//!
//! These types are the contract between three parts: the provider
//! implementations ([`AccountProvider`]), the persistence layer
//! (`PlatformAccountRepository`) and the HTTP routes under
//! `/api/platform-accounts`. None of the models that leave the core carries
//! the token, and every type that does hold one prints `***` in its place.

use async_trait::async_trait;
use serde::{Deserialize, Serialize};

use crate::platform::github_account::GitHubAccountClient;

/// Platforms that provide an account implementation.
/// [`create_account_provider`] only returns a client for these names.
pub const ACCOUNT_PLATFORMS: &[&str] = &["github"];

/// Default connect timeout of one account request, in seconds.
pub const DEFAULT_ACCOUNT_CONNECT_TIMEOUT_SECONDS: u64 = 10;

/// Default total timeout of one account request, in seconds.
pub const DEFAULT_ACCOUNT_TIMEOUT_SECONDS: u64 = 20;

/// A repository list of an account that RepoHarbor keeps a snapshot of.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccountListKind {
    /// Repositories the user starred.
    Starred,
    /// Repositories the user watches.
    Watched,
}

impl AccountListKind {
    /// Every kind, in the order the providers probe them.
    pub const ALL: [AccountListKind; 2] = [AccountListKind::Starred, AccountListKind::Watched];

    /// The lowercase name stored in the database and used in URLs.
    pub fn as_str(&self) -> &'static str {
        match self {
            AccountListKind::Starred => "starred",
            AccountListKind::Watched => "watched",
        }
    }

    /// The kind with the given [`AccountListKind::as_str`] name.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "starred" => Some(AccountListKind::Starred),
            "watched" => Some(AccountListKind::Watched),
            _ => None,
        }
    }
}

impl std::fmt::Display for AccountListKind {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// The kind of identity an account is: a personal login or an
/// organization, as the platform reports it (GitHub's `type` of
/// `GET /user`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AccountType {
    /// A personal account.
    User,
    /// An organization.
    Organization,
}

impl AccountType {
    /// The lowercase name stored in the database and used in responses.
    pub fn as_str(&self) -> &'static str {
        match self {
            AccountType::User => "user",
            AccountType::Organization => "organization",
        }
    }

    /// The type with the given [`AccountType::as_str`] name.
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "user" => Some(AccountType::User),
            "organization" => Some(AccountType::Organization),
            _ => None,
        }
    }
}

impl std::fmt::Display for AccountType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.as_str())
    }
}

/// Why an account request to the platform failed. The variants map one to
/// one onto the error codes of the account routes. No variant carries the
/// token: `detail` strings are scrubbed before they are built.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum AccountError {
    /// The token cannot be used: the platform rejected it (HTTP 401), or it
    /// holds characters that cannot travel in an HTTP request header.
    #[error("the platform rejected the access token")]
    InvalidToken,
    /// The token is not allowed to read the requested list (HTTP 403).
    #[error("the access token is missing the required permissions")]
    InsufficientPermissions,
    /// The platform throttled the request (HTTP 429, or 403 for a rate
    /// limit). `retry_after_seconds` is the wait the platform announced, when
    /// it announced one.
    #[error("api rate limit exceeded")]
    RateLimited { retry_after_seconds: Option<u64> },
    /// The platform could not be reached, answered with a server error, or
    /// sent a response that could not be understood.
    #[error("could not reach the platform: {detail}")]
    Upstream { detail: String },
    /// The platform did not answer within the request timeout.
    #[error("the platform did not respond in time")]
    Timeout,
    /// Any other HTTP status.
    #[error("unexpected response from the platform (HTTP {status})")]
    UnexpectedStatus { status: u16, detail: String },
}

/// The user a token belongs to, as reported by the platform.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountIdentity {
    /// The user's id on the platform.
    pub remote_id: i64,
    /// The login name, in the casing the platform reports.
    pub login: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// Whether the identity is a personal login or an organization.
    pub account_type: AccountType,
}

/// One repository of a list snapshot; the business columns of the
/// `platform_account_repos` table.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountRepoEntry {
    /// The repository's id on the platform.
    pub remote_id: i64,
    /// The owner's login, exactly as the platform reports it.
    pub owner: String,
    /// The repository name, exactly as the platform reports it.
    pub repo: String,
    pub full_name: String,
    /// The repository's web page; the URL RepoHarbor creates it with.
    pub html_url: String,
    pub description: Option<String>,
    pub is_private: bool,
    pub is_archived: bool,
    pub is_fork: bool,
    pub default_branch: Option<String>,
    /// When the user starred the repository, for a star list; always `None`
    /// for a watch list.
    pub listed_at: Option<String>,
}

/// One page of a repository list, as a provider returns it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AccountRepoPage {
    pub entries: Vec<AccountRepoEntry>,
    /// Whether the platform announced a further page.
    pub has_more: bool,
}

/// Where a listed repository already exists in RepoHarbor, relative to the
/// dock a request named.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountRepoState {
    /// No repository row matches the listed one.
    New,
    /// The matching repository row is in the requested dock.
    InDock,
    /// The matching repository row is in another dock.
    InOtherDock,
    /// The matching repository row is in the library but in no dock.
    NotInDock,
    /// The matching repository row exists; no dock was requested.
    InLibrary,
}

/// How many rows of a whole list are in each state. Unaffected by the search
/// term and by `only_actionable`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountRepoCounts {
    pub new: usize,
    pub in_dock: usize,
    pub in_other_dock: usize,
    pub not_in_dock: usize,
}

/// A listed repository with what RepoHarbor knows about it. Serialized with
/// the [`AccountRepoEntry`] fields at the top level.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatformAccountRepo {
    pub remote_id: i64,
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub html_url: String,
    pub description: Option<String>,
    pub is_private: bool,
    pub is_archived: bool,
    pub is_fork: bool,
    pub default_branch: Option<String>,
    pub listed_at: Option<String>,
    /// The matching repository row, when there is one.
    pub repo_id: Option<String>,
    /// Whether the matching repository row is in the requested dock. `None`
    /// when no dock was requested.
    pub in_dock: Option<bool>,
    pub state: AccountRepoState,
}

impl PlatformAccountRepo {
    /// Attaches the local knowledge to `entry`.
    pub fn with_local_state(
        entry: &AccountRepoEntry,
        repo_id: Option<String>,
        in_dock: Option<bool>,
        state: AccountRepoState,
    ) -> Self {
        Self {
            remote_id: entry.remote_id,
            owner: entry.owner.clone(),
            repo: entry.repo.clone(),
            full_name: entry.full_name.clone(),
            html_url: entry.html_url.clone(),
            description: entry.description.clone(),
            is_private: entry.is_private,
            is_archived: entry.is_archived,
            is_fork: entry.is_fork,
            default_branch: entry.default_branch.clone(),
            listed_at: entry.listed_at.clone(),
            repo_id,
            in_dock,
            state,
        }
    }
}

/// Sync state of one list of one account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatformAccountListStatus {
    pub list_kind: AccountListKind,
    /// When the snapshot was last replaced, formatted `%Y-%m-%d %H:%M:%S` in
    /// UTC.
    pub synced_at: String,
    /// The number of rows the snapshot holds.
    pub item_count: usize,
    /// Whether the snapshot stops short of the full list because the sync
    /// reached its page limit.
    pub truncated: bool,
}

/// A platform account as the API returns it: its public profile and the sync
/// state of its lists. It never contains the token.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PlatformAccount {
    pub id: String,
    pub platform: String,
    pub login: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// Whether the account is a personal login or an organization.
    pub account_type: AccountType,
    pub created_at: String,
    pub updated_at: String,
    /// When the token, the permissions and the profile were last verified.
    pub last_verified_at: Option<String>,
    /// One entry per list that has been synced at least once.
    pub lists: Vec<PlatformAccountListStatus>,
}

/// A string that must never be printed, such as an access token. Its
/// [`std::fmt::Debug`] output is always `SecretString(***)`.
#[derive(Clone, PartialEq, Eq, Default, sea_orm::DeriveValueType)]
pub struct SecretString(String);

impl SecretString {
    pub fn new(value: impl Into<String>) -> Self {
        Self(value.into())
    }

    /// The wrapped value, for sending it to the platform or writing it to the
    /// database. Callers must not forward the result to a response or a log.
    pub fn expose(&self) -> &str {
        &self.0
    }

    /// Takes the wrapped value out, under the same rule as [`SecretString::expose`].
    pub fn into_string(self) -> String {
        self.0
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl std::fmt::Debug for SecretString {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SecretString(***)")
    }
}

/// Creates or updates an account identified by `(platform, remote_id)`. It
/// carries the token, which [`std::fmt::Debug`] prints as `***`.
#[derive(Clone, PartialEq, Eq)]
pub struct PlatformAccountUpsert {
    pub platform: String,
    pub remote_id: i64,
    pub login: String,
    pub display_name: Option<String>,
    pub avatar_url: Option<String>,
    pub profile_url: Option<String>,
    /// Whether the account is a personal login or an organization.
    pub account_type: AccountType,
    pub token: SecretString,
    /// When the access token expires, as an ISO-8601 UTC timestamp. `None`
    /// when the token never expires (classic OAuth apps).
    pub oauth_expires_at: Option<String>,
    /// A refresh token for obtaining a new access token. `None` when the
    /// token endpoint did not issue one.
    pub oauth_refresh_token: Option<SecretString>,
}

impl PlatformAccountUpsert {
    /// An upsert of `identity` on `platform`, authenticating as `token`.
    pub fn new(platform: &str, token: &str, identity: AccountIdentity) -> Self {
        Self {
            platform: platform.to_string(),
            remote_id: identity.remote_id,
            login: identity.login,
            display_name: identity.display_name,
            avatar_url: identity.avatar_url,
            profile_url: identity.profile_url,
            account_type: identity.account_type,
            token: SecretString::new(token),
            oauth_expires_at: None,
            oauth_refresh_token: None,
        }
    }

    /// Sets the OAuth token expiry timestamp and refresh token carried over
    /// from the token exchange response. Both `None` for classic OAuth apps
    /// whose tokens never expire.
    pub fn with_oauth_refresh(
        mut self,
        expires_at: Option<String>,
        refresh_token: Option<String>,
    ) -> Self {
        self.oauth_expires_at = expires_at;
        self.oauth_refresh_token = refresh_token.map(SecretString::new);
        self
    }

    /// The stored token, for server-side use only.
    pub fn token(&self) -> &str {
        self.token.expose()
    }
}

impl std::fmt::Debug for PlatformAccountUpsert {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PlatformAccountUpsert")
            .field("platform", &self.platform)
            .field("remote_id", &self.remote_id)
            .field("login", &self.login)
            .field("display_name", &self.display_name)
            .field("avatar_url", &self.avatar_url)
            .field("profile_url", &self.profile_url)
            .field("account_type", &self.account_type)
            .field("token", &"***")
            .field("oauth_expires_at", &self.oauth_expires_at)
            .field(
                "oauth_refresh_token",
                &self.oauth_refresh_token.as_ref().map(|_| "***"),
            )
            .finish()
    }
}

/// Paging and filtering of one list snapshot. The HTTP layer fills it from
/// the query string, where every field is optional.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct AccountRepoQuery {
    /// The dock the states are computed against. Without it every listed
    /// repository that exists is `in_library`, `only_actionable` is ignored
    /// and the counts are not computed.
    pub dock_id: Option<String>,
    /// Case-insensitive substring matched against `full_name`.
    pub q: Option<String>,
    /// Keep only the rows in state `new` or `not_in_dock`.
    pub only_actionable: bool,
    pub offset: usize,
    /// Rows per page; the account routes cap it at 500.
    pub limit: usize,
}

impl Default for AccountRepoQuery {
    fn default() -> Self {
        Self {
            dock_id: None,
            q: None,
            only_actionable: false,
            offset: 0,
            limit: 100,
        }
    }
}

/// Connection settings of an account provider's HTTP client.
///
/// [`std::fmt::Debug`] never shows the user information of the two
/// addresses: a proxy is commonly written as `http://user:password@host`.
#[derive(Clone, PartialEq, Eq)]
pub struct AccountClientConfig {
    /// Replaces the provider's default API base URL. Production leaves it
    /// unset; tests and a future hosted edition set it.
    pub base_url: Option<String>,
    /// An HTTP proxy every request is sent through. It may carry its
    /// credentials as `http://user:password@host:port`.
    pub proxy: Option<String>,
    pub connect_timeout_seconds: u64,
    /// Total timeout of one request, connection included.
    pub timeout_seconds: u64,
}

/// Hides the user information of an address and keeps the rest: with or
/// without a scheme, `http://user:password@host:port` becomes
/// `http://***@host:port`. An address without user information is returned
/// as it is.
fn mask_userinfo(address: &str) -> String {
    let (scheme, rest) = match address.split_once("://") {
        Some((scheme, rest)) => (format!("{scheme}://"), rest),
        None => (String::new(), address),
    };
    // The user information ends at the last `@` of the authority, which
    // itself ends at the first path, query or fragment delimiter.
    let authority_end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let (authority, tail) = rest.split_at(authority_end);
    match authority.rfind('@') {
        Some(at) => format!("{scheme}***{}{tail}", &authority[at..]),
        None => address.to_string(),
    }
}

impl std::fmt::Debug for AccountClientConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AccountClientConfig")
            .field("base_url", &self.base_url.as_deref().map(mask_userinfo))
            .field("proxy", &self.proxy.as_deref().map(mask_userinfo))
            .field("connect_timeout_seconds", &self.connect_timeout_seconds)
            .field("timeout_seconds", &self.timeout_seconds)
            .finish()
    }
}

impl Default for AccountClientConfig {
    fn default() -> Self {
        Self {
            base_url: None,
            proxy: None,
            connect_timeout_seconds: DEFAULT_ACCOUNT_CONNECT_TIMEOUT_SECONDS,
            timeout_seconds: DEFAULT_ACCOUNT_TIMEOUT_SECONDS,
        }
    }
}

/// Reads the lists of one platform account with that account's token.
#[async_trait]
pub trait AccountProvider: Send + Sync {
    /// The platform name, one of [`ACCOUNT_PLATFORMS`].
    fn platform(&self) -> &str;

    /// The user `token` authenticates as.
    async fn get_authenticated_user(&self, token: &str) -> Result<AccountIdentity, AccountError>;

    /// Page `page` (counting from 1) of the user's list `kind`, at most 100
    /// repositories per page.
    async fn list_repos(
        &self,
        token: &str,
        kind: AccountListKind,
        page: u32,
    ) -> Result<AccountRepoPage, AccountError>;

    /// Checks that `token` may read every list. Each list is requested once;
    /// the first failure is returned unchanged.
    async fn check_list_permissions(&self, token: &str) -> Result<(), AccountError> {
        for kind in AccountListKind::ALL {
            self.list_repos(token, kind, 1).await?;
        }
        Ok(())
    }
}

/// The account provider of `platform`, or `None` when the platform is not in
/// [`ACCOUNT_PLATFORMS`] or its client cannot be built (for example because
/// the proxy address is invalid); the latter is logged.
pub fn create_account_provider(
    platform: &str,
    config: &AccountClientConfig,
) -> Option<Box<dyn AccountProvider>> {
    if !ACCOUNT_PLATFORMS.contains(&platform) {
        return None;
    }
    match platform {
        "github" => match GitHubAccountClient::new(config) {
            Ok(client) => Some(Box::new(client)),
            Err(error) => {
                tracing::warn!(
                    platform = %platform,
                    error = %error,
                    "account: failed to build the platform client"
                );
                None
            }
        },
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn list_kind_round_trips_through_its_lowercase_name() {
        for kind in AccountListKind::ALL {
            assert_eq!(AccountListKind::parse(kind.as_str()), Some(kind));
            assert_eq!(kind.to_string(), kind.as_str());
        }
        assert_eq!(AccountListKind::parse("Starred"), None);
        assert_eq!(AccountListKind::parse(""), None);
    }

    #[test]
    fn account_type_round_trips_through_its_lowercase_name() {
        for account_type in [AccountType::User, AccountType::Organization] {
            assert_eq!(
                AccountType::parse(account_type.as_str()),
                Some(account_type)
            );
            assert_eq!(account_type.to_string(), account_type.as_str());
        }
        assert_eq!(AccountType::parse("User"), None);
        assert_eq!(AccountType::parse(""), None);
    }

    #[test]
    fn account_type_serializes_as_the_frontend_vocabulary() {
        for (account_type, json) in [
            (AccountType::User, r#""user""#),
            (AccountType::Organization, r#""organization""#),
        ] {
            assert_eq!(serde_json::to_string(&account_type).unwrap(), json);
        }
        let account_type: AccountType = serde_json::from_str(r#""organization""#).unwrap();
        assert_eq!(account_type, AccountType::Organization);
    }

    #[test]
    fn account_list_kinds_serialize_as_lowercase_strings() {
        assert_eq!(
            serde_json::to_string(&AccountListKind::Starred).unwrap(),
            r#""starred""#
        );
        assert_eq!(
            serde_json::to_string(&AccountListKind::Watched).unwrap(),
            r#""watched""#
        );
        let kind: AccountListKind = serde_json::from_str(r#""watched""#).unwrap();
        assert_eq!(kind, AccountListKind::Watched);
    }

    #[test]
    fn secret_string_never_prints_its_value() {
        let secret = SecretString::new("ghp_supersecret");
        assert_eq!(secret.expose(), "ghp_supersecret");
        assert_eq!(format!("{secret:?}"), "SecretString(***)");
        assert!(!format!("{secret:?}").contains("ghp_supersecret"));
    }

    #[test]
    fn account_repo_query_defaults_to_one_hundred_rows() {
        let query = AccountRepoQuery::default();
        assert_eq!(query.offset, 0);
        assert_eq!(query.limit, 100);
        assert_eq!(query.dock_id, None);
        assert!(!query.only_actionable);
    }

    #[test]
    fn account_repo_state_serializes_as_the_frontend_vocabulary() {
        for (state, json) in [
            (AccountRepoState::New, r#""new""#),
            (AccountRepoState::InDock, r#""in_dock""#),
            (AccountRepoState::InOtherDock, r#""in_other_dock""#),
            (AccountRepoState::NotInDock, r#""not_in_dock""#),
            (AccountRepoState::InLibrary, r#""in_library""#),
        ] {
            assert_eq!(serde_json::to_string(&state).unwrap(), json);
        }
    }

    #[test]
    fn account_client_config_defaults_to_the_contracted_timeouts() {
        let config = AccountClientConfig::default();
        assert_eq!(config.connect_timeout_seconds, 10);
        assert_eq!(config.timeout_seconds, 20);
        assert!(config.base_url.is_none());
        assert!(config.proxy.is_none());
    }

    #[test]
    fn account_client_config_debug_hides_user_information() {
        let config = AccountClientConfig {
            base_url: Some("https://admin:s3cret@api.example.com/".to_string()),
            proxy: Some("http://proxy-user:pr0xy@proxy.example.com:8080".to_string()),
            ..AccountClientConfig::default()
        };

        let debug = format!("{config:?}");

        for secret in ["admin", "s3cret", "proxy-user", "pr0xy"] {
            assert!(!debug.contains(secret), "Debug shows {secret}: {debug}");
        }
        assert!(
            debug.contains(r#"base_url: Some("https://***@api.example.com/")"#),
            "{debug}"
        );
        assert!(
            debug.contains(r#"proxy: Some("http://***@proxy.example.com:8080")"#),
            "{debug}"
        );
        assert!(debug.contains("connect_timeout_seconds: 10"), "{debug}");
        assert!(debug.contains("timeout_seconds: 20"), "{debug}");
    }

    #[test]
    fn mask_userinfo_keeps_everything_but_the_credentials() {
        assert_eq!(
            mask_userinfo("user:password@proxy.example.com:8080"),
            "***@proxy.example.com:8080",
            "also without a scheme"
        );
        assert_eq!(
            mask_userinfo("http://proxy.example.com:8080/"),
            "http://proxy.example.com:8080/",
            "without user information the address is kept"
        );
        // An `@` behind the authority is not user information.
        assert_eq!(
            mask_userinfo("https://api.example.com/users/team@work?page=2"),
            "https://api.example.com/users/team@work?page=2"
        );
    }
}
