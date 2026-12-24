//! GitHub account client: reads the repositories the user starred or watches
//! with that account's own token.
//!
//! Deliberately independent of [`crate::platform::github`], which serves the
//! sync pipeline with the platform token: the star list needs a different
//! `Accept` header, and the two clients evolve separately.

use std::time::Duration;

use chrono::{DateTime, Utc};
use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, AUTHORIZATION};
use serde::de::DeserializeOwned;
use serde::Deserialize;

use crate::platform::account::{
    AccountClientConfig, AccountError, AccountIdentity, AccountListKind, AccountProvider,
    AccountRepoEntry, AccountRepoPage, AccountType,
};
use crate::utils::redact_credentials;

/// Default base URL of the GitHub REST API.
pub const DEFAULT_GITHUB_API_BASE_URL: &str = "https://api.github.com";

/// Repositories requested per page: GitHub's maximum.
pub const GITHUB_PER_PAGE: u32 = 100;

/// Value of the `X-GitHub-Api-Version` header.
const API_VERSION: &str = "2022-11-28";

const ACCEPT_JSON: &str = "application/vnd.github+json";
const ACCEPT_STAR_JSON: &str = "application/vnd.github.star+json";

/// Longest slice of an upstream error body kept in an error detail.
const MAX_DETAIL_CHARS: usize = 512;

/// Classifies an error response of the GitHub API.
///
/// `401` is an invalid token. `429`, and a `403` that is a rate limit
/// (`x-ratelimit-remaining: 0` or a "secondary rate limit" message), are
/// [`AccountError::RateLimited`]; any other `403` lacks permissions. `408` is
/// a timeout and `5xx` an upstream failure; every other status is unexpected.
///
/// The wait of a rate limit prefers `Retry-After` (delay-seconds or an HTTP
/// date) and falls back to `x-ratelimit-reset` less the current time; it is
/// `None` when the response carries neither.
pub fn classify_github_error(
    status: u16,
    headers: &[(String, String)],
    body: &str,
) -> AccountError {
    classify_github_error_at(status, headers, body, Utc::now())
}

/// [`classify_github_error`] with the clock supplied, so that the wait
/// derived from `x-ratelimit-reset` or an HTTP date is reproducible.
pub fn classify_github_error_at(
    status: u16,
    headers: &[(String, String)],
    body: &str,
    now: DateTime<Utc>,
) -> AccountError {
    match status {
        401 => AccountError::InvalidToken,
        429 => rate_limited(headers, now),
        403 if is_rate_limited(headers, body) => rate_limited(headers, now),
        403 => AccountError::InsufficientPermissions,
        408 => AccountError::Timeout,
        500..=599 => AccountError::Upstream {
            detail: format!("http status {status}: {}", error_detail(body)),
        },
        _ => AccountError::UnexpectedStatus {
            status,
            detail: error_detail(body),
        },
    }
}

fn rate_limited(headers: &[(String, String)], now: DateTime<Utc>) -> AccountError {
    AccountError::RateLimited {
        retry_after_seconds: retry_after_seconds(headers, now),
    }
}

fn is_rate_limited(headers: &[(String, String)], body: &str) -> bool {
    headers.iter().any(|(name, value)| {
        name.eq_ignore_ascii_case("x-ratelimit-remaining") && value.trim() == "0"
    }) || body.to_ascii_lowercase().contains("secondary rate limit")
}

fn retry_after_seconds(headers: &[(String, String)], now: DateTime<Utc>) -> Option<u64> {
    if let Some(raw) = header_value(headers, "retry-after") {
        if let Some(seconds) = parse_retry_after(raw, now) {
            return Some(seconds);
        }
    }
    let reset = header_value(headers, "x-ratelimit-reset")
        .and_then(|raw| raw.trim().parse::<i64>().ok())?;
    // Unix seconds minus now. A reset that already passed means no wait.
    Some((reset - now.timestamp()).max(0) as u64)
}

