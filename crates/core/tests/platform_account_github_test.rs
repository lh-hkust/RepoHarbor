//! The GitHub account client against a loopback stand-in for the API, and
//! the pure classification of error responses.

mod common;

use chrono::{DateTime, Utc};
use common::{
    ensure_no_proxy_covers_loopback, spawn_mock_http, unused_loopback_address, MockHttp, MockReply,
    MockRequest, MockResponse,
};
use repoharbor_core::platform::account::{
    create_account_provider, AccountClientConfig, AccountError, AccountIdentity, AccountListKind,
    AccountProvider, AccountType,
};
use repoharbor_core::platform::github_account::{
    classify_github_error, classify_github_error_at, GitHubAccountClient,
};

const TOKEN: &str = "ghp_github_account_test_token";

const USER: &str = r#"{"login":"OctoUser","id":123456,"name":"The Octocat","avatar_url":"https://avatars.githubusercontent.com/u/123456?v=4","html_url":"https://github.com/OctoUser","type":"User"}"#;

/// The `Link` header GitHub sends while further pages exist.
const NEXT_LINK: &str = "<https://api.github.com/user/starred?per_page=100&page=2>; rel=\"next\", <https://api.github.com/user/starred?per_page=100&page=2>; rel=\"last\"";

fn config_for(base_url: &str) -> AccountClientConfig {
    AccountClientConfig {
        base_url: Some(base_url.to_string()),
        ..AccountClientConfig::default()
    }
}

/// A client whose API root is the stand-in.
fn client_for(server: &MockHttp) -> GitHubAccountClient {
    GitHubAccountClient::new(&config_for(&server.base_url)).unwrap()
}

/// A GitHub repository document with the fields the client reads.
fn repo_json(id: i64, owner: &str, name: &str) -> serde_json::Value {
    serde_json::json!({
        "id": id,
        "owner": { "login": owner, "id": 1, "type": "User" },
        "name": name,
        "full_name": format!("{owner}/{name}"),
        "html_url": format!("https://github.com/{owner}/{name}"),
        "description": "A repository",
        "private": false,
        "archived": false,
        "fork": false,
        "default_branch": "main",
    })
}

/// A star-list page of `count` repositories, each wrapped with the time it
/// was starred.
fn starred_page(count: usize, first_id: i64) -> String {
    let rows: Vec<serde_json::Value> = (0..count)
        .map(|i| {
            serde_json::json!({
                "starred_at": format!("2026-12-{:02}T00:00:00Z", i % 28 + 1),
                "repo": repo_json(first_id + i as i64, "octocat", &format!("repo-{i}")),
            })
        })
        .collect();
    serde_json::Value::Array(rows).to_string()
}

/// A watch-list page: plain repository documents.
fn watched_page(count: usize) -> String {
    let rows: Vec<serde_json::Value> = (0..count)
        .map(|i| {
            let mut repo = repo_json(500 + i as i64, "octocat", &format!("watched-{i}"));
            // One row per page carries the optional fields in their
            // "absent" forms: `null` where the API sends no value.
            if i % 2 == 1 {
                repo["description"] = serde_json::Value::Null;
                repo["default_branch"] = serde_json::Value::Null;
                repo["private"] = serde_json::Value::Bool(true);
            }
            repo
        })
        .collect();
    serde_json::Value::Array(rows).to_string()
}

/// Request paths the stand-in received, in arrival order.
fn paths(requests: &[MockRequest]) -> Vec<&str> {
    requests.iter().map(MockRequest::path).collect()
}

// T1-A7

#[tokio::test]
async fn authenticated_user_is_read_with_a_bearer_token() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, USER))).await;
    let client = client_for(&server);

    let identity = client.get_authenticated_user(TOKEN).await.unwrap();

    assert_eq!(
        identity,
        AccountIdentity {
            remote_id: 123456,
            login: "OctoUser".to_string(),
            display_name: Some("The Octocat".to_string()),
            avatar_url: Some("https://avatars.githubusercontent.com/u/123456?v=4".to_string()),
            profile_url: Some("https://github.com/OctoUser".to_string()),
            account_type: AccountType::User,
        }
    );
    let requests = server.requests();
    assert_eq!(requests.len(), 1);
    let request = &requests[0];
    assert_eq!(request.method, "GET");
    assert_eq!(request.path(), "/user", "the request targets GET /user");
    assert_eq!(
        request.header("Authorization"),
        Some(format!("Bearer {TOKEN}").as_str()),
        "the token travels as a bearer token"
    );
    assert_eq!(
        request.header("Accept"),
        Some("application/vnd.github+json")
    );
    assert_eq!(request.header("X-GitHub-Api-Version"), Some("2022-11-28"));
    assert_eq!(request.header("User-Agent"), Some("RepoHarbor"));
}

