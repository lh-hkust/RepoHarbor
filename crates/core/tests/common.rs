// Test helpers kept for future integration tests.
#![allow(dead_code)]

use repoharbor_core::db::migration::Migrator;
use repoharbor_core::db::repository::{
    ConfigRepo, DestinationRepo, DockRepo, GitRepoRepo, PlatformAccountsRepo, PlatformTokenRepo,
    SettingsRepo, SyncItemRepo, SyncTaskRepo,
};
use repoharbor_core::repository::{
    ConfigRepository, DestinationRepository, DockRepository, GitRepoRepository,
    PlatformAccountRepository, PlatformTokenRepository, SettingsRepository, SyncItemRepository,
    SyncTaskRepository,
};
use sea_orm::{ConnectionTrait, Database, DatabaseConnection};
use sea_orm_migration::MigratorTrait;
use std::process::Command;
use std::sync::{Arc, Mutex};
use tempfile::TempDir;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub struct TestDb {
    /// The connection itself, for assertions that read tables directly.
    pub db: DatabaseConnection,
    pub dock_repo: Arc<dyn DockRepository>,
    pub git_repo: Arc<dyn GitRepoRepository>,
    pub sync_item_repo: Arc<dyn SyncItemRepository>,
    pub sync_task_repo: Arc<dyn SyncTaskRepository>,
    pub config_repo: Arc<dyn ConfigRepository>,
    pub destination_repo: Arc<dyn DestinationRepository>,
    pub settings_repo: Arc<dyn SettingsRepository>,
    pub platform_token_repo: Arc<dyn PlatformTokenRepository>,
    pub account_repo: Arc<dyn PlatformAccountRepository>,
}

pub async fn setup_test_db() -> TestDb {
    let db_conn = Database::connect("sqlite::memory:").await.unwrap();
    db_conn
        .execute_unprepared("PRAGMA journal_mode=WAL")
        .await
        .unwrap();
    Migrator::up(&db_conn, None).await.unwrap();
    TestDb {
        db: db_conn.clone(),
        dock_repo: Arc::new(DockRepo::new(db_conn.clone())),
        git_repo: Arc::new(GitRepoRepo::new(db_conn.clone())),
        sync_item_repo: Arc::new(SyncItemRepo::new(db_conn.clone())),
        sync_task_repo: Arc::new(SyncTaskRepo::new(db_conn.clone())),
        config_repo: Arc::new(ConfigRepo::new(db_conn.clone())),
        destination_repo: Arc::new(DestinationRepo::new(db_conn.clone())),
        settings_repo: Arc::new(SettingsRepo::new(db_conn.clone())),
        platform_token_repo: Arc::new(PlatformTokenRepo::new(db_conn.clone())),
        account_repo: Arc::new(PlatformAccountsRepo::new(db_conn)),
    }
}

pub fn create_test_git_repo() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    Command::new("git")
        .arg("init")
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.email", "test@test.com"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.name", "Test"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    dir
}

pub fn commit_file(dir: &std::path::Path, name: &str, content: &str) {
    std::fs::write(dir.join(name), content).unwrap();
    Command::new("git")
        .args(["add", "."])
        .current_dir(dir)
        .output()
        .unwrap();
    Command::new("git")
        .args(["commit", "-m", &format!("add {}", name)])
        .current_dir(dir)
        .output()
        .unwrap();
}

// ---- Loopback HTTP stand-in ----
//
// The core crate has no HTTP server dependency, so tests that exercise an
// HTTP client talk to a raw `TcpListener` that answers with hand-built
// responses (the same technique as `spawn_github_release_mock` in
// `task_manager_test.rs`).

/// reqwest clients honor HTTP(S)_PROXY/ALL_PROXY by default. A request meant
/// for a loopback stand-in must never be routed through such a proxy, so make
/// sure NO_PROXY covers loopback for this test process.
pub fn ensure_no_proxy_covers_loopback() {
    let loopback = "127.0.0.1,localhost,::1";
    let current = std::env::var("NO_PROXY").unwrap_or_default();
    if current.is_empty() {
        std::env::set_var("NO_PROXY", loopback);
    } else if !current.contains("127.0.0.1") {
        std::env::set_var("NO_PROXY", format!("{current},{loopback}"));
    }
}

/// A loopback address nothing listens on: the port is bound to learn it and
/// released at once, so a connection attempt is refused.
pub fn unused_loopback_address() -> String {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    listener.local_addr().unwrap().to_string()
}

