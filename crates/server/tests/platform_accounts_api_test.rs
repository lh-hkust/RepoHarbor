//! HTTP behaviour of the platform account routes.
//!
//! Every request to the platform goes to a stand-in of the GitHub API that
//! the test starts on loopback, so nothing here reaches the network.

mod common;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use axum::body::Body;
use axum::extract::State;
use axum::http::{header::HeaderValue, Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use common::AccountFixture;
use repoharbor_core::platform::account::{
    AccountIdentity, AccountListKind, AccountRepoEntry, AccountType, PlatformAccountUpsert,
};
use repoharbor_server::routes;
use repoharbor_server::routes::platform_accounts::ACCOUNT_OPS_MAX_WAIT;
use repoharbor_server::state::AppState;
use rustls::pki_types::pem::PemObject;
use rustls::pki_types::{CertificateDer, PrivateKeyDer};
use sea_orm::{ConnectionTrait, DbBackend, Statement};
use tokio::sync::Notify;
use tower::ServiceExt;
use tracing_subscriber::prelude::*;

const TOKEN: &str = "ghp_test_account_token";
const REPLACEMENT_TOKEN: &str = "ghp_replacement_token";
/// The token of a second, different GitHub user — the account a paste of
/// its own token adds beside the first one.
const SECOND_TOKEN: &str = "ghp_second_user_token";

/// The `synced_at` of a list seeded straight into the storage.
const SYNCED_AT: &str = "2026-12-01 00:00:00";

// ---------------------------------------------------------------------------
// The stand-in of the GitHub API
// ---------------------------------------------------------------------------

/// A request as the stand-in received it.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Seen {
    method: String,
    path: String,
    page: Option<u32>,
    accept: Option<String>,
    authorization: Option<String>,
}

impl Seen {
    fn of(request: &axum::extract::Request) -> Self {
        fn header(request: &axum::extract::Request, name: &str) -> Option<String> {
            request
                .headers()
                .get(name)
                .map(|value| value.to_str().unwrap().to_string())
        }
        let page = request
            .uri()
            .query()
            .unwrap_or("")
            .split('&')
            .find_map(|pair| pair.strip_prefix("page="))
            .and_then(|page| page.parse().ok());
        Self {
            method: request.method().to_string(),
            path: request.uri().path().to_string(),
            page,
            accept: header(request, "accept"),
            authorization: header(request, "authorization"),
        }
    }

    /// `GET /user`, as a pair for comparisons.
    fn route(&self) -> (&str, &str) {
        (self.method.as_str(), self.path.as_str())
    }
}

/// What the stand-in answers to one request.
#[derive(Clone)]
enum Answer {
    /// `200` with this JSON document and these headers.
    Ok {
        document: serde_json::Value,
        headers: Vec<(&'static str, String)>,
    },
    /// This error status with this JSON document and these headers.
    Refused {
        status: u16,
        body: serde_json::Value,
        headers: Vec<(&'static str, String)>,
    },
    /// Never answers.
    Hang,
    /// Reports its arrival on `gate`, waits for the release on it and then
    /// answers as `then`.
    Held { gate: Arc<Gate>, then: Box<Answer> },
}

impl Answer {
    fn ok(document: serde_json::Value) -> Self {
        Self::Ok {
            document,
            headers: Vec::new(),
        }
    }

    fn refused(status: u16) -> Self {
        Self::Refused {
            status,
            body: serde_json::json!({ "message": "refused by the stand-in" }),
            headers: Vec::new(),
        }
    }

    fn with_header(mut self, name: &'static str, value: String) -> Self {
        let headers = match &mut self {
            Answer::Ok { headers, .. } | Answer::Refused { headers, .. } => headers,
            Answer::Hang | Answer::Held { .. } => {
                unreachable!("only an answer with headers carries a header")
            }
        };
        headers.push((name, value));
        self
    }
}

/// Lets a test hold a request of the stand-in until it releases it.
#[derive(Default)]
struct Gate {
    entered: Notify,
    release: Notify,
}

#[derive(Clone)]
struct MockState {
    plan: Arc<dyn Fn(&Seen) -> Answer + Send + Sync>,
    seen: Arc<StdMutex<Vec<Seen>>>,
}

struct MockGithub {
    base: String,
    seen: Arc<StdMutex<Vec<Seen>>>,
    task: tokio::task::JoinHandle<()>,
}

impl MockGithub {
    /// Starts the stand-in; every request is answered as `plan` says.
    async fn start(plan: impl Fn(&Seen) -> Answer + Send + Sync + 'static) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("failed to bind the stand-in");
        let base = format!("http://{}", listener.local_addr().unwrap());
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let state = MockState {
            plan: Arc::new(plan),
            seen: seen.clone(),
        };
        let app = axum::Router::new().fallback(answer).with_state(state);
        let task = tokio::spawn(async move {
            if let Err(e) = axum::serve(listener, app).await {
                panic!("the stand-in failed: {e}");
            }
        });
        Self { base, seen, task }
    }

    /// Every request so far, in the order they arrived.
    fn seen(&self) -> Vec<Seen> {
        self.seen.lock().unwrap().clone()
    }

    /// The stand-in is closed; its address now refuses connections.
    fn stop(self) {
        self.task.abort();
    }
}

async fn answer(State(state): State<MockState>, request: axum::extract::Request) -> Response {
    let seen = Seen::of(&request);
    state.seen.lock().unwrap().push(seen.clone());
    serve((state.plan)(&seen)).await
}

fn with_headers(
    status: StatusCode,
    document: serde_json::Value,
    headers: Vec<(&'static str, String)>,
) -> Response {
    let mut response = (status, axum::Json(document)).into_response();
    for (name, value) in headers {
        response.headers_mut().insert(
            name,
            HeaderValue::from_str(&value).expect("a valid header value"),
        );
    }
    response
}

/// Answers as told; a held answer is served once its gate releases it.
async fn serve(mut answer: Answer) -> Response {
    loop {
        match answer {
            Answer::Ok { document, headers } => {
                break with_headers(StatusCode::OK, document, headers);
            }
            Answer::Refused {
                status,
                body,
                headers,
            } => {
                break with_headers(
                    StatusCode::from_u16(status).expect("a valid status"),
                    body,
                    headers,
                );
            }
            Answer::Hang => return std::future::pending().await,
            Answer::Held { gate, then } => {
                gate.entered.notify_one();
                gate.release.notified().await;
                answer = *then;
            }
        }
    }
}

/// What `GET /user` reports for the token.
fn user(id: i64, login: &str, name: &str) -> Answer {
    Answer::ok(serde_json::json!({
        "id": id,
        "login": login,
        "name": name,
        "avatar_url": "https://avatars.githubusercontent.com/u/1",
        "html_url": "https://github.com/octocat",
    }))
}

/// What `GET /user` reports for the token, with the avatar the test chose.
fn user_with_avatar(id: i64, login: &str, name: &str, avatar_url: &str) -> Answer {
    Answer::ok(serde_json::json!({
        "id": id,
        "login": login,
        "name": name,
        "avatar_url": avatar_url,
        "html_url": "https://github.com/octocat",
    }))
}

fn repo(id: i64, full_name: &str) -> serde_json::Value {
    let (owner, repo) = full_name.split_once('/').expect("owner/repo");
    serde_json::json!({
        "id": id,
        "owner": { "login": owner },
        "name": repo,
        "full_name": full_name,
        "html_url": format!("https://github.com/{full_name}"),
        "description": null,
        "private": false,
        "archived": false,
        "fork": false,
        "default_branch": "main",
    })
}

/// One page of `count` list entries, numbered from `first_id`, in the shape
/// the endpoint of `kind` answers.
fn list_page(kind: AccountListKind, first_id: i64, count: usize) -> serde_json::Value {
    (0..count)
        .map(|offset| {
            let id = first_id + offset as i64;
            let full_name = format!("owner-{id}/repo-{id}");
            match kind {
                AccountListKind::Starred => serde_json::json!({
                    "starred_at": "2026-12-02T00:00:00Z",
                    "repo": repo(id, &full_name),
                }),
                AccountListKind::Watched => repo(id, &full_name),
            }
        })
        .collect()
}

/// An answer announcing the page after it.
fn with_next(answer: Answer, next_page: u32) -> Answer {
    answer.with_header(
        "link",
        format!("<https://api.github.com/user/list?per_page=100&page={next_page}>; rel=\"next\""),
    )
}

/// `pages` full pages of 100 entries; the last announces a further page
/// only when `more_after_last`.
fn full_pages(kind: AccountListKind, pages: u32, more_after_last: bool) -> Vec<Answer> {
    (1..=pages)
        .map(|page| {
            let answer = Answer::ok(list_page(kind, i64::from(page) * 10_000, 100));
            if page < pages || more_after_last {
                with_next(answer, page + 1)
            } else {
                answer
            }
        })
        .collect()
}

fn page_of<'a>(pages: &'a [Answer], seen: &Seen) -> Option<&'a Answer> {
    pages.get(usize::try_from(seen.page.unwrap_or(1).saturating_sub(1)).unwrap())
}

/// A stand-in that answers `/user` and the first pages of both lists as
/// given; a page beyond the given answers of a list is empty.
fn plan(
    user: Answer,
    starred: Vec<Answer>,
    watched: Vec<Answer>,
) -> impl Fn(&Seen) -> Answer + Send + Sync + 'static {
    move |seen| match seen.path.as_str() {
        "/user" => user.clone(),
        "/user/starred" => page_of(&starred, seen)
            .cloned()
            .unwrap_or_else(|| Answer::ok(serde_json::json!([]))),
        "/user/subscriptions" => page_of(&watched, seen)
            .cloned()
            .unwrap_or_else(|| Answer::ok(serde_json::json!([]))),
        _ => Answer::refused(404),
    }
}