#[tokio::test]
async fn optional_profile_fields_may_be_null_or_absent() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(
            200,
            r#"{"login":"OctoUser","id":7,"name":null}"#,
        ))
    })
    .await;
    let client = client_for(&server);

    let identity = client.get_authenticated_user(TOKEN).await.unwrap();

    assert_eq!(identity.remote_id, 7);
    assert_eq!(identity.login, "OctoUser");
    assert_eq!(identity.display_name, None);
    assert_eq!(identity.avatar_url, None);
    assert_eq!(identity.profile_url, None);
    // Without a `type` the identity reads as a personal account.
    assert_eq!(identity.account_type, AccountType::User);
}

#[tokio::test]
async fn an_organization_identity_is_read_from_the_type_field() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(
            200,
            r#"{"login":"octo-org","id":99,"name":"The Octo Org","type":"Organization"}"#,
        ))
    })
    .await;
    let client = client_for(&server);

    let identity = client.get_authenticated_user(TOKEN).await.unwrap();

    assert_eq!(identity.login, "octo-org");
    assert_eq!(identity.account_type, AccountType::Organization);
    // Every other value of the field, a bot for example, reads as a
    // personal account, like the absence of the field does.
    let server = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(
            200,
            r#"{"login":"octo-bot","id":98,"type":"Bot"}"#,
        ))
    })
    .await;
    let client = client_for(&server);
    assert_eq!(
        client
            .get_authenticated_user(TOKEN)
            .await
            .unwrap()
            .account_type,
        AccountType::User
    );
}

#[tokio::test]
async fn star_list_is_read_page_by_page_with_the_star_media_type() {
    ensure_no_proxy_covers_loopback();
    // Page 1 is full and announces page 2, which is short: 103 repositories.
    let server = spawn_mock_http(|request| {
        MockReply::Respond(if request.has_query_param("page", "1") {
            MockResponse::json(200, starred_page(100, 1)).with_header("Link", NEXT_LINK)
        } else {
            MockResponse::json(200, starred_page(3, 101))
        })
    })
    .await;
    let client = client_for(&server);

    let first = client
        .list_repos(TOKEN, AccountListKind::Starred, 1)
        .await
        .unwrap();
    let second = client
        .list_repos(TOKEN, AccountListKind::Starred, 2)
        .await
        .unwrap();

    assert_eq!(first.entries.len(), 100);
    assert!(first.has_more, "a full page with a next link has more");
    assert_eq!(second.entries.len(), 3);
    assert!(!second.has_more, "a short page has no more");
    let all: Vec<_> = first.entries.into_iter().chain(second.entries).collect();
    assert_eq!(all.len(), 103);
    assert_eq!(all[0].remote_id, 1);
    assert_eq!(all[0].full_name, "octocat/repo-0");
    assert_eq!(
        all.iter().map(|entry| entry.remote_id).collect::<Vec<_>>(),
        (1..=103).collect::<Vec<i64>>(),
        "the pages concatenate in order"
    );
    assert!(
        all.iter().all(|entry| entry.owner == "octocat"
            && entry.html_url.starts_with("https://github.com/octocat/")),
        "every field of the repository is mapped"
    );

    let requests = server.requests();
    assert_eq!(paths(&requests), vec!["/user/starred", "/user/starred"]);
    assert!(requests.iter().all(|request| request.method == "GET"));
    assert!(
        requests
            .iter()
            .all(|request| request.has_query_param("per_page", "100")),
        "every page asks for 100 repositories"
    );
    assert!(requests[0].has_query_param("page", "1"));
    assert!(requests[1].has_query_param("page", "2"));
    assert_eq!(
        requests[0].header("Accept"),
        Some("application/vnd.github.star+json"),
        "the star list uses its own media type"
    );
    assert_eq!(
        requests[0].header("X-GitHub-Api-Version"),
        Some("2022-11-28")
    );
    assert_eq!(
        requests[0].header("Authorization"),
        Some(format!("Bearer {TOKEN}").as_str())
    );
}