/// `Retry-After` as delay-seconds, or as the HTTP date it names, in any of
/// the three formats the HTTP standard allows.
fn parse_retry_after(raw: &str, now: DateTime<Utc>) -> Option<u64> {
    let raw = raw.trim();
    if let Ok(seconds) = raw.parse::<u64>() {
        return Some(seconds);
    }
    let http_date = DateTime::parse_from_rfc2822(raw)
        .map(|date| date.with_timezone(&Utc))
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(raw, "%A, %d-%b-%y %H:%M:%S GMT")
                .map(|date| date.and_utc())
        })
        .or_else(|_| {
            chrono::NaiveDateTime::parse_from_str(raw, "%a %b %e %H:%M:%S %Y")
                .map(|date| date.and_utc())
        })
        .ok()?;
    Some((http_date - now).num_seconds().max(0) as u64)
}

fn header_value<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

/// The `message` of a GitHub error document, or a bounded excerpt of
/// whatever else the server sent.
fn error_detail(body: &str) -> String {
    let message = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|value| {
            value
                .get("message")
                .and_then(|message| message.as_str())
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

/// Whether the `Link` header announces a page after this one.
fn link_has_next(headers: &[(String, String)]) -> bool {
    headers
        .iter()
        .filter(|(name, _)| name.eq_ignore_ascii_case("link"))
        .flat_map(|(_, value)| value.split(','))
        .any(|link_ref| {
            link_ref.split(';').skip(1).any(|param| {
                let Some((name, value)) = param.trim().split_once('=') else {
                    return false;
                };
                name.trim().eq_ignore_ascii_case("rel")
                    && value
                        .trim()
                        .trim_matches('"')
                        .split_whitespace()
                        .any(|rel| rel.eq_ignore_ascii_case("next"))
            })
        })
}

fn header_pairs(headers: &HeaderMap) -> Vec<(String, String)> {
    headers
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_string(),
                String::from_utf8_lossy(value.as_bytes()).to_string(),
            )
        })
        .collect()
}

/// Removes what must not travel in an error detail: credentials embedded
/// in a URL, and the token itself should a server echo the request back.
///
/// The request carries the token without its surrounding whitespace, so both
/// forms are masked. A token that is blank once trimmed masks nothing:
/// replacing it would rewrite every character of the detail.
fn scrub(text: &str, token: &str) -> String {
    let redacted = redact_credentials(text);
    let trimmed = token.trim();
    if trimmed.is_empty() {
        return redacted;
    }
    let mut scrubbed = redacted;
    for form in [token, trimmed] {
        scrubbed = scrubbed.replace(form, "***");
    }
    scrubbed
}

fn transport_error(error: reqwest::Error, path: &str) -> AccountError {
    let detail = redact_credentials(&error.to_string());
    if error.is_timeout() {
        tracing::debug!(error = %detail, path = %path, "github_account: request timed out");
        return AccountError::Timeout;
    }
    tracing::debug!(error = %detail, path = %path, "github_account: request failed");
    AccountError::Upstream { detail }
}

/// Parses the body of a successful response.
///
/// The message of a parse failure quotes the value it could not read. An
/// upstream may echo the request in that value, so the message is scrubbed
/// of the token before it becomes an error detail.
fn parse_response<T: DeserializeOwned>(body: &str, token: &str) -> Result<T, AccountError> {
    serde_json::from_str(body).map_err(|error| AccountError::Upstream {
        detail: scrub(
            &format!("response is not the expected JSON: {error}"),
            token,
        ),
    })
}

#[derive(Deserialize)]
struct RawUser {
    id: i64,
    login: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    avatar_url: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    /// GitHub's `type` of the identity: `User` or `Organization`.
    #[serde(default, rename = "type")]
    account_type: Option<String>,
}

/// The account type of a GitHub `type` field: `Organization` is an
/// organization; every other value — `User`, a bot, or nothing at all —
/// is a personal account.
fn account_type_of(value: Option<&str>) -> AccountType {
    match value {
        Some("Organization") => AccountType::Organization,
        _ => AccountType::User,
    }
}

#[derive(Deserialize)]
struct RawOwner {
    login: String,
}

#[derive(Deserialize)]
struct RawRepo {
    id: i64,
    owner: RawOwner,
    name: String,
    full_name: String,
    html_url: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    private: bool,
    #[serde(default)]
    archived: bool,
    #[serde(default)]
    fork: bool,
    #[serde(default)]
    default_branch: Option<String>,
}

