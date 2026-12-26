//! HTTP behaviour of the OAuth flows of the platform account routes.
//!
//! Every request to GitHub — its OAuth endpoints and its API — goes to a
//! stand-in that the test starts on loopback, so nothing here reaches the
//! network.

mod common;

use std::collections::VecDeque;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::{Duration, Instant};

use axum::body::Body;
use axum::extract::State;
use axum::http::{Request, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use common::AccountFixture;
use repoharbor_server::routes;
use repoharbor_server::routes::oauth::{
    self, OAuthMethod, OAuthSession, OAuthStatus, GITHUB_OAUTH_CALLBACK_URL,
    GITHUB_OAUTH_CLIENT_ID, GITHUB_OAUTH_CLIENT_SECRET,
};
use repoharbor_server::state::AppState;
use tower::ServiceExt;
use tracing_subscriber::prelude::*;

const TOKEN: &str = "ghp_oauth_flow_token";
const DEVICE_CODE: &str = "dc_mock_device_code";

const START: &str = "/api/platform-accounts/oauth/start";
const POLL: &str = "/api/platform-accounts/oauth/poll";

/// The OAuth sessions live in one table for the whole process. The tests
/// of this file serialize on this lock: one test's sweep must not remove
/// another test's expired session before that test observes it. It is an
/// async lock, so a test may hold it across its awaits.
static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

async fn serial() -> tokio::sync::MutexGuard<'static, ()> {
    SERIAL.lock().await
}

// ---------------------------------------------------------------------------
// The stand-in of GitHub
// ---------------------------------------------------------------------------

/// A request as the stand-in received it.
#[derive(Clone, Debug, PartialEq, Eq)]
struct Seen {
    method: String,
    path: String,
    accept: Option<String>,
    authorization: Option<String>,
    /// The form body, as the stand-in received it.
    form: Option<String>,
}

impl Seen {
    /// Everything the stand-in needs to know about a request. The body is
    /// read, so the request is consumed.
    async fn of(mut request: axum::extract::Request) -> Self {
        fn header(request: &axum::extract::Request, name: &str) -> Option<String> {
            request
                .headers()
                .get(name)
                .map(|value| value.to_str().unwrap().to_string())
        }
        let method = request.method().to_string();
        let path = request.uri().path().to_string();
        let accept = header(&request, "accept");
        let authorization = header(&request, "authorization");
        let form = axum::body::to_bytes(std::mem::take(request.body_mut()), usize::MAX)
            .await
            .ok()
            .and_then(|bytes| String::from_utf8(bytes.to_vec()).ok());
        Self {
            method,
            path,
            accept,
            authorization,
            form,
        }
    }
}

/// What the stand-in answers to one request.
#[derive(Clone)]
struct Answer {
    status: u16,
    document: serde_json::Value,
}

impl Answer {
    fn ok(document: serde_json::Value) -> Self {
        Self {
            status: 200,
            document,
        }
    }

    fn with_status(status: u16, document: serde_json::Value) -> Self {
        Self { status, document }
    }

    fn refused(status: u16) -> Self {
        Self {
            status,
            document: serde_json::json!({ "message": "refused by the stand-in" }),
        }
    }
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
    let seen = Seen::of(request).await;
    state.seen.lock().unwrap().push(seen.clone());
    let reply = (state.plan)(&seen);
    let status = StatusCode::from_u16(reply.status).expect("a valid status");
    (status, axum::Json(reply.document)).into_response()
}

/// `GET /user`, as the stand-in answers it for the token.
fn user() -> Answer {
    Answer::ok(serde_json::json!({
        "id": 42,
        "login": "octocat",
        "name": "The Octocat",
        "avatar_url": "https://avatars.githubusercontent.com/u/1",
        "html_url": "https://github.com/octocat",
    }))
}