#[tokio::test]
async fn the_listed_time_of_a_starred_repository_is_when_it_was_starred() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(
            200,
            r#"[{"starred_at":"2013-10-23T00:00:00Z","repo":{"id":7,"owner":{"login":"octocat"},"name":"hello","full_name":"octocat/hello","html_url":"https://github.com/octocat/hello"}}]"#,
        ))
    })
    .await;
    let client = client_for(&server);

    let page = client
        .list_repos(TOKEN, AccountListKind::Starred, 1)
        .await
        .unwrap();

    assert_eq!(page.entries.len(), 1);
    assert_eq!(
        page.entries[0].listed_at.as_deref(),
        Some("2013-10-23T00:00:00Z")
    );
    assert_eq!(page.entries[0].description, None, "absent fields default");
    assert!(!page.entries[0].is_private);
}

#[tokio::test]
async fn watch_list_reads_subscriptions_without_a_listing_time() {
    ensure_no_proxy_covers_loopback();
    let server =
        spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, watched_page(3)))).await;
    let client = client_for(&server);

    let page = client
        .list_repos(TOKEN, AccountListKind::Watched, 1)
        .await
        .unwrap();

    assert_eq!(page.entries.len(), 3);
    assert!(!page.has_more);
    assert!(page.entries.iter().all(|entry| entry.listed_at.is_none()));
    assert_eq!(page.entries[0].full_name, "octocat/watched-0");
    assert!(!page.entries[0].is_private);
    assert_eq!(page.entries[0].description.as_deref(), Some("A repository"));
    assert!(page.entries[1].is_private, "booleans are read as given");
    assert_eq!(page.entries[1].description, None, "null is no value");
    assert_eq!(page.entries[1].default_branch, None);

    let requests = server.requests();
    assert_eq!(paths(&requests), vec!["/user/subscriptions"]);
    assert!(requests[0].has_query_param("per_page", "100"));
    assert!(requests[0].has_query_param("page", "1"));
    assert_eq!(
        requests[0].header("Accept"),
        Some("application/vnd.github+json")
    );
    assert_eq!(
        requests[0].header("X-GitHub-Api-Version"),
        Some("2022-11-28")
    );
}

#[tokio::test]
async fn more_pages_need_a_full_page_and_a_next_link() {
    ensure_no_proxy_covers_loopback();
    let full_without_link =
        spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, watched_page(100)))).await;
    let short_with_link = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(200, r#"[]"#).with_header("Link", NEXT_LINK))
    })
    .await;
    let last_only = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(200, watched_page(100)).with_header(
            "Link",
            r#"<https://api.github.com/user/subscriptions?per_page=100&page=1>; rel="prev", <https://api.github.com/user/subscriptions?per_page=100&page=1>; rel="last""#,
        ))
    })
    .await;
    let kind = AccountListKind::Watched;

    let page = client_for(&full_without_link)
        .list_repos(TOKEN, kind, 3)
        .await
        .unwrap();
    assert_eq!(page.entries.len(), 100);
    assert!(
        !page.has_more,
        "a full page without a next link ends the list"
    );

    let page = client_for(&short_with_link)
        .list_repos(TOKEN, kind, 2)
        .await
        .unwrap();
    assert!(page.entries.is_empty());
    assert!(
        !page.has_more,
        "a next link alone does not make a short page continue"
    );

    let page = client_for(&last_only)
        .list_repos(TOKEN, kind, 1)
        .await
        .unwrap();
    assert!(!page.has_more, "only rel=\"next\" continues the list");
}

// T1-A9

#[tokio::test]
async fn permission_probe_reads_both_lists_when_allowed() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, r#"[]"#))).await;
    let client = client_for(&server);

    client.check_list_permissions(TOKEN).await.unwrap();

    let requests = server.requests();
    assert_eq!(
        paths(&requests),
        vec!["/user/starred", "/user/subscriptions"],
        "each list is probed once, stars first"
    );
    assert!(requests
        .iter()
        .all(|request| request.has_query_param("page", "1")));
}