/// One element of `GET /user/starred` with the star media type: the
/// repository wrapped with the time it was starred.
#[derive(Deserialize)]
struct RawStarred {
    #[serde(default)]
    starred_at: Option<String>,
    repo: RawRepo,
}

impl From<RawRepo> for AccountRepoEntry {
    fn from(repo: RawRepo) -> Self {
        AccountRepoEntry {
            remote_id: repo.id,
            owner: repo.owner.login,
            repo: repo.name,
            full_name: repo.full_name,
            html_url: repo.html_url,
            description: repo.description,
            is_private: repo.private,
            is_archived: repo.archived,
            is_fork: repo.fork,
            default_branch: repo.default_branch,
            listed_at: None,
        }
    }
}

/// A token with characters that cannot travel in a header is refused before
/// any request is made. It could only ever be rejected, so it is reported
/// as the invalid token it is, not as an upstream that cannot be reached.
fn authorization_header(token: &str) -> Result<HeaderValue, AccountError> {
    let bearer = format!("Bearer {}", token.trim());
    HeaderValue::from_str(&bearer).map_err(|_| AccountError::InvalidToken)
}

/// The URL of the API root `base_url` names, ending in a slash; the public
/// API when it is unset or blank.
fn api_base(base_url: Option<&str>) -> String {
    match base_url.map(str::trim) {
        Some(url) if !url.is_empty() => format!("{}/", url.trim_end_matches('/')),
        _ => format!("{DEFAULT_GITHUB_API_BASE_URL}/"),
    }
}

/// Path and `Accept` media type of the endpoint behind a list.
fn list_endpoint(kind: AccountListKind) -> (&'static str, &'static str) {
    match kind {
        AccountListKind::Starred => ("user/starred", ACCEPT_STAR_JSON),
        AccountListKind::Watched => ("user/subscriptions", ACCEPT_JSON),
    }
}

fn parse_list(
    body: &str,
    kind: AccountListKind,
    token: &str,
) -> Result<Vec<AccountRepoEntry>, AccountError> {
    match kind {
        AccountListKind::Starred => {
            let rows: Vec<RawStarred> = parse_response(body, token)?;
            Ok(rows
                .into_iter()
                .map(|row| AccountRepoEntry {
                    listed_at: row.starred_at,
                    ..row.repo.into()
                })
                .collect())
        }
        AccountListKind::Watched => {
            let repos: Vec<RawRepo> = parse_response(body, token)?;
            Ok(repos.into_iter().map(AccountRepoEntry::from).collect())
        }
    }
}

/// Reads the lists of the authenticated GitHub user. Build it through
/// [`crate::platform::account::create_account_provider`], or directly with
/// [`GitHubAccountClient::new`] or [`GitHubAccountClient::with_base_url`]
/// when the API root has to be redirected.
pub struct GitHubAccountClient {
    api_base: String,
    http: reqwest::Client,
}

