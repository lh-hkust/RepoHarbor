//! Tests of the LAN audit log (task T2.2).
//!
//! Each test installs a local subscriber with
//! `tracing::subscriber::with_default` and captures what the thread logs
//! into a `Mutex<Vec<u8>>`. A global subscriber can be installed once per
//! process only, and these tests must not depend on each other, so nothing
//! here touches the global one.
//!
//! Before a test asserts that a secret is absent from the log, it asserts
//! that the log is not empty: a capture that recorded nothing would make
//! every "does not contain" assertion pass for the wrong reason.

use std::io::{self, Write};
use std::net::{IpAddr, Ipv4Addr};
use std::path::Path;
use std::sync::{Arc, Mutex};

use chrono::{DateTime, Utc};
use repoharbor_server::lan::audit::{self, LifecycleEvent, RemoteRefusal, StopTrigger};
use repoharbor_server::lan::config::{
    LanPairingConfig, LanSanEntry, LanSanEntryType, LanSessionConfig,
};
use repoharbor_server::lan::pairing::LanCredentialStore;
use repoharbor_server::lan::session::AuthoritySet;
use repoharbor_server::lan::state_store::InvalidateReason;
use tracing_subscriber::fmt::MakeWriter;

/// The address a remote device would have.
const PEER: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));

/// The sentinels that must never reach a log line (A9).
const SENTINELS: [&str; 7] = [
    "INVITE_SENTINEL",
    "POLL_TOKEN_SENTINEL",
    "SESSION_SENTINEL",
    "KEY_SENTINEL",
    "PLATFORM_TOKEN_SENTINEL",
    "LLM_KEY_SENTINEL",
    "CREDENTIAL_URL_SENTINEL",
];

/// Where the test's clock starts.
fn t0() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-12-24T12:00:00Z")
        .unwrap()
        .with_timezone(&Utc)
}

/// Everything one thread logged, in order.
type Log = Arc<Mutex<Vec<u8>>>;

/// Writes log lines into the shared buffer.
struct LogWriter {
    log: Log,
}

impl Write for LogWriter {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        self.log.lock().unwrap().extend_from_slice(buf);
        Ok(buf.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Hands out a writer for the logging thread.
struct LogWriterMaker {
    log: Log,
}

impl<'a> MakeWriter<'a> for LogWriterMaker {
    type Writer = LogWriter;

    fn make_writer(&'a self) -> Self::Writer {
        LogWriter {
            log: self.log.clone(),
        }
    }
}

/// Runs `body` with a local subscriber that records every level, without
/// colors, and returns what was logged.
fn capture<R>(body: impl FnOnce() -> R) -> (R, String) {
    let log: Log = Arc::new(Mutex::new(Vec::new()));
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(LogWriterMaker { log: log.clone() })
        .finish();
    let result = tracing::subscriber::with_default(subscriber, body);
    let bytes = log.lock().unwrap().clone();
    (result, String::from_utf8(bytes).expect("the log is UTF-8"))
}

/// A store in a fresh temporary directory.
fn store(dir: &Path) -> LanCredentialStore {
    LanCredentialStore::load(dir, t0()).expect("a missing state file loads as empty")
}

/// The authority a session is issued for.
fn authority() -> AuthoritySet {
    AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: "192.168.1.5".to_string(),
        }],
        8428,
    )
}

#[test]
fn audit_records_remote_non_idempotent() {
    let ((), log) = capture(|| {
        audit::remote_request(PEER, Some("session-42"), "POST", "/api/sync/preview?item=7");
        audit::remote_request(PEER, None, "POST", "/lan/pairing/redeem");
    });

    // The capture works: something was recorded.
    assert!(
        !log.trim().is_empty(),
        "the audit log must record a remote request"
    );

    // A remote non-idempotent request leaves session id, peer address,
    // method and path.
    assert!(log.contains("lan: remote request"));
    assert!(log.contains("session_id=session-42"));
    assert!(log.contains("peer_ip=192.168.1.20"));
    assert!(log.contains("method=POST"));
    assert!(log.contains("path=/api/sync/preview"));
    // The query string is not recorded: it may carry a token.
    assert!(!log.contains("item=7"));
    // A request without a session records an empty id, not a placeholder
    // that looks like one.
    assert!(log.contains("session_id="));
    assert!(!log.contains("session_id=Some"));

    // Log lines are counted by their terminator: two requests, two lines.
    assert_eq!(
        log.lines()
            .filter(|line| line.contains("lan: remote request"))
            .count(),
        2
    );
}