// ---------------------------------------------------------------------------
// The stand-in of the platform's image host
// ---------------------------------------------------------------------------

/// A request to the avatar stand-in, as it was seen: the conditional
/// headers the proxy may forward, and the authorization it must not carry
/// — the image host is public, so the token never travels to it.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
struct AvatarSeen {
    if_none_match: Option<String>,
    if_modified_since: Option<String>,
    authorization: Option<String>,
}

#[derive(Clone)]
struct AvatarState {
    /// The one answer of the stand-in: status, headers and bytes.
    answer: (u16, Vec<(&'static str, String)>, Vec<u8>),
    seen: Arc<StdMutex<Vec<AvatarSeen>>>,
}

/// A stand-in of the platform's image host: every request is answered with
/// the same status, headers and bytes, and recorded as it arrived.
struct MockAvatar {
    base: String,
    seen: Arc<StdMutex<Vec<AvatarSeen>>>,
    task: tokio::task::JoinHandle<()>,
}

impl MockAvatar {
    /// Starts the stand-in; every request is answered as `answer` says.
    ///
    /// The stand-in serves HTTPS with a self-signed certificate on loopback,
    /// matching the `https://`-only scheme the avatar proxy enforces. The
    /// test reqwest client accepts the self-signed certificate when the API
    /// base is overridden (which only tests do).
    async fn start(status: u16, headers: Vec<(&'static str, String)>, body: &[u8]) -> Self {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("failed to bind the avatar stand-in");
        let addr = listener.local_addr().unwrap();
        let base = format!("https://{addr}/avatar.png");
        let seen = Arc::new(StdMutex::new(Vec::new()));
        let state = AvatarState {
            answer: (status, headers, body.to_vec()),
            seen: seen.clone(),
        };
        let app = axum::Router::new()
            .fallback(avatar_answer)
            .with_state(state);

        // Generate a self-signed certificate for 127.0.0.1.
        let key = rcgen::KeyPair::generate_for(&rcgen::PKCS_ECDSA_P256_SHA256)
            .expect("failed to generate the avatar stand-in key");
        let mut params = rcgen::CertificateParams::default();
        params.distinguished_name = {
            let mut name = rcgen::DistinguishedName::new();
            name.push(rcgen::DnType::CommonName, "avatar-stand-in");
            name
        };
        params.subject_alt_names = vec![
            rcgen::SanType::IpAddress(std::net::IpAddr::V4(std::net::Ipv4Addr::new(127, 0, 0, 1))),
            rcgen::SanType::DnsName("localhost".try_into().unwrap()),
        ];
        let cert = params
            .self_signed(&key)
            .expect("failed to generate the avatar stand-in certificate");
        let cert_pem = cert.pem();
        let key_pem = key.serialize_pem();
        let cert_der = CertificateDer::pem_slice_iter(cert_pem.as_bytes())
            .next()
            .expect("a valid certificate PEM")
            .expect("a valid certificate")
            .into_owned();
        let key_der =
            PrivateKeyDer::from_pem_slice(key_pem.as_bytes()).expect("a valid private key");
        let config = rustls::ServerConfig::builder()
            .with_no_client_auth()
            .with_single_cert(vec![cert_der], key_der)
            .expect("a valid TLS config");
        let acceptor = tokio_rustls::TlsAcceptor::from(Arc::new(config));

        let task = tokio::spawn(async move {
            loop {
                let (stream, _) = match listener.accept().await {
                    Ok(conn) => conn,
                    Err(_) => break,
                };
                let acceptor = acceptor.clone();
                let app = app.clone();
                tokio::spawn(async move {
                    let tls = match acceptor.accept(stream).await {
                        Ok(tls) => tls,
                        Err(_) => return,
                    };
                    let svc = hyper_util::service::TowerToHyperService::new(app);
                    let _ = hyper_util::server::conn::auto::Builder::new(
                        hyper_util::rt::TokioExecutor::new(),
                    )
                    .serve_connection(hyper_util::rt::TokioIo::new(tls), svc)
                    .await;
                });
            }
        });
        Self { base, seen, task }
    }

    /// Every request so far, in the order they arrived.
    fn seen(&self) -> Vec<AvatarSeen> {
        self.seen.lock().unwrap().clone()
    }

    /// The stand-in is closed; its address now refuses connections.
    fn stop(self) {
        self.task.abort();
    }
}

/// Answers every request as the state's one answer says, after recording
/// what arrived.
async fn avatar_answer(
    State(state): State<AvatarState>,
    request: axum::extract::Request,
) -> Response {
    fn header(request: &axum::extract::Request, name: &str) -> Option<String> {
        request
            .headers()
            .get(name)
            .map(|value| value.to_str().unwrap().to_string())
    }
    state.seen.lock().unwrap().push(AvatarSeen {
        if_none_match: header(&request, "if-none-match"),
        if_modified_since: header(&request, "if-modified-since"),
        authorization: header(&request, "authorization"),
    });
    let (status, headers, body) = state.answer.clone();
    let mut response =
        (StatusCode::from_u16(status).expect("a valid status"), body).into_response();
    for (name, value) in headers {
        response.headers_mut().insert(
            name,
            HeaderValue::from_str(&value).expect("a valid header value"),
        );
    }
    response
}

// ---------------------------------------------------------------------------
// Helpers of the routes under test
// ---------------------------------------------------------------------------

/// reqwest clients honor `HTTP(S)_PROXY` and `ALL_PROXY`. The stand-in is on
/// loopback and must never be routed through a proxy.
fn ensure_no_proxy_covers_loopback() {
    let loopback = "127.0.0.1,localhost,::1";
    let current = std::env::var("NO_PROXY").unwrap_or_default();
    if current.is_empty() {
        std::env::set_var("NO_PROXY", loopback);
    } else if !current.contains("127.0.0.1") {
        std::env::set_var("NO_PROXY", format!("{current},{loopback}"));
    }
}

type Sent = (StatusCode, serde_json::Value);

/// A router whose account routes reach the stand-in `mock`, with its state.
async fn api_at(mock: &MockGithub, sync_budget_ms: u64) -> (Router, Arc<AppState>) {
    ensure_no_proxy_covers_loopback();
    let state = common::setup_test_state_with_account_fixture(AccountFixture {
        api_base: Some(mock.base.clone()),
        sync_budget_ms,
    })
    .await;
    (routes::create_router(state.clone()), state)
}

async fn send_text(
    app: &Router,
    method: &str,
    uri: &str,
    body: Option<String>,
) -> (StatusCode, String) {
    send_as(app, method, uri, body, "application/json").await
}

/// The same with the content type `content_type`.
async fn send_as(
    app: &Router,
    method: &str,
    uri: &str,
    body: Option<String>,
    content_type: &str,
) -> (StatusCode, String) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", content_type);
    let request = match body {
        Some(body) => request.body(Body::from(body)),
        None => request.body(Body::empty()),
    }
    .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    (status, String::from_utf8_lossy(&bytes).to_string())
}

/// Sends a request and returns its status and its JSON body; a body that is
/// not JSON is kept as a JSON string, so that a failure shows it.
async fn send(app: &Router, method: &str, uri: &str, body: Option<serde_json::Value>) -> Sent {
    let (status, text) = send_text(app, method, uri, body.map(|json| json.to_string())).await;
    let json =
        serde_json::from_str(&text).unwrap_or_else(|_| serde_json::Value::String(text.clone()));
    (status, json)
}

/// Sends a request with `headers` and returns its status, its headers and
/// its raw body — the one helper that reads the avatar, whose answer is no
/// JSON document.
async fn send_raw(
    app: &Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, Vec<(String, String)>, Vec<u8>) {
    let mut request = Request::builder().method(method).uri(uri);
    for (name, value) in headers {
        request = request.header(*name, *value);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let response_headers = response
        .headers()
        .iter()
        .map(|(name, value)| {
            (
                name.as_str().to_string(),
                String::from_utf8_lossy(value.as_bytes()).to_string(),
            )
        })
        .collect();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap()
        .to_vec();
    (status, response_headers, body)
}

/// The value of `name` in `headers`, if the answer carried it.
fn header_of<'a>(headers: &'a [(String, String)], name: &str) -> Option<&'a str> {
    headers
        .iter()
        .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
        .map(|(_, value)| value.as_str())
}

fn account_uri(account_id: &str, suffix: &str) -> String {
    format!("/api/platform-accounts/{account_id}{suffix}")
}

async fn add(app: &Router, platform: &str, token: &str) -> Sent {
    send(
        app,
        "POST",
        "/api/platform-accounts",
        Some(serde_json::json!({ "platform": platform, "token": token })),
    )
    .await
}

async fn sync(app: &Router, account_id: &str, kind: &str) -> Sent {
    send(
        app,
        "POST",
        &account_uri(account_id, &format!("/lists/{kind}/sync")),
        None,
    )
    .await
}

async fn repos(app: &Router, account_id: &str, query: &str) -> Sent {
    send(
        app,
        "GET",
        &account_uri(account_id, &format!("/repos?{query}")),
        None,
    )
    .await
}

fn id_of(account: &serde_json::Value) -> String {
    account["id"].as_str().expect("the account id").to_string()
}

fn assert_error(
    status: StatusCode,
    json: &serde_json::Value,
    expected_status: StatusCode,
    category: &str,
    code: &str,
) {
    assert_eq!(status, expected_status, "{json}");
    assert_eq!(
        json["status"].as_u64(),
        Some(u64::from(expected_status.as_u16()))
    );
    assert_eq!(json["error_category"].as_str(), Some(category), "{json}");
    assert_eq!(json["error_code"].as_str(), Some(code), "{json}");
    let text = json.to_string();
    for secret in [TOKEN, REPLACEMENT_TOKEN] {
        assert!(
            !text.contains(secret),
            "the response carries the token: {text}"
        );
    }
}

/// Rows of `table` that belong to the account: `platform_accounts` is keyed
/// by `id`, its two tables by `account_id`.
async fn rows_of(state: &Arc<AppState>, table: &str, account_id: &str) -> i64 {
    let column = if table == "platform_accounts" {
        "id"
    } else {
        "account_id"
    };
    let sql = format!("SELECT COUNT(*) AS n FROM {table} WHERE {column} = '{account_id}'");
    let row = state
        .db
        .query_one_raw(Statement::from_string(DbBackend::Sqlite, sql))
        .await
        .unwrap()
        .expect("COUNT always answers one row");
    row.try_get("", "n").unwrap()
}

async fn account_rows(state: &Arc<AppState>, account_id: &str) -> [i64; 3] {
    [
        rows_of(state, "platform_accounts", account_id).await,
        rows_of(state, "platform_account_lists", account_id).await,
        rows_of(state, "platform_account_repos", account_id).await,
    ]
}

/// Runs a statement against the account table.
async fn update_account(state: &Arc<AppState>, assignment: &str, account_id: &str) {
    let sql = format!("UPDATE platform_accounts SET {assignment} WHERE id = '{account_id}'");
    state
        .db
        .execute_raw(Statement::from_string(DbBackend::Sqlite, sql))
        .await
        .unwrap();
}

async fn stored_column(state: &Arc<AppState>, column: &str, account_id: &str) -> String {
    let sql = format!("SELECT {column} AS v FROM platform_accounts WHERE id = '{account_id}'");
    let row = state
        .db
        .query_one_raw(Statement::from_string(DbBackend::Sqlite, sql))
        .await
        .unwrap()
        .expect("the account row");
    row.try_get("", "v").unwrap()
}

/// The `remote_id` of an account row: the platform identity the
/// `(platform, remote_id)` conflict key of the account table is built
/// from — what tells one user of a platform from another.
async fn remote_id_of(state: &Arc<AppState>, account_id: &str) -> i64 {
    let sql = format!("SELECT remote_id AS v FROM platform_accounts WHERE id = '{account_id}'");
    let row = state
        .db
        .query_one_raw(Statement::from_string(DbBackend::Sqlite, sql))
        .await
        .unwrap()
        .expect("the account row");
    row.try_get("", "v").unwrap()
}

fn identity(name: &str) -> AccountIdentity {
    AccountIdentity {
        remote_id: 42,
        login: "octocat".to_string(),
        display_name: Some(name.to_string()),
        avatar_url: None,
        profile_url: None,
        account_type: AccountType::User,
    }
}

/// An account stored straight away, without a request to the platform.
async fn stored_account(state: &Arc<AppState>) -> String {
    state
        .account_repo
        .upsert_account(&PlatformAccountUpsert::new(
            "github",
            TOKEN,
            identity("Stored Name"),
        ))
        .await
        .unwrap()
        .id
}

fn entry(remote_id: i64, full_name: &str) -> AccountRepoEntry {
    let (owner, repo) = full_name.split_once('/').expect("owner/repo");
    AccountRepoEntry {
        remote_id,
        owner: owner.to_string(),
        repo: repo.to_string(),
        full_name: full_name.to_string(),
        html_url: format!("https://github.com/{full_name}"),
        description: None,
        is_private: false,
        is_archived: false,
        is_fork: false,
        default_branch: Some("main".to_string()),
        listed_at: Some("2026-12-02T00:00:00Z".to_string()),
    }
}

/// A list snapshot stored straight away.
async fn seed_list(
    state: &Arc<AppState>,
    account_id: &str,
    kind: AccountListKind,
    entries: &[AccountRepoEntry],
) {
    state
        .account_repo
        .replace_list(account_id, kind, SYNCED_AT, entries, false)
        .await
        .unwrap();
}

async fn library_repo(state: &Arc<AppState>, url: &str) -> String {
    state.git_repo.create(url, &[]).await.unwrap().id
}

// ---------------------------------------------------------------------------
// T2-A1: providers
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a1_providers_list_the_platforms_with_an_account_implementation() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);

    let (status, json) = send(&app, "GET", "/api/platform-accounts/providers", None).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(json, serde_json::json!({ "platforms": ["github"] }));
    let expected: Vec<serde_json::Value> = repoharbor_core::platform::account::ACCOUNT_PLATFORMS
        .iter()
        .map(|platform| serde_json::json!(platform))
        .collect();
    assert_eq!(json["platforms"].as_array().unwrap(), &expected);
}