impl GitHubAccountClient {
    /// Builds the client for `config`. A proxy setting that is not a usable
    /// proxy address is reported as an upstream problem.
    pub fn new(config: &AccountClientConfig) -> Result<Self, AccountError> {
        // A timeout of zero would abandon every request before it is sent.
        let mut builder = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(config.connect_timeout_seconds.max(1)))
            .timeout(Duration::from_secs(config.timeout_seconds.max(1)));
        if let Some(proxy) = config.proxy.as_deref().map(str::trim) {
            if !proxy.is_empty() {
                let proxy = reqwest::Proxy::all(proxy).map_err(|error| AccountError::Upstream {
                    detail: format!(
                        "invalid proxy configuration: {}",
                        redact_credentials(&error.to_string())
                    ),
                })?;
                builder = builder.proxy(proxy);
            }
        }
        let http = builder.build().map_err(|error| AccountError::Upstream {
            detail: format!(
                "failed to build the http client: {}",
                redact_credentials(&error.to_string())
            ),
        })?;
        Ok(Self {
            api_base: api_base(config.base_url.as_deref()),
            http,
        })
    }

    /// The client for `base_url`, or for the public API when it is unset,
    /// with the default timeouts and no proxy.
    pub fn with_base_url(base_url: Option<&str>) -> Result<Self, AccountError> {
        Self::new(&AccountClientConfig {
            base_url: base_url.map(str::to_string),
            ..AccountClientConfig::default()
        })
    }

    /// Sends one authenticated `GET` and returns the headers and the body of
    /// a successful answer.
    async fn get(
        &self,
        path: &str,
        accept: &str,
        token: &str,
    ) -> Result<(HeaderMap, String), AccountError> {
        let response = self
            .http
            .get(format!("{}{}", self.api_base, path))
            .header(AUTHORIZATION, authorization_header(token)?)
            .header(ACCEPT, accept)
            .header("X-GitHub-Api-Version", API_VERSION)
            .header("User-Agent", "RepoHarbor")
            .send()
            .await
            .map_err(|error| transport_error(error, path))?;

        let status = response.status().as_u16();
        if !(200..300).contains(&status) {
            let headers = header_pairs(response.headers());
            let body = response.text().await.unwrap_or_default();
            let error = classify_github_error(status, &headers, &scrub(&body, token));
            tracing::debug!(
                status = status,
                path = %path,
                error = %error,
                "github_account: request returned an error status"
            );
            return Err(error);
        }

        let headers = response.headers().clone();
        let body = response
            .text()
            .await
            .map_err(|error| transport_error(error, path))?;
        Ok((headers, body))
    }
}

#[async_trait::async_trait]
impl AccountProvider for GitHubAccountClient {
    fn platform(&self) -> &str {
        "github"
    }

    async fn get_authenticated_user(&self, token: &str) -> Result<AccountIdentity, AccountError> {
        let (_, body) = self.get("user", ACCEPT_JSON, token).await?;
        let user: RawUser = parse_response(&body, token)?;
        Ok(AccountIdentity {
            remote_id: user.id,
            login: user.login,
            display_name: user.name,
            avatar_url: user.avatar_url,
            profile_url: user.html_url,
            account_type: account_type_of(user.account_type.as_deref()),
        })
    }