/// The answer of the device-code endpoint.
fn device_code() -> Answer {
    Answer::ok(serde_json::json!({
        "device_code": DEVICE_CODE,
        "user_code": "WDJB-MJHT",
        "verification_uri": "https://github.com/login/device",
        "expires_in": 900,
        "interval": 5,
    }))
}

/// The answer of the token endpoint when it hands out the token.
fn token_answer() -> Answer {
    Answer::ok(serde_json::json!({
        "access_token": TOKEN,
        "token_type": "bearer",
        "scope": "repo",
    }))
}

/// The answer of the token endpoint with this `error` document.
fn token_error(error: &str) -> Answer {
    Answer::ok(serde_json::json!({ "error": error }))
}

/// A stand-in that answers `/user` and the two lists as a valid token is
/// answered, and every POST to the token endpoint with the next answer of
/// `answers` — `authorization_pending` once the queue runs empty.
fn plan(answers: Vec<Answer>) -> impl Fn(&Seen) -> Answer + Send + Sync + 'static {
    let answers = Arc::new(StdMutex::new(VecDeque::from(answers)));
    move |seen| match (seen.method.as_str(), seen.path.as_str()) {
        ("GET", "/user") => user(),
        ("GET", "/user/starred") | ("GET", "/user/subscriptions") => {
            Answer::ok(serde_json::json!([]))
        }
        ("POST", "/login/device/code") => device_code(),
        ("POST", "/login/oauth/access_token") => answers
            .lock()
            .unwrap()
            .pop_front()
            .unwrap_or_else(|| token_error("authorization_pending")),
        _ => Answer::refused(404),
    }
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

/// The status, the JSON body and the raw text of one request. A body that
/// is not JSON is kept as a JSON string, so that a failure shows it.
type Sent = (StatusCode, serde_json::Value, String);

/// A router whose account routes reach the stand-in `mock`, with its state.
async fn api_at(mock: &MockGithub) -> (Router, Arc<AppState>) {
    ensure_no_proxy_covers_loopback();
    let state = common::setup_test_state_with_account_fixture(AccountFixture {
        api_base: Some(mock.base.clone()),
        ..AccountFixture::default()
    })
    .await;
    (routes::create_router(state.clone()), state)
}

/// Sends `body` as JSON; `host`, when given, is the `Host` header the
/// request carries.
async fn send_with_host(
    app: &Router,
    method: &str,
    uri: &str,
    body: Option<serde_json::Value>,
    host: Option<&str>,
) -> Sent {
    let mut builder = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json");
    if let Some(host) = host {
        builder = builder.header("host", host);
    }
    let request = match body {
        Some(value) => builder.body(Body::from(value.to_string())),
        None => builder.body(Body::empty()),
    }
    .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let text = String::from_utf8_lossy(&bytes).to_string();
    let json =
        serde_json::from_str(&text).unwrap_or_else(|_| serde_json::Value::String(text.clone()));
    (status, json, text)
}

async fn send(app: &Router, method: &str, uri: &str, body: Option<serde_json::Value>) -> Sent {
    send_with_host(app, method, uri, body, None).await
}

/// Sends a request with no body and returns its status and its text.
async fn send_text(app: &Router, method: &str, uri: &str) -> (StatusCode, String) {
    let (status, _, text) = send(app, method, uri, None).await;
    (status, text)
}

/// Starts an OAuth flow.
async fn start(app: &Router, body: serde_json::Value) -> Sent {
    send(app, "POST", START, Some(body)).await
}

/// Starts an OAuth flow from a frontend that reached the server on `host`.
async fn start_hosted(app: &Router, host: &str, body: serde_json::Value) -> Sent {
    send_with_host(app, "POST", START, Some(body), Some(host)).await
}

/// Polls an OAuth session.
async fn poll(app: &Router, session_id: &str) -> Sent {
    send(
        app,
        "POST",
        POLL,
        Some(serde_json::json!({ "session_id": session_id })),
    )
    .await
}