// ---------------------------------------------------------------------------
// T2-A2: adding an account
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a2_adding_an_account_checks_the_token_and_stores_the_account() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    let (status, account) = add(&app, "github", TOKEN).await;

    assert_eq!(status, StatusCode::OK, "{account}");
    assert_eq!(account["platform"], "github");
    assert_eq!(account["login"], "octocat");
    assert_eq!(account["display_name"], "The Octocat");
    assert_eq!(account["lists"], serde_json::json!([]));
    assert!(account["last_verified_at"].is_string(), "{account}");
    assert!(account.get("token").is_none(), "{account}");
    assert!(!account.to_string().contains(TOKEN), "{account}");
    let account_id = id_of(&account);

    // The token is stored, and it reached the platform on every request.
    assert_eq!(
        state.account_repo.get_token(&account_id).await.unwrap(),
        Some(TOKEN.to_string())
    );
    let seen = mock.seen();
    assert_eq!(
        seen.iter().map(Seen::route).collect::<Vec<_>>(),
        [
            ("GET", "/user"),
            ("GET", "/user/starred"),
            ("GET", "/user/subscriptions"),
        ],
        "the three requests of the contract, in its order, each once"
    );
    for request in &seen {
        assert_eq!(
            request.authorization.as_deref(),
            Some(format!("Bearer {TOKEN}").as_str())
        );
    }
    assert_eq!(
        seen[1].accept.as_deref(),
        Some("application/vnd.github.star+json")
    );
    assert_eq!(seen[1].page, Some(1));
    assert_eq!(
        seen[2].accept.as_deref(),
        Some("application/vnd.github+json")
    );
    assert_eq!(seen[2].page, Some(1));

    // The list of accounts returns the same public account.
    let (status, listed) = send(&app, "GET", "/api/platform-accounts", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(listed, serde_json::json!([account]));
    assert_eq!(account_rows(&state, &account_id).await, [1, 0, 0]);
}

#[tokio::test]
async fn a2_adding_an_existing_account_updates_its_token_and_profile() {
    let replacement = format!("Bearer {REPLACEMENT_TOKEN}");
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" if seen.authorization.as_deref() == Some(replacement.as_str()) => {
            user(42, "octocat", "A New Name")
        }
        "/user" => user(42, "octocat", "The Octocat"),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    let (first_status, first) = add(&app, "github", TOKEN).await;
    let (second_status, second) = add(&app, "github", REPLACEMENT_TOKEN).await;

    assert_eq!(first_status, StatusCode::OK, "{first}");
    assert_eq!(second_status, StatusCode::OK, "{second}");
    assert_eq!(id_of(&second), id_of(&first), "the account keeps its id");
    assert_eq!(second["created_at"], first["created_at"]);
    assert_eq!(second["display_name"], "A New Name");
    let accounts = state.account_repo.list_accounts().await.unwrap();
    assert_eq!(accounts.len(), 1, "no second account");
    assert_eq!(
        state
            .account_repo
            .get_token(&id_of(&second))
            .await
            .unwrap()
            .as_deref(),
        Some(REPLACEMENT_TOKEN)
    );
}

/// MA-A1 and MA-A7: a pasted token of a second, different user adds a
/// second account of the same platform. The account table is keyed by
/// `(platform, remote_id)`, so a user it has never seen — another remote
/// id — is a row of their own, and the two accounts coexist; only the
/// same user coming back updates the row (the test above).
#[tokio::test]
async fn a2_adding_a_second_user_of_the_platform_adds_a_second_account() {
    let second = format!("Bearer {SECOND_TOKEN}");
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" if seen.authorization.as_deref() == Some(second.as_str()) => {
            user(43, "hubot", "Hubot")
        }
        "/user" => user(42, "octocat", "The Octocat"),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    // Two pasted tokens, one of each of two different users.
    let (first_status, first) = add(&app, "github", TOKEN).await;
    let (second_status, second_account) = add(&app, "github", SECOND_TOKEN).await;
    assert_eq!(first_status, StatusCode::OK, "{first}");
    assert_eq!(second_status, StatusCode::OK, "{second_account}");

    // The second user got an account of their own, not an update of the
    // first one.
    assert_ne!(
        id_of(&second_account),
        id_of(&first),
        "the accounts are distinct rows"
    );
    assert_eq!(first["login"], "octocat");
    assert_eq!(second_account["login"], "hubot");
    assert_eq!(second_account["display_name"], "Hubot");

    // The rows coexist, each with its own token.
    let accounts = state.account_repo.list_accounts().await.unwrap();
    assert_eq!(
        accounts.len(),
        2,
        "the two accounts of one platform coexist"
    );
    assert_eq!(
        state
            .account_repo
            .get_token(&id_of(&first))
            .await
            .unwrap()
            .as_deref(),
        Some(TOKEN)
    );
    assert_eq!(
        state
            .account_repo
            .get_token(&id_of(&second_account))
            .await
            .unwrap()
            .as_deref(),
        Some(SECOND_TOKEN)
    );

    // Different users: the remote ids the conflict key is built from
    // differ, so neither upsert met the other's row.
    assert_ne!(
        remote_id_of(&state, &id_of(&first)).await,
        remote_id_of(&state, &id_of(&second_account)).await,
        "the two accounts belong to two different users"
    );

    // The list the section reads holds both.
    let (status, listed) = send(&app, "GET", "/api/platform-accounts", None).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        listed.as_array().map(Vec::len),
        Some(2),
        "the accounts list holds both: {listed}"
    );
}