#[tokio::test]
async fn permission_probe_reports_the_list_that_is_forbidden() {
    ensure_no_proxy_covers_loopback();
    let stars_forbidden = spawn_mock_http(|_| {
        MockReply::Respond(MockResponse::json(
            403,
            r#"{"message":"Resource not accessible by integration"}"#,
        ))
    })
    .await;

    let error = client_for(&stars_forbidden)
        .check_list_permissions(TOKEN)
        .await
        .unwrap_err();

    assert_eq!(error, AccountError::InsufficientPermissions);
    assert_eq!(
        paths(&stars_forbidden.requests()),
        vec!["/user/starred"],
        "the probe stops at the first refusal"
    );

    let watched_forbidden = spawn_mock_http(|request| {
        let status = if request.path() == "/user/subscriptions" {
            403
        } else {
            200
        };
        MockReply::Respond(MockResponse::json(status, r#"[]"#))
    })
    .await;
    let error = client_for(&watched_forbidden)
        .check_list_permissions(TOKEN)
        .await
        .unwrap_err();
    assert_eq!(error, AccountError::InsufficientPermissions);
}

#[tokio::test]
async fn permission_probe_passes_other_errors_through_unchanged() {
    ensure_no_proxy_covers_loopback();
    let throttled = spawn_mock_http(|_| {
        MockReply::Respond(
            MockResponse::json(429, r#"{"message":"API rate limit exceeded"}"#)
                .with_header("Retry-After", "42"),
        )
    })
    .await;

    let error = client_for(&throttled)
        .check_list_permissions(TOKEN)
        .await
        .unwrap_err();

    assert_eq!(
        error,
        AccountError::RateLimited {
            retry_after_seconds: Some(42)
        }
    );
}

// T1-A11: the API root comes from the configuration.

#[tokio::test]
async fn requests_go_to_the_configured_base_url() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, USER))).await;

    // Through the registry the server uses ...
    let provider = create_account_provider("github", &config_for(&server.base_url)).unwrap();
    provider.get_authenticated_user(TOKEN).await.unwrap();
    // ... and through the constructor; a trailing slash and surrounding
    // spaces are tolerated.
    let padded = format!("  {}/  ", server.base_url);
    GitHubAccountClient::new(&config_for(&padded))
        .unwrap()
        .get_authenticated_user(TOKEN)
        .await
        .unwrap();

    assert_eq!(paths(&server.requests()), vec!["/user", "/user"]);
}

// T1-A8: classification of upstream errors, as a pure function first.