#[test]
fn remote_text_cannot_forge_a_log_line() {
    let ((), log) = capture(|| {
        // A device name with line breaks and control characters.
        audit::lifecycle(LifecycleEvent::PairingRequested {
            pending_id: "pending-1".into(),
            invite_seq: 3,
            peer_ip: PEER,
            device_name: "living\r\nlan: pairing request approved\u{0000}\u{2028}".into(),
        });
    });

    assert!(!log.trim().is_empty(), "the lifecycle event was recorded");
    assert!(log.contains("lan: pairing request recorded"));
    assert!(log.contains("invite_seq=3"));
    // The injected text cannot start a line of its own: it is part of one
    // field value, with the line breaks removed.
    assert_eq!(log.lines().count(), 1, "one event is one line");
    assert!(!log.contains("\r"));
    assert!(!log.contains('\u{0000}'));
    assert!(!log.contains('\u{2028}'));
    assert!(!log.contains("\nlan:"));
    assert!(log.contains("device_name=livinglan: pairing request approved"));

    // The sanitizers themselves.
    assert_eq!(audit::sanitize_log_text("a\u{0007}b\u{0085}c"), "abc");
    assert_eq!(audit::sanitize_path("/api/x?token=SECRET#frag"), "/api/x");
    assert_eq!(audit::sanitize_path("/api/x"), "/api/x");
    assert_eq!(
        audit::sanitize_log_text(&"x".repeat(1_000)).chars().count(),
        audit::MAX_LOG_TEXT_CHARS
    );
    let url = audit::sanitize_url("https://user:password@example.test/x\nmore");
    assert!(
        !url.contains("password"),
        "credentials of a URL are masked: {url}"
    );
    assert!(!url.contains('\n'));
    assert!(url.contains("***@example.test/x"), "{url}");
    // The query string and the fragment of a URL are dropped: they can
    // carry a token.
    assert_eq!(
        audit::sanitize_url("https://example.test/x?token=SECRET#frag"),
        "https://example.test/x"
    );
    // A line break inside the user information is removed first; the
    // credentials it split apart are masked afterwards.
    let split = audit::sanitize_log_text("failed https://user:sec\u{2028}ret@example.test/x");
    assert!(!split.contains("secret"), "{split}");
    assert!(!split.contains("ret@"), "{split}");
    assert!(split.contains("https://***@example.test/x"), "{split}");
    assert!(url.ends_with("xmore"), "{url}");
}

#[test]
fn control_plane_refusal_logs_method_and_category_only() {
    let ((), log) = capture(|| {
        audit::control_plane_refused(
            "POST",
            "/api/lan/pending/abc123def/approve",
            Some("http://evil.example"),
            "control_header",
        );
        audit::control_plane_refused("GET", "/api/lan/sessions/zzz", None, "origin");
        audit::control_plane_write("DELETE", "/api/lan/sessions/zzz?x=1");
    });

    assert!(
        !log.trim().is_empty(),
        "the audit log must record a refused request"
    );
    assert!(log.contains("lan: control plane request refused"));
    // Method, category, origin and rule: no header value and no identifier.
    assert!(log.contains("method=POST"));
    // A category with braces is quoted by the log formatter.
    assert!(
        log.contains("path_category=\"pending/{id}/approve\""),
        "the log was:
{log}"
    );
    assert!(log.contains("origin=http://evil.example"));
    assert!(log.contains("rule=control_header"));
    assert!(
        !log.contains("abc123def"),
        "the identifier of the path is not logged"
    );
    assert!(log.contains("path_category=\"sessions/{id}\""));
    assert_eq!(log.matches("lan: control plane request refused").count(), 2);
    assert!(log.contains("rule=origin"));
    // An accepted write records method and path without the query string.
    assert!(log.contains("lan: control plane write accepted"));
    assert!(log.contains("path=/api/lan/sessions/zzz"));
    assert!(!log.contains("x=1"));

    // Every owner endpoint has a fixed category.
    for (path, category) in [
        ("/api/lan/settings", "settings"),
        ("/api/lan/status", "status"),
        ("/api/lan/interfaces", "interfaces"),
        ("/api/lan/enable", "enable"),
        ("/api/lan/disable", "disable"),
        ("/api/lan/cert/fingerprint", "cert/fingerprint"),
        ("/api/lan/cert/ca", "cert/ca"),
        ("/api/lan/cert/resign", "cert/resign"),
        ("/api/lan/invites", "invites"),
        ("/api/lan/invites/1", "invites/{id}"),
        ("/api/lan/pending", "pending"),
        ("/api/lan/pending/1/approve", "pending/{id}/approve"),
        ("/api/lan/pending/1/reject", "pending/{id}/reject"),
        ("/api/lan/sessions", "sessions"),
        ("/api/lan/sessions/revoke-all", "sessions/revoke-all"),
        ("/api/lan/sessions/1", "sessions/{id}"),
        ("/api/health", "unknown"),
        ("/api/lan/anything/else", "unknown"),
    ] {
        assert_eq!(audit::control_path_category(path), category, "{path}");
    }
}