// ---------------------------------------------------------------------------
// T2-A3: failures of adding leave nothing behind
// ---------------------------------------------------------------------------

/// Nothing is stored whichever request the platform refuses; `failing` is
/// the path of the refusing endpoint.
async fn refused_add(failing: &'static str, answer: Answer) -> Sent {
    let mock = MockGithub::start(move |seen| {
        if seen.path == failing {
            answer.clone()
        } else if seen.path == "/user" {
            user(42, "octocat", "The Octocat")
        } else {
            Answer::ok(serde_json::json!([]))
        }
    })
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    let sent = add(&app, "github", TOKEN).await;

    assert!(
        state.account_repo.list_accounts().await.unwrap().is_empty(),
        "a refused token must not be stored"
    );
    sent
}

#[tokio::test]
async fn a3_a_token_the_platform_rejects_is_not_stored() {
    let (status, json) = refused_add("/user", Answer::refused(401)).await;
    assert_error(
        status,
        &json,
        StatusCode::UNAUTHORIZED,
        "auth",
        "account_invalid_token",
    );
    assert_eq!(json["error"], "The platform rejected the access token");
}

#[tokio::test]
async fn a3_a_token_without_list_permissions_is_not_stored() {
    for refusing in ["/user/starred", "/user/subscriptions"] {
        let (status, json) = refused_add(refusing, Answer::refused(403)).await;
        assert_error(
            status,
            &json,
            StatusCode::FORBIDDEN,
            "auth",
            "account_insufficient_permissions",
        );
        assert_eq!(
            json["error"],
            "The access token is missing required permissions"
        );
    }
}

#[tokio::test]
async fn a3_a_rate_limited_request_is_reported_whichever_request_it_is() {
    for refusing in ["/user", "/user/starred", "/user/subscriptions"] {
        let (status, json) = refused_add(
            refusing,
            Answer::refused(429).with_header("retry-after", "7".to_string()),
        )
        .await;
        assert_error(
            status,
            &json,
            StatusCode::TOO_MANY_REQUESTS,
            "rate_limit",
            "account_rate_limited",
        );
        let message = json["error"].as_str().unwrap();
        assert!(
            message.starts_with("API rate limit exceeded, resets at ")
                && message.ends_with("(in 7 seconds)"),
            "{message}"
        );
        // The reset time is an RFC 3339 timestamp about seven seconds away.
        let resets_at = message
            .trim_start_matches("API rate limit exceeded, resets at ")
            .trim_end_matches(" (in 7 seconds)");
        let resets_at = chrono::DateTime::parse_from_rfc3339(resets_at).unwrap();
        let seconds = (resets_at.with_timezone(&chrono::Utc) - chrono::Utc::now()).num_seconds();
        assert!((5..=8).contains(&seconds), "{message}");
    }
}

#[tokio::test]
async fn a3_a_rate_limit_without_a_reset_time_says_so() {
    let (status, json) = refused_add("/user", Answer::refused(429)).await;
    assert_error(
        status,
        &json,
        StatusCode::TOO_MANY_REQUESTS,
        "rate_limit",
        "account_rate_limited",
    );
    assert_eq!(json["error"], "API rate limit exceeded, reset time unknown");
}

#[tokio::test]
async fn a3_a_secondary_rate_limit_is_a_rate_limit_too() {
    let (status, json) = refused_add(
        "/user/starred",
        Answer::refused(403).with_header("x-ratelimit-remaining", "0".to_string()),
    )
    .await;
    assert_error(
        status,
        &json,
        StatusCode::TOO_MANY_REQUESTS,
        "rate_limit",
        "account_rate_limited",
    );
}

#[tokio::test]
async fn a3_a_server_error_of_the_platform_is_reported_as_unreachable() {
    for status_code in [500, 503] {
        let (status, json) = refused_add("/user", Answer::refused(status_code)).await;
        assert_error(
            status,
            &json,
            StatusCode::BAD_GATEWAY,
            "network",
            "account_upstream_unavailable",
        );
        assert_eq!(json["error"], "Could not reach the platform");
    }
}

#[tokio::test]
async fn a3_a_closed_platform_is_reported_as_unreachable() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    mock.stop();

    let (status, json) = add(&app, "github", TOKEN).await;

    assert_error(
        status,
        &json,
        StatusCode::BAD_GATEWAY,
        "network",
        "account_upstream_unavailable",
    );
    assert!(state.account_repo.list_accounts().await.unwrap().is_empty());
}

#[tokio::test]
async fn a3_an_unexpected_status_is_reported_with_its_number() {
    let (status, json) = refused_add("/user", Answer::refused(404)).await;
    assert_error(
        status,
        &json,
        StatusCode::BAD_GATEWAY,
        "server",
        "account_unexpected_response",
    );
    assert_eq!(
        json["error"],
        "Unexpected response from the platform (HTTP 404)"
    );
}

// ---------------------------------------------------------------------------
// T2-A4: an unsupported platform
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a4_an_unsupported_platform_is_refused_without_asking_the_platform() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    let (status, json) = add(&app, "gitlab", TOKEN).await;

    assert_error(
        status,
        &json,
        StatusCode::BAD_REQUEST,
        "validation",
        "account_platform_unsupported",
    );
    assert_eq!(
        json["error"],
        "Account support is not available for platform 'gitlab'"
    );
    assert!(mock.seen().is_empty(), "no request reached the platform");
    assert!(state.account_repo.list_accounts().await.unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// What the route says and logs about a platform this build does not know
// ---------------------------------------------------------------------------

/// Every `tracing` event of the thread it is installed on, one line each:
/// the level, the message and every field.
#[derive(Clone, Default)]
struct LogLines(Arc<StdMutex<Vec<String>>>);

impl LogLines {
    /// Captures the events of the current thread until the guard is dropped.
    fn install(&self) -> tracing::subscriber::DefaultGuard {
        tracing::subscriber::set_default(tracing_subscriber::registry().with(self.clone()))
    }

    fn lines(&self) -> Vec<String> {
        self.0.lock().unwrap().clone()
    }
}

impl<S> tracing_subscriber::Layer<S> for LogLines
where
    S: tracing::Subscriber + for<'a> tracing_subscriber::registry::LookupSpan<'a>,
{
    fn on_event(
        &self,
        event: &tracing::Event<'_>,
        _context: tracing_subscriber::layer::Context<'_, S>,
    ) {
        let mut text = format!("[{}]", event.metadata().level());
        event.record(&mut EventText { text: &mut text });
        self.0.lock().unwrap().push(text);
    }
}

/// Appends the fields of an event to a line.
struct EventText<'a> {
    text: &'a mut String,
}

impl tracing::field::Visit for EventText<'_> {
    fn record_str(&mut self, field: &tracing::field::Field, value: &str) {
        self.add(field.name(), value);
    }

    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        self.add(field.name(), &format!("{value:?}"));
    }
}

impl EventText<'_> {
    fn add(&mut self, name: &str, value: &str) {
        // A message recorded through `Debug` carries surrounding quotes.
        if name == "message" {
            self.text.push(' ');
            self.text.push_str(value.trim_matches('"'));
        } else {
            self.text.push_str(&format!(" {name}={value}"));
        }
    }
}

/// A token in the wrong field.
const PASTED_AS_PLATFORM: &str = "ghp_SecretPastedIntoThePlatformField0123456789";