/// The CSRF state out of the authorize URL a web start answered.
fn state_param_of(started: &serde_json::Value) -> String {
    started["authorize_url"]
        .as_str()
        .and_then(|url| {
            url.rsplit_once("state=")
                .map(|(_, state)| state.to_string())
        })
        .expect("the state parameter")
}

/// The session id a start answered.
fn session_of(started: &Sent) -> String {
    started.1["session_id"]
        .as_str()
        .expect("the session id")
        .to_string()
}

/// Nothing a login answers or logs may carry the token or the secret.
fn assert_no_secret(text: &str) {
    for secret in [TOKEN, GITHUB_OAUTH_CLIENT_SECRET] {
        assert!(
            !text.contains(secret),
            "the text carries the token or the secret"
        );
    }
}

// ---------------------------------------------------------------------------
// O-A1: starting the web flow
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o1_web_start_answers_the_authorize_url_of_the_session() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    let (status, json, text) = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(
        json["session_id"].as_str().is_some_and(|id| !id.is_empty()),
        "{text}"
    );
    let url = json["authorize_url"].as_str().expect("the authorize url");
    let state = url
        .strip_prefix(&format!(
            "https://github.com/login/oauth/authorize?client_id={GITHUB_OAUTH_CLIENT_ID}\
             &redirect_uri={GITHUB_OAUTH_CALLBACK_URL}&state="
        ))
        .expect("the authorize url of the contract");
    assert_eq!(state.len(), 32, "the CSRF state: {state}");
    assert!(state.chars().all(|c| c.is_ascii_hexdigit()), "{state}");
    assert!(
        mock.seen().is_empty(),
        "a web start asks github for nothing"
    );
}

// ---------------------------------------------------------------------------
// O-A2: the web flow off the callback port
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o2_web_start_off_the_callback_port_falls_back_to_the_device_flow() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, state) = api_at(&mock).await;

    // The host the frontend would name on another port.
    let (status, json, text) = start_hosted(
        &app,
        "127.0.0.1:9999",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "fallback_to_device": true }));

    // Without a Host header to tell, the configured listen port decides.
    state.settings.write().unwrap().listen_port = Some(9090);
    let (status, json, text) = start(&app, serde_json::json!({ "method": "web" })).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "fallback_to_device": true }));

    // An unset listen port is the callback port: the default, 8427.
    state.settings.write().unwrap().listen_port = None;
    let (status, json, text) = start(&app, serde_json::json!({ "method": "web" })).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(json["authorize_url"].as_str().is_some(), "{text}");

    assert!(mock.seen().is_empty());
}

// ---------------------------------------------------------------------------
// O-A3: starting the device flow
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o3_device_start_answers_the_code_github_issued() {
    let _serial = serial().await;
    let mock = MockGithub::start(|seen| match (seen.method.as_str(), seen.path.as_str()) {
        ("POST", "/login/device/code") => device_code(),
        _ => Answer::refused(404),
    })
    .await;
    let (app, _state) = api_at(&mock).await;

    let (status, json, text) = start(&app, serde_json::json!({ "method": "device" })).await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["user_code"], "WDJB-MJHT");
    assert_eq!(json["verification_uri"], "https://github.com/login/device");
    assert_eq!(json["expires_in"], 900);
    assert_eq!(json["interval"], 5);
    assert!(
        json["session_id"].as_str().is_some_and(|id| !id.is_empty()),
        "{text}"
    );

    // The request asked for the code the way GitHub takes it.
    let seen = mock.seen();
    assert_eq!(seen.len(), 1, "one request, and nothing more");
    assert_eq!(seen[0].accept.as_deref(), Some("application/json"));
    let form = seen[0].form.as_deref().expect("the form body");
    assert!(
        form.contains(&format!("client_id={GITHUB_OAUTH_CLIENT_ID}")),
        "{form}"
    );
}