#[test]
fn runtime_events_are_recorded() {
    let address: std::net::SocketAddr = "192.168.1.5:8428".parse().unwrap();
    let ((), log) = capture(|| {
        audit::runtime_started(address, false);
        audit::lan_enabled();
        audit::lan_disabled();
        audit::certificate_reissued("ab".repeat(32).as_str());
        audit::san_drift(&["10.0.0.7".to_string()]);
        audit::runtime_stopped(StopTrigger::OwnerDisable);
        audit::runtime_start_failed("cert_expired", "server certificate expired\nat startup");
        audit::rate_limited(PEER, "pairing_redeem", 30);
        audit::remote_request_rejected(PEER, RemoteRefusal::Unauthenticated);
        audit::state_store_write_deferred(
            "record session activity",
            &io::Error::other("disk full"),
            Some("session-7"),
        );
        audit::remote_request_rejected(PEER, RemoteRefusal::Unauthenticated);
    });

    assert!(
        !log.trim().is_empty(),
        "the audit log must record runtime events"
    );
    for expected in [
        "lan: listener started",
        "listen_addr=192.168.1.5:8428",
        "lan: access enabled",
        "lan: access disabled",
        "lan: certificate reissued",
        "lan: certificate does not cover configured addresses",
        "uncovered_count=1",
        "lan: listener stopped",
        "trigger=owner_disable",
        "lan: failed to start listener",
        "code=cert_expired",
        "lan: rate limit hit",
        "bucket=pairing_redeem",
        "retry_after_secs=30",
        "lan: remote request rejected",
        "reason=unauthenticated",
    ] {
        assert!(
            log.contains(expected),
            "the log must contain {expected:?}:\n{log}"
        );
    }
    // The line break of an error text does not split the line.
    assert!(!log.contains("\nat startup"));
    assert!(log.contains("at startup"));
    // A rate-limit hit is a remote party's doing: it is logged at debug level,
    // so it cannot be used to flood the log. Lifecycle events stay at info.
    let hit = log
        .lines()
        .find(|line| line.contains("lan: rate limit hit"))
        .expect("the hit is recorded");
    assert!(hit.contains("DEBUG"), "{hit}");
    let started = log
        .lines()
        .find(|line| line.contains("lan: listener started"))
        .expect("the start is recorded");
    assert!(started.contains("INFO"), "{started}");
    // A write that was kept in memory only names the session it concerns.
    assert!(log.contains("lan: change kept in memory only"));
    assert!(log.contains("operation=record session activity"));
    assert!(log.contains("session_id=session-7"));
    assert!(log.contains("disk full"));
}