#[tokio::test]
async fn a4_a_platform_this_build_does_not_know_is_neither_answered_nor_logged() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let logs = LogLines::default();
    let capture = logs.install();

    let with_token =
        |platform: serde_json::Value| serde_json::json!({ "platform": platform, "token": TOKEN });
    // None of these is the name of a platform this build knows, however much
    // a value may look like one.
    let name_shaped = "a".repeat(32);
    let short_fragment = "ghp_shortfragment1";
    let unknown = [
        with_token(serde_json::json!(PASTED_AS_PLATFORM)),
        with_token(serde_json::json!(name_shaped)),
        with_token(serde_json::json!(short_fragment)),
        with_token(serde_json::json!("GitHub")),
        with_token(serde_json::json!("git hub")),
        with_token(serde_json::json!({ "token": PASTED_AS_PLATFORM })),
    ];
    let mut answers = Vec::new();
    for body in &unknown {
        let answer = send(&app, "POST", "/api/platform-accounts", Some(body.clone())).await;
        answers.push(answer);
    }
    // A platform this build knows but that has no account implementation is
    // still named.
    let named = send(
        &app,
        "POST",
        "/api/platform-accounts",
        Some(with_token(serde_json::json!("gitlab"))),
    )
    .await;
    drop(capture);

    for (status, json) in &answers {
        assert_error(
            *status,
            json,
            StatusCode::BAD_REQUEST,
            "validation",
            "account_platform_unsupported",
        );
        assert_eq!(
            json["error"], "Account support is not available for platform 'unknown'",
            "{json}"
        );
        let text = json.to_string();
        for value in [
            PASTED_AS_PLATFORM,
            name_shaped.as_str(),
            short_fragment,
            "GitHub",
        ] {
            assert!(
                !text.contains(value),
                "the answer repeats the value that came in: {text}"
            );
        }
    }
    assert_error(
        named.0,
        &named.1,
        StatusCode::BAD_REQUEST,
        "validation",
        "account_platform_unsupported",
    );
    assert_eq!(
        named.1["error"],
        "Account support is not available for platform 'gitlab'"
    );

    let lines = logs.lines();
    // How many times the refusal was logged for `platform`.
    let refusals = |platform: &str| {
        lines
            .iter()
            .filter(|line| {
                line.contains("platform_accounts: no account client for the platform")
                    && line.contains(&format!("platform={platform}"))
            })
            .count()
    };
    assert_eq!(
        refusals("unknown"),
        unknown.len(),
        "every value that is not a known platform is logged as the same placeholder: {lines:?}"
    );
    assert_eq!(
        refusals("gitlab"),
        1,
        "a known platform is logged by its name: {lines:?}"
    );
    for line in &lines {
        assert!(
            !line.contains(PASTED_AS_PLATFORM)
                && !line.contains(TOKEN)
                && !line.contains(short_fragment),
            "the log repeats a value that came in: {line}"
        );
    }

    assert!(mock.seen().is_empty(), "no request reached the platform");
    assert!(state.account_repo.list_accounts().await.unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// T2-A5: verifying an account
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a5_verifying_an_account_refreshes_its_profile_and_verification_time() {
    let new_name = Arc::new(AtomicBool::new(false));
    let new_name_for_plan = new_name.clone();
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" if new_name_for_plan.load(Ordering::SeqCst) => user(42, "octocat", "A New Name"),
        "/user" => user(42, "octocat", "The Octocat"),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let (_, account) = add(&app, "github", TOKEN).await;
    let account_id = id_of(&account);
    update_account(
        &state,
        "last_verified_at = '2020-01-01 00:00:00'",
        &account_id,
    )
    .await;
    new_name.store(true, Ordering::SeqCst);

    let (status, verified) = send(&app, "POST", &account_uri(&account_id, "/verify"), None).await;

    assert_eq!(status, StatusCode::OK, "{verified}");
    assert_eq!(verified["id"].as_str(), Some(account_id.as_str()));
    assert_eq!(verified["display_name"], "A New Name");
    let last_verified_at = stored_column(&state, "last_verified_at", &account_id).await;
    let verified_at = chrono::NaiveDateTime::parse_from_str(&last_verified_at, "%Y-%m-%d %H:%M:%S")
        .expect("the stored format");
    assert!(
        (chrono::Utc::now().naive_utc() - verified_at)
            .num_seconds()
            .abs()
            <= 5,
        "{last_verified_at} is not the time of this verification"
    );
}

#[tokio::test]
async fn a5_a_refused_verification_leaves_the_stored_token_and_profile_alone() {
    let refusing = Arc::new(AtomicBool::new(false));
    let refusing_for_plan = refusing.clone();
    let mock = MockGithub::start(move |seen| {
        if seen.path != "/user" {
            Answer::ok(serde_json::json!([]))
        } else if refusing_for_plan.load(Ordering::SeqCst) {
            Answer::refused(401)
        } else {
            user(42, "octocat", "The Octocat")
        }
    })
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let (_, account) = add(&app, "github", TOKEN).await;
    let account_id = id_of(&account);
    update_account(
        &state,
        "last_verified_at = '2020-01-01 00:00:00'",
        &account_id,
    )
    .await;
    refusing.store(true, Ordering::SeqCst);

    let (status, json) = send(&app, "POST", &account_uri(&account_id, "/verify"), None).await;

    assert_error(
        status,
        &json,
        StatusCode::UNAUTHORIZED,
        "auth",
        "account_invalid_token",
    );
    let stored = state
        .account_repo
        .get_account(&account_id)
        .await
        .unwrap()
        .expect("the account is still there");
    assert_eq!(stored.display_name.as_deref(), Some("The Octocat"));
    assert_eq!(
        stored.last_verified_at.as_deref(),
        Some("2020-01-01 00:00:00"),
        "a refused verification is not a verification"
    );
    assert_eq!(
        state.account_repo.get_token(&account_id).await.unwrap(),
        Some(TOKEN.to_string()),
        "a refused verification does not touch the stored token"
    );
}

// ---------------------------------------------------------------------------
// T2-A6: deleting an account
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a6_deleting_an_account_removes_its_lists_and_snapshots() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        vec![Answer::ok(list_page(AccountListKind::Starred, 1, 2))],
        vec![Answer::ok(list_page(AccountListKind::Watched, 101, 3))],
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let (_, account) = add(&app, "github", TOKEN).await;
    let account_id = id_of(&account);
    assert_eq!(sync(&app, &account_id, "starred").await.0, StatusCode::OK);
    assert_eq!(sync(&app, &account_id, "watched").await.0, StatusCode::OK);
    assert_eq!(account_rows(&state, &account_id).await, [1, 2, 5]);

    let (status, json) = send(&app, "DELETE", &account_uri(&account_id, ""), None).await;

    assert_eq!(status, StatusCode::OK, "{json}");
    assert_eq!(json, serde_json::json!({ "status": "ok" }));
    assert_eq!(account_rows(&state, &account_id).await, [0, 0, 0]);
    assert!(state.account_repo.list_accounts().await.unwrap().is_empty());

    let (status, json) = send(&app, "DELETE", &account_uri(&account_id, ""), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{json}");
    assert_eq!(json["error_category"], "not_found");
}

// ---------------------------------------------------------------------------
// T2-A7: syncing a list
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a7_a_sync_reads_every_page_and_replaces_the_snapshot() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        vec![
            with_next(Answer::ok(list_page(AccountListKind::Starred, 1, 100)), 2),
            Answer::ok(list_page(AccountListKind::Starred, 101, 3)),
        ],
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let (_, account) = add(&app, "github", TOKEN).await;
    let account_id = id_of(&account);
    let requests_before = mock.seen().len();

    let (status, synced) = sync(&app, &account_id, "starred").await;

    assert_eq!(status, StatusCode::OK, "{synced}");
    assert_eq!(synced["list_kind"], "starred");
    assert_eq!(synced["item_count"], 103);
    assert_eq!(synced["truncated"], false);
    assert_eq!(synced["synced_at"].as_str().map(str::len), Some(19));
    let seen = mock.seen();
    let pages: Vec<(&str, Option<u32>)> = seen[requests_before..]
        .iter()
        .map(|seen| (seen.path.as_str(), seen.page))
        .collect();
    assert_eq!(
        pages,
        [("/user/starred", Some(1)), ("/user/starred", Some(2))],
        "page 1, then page 2, and nothing after the page without a next one"
    );
    assert_eq!(
        rows_of(&state, "platform_account_repos", &account_id).await,
        103
    );

    // The account reports the new state of its list.
    let (_, listed) = send(&app, "GET", "/api/platform-accounts", None).await;
    assert_eq!(listed[0]["lists"][0]["item_count"], 103);
    assert_eq!(listed[0]["lists"][0]["truncated"], false);
}

/// Adds the account and syncs the starred list once, so that a later sync
/// has a snapshot it must keep. Returns the account id.
async fn synced_account(app: &Router) -> String {
    let (_, account) = add(app, "github", TOKEN).await;
    let account_id = id_of(&account);
    let (status, synced) = sync(app, &account_id, "starred").await;
    assert_eq!(status, StatusCode::OK, "{synced}");
    assert_eq!(
        synced["item_count"], 2,
        "two rows make up the snapshot to keep"
    );
    account_id
}

fn snapshot_names(page: &serde_json::Value) -> Vec<String> {
    page["items"]
        .as_array()
        .expect("the items of the page")
        .iter()
        .map(|item| item["full_name"].as_str().unwrap().to_string())
        .collect()
}

#[tokio::test]
async fn a7_a_page_that_fails_keeps_the_previous_snapshot() {
    let failing = Arc::new(AtomicBool::new(false));
    let failing_for_plan = failing.clone();
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" => user(42, "octocat", "The Octocat"),
        "/user/starred" if seen.page == Some(2) && failing_for_plan.load(Ordering::SeqCst) => {
            Answer::refused(500)
        }
        // Page 1 is full and announces page 2, which is empty.
        "/user/starred" if seen.page == Some(2) => Answer::ok(serde_json::json!([])),
        "/user/starred" => with_next(Answer::ok(list_page(AccountListKind::Starred, 1, 100)), 2),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    let (app, _state) = api_at(&mock, 60_000).await;
    let account_id = id_of(&add(&app, "github", TOKEN).await.1);
    let (status, synced) = sync(&app, &account_id, "starred").await;
    assert_eq!(status, StatusCode::OK, "{synced}");
    assert_eq!(
        synced["item_count"], 100,
        "a full page and an empty second one"
    );

    let (before_status, before) = repos(&app, &account_id, "list=starred").await;
    assert_eq!(before_status, StatusCode::OK);
    assert_eq!(snapshot_names(&before).len(), 100, "{before}");
    failing.store(true, Ordering::SeqCst);

    let (status, json) = sync(&app, &account_id, "starred").await;

    assert_error(
        status,
        &json,
        StatusCode::BAD_GATEWAY,
        "network",
        "account_upstream_unavailable",
    );
    let (after_status, after) = repos(&app, &account_id, "list=starred").await;
    assert_eq!(after_status, StatusCode::OK);
    assert_eq!(snapshot_names(&after), snapshot_names(&before));
    assert_eq!(after["total"], 100);
    assert_eq!(after["synced_at"], before["synced_at"]);
    // The failing page was asked once for this sync and not retried.
    let asked = mock
        .seen()
        .iter()
        .filter(|seen| seen.path == "/user/starred" && seen.page == Some(2))
        .count();
    assert_eq!(asked, 2, "page 2: once for each of the two syncs");
}