// ---------------------------------------------------------------------------
// O-A4: the browser callback of the web flow
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o4_the_callback_exchanges_the_code_and_stores_the_account() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, state) = api_at(&mock).await;

    let started = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    let state_param = state_param_of(&started.1);

    let (status, text) = send_text(
        &app,
        "GET",
        &format!("/oauth/callback?code=web_flow_code&state={state_param}"),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(text.starts_with("<!DOCTYPE html>"), "{text}");
    assert!(
        text.contains("Login successful. You can close this tab."),
        "{text}"
    );

    // The code was exchanged the way GitHub's web flow takes it.
    let seen = mock.seen();
    let exchange = seen
        .iter()
        .find(|seen| seen.path == "/login/oauth/access_token")
        .expect("the exchange request");
    let form = exchange.form.as_deref().expect("the form body");
    for part in [
        format!("client_id={GITHUB_OAUTH_CLIENT_ID}"),
        format!("client_secret={GITHUB_OAUTH_CLIENT_SECRET}"),
        "code=web_flow_code".to_string(),
        "grant_type=authorization_code".to_string(),
        "redirect_uri=http%3A%2F%2F127.0.0.1%3A8427%2Foauth%2Fcallback".to_string(),
    ] {
        assert!(
            form.contains(&part),
            "the exchange form lacks {part}: {form}"
        );
    }

    // The token went through the verify→upsert pipeline.
    let accounts = state.account_repo.list_accounts().await.unwrap();
    assert_eq!(accounts.len(), 1);
    assert_eq!(accounts[0].login, "octocat");
    assert_eq!(accounts[0].display_name.as_deref(), Some("The Octocat"));
    assert_eq!(
        state
            .account_repo
            .get_token(&accounts[0].id)
            .await
            .unwrap()
            .as_deref(),
        Some(TOKEN)
    );

    // The same callback again matches no pending session anymore.
    let (status, text) = send_text(
        &app,
        "GET",
        &format!("/oauth/callback?code=web_flow_code&state={state_param}"),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
}

// ---------------------------------------------------------------------------
// O-A5: a callback whose state matches no session
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o5_a_callback_with_a_foreign_state_is_refused() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;

    let (status, text) = send_text(
        &app,
        "GET",
        "/oauth/callback?code=web_flow_code&state=state-of-no-session",
    )
    .await;

    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert!(text.contains("Login failed"), "{text}");
    assert!(
        mock.seen().is_empty(),
        "a foreign link reaches github for nothing"
    );
}

#[tokio::test]
async fn o5_the_callback_of_a_refusal_denies_the_login() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;

    let started = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    let session_id = session_of(&started);
    let state_param = state_param_of(&started.1);

    // GitHub redirects back without a code when the user refused.
    let (status, text) = send_text(
        &app,
        "GET",
        &format!(
            "/oauth/callback?error=access_denied&error_description=The+user+has+denied+access&state={state_param}"
        ),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(
        text.contains("Login was denied. You can close this tab."),
        "{text}"
    );

    // The poll carries the refusal out, and the session is gone after it.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "status": "denied" }));
    let (status, _, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");

    // No code was exchanged — the refusal reached github for nothing.
    assert!(mock.seen().is_empty());

    // A refusal with a foreign state is a foreign link still.
    let (status, text) = send_text(
        &app,
        "GET",
        "/oauth/callback?error=access_denied&state=state-of-no-session",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
}

// ---------------------------------------------------------------------------
// O-A6: polling the web flow
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o6_a_web_poll_reports_the_session_until_it_is_finished() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;

    let started = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    let session_id = session_of(&started);
    let state_param = state_param_of(&started.1);

    // Before the user approved, the session is pending.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(
        json,
        serde_json::json!({ "status": "pending", "interval": 5 })
    );

    // The browser came back with the code.
    send_text(
        &app,
        "GET",
        &format!("/oauth/callback?code=web_flow_code&state={state_param}"),
    )
    .await;

    // The poll reports the account, and the session is gone.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "success");
    assert_eq!(json["account"]["login"], "octocat");
    assert!(json["account"].get("token").is_none(), "{text}");
    assert!(!text.contains(TOKEN), "{text}");

    let (status, _, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
}

// ---------------------------------------------------------------------------
// O-A7: polling the device flow
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o7_a_device_poll_reports_what_github_answers() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![
        token_error("authorization_pending"),
        token_error("slow_down"),
        token_answer(),
    ]))
    .await;
    let (app, state) = api_at(&mock).await;

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let session_id = session_of(&started);

    // The user has not approved yet.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(
        json,
        serde_json::json!({ "status": "pending", "interval": 5 })
    );

    // The poll asked about the code GitHub issued.
    let seen = mock.seen();
    let form = seen
        .iter()
        .rev()
        .find(|seen| seen.path == "/login/oauth/access_token")
        .and_then(|seen| seen.form.clone())
        .expect("the poll form");
    assert!(
        form.contains(&format!("device_code={DEVICE_CODE}")),
        "{form}"
    );
    assert!(form.contains("grant_type=urn"), "{form}");

    // A slow_down answer is a pending one with a longer interval.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(
        json,
        serde_json::json!({ "status": "pending", "interval": 10 })
    );

    // The approval arrives: the account, and the session is gone.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "success");
    assert_eq!(json["account"]["login"], "octocat");
    assert!(!text.contains(TOKEN), "{text}");

    // The token went through the verify→upsert pipeline.
    let accounts = state.account_repo.list_accounts().await.unwrap();
    assert_eq!(accounts.len(), 1);
    assert_eq!(
        state
            .account_repo
            .get_token(&accounts[0].id)
            .await
            .unwrap()
            .as_deref(),
        Some(TOKEN)
    );

    let (status, _, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
}