    async fn list_repos(
        &self,
        token: &str,
        kind: AccountListKind,
        page: u32,
    ) -> Result<AccountRepoPage, AccountError> {
        let (endpoint, accept) = list_endpoint(kind);
        let path = format!("{endpoint}?per_page={GITHUB_PER_PAGE}&page={page}");
        let (headers, body) = self.get(&path, accept, token).await?;
        let entries = parse_list(&body, kind, token)?;
        // GitHub caps a page at the requested size, so only a full page can
        // be followed by another one, and only the Link header says so.
        let has_more =
            entries.len() == GITHUB_PER_PAGE as usize && link_has_next(&header_pairs(&headers));
        Ok(AccountRepoPage { entries, has_more })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn at(seconds_past_epoch: i64) -> DateTime<Utc> {
        DateTime::<Utc>::from_timestamp(seconds_past_epoch, 0).unwrap()
    }

    const NOW: i64 = 1_800_000_000;

    fn reply(status: u16, headers: &[(&str, &str)], body: &str) -> AccountError {
        let headers: Vec<(String, String)> = headers
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect();
        classify_github_error_at(status, &headers, body, at(NOW))
    }

    fn retry_of(status: u16, headers: &[(&str, &str)], body: &str) -> Option<u64> {
        match reply(status, headers, body) {
            AccountError::RateLimited {
                retry_after_seconds,
            } => retry_after_seconds,
            other => panic!("expected a rate limit, got {other:?}"),
        }
    }

    #[test]
    fn classifies_every_status_of_the_contract() {
        assert_eq!(reply(401, &[], ""), AccountError::InvalidToken);
        assert_eq!(
            reply(403, &[("x-ratelimit-remaining", "0")], ""),
            AccountError::RateLimited {
                retry_after_seconds: None
            }
        );
        assert_eq!(
            reply(
                403,
                &[("X-RateLimit-Remaining", "42")],
                r#"{"message":"You have exceeded a SECONDARY rate limit."}"#
            ),
            AccountError::RateLimited {
                retry_after_seconds: None
            }
        );
        assert_eq!(
            reply(429, &[], ""),
            AccountError::RateLimited {
                retry_after_seconds: None
            }
        );
        assert_eq!(
            reply(403, &[], r#"{"message":"Resource not accessible"}"#),
            AccountError::InsufficientPermissions
        );
        assert!(matches!(
            reply(500, &[], "boom"),
            AccountError::Upstream { .. }
        ));
        assert!(matches!(reply(503, &[], ""), AccountError::Upstream { .. }));
        assert_eq!(
            reply(404, &[], r#"{"message":"Not Found"}"#),
            AccountError::UnexpectedStatus {
                status: 404,
                detail: "Not Found".to_string()
            }
        );
        assert_eq!(reply(408, &[], ""), AccountError::Timeout);
    }

    #[test]
    fn retry_after_prefers_the_delay_header_over_the_reset_time() {
        assert_eq!(
            retry_of(
                429,
                &[
                    ("Retry-After", "7"),
                    ("x-ratelimit-reset", &(NOW + 3600).to_string())
                ],
                ""
            ),
            Some(7)
        );
    }

    #[test]
    fn retry_after_accepts_an_http_date() {
        // 2027-01-15T08:15:00Z is 15 minutes after NOW.
        let reset_time = (NOW + 900).to_string();
        assert_eq!(
            retry_of(429, &[("retry-after", "Fri, 15 Jan 2027 08:15:00 GMT")], ""),
            Some(900)
        );
        assert_eq!(
            retry_of(429, &[("x-ratelimit-reset", &reset_time)], ""),
            Some(900)
        );
    }

    #[test]
    fn retry_after_is_the_reset_time_less_now() {
        assert_eq!(
            retry_of(429, &[("x-ratelimit-reset", &NOW.to_string())], ""),
            Some(0)
        );
        assert_eq!(
            retry_of(429, &[("x-ratelimit-reset", "not-a-number")], ""),
            None
        );
        assert_eq!(
            retry_of(
                429,
                &[
                    ("Retry-After", "later"),
                    ("x-ratelimit-reset", &(NOW + 30).to_string())
                ],
                ""
            ),
            Some(30)
        );
        assert_eq!(retry_of(403, &[("x-RateLimit-Remaining", "0")], ""), None);
    }

    #[test]
    fn upstream_details_are_bounded_and_never_empty() {
        let long = "x".repeat(MAX_DETAIL_CHARS * 2);
        match reply(500, &[], &long) {
            AccountError::Upstream { detail } => {
                assert_eq!(detail.matches('x').count(), MAX_DETAIL_CHARS);
                assert!(detail.starts_with("http status 500: "));
            }
            other => panic!("expected an upstream failure, got {other:?}"),
        }
        match reply(502, &[], "   ") {
            AccountError::Upstream { detail } => {
                assert_eq!(detail, "http status 502: (empty body)")
            }
            other => panic!("expected an upstream failure, got {other:?}"),
        }
    }

    #[test]
    fn link_header_announces_the_next_page_only_when_it_names_one() {
        let next = [("Link", "<https://api.github.com/user/starred?page=2>; rel=\"next\", <https://api.github.com/user/starred?page=9>; rel=\"last\"")];
        let last = [("Link", "<https://api.github.com/user/starred?page=2>; rel=\"prev\", <https://api.github.com/user/starred?page=9>; rel=\"last\"")];
        let unquoted = [(
            "link",
            "<https://api.github.com/user/starred?page=2>; rel=next",
        )];
        let pairs = |values: &[(&str, &str)]| -> Vec<(String, String)> {
            values
                .iter()
                .map(|(name, value)| (name.to_string(), value.to_string()))
                .collect()
        };
        assert!(link_has_next(&pairs(&next)));
        assert!(!link_has_next(&pairs(&last)));
        assert!(link_has_next(&pairs(&unquoted)));
        assert!(!link_has_next(&pairs(&[])));
    }

    #[test]
    fn api_base_ends_in_one_slash() {
        assert_eq!(api_base(None), "https://api.github.com/");
        assert_eq!(api_base(Some("  ")), "https://api.github.com/");
        assert_eq!(api_base(Some("http://127.0.0.1:9/")), "http://127.0.0.1:9/");
        assert_eq!(api_base(Some("http://127.0.0.1:9")), "http://127.0.0.1:9/");
    }

    #[test]
    fn starred_rows_carry_their_starred_time() {
        let body = r#"[{"starred_at":"2026-12-01T00:00:00Z","repo":{"id":7,"owner":{"login":"octocat"},"name":"hello","full_name":"octocat/hello","html_url":"https://github.com/octocat/hello"}}]"#;
        let starred = parse_list(body, AccountListKind::Starred, "").unwrap();
        assert_eq!(
            starred[0].listed_at.as_deref(),
            Some("2026-12-01T00:00:00Z")
        );
        assert_eq!(starred[0].remote_id, 7);

        let watched = parse_list(
            r#"[{"id":7,"owner":{"login":"octocat"},"name":"hello","full_name":"octocat/hello","html_url":"https://github.com/octocat/hello","private":true}]"#,
            AccountListKind::Watched,
            "",
        )
        .unwrap();
        assert_eq!(watched[0].listed_at, None);
        assert!(watched[0].is_private);
        assert!(!watched[0].is_fork);
    }

    #[test]
    fn a_row_without_a_required_field_is_not_parseable() {
        let missing_owner = r#"[{"id":7,"name":"hello","full_name":"octocat/hello","html_url":"https://github.com/octocat/hello"}]"#;
        assert!(parse_list(missing_owner, AccountListKind::Watched, "").is_err());
    }

    #[test]
    fn scrub_removes_the_token_and_url_credentials() {
        assert_eq!(
            scrub(" Authorization: Bearer ghp_abc", "ghp_abc"),
            " Authorization: Bearer ***"
        );
        assert_eq!(
            scrub("for url (http://user:pass@host/user)", "tok"),
            "for url (http://***@host/user)"
        );
    }

    const TOKEN: &str = "ghp_unit_test_token";

    #[test]
    fn scrub_masks_a_pasted_token_in_both_of_its_forms() {
        // Pasted with surrounding whitespace, as the request carries it ...
        assert_eq!(scrub("Bearer ghp_abc", "  ghp_abc\r\n"), "Bearer ***");
        // ... and as it was pasted.
        assert_eq!(scrub("'  ghp_abc\r\n'", "  ghp_abc\r\n"), "'***'");
        // A blank token holds nothing to mask: replacing it would rewrite
        // every character of the text.
        assert_eq!(scrub("at line 1 column 2", "   "), "at line 1 column 2");
        assert_eq!(scrub("at line 1 column 2", ""), "at line 1 column 2");
    }

    #[test]
    fn a_token_that_cannot_travel_in_a_header_is_invalid() {
        assert_eq!(
            authorization_header(TOKEN).unwrap(),
            "Bearer ghp_unit_test_token"
        );
        assert_eq!(
            authorization_header(&format!("  {TOKEN}\n")).unwrap(),
            "Bearer ghp_unit_test_token"
        );
        assert!(matches!(
            authorization_header("ghp_\u{7f}broken"),
            Err(AccountError::InvalidToken)
        ));
    }

    #[test]
    fn a_parse_failure_quotes_the_unreadable_value_without_the_token() {
        // The id should be a number; an upstream echoing the request puts
        // the token where the number belongs.
        let body = format!(r#"{{"login":"octocat","id":"{TOKEN}"}}"#);

        // serde does quote the value it could not read, so only the scrub
        // keeps the token out of the detail.
        let quoted = match serde_json::from_str::<RawUser>(&body) {
            Err(error) => error.to_string(),
            Ok(_) => panic!("an id that is a string must not parse"),
        };
        assert!(quoted.contains(TOKEN), "{quoted}");

        let Err(error) = parse_response::<RawUser>(&body, TOKEN) else {
            panic!("an id that is a string must not parse");
        };
        let AccountError::Upstream { detail } = error else {
            panic!("expected an upstream failure, got {error}");
        };
        assert!(
            detail.starts_with("response is not the expected JSON: "),
            "{detail}"
        );
        assert!(
            !detail.contains(TOKEN),
            "the detail leaks the token: {detail}"
        );
        assert!(detail.contains("***"), "the token is masked: {detail}");
    }
}