#[tokio::test]
async fn a7_a_budget_that_runs_out_times_out_and_keeps_the_previous_snapshot() {
    let hanging = Arc::new(AtomicBool::new(false));
    let hanging_for_plan = hanging.clone();
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" => user(42, "octocat", "The Octocat"),
        "/user/starred" if hanging_for_plan.load(Ordering::SeqCst) => Answer::Hang,
        "/user/starred" => Answer::ok(list_page(AccountListKind::Starred, 1, 2)),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    // Small enough to fail fast, large enough for a request to reach the
    // stand-in while the budget is in force.
    let (app, _state) = api_at(&mock, 500).await;
    let account_id = synced_account(&app).await;
    let before = repos(&app, &account_id, "list=starred").await.1;
    assert_eq!(snapshot_names(&before).len(), 2);
    hanging.store(true, Ordering::SeqCst);

    let started = std::time::Instant::now();
    let (status, json) = sync(&app, &account_id, "starred").await;
    let elapsed = started.elapsed();

    assert_error(
        status,
        &json,
        StatusCode::GATEWAY_TIMEOUT,
        "timeout",
        "account_timeout",
    );
    assert_eq!(json["error"], "The platform did not respond in time");
    assert!(
        elapsed >= Duration::from_millis(400) && elapsed < Duration::from_secs(5),
        "the sync must take its budget and no longer: {elapsed:?}"
    );
    let after = repos(&app, &account_id, "list=starred").await.1;
    assert_eq!(snapshot_names(&after), snapshot_names(&before));
    assert_eq!(after["synced_at"], before["synced_at"]);
}

#[tokio::test]
async fn a7_the_page_limit_marks_the_snapshot_as_truncated() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        full_pages(AccountListKind::Starred, 100, true),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let (_, account) = add(&app, "github", TOKEN).await;
    let account_id = id_of(&account);
    let requests_before = mock.seen().len();

    let (status, synced) = sync(&app, &account_id, "starred").await;

    assert_eq!(status, StatusCode::OK, "{synced}");
    assert_eq!(synced["item_count"], 10_000);
    assert_eq!(
        synced["truncated"], true,
        "the platform announced more after page 100"
    );
    let starred_pages = mock.seen()[requests_before..]
        .iter()
        .filter(|seen| seen.path == "/user/starred")
        .count();
    assert_eq!(starred_pages, 100, "the sync stops at the page limit");
    assert_eq!(
        rows_of(&state, "platform_account_repos", &account_id).await,
        10_000
    );
}

#[tokio::test]
async fn a7_a_full_last_page_without_a_next_one_is_not_truncated() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        full_pages(AccountListKind::Starred, 100, false),
        Vec::new(),
    ))
    .await;
    let (app, _state) = api_at(&mock, 60_000).await;
    let account_id = id_of(&add(&app, "github", TOKEN).await.1);

    let (status, synced) = sync(&app, &account_id, "starred").await;

    assert_eq!(status, StatusCode::OK, "{synced}");
    assert_eq!(synced["item_count"], 10_000);
    assert_eq!(synced["truncated"], false);
}

// ---------------------------------------------------------------------------
// T2-A8 and T2-A9: reading a list
// ---------------------------------------------------------------------------

/// An account whose star list holds five repositories, three of which the
/// library holds: `octocat/Hello` in dock D through a library row whose
/// spelling differs only in letter case, `octocat/World` in another dock
/// and `acme/Widget` in no dock.
struct Library {
    state: Arc<AppState>,
    account_id: String,
    dock: String,
    hello_id: String,
    world_id: String,
    widget_id: String,
    // The dock folders have to outlive the docks.
    _folders: Vec<tempfile::TempDir>,
}

async fn library() -> Library {
    let state = common::setup_test_state().await;
    let account_id = stored_account(&state).await;
    seed_list(
        &state,
        &account_id,
        AccountListKind::Starred,
        &[
            entry(1, "octocat/Hello"),
            entry(2, "octocat/World"),
            entry(3, "acme/Widget"),
            entry(4, "acme/Gadget"),
            entry(5, "acme/Fresh"),
        ],
    )
    .await;

    let folder_d = tempfile::tempdir().unwrap();
    let folder_e = tempfile::tempdir().unwrap();
    let dock = state
        .dock_repo
        .create(
            "dock-d",
            folder_d.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap()
        .id;
    let other_dock = state
        .dock_repo
        .create(
            "dock-e",
            folder_e.path().to_str().unwrap(),
            "{owner}/{repo}/{type}",
        )
        .await
        .unwrap()
        .id;
    let hello_id = library_repo(&state, "https://github.com/OCTOCAT/hello.git").await;
    state.git_repo.add_to_dock(&dock, &hello_id).await.unwrap();
    let world_id = library_repo(&state, "https://github.com/octocat/world.git").await;
    state
        .git_repo
        .add_to_dock(&other_dock, &world_id)
        .await
        .unwrap();
    let widget_id = library_repo(&state, "https://github.com/acme/widget.git").await;

    Library {
        state,
        account_id,
        dock,
        hello_id,
        world_id,
        widget_id,
        _folders: vec![folder_d, folder_e],
    }
}

fn against_dock(library: &Library, extra: &str) -> String {
    format!("list=starred&dock_id={}{extra}", library.dock)
}

fn row_of<'a>(page: &'a serde_json::Value, full_name: &str) -> &'a serde_json::Value {
    page["items"]
        .as_array()
        .expect("the items of the page")
        .iter()
        .find(|item| item["full_name"] == full_name)
        .unwrap_or_else(|| panic!("{full_name} is not in {page}"))
}

/// The counts of the list of [`library`]: two rows are in no library, one is
/// in the dock, one in another dock and one in no dock at all.
fn all_counts() -> serde_json::Value {
    serde_json::json!({
        "new": 2,
        "in_dock": 1,
        "in_other_dock": 1,
        "not_in_dock": 1,
    })
}

#[tokio::test]
async fn a8_against_a_dock_every_row_says_where_the_library_holds_it() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    let (status, page) = repos(&app, &library.account_id, &against_dock(&library, "")).await;

    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(page["counts"], all_counts(), "{page}");
    assert_eq!(page["total"], 5);
    assert_eq!(page["items"].as_array().unwrap().len(), 5);

    let hello = row_of(&page, "octocat/Hello");
    assert_eq!(hello["state"], "in_dock", "{hello}");
    assert_eq!(hello["in_dock"], true);
    assert_eq!(hello["repo_id"], library.hello_id.as_str(), "{hello}");

    let world = row_of(&page, "octocat/World");
    assert_eq!(world["state"], "in_other_dock", "{world}");
    assert_eq!(world["in_dock"], false);
    assert_eq!(world["repo_id"], library.world_id.as_str());

    let widget = row_of(&page, "acme/Widget");
    assert_eq!(widget["state"], "not_in_dock", "{widget}");
    assert_eq!(widget["in_dock"], false);
    assert_eq!(widget["repo_id"], library.widget_id.as_str());

    for fresh in ["acme/Gadget", "acme/Fresh"] {
        let row = row_of(&page, fresh);
        assert_eq!(row["state"], "new", "{row}");
        assert_eq!(row["in_dock"], false);
        assert!(row["repo_id"].is_null(), "{row}");
    }
}

#[tokio::test]
async fn a8_without_a_dock_the_library_rows_are_in_the_library() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    let (status, page) = repos(&app, &library.account_id, "list=starred").await;

    assert_eq!(status, StatusCode::OK, "{page}");
    assert!(page["counts"].is_null(), "no dock, no counts: {page}");
    for (name, repo_id) in [
        ("octocat/Hello", &library.hello_id),
        ("octocat/World", &library.world_id),
        ("acme/Widget", &library.widget_id),
    ] {
        let row = row_of(&page, name);
        assert_eq!(row["state"], "in_library", "{row}");
        assert!(row["in_dock"].is_null(), "{row}");
        assert_eq!(row["repo_id"], repo_id.as_str());
    }
    for name in ["acme/Gadget", "acme/Fresh"] {
        let row = row_of(&page, name);
        assert_eq!(row["state"], "new", "{row}");
        assert!(row["in_dock"].is_null(), "{row}");
        assert!(row["repo_id"].is_null(), "{row}");
    }
}

#[tokio::test]
async fn a9_counts_cover_the_whole_list_whatever_the_search_term() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    // The wrong case on purpose: the match ignores case.
    let (status, page) = repos(
        &app,
        &library.account_id,
        &against_dock(&library, "&q=FRESH"),
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(snapshot_names(&page), ["acme/Fresh"]);
    assert_eq!(page["total"], 1, "{page}");
    assert_eq!(
        page["counts"],
        all_counts(),
        "the counts ignore the search term"
    );
}

#[tokio::test]
async fn a9_only_actionable_keeps_the_rows_that_can_be_added() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    let (_, page) = repos(
        &app,
        &library.account_id,
        &against_dock(&library, "&only_actionable=true"),
    )
    .await;

    assert_eq!(page["total"], 3, "{page}");
    assert_eq!(
        snapshot_names(&page),
        ["acme/Fresh", "acme/Gadget", "acme/Widget"],
        "the rows in state new or not_in_dock, newest first and by name"
    );
    assert_eq!(page["counts"], all_counts(), "the counts ignore the filter");

    // Without a dock nothing is actionable and the filter is ignored.
    let (_, page) = repos(
        &app,
        &library.account_id,
        "list=starred&only_actionable=true",
    )
    .await;
    assert_eq!(page["total"], 5, "{page}");
    assert!(page["counts"].is_null());

    let (_, page) = repos(
        &app,
        &library.account_id,
        &against_dock(&library, "&only_actionable=false"),
    )
    .await;
    assert_eq!(page["total"], 5);
}

#[tokio::test]
async fn a9_a_missing_or_invalid_list_is_rejected() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());
    let account_id = &library.account_id;

    for (query, message) in [
        ("", "Invalid list kind ''"),
        ("list=stars", "Invalid list kind 'stars'"),
        ("list=Starred", "Invalid list kind 'Starred'"),
    ] {
        let (status, json) = repos(&app, account_id, query).await;
        assert_error(
            status,
            &json,
            StatusCode::BAD_REQUEST,
            "validation",
            "account_invalid_list_kind",
        );
        assert_eq!(json["error"], message);
    }

    // The kind of the sync path is checked the same way.
    let (status, json) = sync(&app, account_id, "stars").await;
    assert_error(
        status,
        &json,
        StatusCode::BAD_REQUEST,
        "validation",
        "account_invalid_list_kind",
    );
    assert_eq!(json["error"], "Invalid list kind 'stars'");
}