#[tokio::test]
async fn o7_a_device_poll_reports_an_expired_or_a_denied_login() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![
        token_error("expired_token"),
        token_error("access_denied"),
    ]))
    .await;
    let (app, _state) = api_at(&mock).await;

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let expired_session = session_of(&started);
    let (status, json, text) = poll(&app, &expired_session).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "status": "expired" }));
    let (status, _, text) = poll(&app, &expired_session).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let denied_session = session_of(&started);
    let (status, json, text) = poll(&app, &denied_session).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "status": "denied" }));
    let (status, _, text) = poll(&app, &denied_session).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
}

#[tokio::test]
async fn o7_a_failed_device_poll_keeps_the_session_for_a_retry() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![
        Answer::with_status(500, serde_json::json!({ "message": "boom" })),
        token_answer(),
    ]))
    .await;
    let (app, _state) = api_at(&mock).await;

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let session_id = session_of(&started);

    // A server error of GitHub is an error answer, not a finished login.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "error");
    assert_eq!(json["message"], "Could not reach GitHub");

    // The session stays: the next poll asks again, and succeeds.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "success");
    assert_eq!(json["account"]["login"], "octocat");

    let (status, _, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
}

#[tokio::test]
async fn o7_a_poll_that_cannot_reach_github_is_an_error_answer() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let session_id = session_of(&started);
    mock.stop();

    let (status, json, text) = poll(&app, &session_id).await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "error");
    assert_eq!(json["message"], "Could not reach GitHub");
}