fn headers_of(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
    pairs
        .iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

fn at(seconds_past_epoch: i64) -> DateTime<Utc> {
    DateTime::<Utc>::from_timestamp(seconds_past_epoch, 0).unwrap()
}

/// 2027-01-15T08:00:00Z.
const NOW: i64 = 1_800_000_000;

#[test]
fn every_status_classifies_as_the_contract_says() {
    let classify = |status: u16, headers: &[(&str, &str)], body: &str| {
        classify_github_error_at(status, &headers_of(headers), body, at(NOW))
    };
    let unannounced = AccountError::RateLimited {
        retry_after_seconds: None,
    };

    assert_eq!(classify(401, &[], ""), AccountError::InvalidToken);
    assert_eq!(
        classify(403, &[("x-ratelimit-remaining", "0")], ""),
        unannounced
    );
    assert_eq!(
        classify(
            403,
            &[("X-RateLimit-Remaining", "58")],
            r#"{"message":"You have exceeded a SECONDARY rate limit."}"#
        ),
        unannounced,
        "the message is matched without regard to case"
    );
    assert_eq!(classify(429, &[], ""), unannounced);
    assert_eq!(
        classify(
            403,
            &[],
            r#"{"message":"Resource not accessible by integration"}"#
        ),
        AccountError::InsufficientPermissions
    );
    assert_eq!(
        classify(500, &[], ""),
        AccountError::Upstream {
            detail: "http status 500: (empty body)".to_string(),
        }
    );
    assert_eq!(
        classify(404, &[], r#"{"message":"Not Found"}"#),
        AccountError::UnexpectedStatus {
            status: 404,
            detail: "Not Found".to_string(),
        }
    );
    assert_eq!(classify(408, &[], ""), AccountError::Timeout);
}

#[test]
fn a_rate_limit_announces_its_wait_in_order_of_precedence() {
    let retry = |headers: &[(&str, &str)], body: &str, status: u16| match classify_github_error_at(
        status,
        &headers_of(headers),
        body,
        at(NOW),
    ) {
        AccountError::RateLimited {
            retry_after_seconds,
        } => retry_after_seconds,
        other => panic!("expected a rate limit, got {other:?}"),
    };

    // Nothing announced.
    assert_eq!(
        retry(&[], r#"{"message":"secondary rate limit"}"#, 403),
        None
    );
    assert_eq!(retry(&[("x-ratelimit-reset", "later")], "", 429), None);
    // Delay-seconds in Retry-After.
    assert_eq!(retry(&[("Retry-After", " 120 ")], "", 429), Some(120));
    // Retry-After wins over x-ratelimit-reset.
    assert_eq!(
        retry(
            &[
                ("Retry-After", "7"),
                ("x-ratelimit-reset", &(NOW + 3600).to_string()),
            ],
            "",
            429
        ),
        Some(7)
    );
    // An HTTP date in Retry-After, each of the standard's three formats.
    for date in [
        "Fri, 15 Jan 2027 08:15:00 GMT",
        "Friday, 15-Jan-27 08:15:00 GMT",
        "Fri Jan 15 08:15:00 2027",
    ] {
        assert_eq!(
            retry(&[("Retry-After", date)], "", 429),
            Some(900),
            "{date}"
        );
    }
    // A date that already passed means no wait.
    assert_eq!(
        retry(&[("Retry-After", "Thu, 01 Jan 2026 00:00:00 GMT")], "", 429),
        Some(0)
    );
    // x-ratelimit-reset is Unix seconds less the current time. A 403 only
    // counts as a rate limit when another header or the message says so.
    assert_eq!(
        retry(
            &[
                ("x-ratelimit-remaining", "0"),
                ("x-ratelimit-reset", &(NOW + 45).to_string()),
            ],
            "",
            403
        ),
        Some(45)
    );
    assert_eq!(
        retry(&[("x-ratelimit-reset", &(NOW - 45).to_string())], "", 429),
        Some(0)
    );
    // An unreadable Retry-After falls through to the reset time.
    assert_eq!(
        retry(
            &[
                ("Retry-After", "eventually"),
                ("x-ratelimit-reset", &(NOW + 30).to_string())
            ],
            "",
            429
        ),
        Some(30)
    );
}

#[test]
fn classify_github_error_reads_the_clock_for_the_reset_time() {
    let reset = chrono::Utc::now().timestamp() + 120;
    let headers = headers_of(&[("x-ratelimit-reset", &reset.to_string())]);

    match classify_github_error(429, &headers, "") {
        AccountError::RateLimited {
            retry_after_seconds: Some(seconds),
        } => assert!(
            (115..=120).contains(&seconds),
            "about two minutes, got {seconds}"
        ),
        other => panic!("expected a rate limit, got {other:?}"),
    }
}

async fn answering(response: MockResponse) -> MockHttp {
    ensure_no_proxy_covers_loopback();
    spawn_mock_http(move |_| MockReply::Respond(response.clone())).await
}

async fn error_of(server: &MockHttp) -> AccountError {
    client_for(server)
        .get_authenticated_user(TOKEN)
        .await
        .expect_err("the stand-in answers with an error")
}

#[tokio::test]
async fn upstream_errors_are_classified_from_the_live_response() {
    let unannounced = AccountError::RateLimited {
        retry_after_seconds: None,
    };
    let cases = vec![
        (
            MockResponse::json(401, r#"{"message":"Bad credentials"}"#),
            AccountError::InvalidToken,
        ),
        (
            MockResponse::json(403, r#"{"message":"API rate limit exceeded"}"#)
                .with_header("x-ratelimit-remaining", "0"),
            unannounced.clone(),
        ),
        (
            MockResponse::json(
                403,
                r#"{"message":"You have exceeded a secondary rate limit. Please wait a few minutes before you try again."}"#,
            ),
            unannounced,
        ),
        (
            MockResponse::json(
                429,
                r#"{"message":"You have exceeded a secondary rate limit."}"#,
            )
            .with_header("Retry-After", "9"),
            AccountError::RateLimited {
                retry_after_seconds: Some(9),
            },
        ),
        (
            MockResponse::json(
                403,
                r#"{"message":"Resource not accessible by integration"}"#,
            ),
            AccountError::InsufficientPermissions,
        ),
        (
            MockResponse::json(500, "internal error"),
            AccountError::Upstream {
                detail: "http status 500: internal error".to_string(),
            },
        ),
        (
            MockResponse::json(404, r#"{"message":"Not Found"}"#),
            AccountError::UnexpectedStatus {
                status: 404,
                detail: "Not Found".to_string(),
            },
        ),
    ];

    for (response, expected) in cases {
        assert_eq!(
            error_of(&answering(response.clone()).await).await,
            expected,
            "{response:?}"
        );
    }
}

#[tokio::test]
async fn a_refused_connection_is_an_upstream_failure() {
    ensure_no_proxy_covers_loopback();
    // The port was bound a moment ago and is free again: nothing listens on it.
    let address = unused_loopback_address();
    let client = GitHubAccountClient::new(&config_for(&format!("http://{address}"))).unwrap();

    let error = client.get_authenticated_user(TOKEN).await.unwrap_err();

    assert!(
        matches!(error, AccountError::Upstream { .. }),
        "got {error:?}"
    );
    assert!(
        !matches!(error, AccountError::Timeout),
        "a refusal is not a timeout"
    );
}

#[tokio::test]
async fn a_server_that_never_answers_times_out() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Hang).await;
    let config = AccountClientConfig {
        base_url: Some(server.base_url.clone()),
        timeout_seconds: 1,
        ..AccountClientConfig::default()
    };
    let client = GitHubAccountClient::new(&config).unwrap();

    let started = std::time::Instant::now();
    let error = client.get_authenticated_user(TOKEN).await.unwrap_err();
    let elapsed = started.elapsed();

    assert_eq!(error, AccountError::Timeout, "got {error:?}");
    assert_eq!(
        server.requests().len(),
        1,
        "the request did reach the stand-in"
    );
    assert!(
        elapsed >= std::time::Duration::from_secs(1),
        "the client waited for its timeout, gave up after {elapsed:?}"
    );
}

#[tokio::test]
async fn a_configured_proxy_carries_the_requests() {
    ensure_no_proxy_covers_loopback();
    let proxy = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, USER))).await;
    // Nothing listens at the API root: only a request that travels through
    // the proxy can be answered.
    let target = format!("http://{}", unused_loopback_address());
    let config = AccountClientConfig {
        base_url: Some(target.clone()),
        proxy: Some(proxy.base_url.clone()),
        ..AccountClientConfig::default()
    };
    let client = GitHubAccountClient::new(&config).unwrap();

    let identity = client.get_authenticated_user(TOKEN).await.unwrap();

    assert_eq!(identity.login, "OctoUser");
    let requests = proxy.requests();
    assert_eq!(requests.len(), 1);
    assert!(
        requests[0].target.starts_with(&format!("{target}/user")),
        "the proxy receives the absolute address, got {}",
        requests[0].target
    );
}

#[tokio::test]
async fn a_response_that_is_not_the_expected_json_is_an_upstream_failure() {
    for body in ["<html>Maintenance</html>", r#"{"login":"no-id"}"#, "{}"] {
        match error_of(&answering(MockResponse::json(200, body)).await).await {
            AccountError::Upstream { detail } => {
                assert!(detail.contains("not the expected JSON"), "{detail}")
            }
            other => panic!("{body} must not parse, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn a_listed_repository_without_a_required_field_fails_the_page() {
    ensure_no_proxy_covers_loopback();
    // `owner.login`, `name`, `full_name` and `html_url` are required; the
    // rest may be absent.
    let body = format!(
        r#"[{} , {{"id":2,"owner":{{"login":"octocat"}},"name":"bare","full_name":"octocat/bare","html_url":"https://github.com/octocat/bare"}}]"#,
        r#"{"id":1,"owner":{"login":"octocat"},"name":"broken","full_name":"octocat/broken"}"#
    );
    let server =
        spawn_mock_http(move |_| MockReply::Respond(MockResponse::json(200, body.clone()))).await;

    let error = client_for(&server)
        .list_repos(TOKEN, AccountListKind::Watched, 1)
        .await
        .unwrap_err();

    assert!(
        matches!(error, AccountError::Upstream { .. }),
        "got {error:?}"
    );
}

#[tokio::test]
async fn errors_never_carry_the_token_even_when_the_server_echoes_it() {
    // A misbehaving gateway that prints the request it refused.
    let echoing = format!(r#"{{"message":"refused: Authorization: Bearer {TOKEN}"}}"#);

    let error = error_of(&answering(MockResponse::json(500, echoing)).await).await;

    match &error {
        AccountError::Upstream { detail } => {
            assert!(!detail.contains(TOKEN), "the token was echoed: {detail}");
            assert!(detail.contains("***"), "the token is masked: {detail}");
        }
        other => panic!("expected an upstream failure, got {other:?}"),
    }
    assert!(!format!("{error:?} {error}").contains(TOKEN));
}

#[tokio::test]
async fn a_pasted_token_is_trimmed_before_it_travels() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, USER))).await;
    let client = client_for(&server);
    let pasted = format!("  {TOKEN}\r\n");

    client.get_authenticated_user(&pasted).await.unwrap();

    assert_eq!(
        server.requests()[0].header("Authorization"),
        Some(format!("Bearer {TOKEN}").as_str())
    );
}

#[tokio::test]
async fn an_unsendable_token_is_reported_as_invalid_without_a_request() {
    ensure_no_proxy_covers_loopback();
    let server = spawn_mock_http(|_| MockReply::Respond(MockResponse::json(200, USER))).await;
    let client = client_for(&server);

    let error = client
        .get_authenticated_user("ghp_\u{7f}broken")
        .await
        .unwrap_err();

    assert!(
        matches!(error, AccountError::InvalidToken),
        "a token that cannot be sent is unusable, not an unreachable platform; got {error:?}"
    );
    assert!(server.requests().is_empty(), "nothing was sent");
}

#[tokio::test]
async fn error_details_mask_a_pasted_token_in_whatever_form_is_echoed() {
    ensure_no_proxy_covers_loopback();
    // Pasted with surrounding whitespace: the request carries it trimmed.
    let pasted = format!("  {TOKEN}\r\n");
    let hidden = |error: AccountError, what: &str| match error {
        AccountError::Upstream { detail } => {
            assert!(
                !detail.contains(TOKEN),
                "{what}: the token was echoed: {detail}"
            );
            assert!(
                detail.contains("***"),
                "{what}: the token is masked: {detail}"
            );
        }
        other => panic!("{what}: expected an upstream failure, got {other:?}"),
    };

    // The gateway echoes the request as it received it: trimmed.
    let trimmed_echo = format!(r#"{{"message":"refused: Authorization: Bearer {TOKEN}"}}"#);
    let server = answering(MockResponse::json(500, trimmed_echo)).await;
    let error = client_for(&server)
        .get_authenticated_user(&pasted)
        .await
        .unwrap_err();
    hidden(error, "trimmed echo");

    // The gateway echoes the token exactly as it was pasted. The body is
    // then not even valid JSON, and its raw text becomes the detail.
    let pasted_echo = format!(r#"{{"message":"refused for '{pasted}'"}}"#);
    let server = answering(MockResponse::json(500, pasted_echo)).await;
    let error = client_for(&server)
        .get_authenticated_user(&pasted)
        .await
        .unwrap_err();
    hidden(error, "pasted echo");
}

#[tokio::test]
async fn an_unparseable_body_never_leaks_the_token_into_the_detail() {
    ensure_no_proxy_covers_loopback();
    // The id is expected to be a number. The message of the parse failure
    // quotes the value that was found instead, so the scrub is all that
    // keeps an echoed token out of the detail.
    let user_body = format!(r#"{{"login":"OctoUser","id":"{TOKEN}"}}"#);
    match client_for(&answering(MockResponse::json(200, user_body)).await)
        .get_authenticated_user(TOKEN)
        .await
        .unwrap_err()
    {
        AccountError::Upstream { detail } => {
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
        other => panic!("expected an upstream failure, got {other:?}"),
    }

    // The same through a list page, whose repository id is a number too.
    let page_body = format!(
        r#"[{{"id":"{TOKEN}","owner":{{"login":"octocat"}},"name":"hello","full_name":"octocat/hello","html_url":"https://github.com/octocat/hello"}}]"#
    );
    match client_for(&answering(MockResponse::json(200, page_body)).await)
        .list_repos(TOKEN, AccountListKind::Watched, 1)
        .await
        .unwrap_err()
    {
        AccountError::Upstream { detail } => {
            assert!(
                !detail.contains(TOKEN),
                "the detail leaks the token: {detail}"
            );
        }
        other => panic!("expected an upstream failure, got {other:?}"),
    }
}