#[tokio::test]
async fn a9_a_query_parameter_of_the_wrong_shape_is_refused_by_the_framework() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    // `limit` is not a number. The framework answers before the route runs:
    // a plain 400 without an error code, as on every other route.
    let (status, text) = send_text(
        &app,
        "GET",
        &account_uri(&library.account_id, "/repos?list=starred&limit=abc"),
        None,
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert!(!text.contains("error_code"), "{text}");
    assert!(
        text.starts_with("Failed to deserialize query string"),
        "{text}"
    );
}

#[tokio::test]
async fn a9_the_page_size_is_capped_at_five_hundred() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state.clone());
    let account_id = stored_account(&state).await;
    let entries: Vec<AccountRepoEntry> = (0..501)
        .map(|number| entry(1_000 + number, &format!("bulk/repo-{number:04}")))
        .collect();
    seed_list(&state, &account_id, AccountListKind::Starred, &entries).await;

    let (status, page) = repos(&app, &account_id, "list=starred&limit=1000").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(page["items"].as_array().unwrap().len(), 500, "{page}");
    assert_eq!(page["limit"], 500, "the limit is cut to 500");
    assert_eq!(page["offset"], 0);
    assert_eq!(page["total"], 501);

    let (_, page) = repos(&app, &account_id, "list=starred&limit=1000&offset=500").await;
    assert_eq!(page["items"].as_array().unwrap().len(), 1);

    // The defaults are 100 rows from the first one.
    let (_, page) = repos(&app, &account_id, "list=starred").await;
    assert_eq!(page["items"].as_array().unwrap().len(), 100);
    assert_eq!(page["limit"], 100);
    assert_eq!(page["offset"], 0);

    let (_, page) = repos(&app, &account_id, "list=starred&limit=7&offset=3").await;
    assert_eq!(page["items"].as_array().unwrap().len(), 7);
    assert_eq!(page["offset"], 3);
    assert_eq!(page["limit"], 7);
}

#[tokio::test]
async fn a9_a_list_that_was_never_synced_is_an_empty_page() {
    let library = library().await;
    let app = routes::create_router(library.state.clone());

    // Only the star list of this account was ever written.
    let (status, page) = repos(
        &app,
        &library.account_id,
        &format!("list=watched&dock_id={}", library.dock),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{page}");
    assert_eq!(
        page,
        serde_json::json!({
            "items": [],
            "total": 0,
            "offset": 0,
            "limit": 100,
            "counts": null,
            "synced_at": null,
            "truncated": false,
        })
    );

    // A synced list reports when it was synced.
    let (_, page) = repos(&app, &library.account_id, "list=starred").await;
    assert_eq!(page["synced_at"], SYNCED_AT);
    assert_eq!(page["truncated"], false);
}

// ---------------------------------------------------------------------------
// T2-A10: a missing account
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a10_operations_on_a_missing_account_are_not_found() {
    let state = common::setup_test_state().await;
    let app = routes::create_router(state);
    let missing = "00000000-0000-4000-8000-000000000000";

    let (status, json) = send(&app, "POST", &account_uri(missing, "/verify"), None).await;
    assert_missing_account(status, &json);

    let (status, json) = sync(&app, missing, "starred").await;
    assert_missing_account(status, &json);

    let (status, json) = repos(&app, missing, "list=starred").await;
    assert_missing_account(status, &json);
}

fn assert_missing_account(status: StatusCode, json: &serde_json::Value) {
    assert_eq!(status, StatusCode::NOT_FOUND, "{json}");
    assert_eq!(json["error_category"], "not_found", "{json}");
    assert!(
        json.get("error_code").is_none(),
        "a missing account has no code"
    );
}

// ---------------------------------------------------------------------------
// T2-A11: one account operation at a time
// ---------------------------------------------------------------------------

/// An account whose star sync is running and is held by the stand-in on its
/// first page, until `release` on its gate is signalled. The sync is still
/// running when the fixture is returned.
struct HeldSync {
    state: Arc<AppState>,
    account_id: String,
    gate: Arc<Gate>,
    sync: tokio::task::JoinHandle<Sent>,
}

impl HeldSync {
    /// A delete request for the account, started now and left running.
    fn delete(&self) -> tokio::task::JoinHandle<Sent> {
        let app = routes::create_router(self.state.clone());
        let account_id = self.account_id.clone();
        tokio::spawn(async move { send(&app, "DELETE", &account_uri(&account_id, ""), None).await })
    }
}

async fn held_sync() -> HeldSync {
    let held = Arc::new(AtomicBool::new(false));
    let gate = Arc::new(Gate::default());
    let held_for_plan = held.clone();
    let gate_for_plan = gate.clone();
    let mock = MockGithub::start(move |seen| match seen.path.as_str() {
        "/user" => user(42, "octocat", "The Octocat"),
        "/user/starred" if held_for_plan.load(Ordering::SeqCst) => Answer::Held {
            gate: gate_for_plan.clone(),
            then: Box::new(Answer::ok(list_page(AccountListKind::Starred, 1, 2))),
        },
        "/user/starred" => Answer::ok(list_page(AccountListKind::Starred, 1, 2)),
        _ => Answer::ok(serde_json::json!([])),
    })
    .await;
    let (_, state) = api_at(&mock, 60_000).await;
    // The account is added while its star list is still answered at once.
    let app = routes::create_router(state.clone());
    let account_id = id_of(&add(&app, "github", TOKEN).await.1);
    held.store(true, Ordering::SeqCst);

    let sync_id = account_id.clone();
    let sync = tokio::spawn(async move { sync(&app, &sync_id, "starred").await });
    tokio::time::timeout(Duration::from_secs(10), gate.entered.notified())
        .await
        .expect("the sync reached the stand-in");
    HeldSync {
        state,
        account_id,
        gate,
        sync,
    }
}

#[tokio::test]
async fn a11_a_delete_waits_for_the_sync_that_is_running() {
    let running = held_sync().await;

    let delete_request = running.delete();

    // The sync is held by the stand-in; the delete must not get past it.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(
        !delete_request.is_finished(),
        "the delete must wait for the sync to finish"
    );
    assert_eq!(
        rows_of(&running.state, "platform_accounts", &running.account_id).await,
        1
    );

    running.gate.release.notify_one();

    let (sync_status, synced) = tokio::time::timeout(Duration::from_secs(10), running.sync)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(sync_status, StatusCode::OK, "{synced}");
    assert_eq!(synced["item_count"], 2);
    let (delete_status, deleted) = tokio::time::timeout(Duration::from_secs(10), delete_request)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(delete_status, StatusCode::OK, "{deleted}");

    // The rows the sync wrote went with the account.
    assert_eq!(
        account_rows(&running.state, &running.account_id).await,
        [0, 0, 0]
    );
}

/// This one waits for the real limit of production: ten seconds.
#[tokio::test]
async fn a11_a_request_that_waited_too_long_is_refused_as_busy() {
    let running = held_sync().await;

    let started = std::time::Instant::now();
    let (status, json) = tokio::time::timeout(
        ACCOUNT_OPS_MAX_WAIT + Duration::from_secs(20),
        running.delete(),
    )
    .await
    .expect("the delete gives up waiting")
    .unwrap();
    let waited = started.elapsed();

    assert_eq!(status, StatusCode::CONFLICT, "{json}");
    assert_eq!(json["error_code"], "account_busy", "{json}");
    assert_eq!(json["error_category"], "conflict", "{json}");
    assert_eq!(
        json["error"],
        "Another account operation is still running, please retry shortly"
    );
    assert!(
        waited >= ACCOUNT_OPS_MAX_WAIT && waited < ACCOUNT_OPS_MAX_WAIT + Duration::from_secs(5),
        "the delete waits for the limit and no longer: {waited:?}"
    );
    // The request that gave up did nothing.
    assert_eq!(
        rows_of(&running.state, "platform_accounts", &running.account_id).await,
        1,
        "the account is still there"
    );
    assert!(!running.sync.is_finished(), "the sync is still running");

    // Once the sync is over, the same delete goes through.
    running.gate.release.notify_one();
    let (sync_status, synced) = tokio::time::timeout(Duration::from_secs(10), running.sync)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(sync_status, StatusCode::OK, "{synced}");
    let app = routes::create_router(running.state.clone());
    let (status, json) = send(&app, "DELETE", &account_uri(&running.account_id, ""), None).await;
    assert_eq!(status, StatusCode::OK, "{json}");
    assert_eq!(
        account_rows(&running.state, &running.account_id).await,
        [0, 0, 0]
    );
}

// ---------------------------------------------------------------------------
// The body of an add
// ---------------------------------------------------------------------------