/// One request as [`spawn_mock_http`] received it.
#[derive(Debug, Clone)]
pub struct MockRequest {
    pub method: String,
    /// The request target: the path and query for an ordinary request, or
    /// the complete URL when the stand-in is used as a proxy.
    pub target: String,
    /// Header name and value pairs in arrival order.
    pub headers: Vec<(String, String)>,
}

impl MockRequest {
    /// The target without its query string.
    pub fn path(&self) -> &str {
        self.target.split('?').next().unwrap_or(&self.target)
    }

    /// Whether the query string carries `name=value`.
    pub fn has_query_param(&self, name: &str, value: &str) -> bool {
        let Some(query) = self.target.split_once('?').map(|(_, query)| query) else {
            return false;
        };
        query
            .split('&')
            .any(|pair| pair == format!("{name}={value}"))
    }

    /// The first header named `name`, whatever its casing.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(candidate, _)| candidate.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

/// What the stand-in answers one request with.
#[derive(Debug, Clone)]
pub struct MockResponse {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

impl MockResponse {
    /// A response with a JSON content type.
    pub fn json(status: u16, body: impl Into<String>) -> Self {
        Self {
            status,
            headers: vec![("Content-Type".to_string(), "application/json".to_string())],
            body: body.into(),
        }
    }

    pub fn with_header(mut self, name: &str, value: &str) -> Self {
        self.headers.push((name.to_string(), value.to_string()));
        self
    }
}

/// How [`spawn_mock_http`] reacts to one request.
#[derive(Debug, Clone)]
pub enum MockReply {
    Respond(MockResponse),
    /// Keeps the connection open without ever answering.
    Hang,
}

pub struct MockHttp {
    /// `http://127.0.0.1:<port>`, without a trailing slash: the base URL the
    /// client under test is pointed at.
    pub base_url: String,
    requests: Arc<Mutex<Vec<MockRequest>>>,
}

impl MockHttp {
    /// Every request received so far, in arrival order.
    pub fn requests(&self) -> Vec<MockRequest> {
        self.requests.lock().unwrap().clone()
    }
}

/// Starts the loopback stand-in: every connection is read up to the end of
/// its headers, recorded, and answered as `reply` decides.
pub async fn spawn_mock_http(
    reply: impl Fn(&MockRequest) -> MockReply + Send + Sync + 'static,
) -> MockHttp {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("failed to bind the loopback stand-in");
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let requests: Arc<Mutex<Vec<MockRequest>>> = Arc::new(Mutex::new(Vec::new()));
    let recorded = Arc::clone(&requests);
    let reply: Arc<dyn Fn(&MockRequest) -> MockReply + Send + Sync> = Arc::new(reply);

    tokio::spawn(async move {
        loop {
            let Ok((mut socket, _)) = listener.accept().await else {
                break;
            };
            let requests = Arc::clone(&recorded);
            let reply = Arc::clone(&reply);
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 1024];
                loop {
                    match socket.read(&mut chunk).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            buf.extend_from_slice(&chunk[..n]);
                            if buf.windows(4).any(|w| w == b"\r\n\r\n") {
                                break;
                            }
                        }
                    }
                }
                let Some(request) = parse_mock_request(&String::from_utf8_lossy(&buf)) else {
                    return;
                };
                let answer = reply(&request);
                requests.lock().unwrap().push(request);
                let MockReply::Respond(response) = answer else {
                    // Dropping the socket would close the connection; hold
                    // it open until the client gives up on its own.
                    return std::future::pending().await;
                };
                let mut wire = format!(
                    "HTTP/1.1 {} {}\r\nContent-Length: {}\r\nConnection: close\r\n",
                    response.status,
                    reason_phrase(response.status),
                    response.body.len()
                );
                for (name, value) in &response.headers {
                    wire.push_str(&format!("{name}: {value}\r\n"));
                }
                wire.push_str("\r\n");
                wire.push_str(&response.body);
                let _ = socket.write_all(wire.as_bytes()).await;
                let _ = socket.shutdown().await;
            });
        }
    });

    MockHttp { base_url, requests }
}

/// Parses the request line and headers of `raw`; `None` when the request
/// line is missing.
fn parse_mock_request(raw: &str) -> Option<MockRequest> {
    let mut lines = raw.split("\r\n");
    let mut request_line = lines.next()?.splitn(3, ' ');
    let method = request_line.next()?.to_string();
    let target = request_line.next()?.to_string();
    let headers = lines
        .take_while(|line| !line.is_empty())
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.trim().to_string(), value.trim().to_string()))
        .collect();
    Some(MockRequest {
        method,
        target,
        headers,
    })
}

fn reason_phrase(status: u16) -> &'static str {
    match status {
        200 => "OK",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        408 => "Request Timeout",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "Status",
    }
}