#[tokio::test]
async fn o7_a_device_poll_whose_pipeline_fails_is_an_error_answer() {
    let _serial = serial().await;
    // The token arrives, but the pipeline rejects it: `/user` answers 401.
    let mock = MockGithub::start(|seen| match (seen.method.as_str(), seen.path.as_str()) {
        ("POST", "/login/device/code") => device_code(),
        ("POST", "/login/oauth/access_token") => token_answer(),
        ("GET", "/user") => Answer::refused(401),
        ("GET", "/user/starred") | ("GET", "/user/subscriptions") => {
            Answer::ok(serde_json::json!([]))
        }
        _ => Answer::refused(404),
    })
    .await;
    let (app, state) = api_at(&mock).await;

    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let session_id = session_of(&started);

    // The failed pipeline is an error answer, not the ApiError it raised.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "error");
    assert_eq!(json["message"], "The platform rejected the access token");
    assert!(!text.contains(TOKEN), "{text}");

    // The session carries the error out to the next poll, then it is gone.
    let (status, json, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["status"], "error");
    assert_eq!(json["message"], "The platform rejected the access token");
    let (status, _, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");

    // Nothing was stored.
    assert!(
        state.account_repo.list_accounts().await.unwrap().is_empty(),
        "a token the pipeline rejected must not be stored"
    );
}

// ---------------------------------------------------------------------------
// O-A8: the account an OAuth token adds
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o8_an_oauth_login_stores_the_account_a_pasted_token_stores() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;

    // The same token, pasted the manual way.
    let (_, pasted, text) = send(
        &app,
        "POST",
        "/api/platform-accounts",
        Some(serde_json::json!({ "platform": "github", "token": TOKEN })),
    )
    .await;
    assert!(pasted["id"].as_str().is_some(), "{text}");

    // The same token, through the device flow.
    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    let session_id = session_of(&started);
    let (status, polled, text) = poll(&app, &session_id).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(polled["status"], "success", "{text}");

    // The account the OAuth flow stored is the one the pasted token
    // stored: the same row — the same id — with the same profile.
    assert_eq!(polled["account"]["id"], pasted["id"]);
    for field in [
        "platform",
        "login",
        "display_name",
        "avatar_url",
        "profile_url",
        "created_at",
        "lists",
    ] {
        assert_eq!(
            polled["account"][field], pasted[field],
            "the field {field} differs between the two accounts"
        );
    }

    // Both logins went through the same verify pipeline: the same three
    // authenticated requests, each once per login.
    let count = |method: &str, path: &str| {
        mock.seen()
            .iter()
            .filter(|seen| seen.method == method && seen.path == path)
            .count()
    };
    assert_eq!(count("GET", "/user"), 2);
    assert_eq!(count("GET", "/user/starred"), 2);
    assert_eq!(count("GET", "/user/subscriptions"), 2);
    assert_eq!(count("POST", "/login/device/code"), 1);
    assert_eq!(count("POST", "/login/oauth/access_token"), 1);
    for seen in mock.seen() {
        if seen.path.starts_with("/user") {
            assert_eq!(
                seen.authorization.as_deref(),
                Some(format!("Bearer {TOKEN}").as_str())
            );
        }
    }
}

// ---------------------------------------------------------------------------
// O-A9: the token appears in no answer and no log
// ---------------------------------------------------------------------------

/// Every `tracing` event of the thread it is installed on, one line each:
/// the level, the message and every field.
#[derive(Clone, Default)]
struct LogLines(Arc<StdMutex<Vec<String>>>);

impl LogLines {
    /// Captures the events of the current thread until the guard is
    /// dropped.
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

#[tokio::test]
async fn o9_the_token_appears_in_no_answer_and_no_log() {
    let _serial = serial().await;
    let mock = MockGithub::start(plan(vec![token_answer()])).await;
    let (app, _state) = api_at(&mock).await;
    let logs = LogLines::default();
    let capture = logs.install();

    // The whole web flow.
    let started = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    assert_no_secret(&started.2);
    let session_id = session_of(&started);
    let state_param = state_param_of(&started.1);
    let (status, text) = send_text(
        &app,
        "GET",
        &format!("/oauth/callback?code=web_flow_code&state={state_param}"),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_no_secret(&text);
    let (_, _, text) = poll(&app, &session_id).await;
    assert_no_secret(&text);

    // A device flow up to its answer.
    let started = start(&app, serde_json::json!({ "method": "device" })).await;
    assert_no_secret(&started.2);
    let session_id = session_of(&started);
    let (_, _, text) = poll(&app, &session_id).await;
    assert_no_secret(&text);

    drop(capture);
    let lines = logs.lines();
    assert!(!lines.is_empty(), "the flows logged nothing at all");
    for line in &lines {
        assert_no_secret(line);
    }
}

// ---------------------------------------------------------------------------
// O-A10: the cleanup of expired sessions
// ---------------------------------------------------------------------------

#[tokio::test]
async fn o10_expired_sessions_are_cleaned_up() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    // A session that is already past its time, in a state no endpoint
    // produces.
    let expired = OAuthSession {
        id: "expired-test-session".to_string(),
        method: OAuthMethod::Web,
        state: "state-of-the-expired-session".to_string(),
        status: OAuthStatus::Pending,
        expires_at: Instant::now() - Duration::from_secs(1),
        interval: 5,
    };
    oauth::store_session(expired);

    // A poll of it is answered expired, and it is gone.
    let (status, json, text) = poll(&app, "expired-test-session").await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json, serde_json::json!({ "status": "expired" }));
    let (status, _, text) = poll(&app, "expired-test-session").await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");