#[tokio::test]
async fn an_add_with_an_unusable_body_is_refused_without_asking_or_echoing() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let add_uri = "/api/platform-accounts";

    // A token that is not a string is not quoted back.
    let (status, text) = send_text(
        &app,
        "POST",
        add_uri,
        Some(r#"{"platform":"github","token":123456789}"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert!(!text.contains("123456789"), "{text}");
    // These refusals come from the request itself, not from the platform:
    // they name no error code.
    assert!(serde_json::from_str::<serde_json::Value>(&text)
        .unwrap()
        .get("error_code")
        .is_none());

    // A blank token
    let (status, json) = add(&app, "github", "   ").await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{json}");
    assert_eq!(json["error_category"], "validation", "{json}");
    assert_eq!(json["field"], "token");
    assert!(json.get("error_code").is_none(), "{json}");

    // A body that is not an object
    let (status, text) = send_text(&app, "POST", add_uri, Some(format!(r#"[ "{TOKEN}" ]"#))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert!(!text.contains(TOKEN), "{text}");
    let json: serde_json::Value = serde_json::from_str(&text).unwrap();
    assert_eq!(json["error_category"], "validation");
    assert!(json.get("error_code").is_none(), "{text}");

    // A body that is not JSON
    let (status, text) = send_text(
        &app,
        "POST",
        add_uri,
        Some(r#"{"platform":"github","token":"ghp_secr3t_value"#.to_string()),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert!(!text.contains("ghp_secr3t_value"), "{text}");
    assert!(!text.contains("error_code"), "{text}");

    // A body with another content type is not read at all.
    let (status, text) = send_as(
        &app,
        "POST",
        add_uri,
        Some(format!(r#"{{"platform":"github","token":"{TOKEN}"}}"#)),
        "text/plain",
    )
    .await;
    assert_eq!(status, StatusCode::UNSUPPORTED_MEDIA_TYPE, "{text}");
    assert!(!text.contains(TOKEN), "{text}");
    assert!(!text.contains("error_code"), "{text}");

    // A body over the default limit of the router (10 MiB) is not read.
    let oversized = format!(
        r#"{{"platform":"github","token":"{}"}}"#,
        "a".repeat(10 * 1024 * 1024 + 1)
    );
    let (status, text) = send_text(&app, "POST", add_uri, Some(oversized)).await;
    assert_eq!(status, StatusCode::PAYLOAD_TOO_LARGE, "{text}");
    assert!(!text.contains("error_code"), "{text}");

    // Without a platform there is no platform to support.
    let (status, json) = send(
        &app,
        "POST",
        add_uri,
        Some(serde_json::json!({ "token": TOKEN })),
    )
    .await;
    assert_error(
        status,
        &json,
        StatusCode::BAD_REQUEST,
        "validation",
        "account_platform_unsupported",
    );
    assert_eq!(
        json["error"],
        "Account support is not available for platform 'unknown'"
    );

    assert!(mock.seen().is_empty(), "none of these reached the platform");
    assert!(state.account_repo.list_accounts().await.unwrap().is_empty());
}

// ---------------------------------------------------------------------------
// The avatar proxy
// ---------------------------------------------------------------------------

/// A router whose account routes reach the API stand-in, with an account
/// added through them whose avatar lives at the avatar stand-in.
struct AvatarFixture {
    app: Router,
    account_id: String,
    avatar: MockAvatar,
}

/// Starts both stand-ins — the API reports `octocat` with `avatar_url` at
/// the avatar stand-in's address — and adds the account through the
/// routes, so the avatar answer of `avatar` is what the proxy fetches.
async fn avatar_fixture(
    avatar_status: u16,
    avatar_headers: Vec<(&'static str, String)>,
    avatar_body: &[u8],
) -> AvatarFixture {
    let avatar = MockAvatar::start(avatar_status, avatar_headers, avatar_body).await;
    let mock = MockGithub::start(plan(
        user_with_avatar(42, "octocat", "The Octocat", &avatar.base),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, _state) = api_at(&mock, 60_000).await;
    let (status, account) = add(&app, "github", TOKEN).await;
    assert_eq!(status, StatusCode::OK, "{account}");
    assert_eq!(
        account["avatar_url"], avatar.base,
        "the stored avatar is the stand-in's address"
    );
    AvatarFixture {
        app,
        account_id: id_of(&account),
        avatar,
    }
}

#[tokio::test]
async fn the_avatar_is_proxied_with_the_headers_the_platform_answered() {
    ensure_no_proxy_covers_loopback();
    let body: &[u8] = b"\x89PNG the avatar bytes of the octocat";
    let headers = vec![
        ("content-type", "image/png".to_string()),
        ("cache-control", "public, max-age=604800".to_string()),
        ("etag", "\"avatar-v1\"".to_string()),
        ("last-modified", "Mon, 21 Dec 2026 08:00:00 GMT".to_string()),
        ("expires", "Mon, 28 Dec 2026 08:00:00 GMT".to_string()),
    ];
    let expected = [
        ("content-type", "image/png"),
        ("cache-control", "public, max-age=604800"),
        ("etag", "\"avatar-v1\""),
        ("last-modified", "Mon, 21 Dec 2026 08:00:00 GMT"),
        ("expires", "Mon, 28 Dec 2026 08:00:00 GMT"),
    ];
    let AvatarFixture {
        app,
        account_id,
        avatar,
    } = avatar_fixture(200, headers, body).await;

    let (status, headers, proxied) =
        send_raw(&app, "GET", &account_uri(&account_id, "/avatar"), &[]).await;

    assert_eq!(status, StatusCode::OK);
    assert_eq!(proxied, body.to_vec(), "the body comes through as it is");
    for (name, value) in expected {
        assert_eq!(
            header_of(&headers, name),
            Some(value),
            "the {name} header passes through"
        );
    }
    // The avatar request carries no token: the image host is public.
    assert_eq!(avatar.seen(), vec![AvatarSeen::default()]);
}

#[tokio::test]
async fn the_conditionals_of_the_browser_travel_along_and_a_304_comes_back() {
    ensure_no_proxy_covers_loopback();
    let headers = vec![
        ("cache-control", "max-age=604800".to_string()),
        ("etag", "\"avatar-v1\"".to_string()),
    ];
    let AvatarFixture {
        app,
        account_id,
        avatar,
    } = avatar_fixture(304, headers, b"").await;

    let (status, headers, body) = send_raw(
        &app,
        "GET",
        &account_uri(&account_id, "/avatar"),
        &[
            ("if-none-match", "\"avatar-v1\""),
            ("if-modified-since", "Mon, 21 Dec 2026 08:00:00 GMT"),
        ],
    )
    .await;

    // The browser's conditionals reached the platform's image host...
    assert_eq!(
        avatar.seen(),
        vec![AvatarSeen {
            if_none_match: Some("\"avatar-v1\"".to_string()),
            if_modified_since: Some("Mon, 21 Dec 2026 08:00:00 GMT".to_string()),
            authorization: None,
        }]
    );
    // ...and its not-modified answer comes back as a 304 that still carries
    // the cache headers, so the browser keeps its copy.
    assert_eq!(status, StatusCode::NOT_MODIFIED);
    assert!(body.is_empty());
    assert_eq!(header_of(&headers, "etag"), Some("\"avatar-v1\""));
    assert_eq!(header_of(&headers, "cache-control"), Some("max-age=604800"));
}

#[tokio::test]
async fn the_avatar_of_an_account_that_does_not_exist_is_not_found() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;

    let (status, json) = send(&app, "GET", "/api/platform-accounts/missing/avatar", None).await;

    assert_eq!(status, StatusCode::NOT_FOUND, "{json}");
    assert_eq!(json["error_category"], "not_found");
    assert!(
        state.account_repo.list_accounts().await.unwrap().is_empty(),
        "nothing was fetched for an account that does not exist"
    );
}

#[tokio::test]
async fn an_account_without_an_avatar_has_no_avatar_to_proxy() {
    let mock = MockGithub::start(plan(
        user(42, "octocat", "The Octocat"),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, state) = api_at(&mock, 60_000).await;
    let account_id = stored_account(&state).await;

    let (status, json) = send(&app, "GET", &account_uri(&account_id, "/avatar"), None).await;

    assert_eq!(status, StatusCode::NOT_FOUND, "{json}");
    assert_eq!(json["error_category"], "not_found");
}

#[tokio::test]
async fn a_platform_without_the_avatar_answers_not_found() {
    ensure_no_proxy_covers_loopback();
    let AvatarFixture {
        app,
        account_id,
        avatar,
    } = avatar_fixture(404, Vec::new(), b"").await;

    let (status, json) = send(&app, "GET", &account_uri(&account_id, "/avatar"), None).await;

    assert_eq!(status, StatusCode::NOT_FOUND, "{json}");
    assert_eq!(json["error_category"], "not_found");
    assert_eq!(
        avatar.seen().len(),
        1,
        "the platform was asked, and it has no such avatar"
    );
}

#[tokio::test]
async fn a_failing_image_host_reads_as_an_unexpected_response() {
    ensure_no_proxy_covers_loopback();
    let AvatarFixture {
        app,
        account_id,
        avatar,
    } = avatar_fixture(500, Vec::new(), b"").await;

    let (status, json) = send(&app, "GET", &account_uri(&account_id, "/avatar"), None).await;

    assert_error(
        status,
        &json,
        StatusCode::BAD_GATEWAY,
        "server",
        "account_unexpected_response",
    );
    assert_eq!(avatar.seen().len(), 1, "the platform was asked");
}

#[tokio::test]
async fn an_image_host_that_cannot_be_reached_reads_as_upstream_unavailable() {
    ensure_no_proxy_covers_loopback();
    // An image host that no longer answers: its stand-in is stopped, so its
    // address now refuses connections.
    let dead_host = {
        let avatar = MockAvatar::start(200, Vec::new(), b"").await;
        let base = avatar.base.clone();
        avatar.stop();
        base
    };

    let mock = MockGithub::start(plan(
        user_with_avatar(42, "octocat", "The Octocat", &dead_host),
        Vec::new(),
        Vec::new(),
    ))
    .await;
    let (app, _state) = api_at(&mock, 60_000).await;
    let (status, account) = add(&app, "github", TOKEN).await;
    assert_eq!(status, StatusCode::OK, "{account}");

    let (status, json) = send(&app, "GET", &account_uri(&id_of(&account), "/avatar"), None).await;

    assert_error(
        status,
        &json,
        StatusCode::BAD_GATEWAY,
        "network",
        "account_upstream_unavailable",
    );
}