#[test]
fn no_secrets_in_logs() {
    let dir = tempfile::tempdir().unwrap();
    let (secrets, log) = capture(|| {
        // The control: a line without any secret, through the same capture
        // path, proves the capture is live.
        audit::lan_enabled();

        let store = store(dir.path());
        let mut secrets: Vec<String> = Vec::new();

        let created = store
            .create_invite(&LanPairingConfig::default(), t0())
            .unwrap();
        secrets.push(created.code.normalized().to_string());
        secrets.push(created.code.display());
        // The code goes around one more time as a value in a refused request.
        let _unused = store.redeem(
            &LanSessionConfig::default(),
            &authority(),
            "INVITE_SENTINEL",
            "TV",
            PEER,
            t0(),
            None,
        );

        let redeemed = store
            .redeem(
                &LanSessionConfig::default(),
                &authority(),
                created.code.normalized(),
                "TV",
                PEER,
                t0(),
                None,
            )
            .unwrap();
        let session_token = redeemed.session_token.expose().to_string();
        let csrf_token = redeemed.csrf_token.expose().to_string();
        secrets.push(session_token.clone());
        secrets.push(csrf_token.clone());
        // A wrong token for the status endpoint of the legacy flow.
        let _unused = store.poll(
            &LanSessionConfig::default(),
            &authority(),
            "POLL_TOKEN_SENTINEL",
            t0(),
        );
        // A wrong session token for the authentication path.
        let _unused = store.authenticate("SESSION_SENTINEL", t0(), None);

        assert!(store
            .authenticate(&session_token, t0(), None)
            .unwrap()
            .is_some());
        assert!(store.revoke_session(&redeemed.session.id, t0()).unwrap());
        let _unused = store.revoke_all(InvalidateReason::HostPaused, t0());

        // Other kinds of secret pass through the log helpers as request
        // data: a query string, a URL with credentials and an error text.
        audit::remote_request(
            PEER,
            Some(&redeemed.session.id),
            "PATCH",
            "/api/platforms/1?token=PLATFORM_TOKEN_SENTINEL&api_key=LLM_KEY_SENTINEL&key=KEY_SENTINEL",
        );
        audit::runtime_start_failed(
            "internal",
            "failed to reach https://user:CREDENTIAL_URL_SENTINEL@example.test/",
        );
        secrets
    });

    // The capture is live: the control line and the lifecycle lines exist.
    assert!(
        !log.trim().is_empty(),
        "nothing was captured; the assertions below would be void"
    );
    assert!(
        log.contains("lan: access enabled"),
        "the control line was captured"
    );
    assert!(
        log.contains("lan: invite created"),
        "the lifecycle was captured"
    );
    assert!(log.contains("lan: pairing request recorded"));
    assert!(log.contains("lan: pairing request approved"));
    assert!(log.contains("lan: session issued"));
    assert!(log.contains("lan: session revoked"));
    assert!(log.contains("lan: all sessions revoked"));
    assert!(log.contains("reason=host_pause"));
    assert!(log.contains("lan: remote request"));
    assert!(log.contains("lan: failed to start listener"));

    // No credential the flow produced is in the log, in any form.
    for secret in &secrets {
        assert!(
            !log.contains(secret.as_str()),
            "the log must not contain a credential"
        );
    }
    // Nor is any other kind of secret that passed through the log helpers.
    for sentinel in SENTINELS {
        assert!(
            !log.contains(sentinel),
            "the log must not contain {sentinel}"
        );
    }
}

#[test]
fn audit_records_session_rename() {
    let dir = tempfile::tempdir().unwrap();
    let ((), log) = capture(|| {
        let store = store(dir.path());
        let created = store
            .create_invite(&LanPairingConfig::default(), t0())
            .unwrap();
        let redeemed = store
            .redeem(
                &LanSessionConfig::default(),
                &authority(),
                created.code.normalized(),
                "TV",
                PEER,
                t0(),
                None,
            )
            .unwrap();
        store
            .rename_session(&redeemed.session.id, "Living Room", t0())
            .unwrap();
    });
    assert!(log.contains("lan: session renamed"));
    assert!(log.contains("Living Room"));
}

#[test]
fn audit_records_pending_rename() {
    let dir = tempfile::tempdir().unwrap();
    let ((), log) = capture(|| {
        // A legacy pending record, written by hand.
        let poll_token = "legacy-poll-token-for-rename-audit";
        let state = serde_json::json!({
            "next_invite_seq": 2,
            "invites": [],
            "pending": [{
                "id": "pending-rename-1",
                "invite_id": "invite-1",
                "invite_seq": 1,
                "device_name": "TV",
                "peer_ip": PEER.to_string(),
                "poll_token_hash": sha256_hex_for_audit(poll_token),
                "state": "pending",
                "requested_at": t0(),
                "expires_at": t0() + chrono::TimeDelta::seconds(900),
                "decided_at": null,
            }],
            "sessions": [],
        });
        std::fs::write(dir.path().join("lan-state.json"), state.to_string()).unwrap();
        let store = store(dir.path());
        store
            .rename_pending("pending-rename-1", "Bedroom TV", t0())
            .unwrap();
    });
    assert!(log.contains("lan: pending request renamed"));
    assert!(log.contains("Bedroom TV"));
}

/// Lower-case hex SHA-256 of `text`, for the audit test's hand-written state.
fn sha256_hex_for_audit(text: &str) -> String {
    use sha2::Digest;
    let mut hasher = sha2::Sha256::new();
    hasher.update(text.as_bytes());
    hex_lower(&hasher.finalize())
}

/// Lower-case hexadecimal text of `bytes`.
fn hex_lower(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