    // The callback no longer matches its state either.
    let (status, text) = send_text(
        &app,
        "GET",
        "/oauth/callback?code=c&state=state-of-the-expired-session",
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");

    // Another expired session, removed by the sweep the next start runs.
    oauth::store_session(OAuthSession {
        id: "swept-test-session".to_string(),
        method: OAuthMethod::Device,
        state: "state-of-the-swept-session".to_string(),
        status: OAuthStatus::Pending,
        expires_at: Instant::now() - Duration::from_secs(1),
        interval: 5,
    });
    let started = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web" }),
    )
    .await;
    let fresh = session_of(&started);
    let (status, _, text) = poll(&app, "swept-test-session").await;
    assert_eq!(
        status,
        StatusCode::NOT_FOUND,
        "the sweep took the expired session: {text}"
    );

    // The fresh session survived the sweep.
    let (status, json, text) = poll(&app, &fresh).await;
    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(
        json,
        serde_json::json!({ "status": "pending", "interval": 5 })
    );
}

// ---------------------------------------------------------------------------
// O-A11: the login hint of a start
// ---------------------------------------------------------------------------

/// The authorize URL the web flow built, split into the part the contract
/// always built and what the login hint added to it.
fn authorize_parts(started: &serde_json::Value) -> (String, Option<String>) {
    let url = started["authorize_url"]
        .as_str()
        .expect("the authorize url");
    let tail = url
        .strip_prefix(&format!(
            "https://github.com/login/oauth/authorize?client_id={GITHUB_OAUTH_CLIENT_ID}\
             &redirect_uri={GITHUB_OAUTH_CALLBACK_URL}&state="
        ))
        .expect("the authorize url of the contract");
    match tail.rsplit_once("&login=") {
        Some((state, login)) => (state.to_string(), Some(login.to_string())),
        None => (tail.to_string(), None),
    }
}

#[tokio::test]
async fn o11_a_start_with_a_login_hints_the_authorize_page_at_that_user() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    let (status, json, text) = start_hosted(
        &app,
        "127.0.0.1:8427",
        serde_json::json!({ "method": "web", "login": "user-b" }),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert!(
        json["session_id"].as_str().is_some_and(|id| !id.is_empty()),
        "{text}"
    );
    // The hint travels as GitHub's own login parameter, after the state.
    let (state, login) = authorize_parts(&json);
    assert_eq!(login.as_deref(), Some("user-b"), "the login hint: {text}");
    assert_eq!(state.len(), 32, "the CSRF state: {state}");
    assert!(state.chars().all(|c| c.is_ascii_hexdigit()), "{state}");
    assert!(
        mock.seen().is_empty(),
        "a hinted web start asks github for nothing more"
    );
}

#[tokio::test]
async fn o11_a_start_without_a_login_keeps_the_authorize_url_it_always_built() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    // No login at all, a null one, and a blank one: none of them hints,
    // and the URL is the one the start always built.
    for body in [
        serde_json::json!({ "method": "web" }),
        serde_json::json!({ "method": "web", "login": null }),
        serde_json::json!({ "method": "web", "login": "" }),
        serde_json::json!({ "method": "web", "login": "   " }),
    ] {
        let (status, json, text) = start_hosted(&app, "127.0.0.1:8427", body).await;
        assert_eq!(status, StatusCode::OK, "{text}");
        let (state, login) = authorize_parts(&json);
        assert_eq!(login, None, "no login hint in the url: {text}");
        assert_eq!(state.len(), 32, "the CSRF state: {state}");
        assert!(
            state.chars().all(|c| c.is_ascii_hexdigit()),
            "the CSRF state: {state}"
        );
    }

    assert!(mock.seen().is_empty());
}

#[tokio::test]
async fn o11_a_device_start_tolerates_a_login_hint() {
    let _serial = serial().await;
    let mock = MockGithub::start(|seen| match (seen.method.as_str(), seen.path.as_str()) {
        ("POST", "/login/device/code") => device_code(),
        _ => Answer::refused(404),
    })
    .await;
    let (app, _state) = api_at(&mock).await;

    // The device flow reads no login parameter — GitHub's device page has
    // none — but the same request shape may still carry the field.
    let (status, json, text) = start(
        &app,
        serde_json::json!({ "method": "device", "login": "user-b" }),
    )
    .await;

    assert_eq!(status, StatusCode::OK, "{text}");
    assert_eq!(json["user_code"], "WDJB-MJHT");
    assert!(
        json["session_id"].as_str().is_some_and(|id| !id.is_empty()),
        "{text}"
    );

    // The code request went out exactly as it always does: the hint
    // reached no endpoint of the device flow.
    let seen = mock.seen();
    assert_eq!(seen.len(), 1);
    let form = seen[0].form.as_deref().expect("the form body");
    assert!(
        form.contains(&format!("client_id={GITHUB_OAUTH_CLIENT_ID}")),
        "{form}"
    );
    assert!(!form.contains("user-b"), "{form}");
}

// ---------------------------------------------------------------------------
// The platform of a login
// ---------------------------------------------------------------------------

#[tokio::test]
async fn a_login_for_a_platform_without_an_account_implementation_is_refused() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    for method in ["web", "device"] {
        let (status, json, text) = start(
            &app,
            serde_json::json!({ "method": method, "platform": "gitlab" }),
        )
        .await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["error_code"], "account_platform_unsupported");
        assert_eq!(
            json["error"],
            "Account support is not available for platform 'gitlab'"
        );
    }
    assert!(mock.seen().is_empty());
}

#[tokio::test]
async fn a_start_with_an_unusable_body_is_refused() {
    let _serial = serial().await;
    let mock = MockGithub::start(|_| Answer::refused(404)).await;
    let (app, _state) = api_at(&mock).await;

    // A method that is neither of the two.
    for body in [
        serde_json::json!({}),
        serde_json::json!({ "platform": "github" }),
        serde_json::json!({ "method": "carrier-pigeon" }),
        serde_json::json!({ "method": 42 }),
    ] {
        let (status, json, text) = start(&app, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["field"], "method", "{text}");
    }

    // A login hint that is not a string.
    for body in [
        serde_json::json!({ "method": "web", "login": 42 }),
        serde_json::json!({ "method": "device", "login": ["user-b"] }),
    ] {
        let (status, json, text) = start(&app, body).await;
        assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
        assert_eq!(json["field"], "login", "{text}");
    }

    // A poll without a session id.
    let (status, json, text) = send(&app, "POST", POLL, Some(serde_json::json!({}))).await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{text}");
    assert_eq!(json["field"], "session_id", "{text}");

    // A poll of a session that never was.
    let (status, json, text) = send(
        &app,
        "POST",
        POLL,
        Some(serde_json::json!({ "session_id": "no-such-session" })),
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND, "{text}");
    assert_eq!(json["error_category"], "not_found", "{text}");

    assert!(mock.seen().is_empty());
}
