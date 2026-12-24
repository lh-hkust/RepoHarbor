//! Tests of LAN sessions: what the state file keeps of them, what they are
//! bound to, their absolute expiry, revocation and the constant-time
//! comparisons behind all of it (task T2.2).
//!
//! Every test works on a store in a temporary directory and passes the
//! current time explicitly, so no test waits for a clock. A process
//! restart is a second store that loads the same directory.
//!
//! Test discipline for the process-wide store: `store_cannot_be_installed_twice`
//! is the only test in this binary that calls
//! `pairing::install`. It must stay the only one, because a process
//! publishes a store at most once and a test must never depend on the order
//! the tests run in.

use std::net::{IpAddr, Ipv4Addr};
use std::path::{Path, PathBuf};
use std::sync::Arc;

use chrono::{DateTime, TimeDelta, Utc};
use repoharbor_server::lan::config::{
    LanConfig, LanPairingConfig, LanSanEntry, LanSanEntryType, LanSessionConfig,
};
use repoharbor_server::lan::pairing::{
    constant_time_eq, normalize_invite_code, LanCredentialStore, PairingError, PollOutcome,
};
use repoharbor_server::lan::session::{
    split_authority, AuthoritySet, CollectedSession, RevocationEvent, RevocationStreamError,
    SessionEndReason, LAST_SEEN_PERSIST_SECS,
};
use repoharbor_server::lan::state_store::{InvalidateReason, SessionInvalidator};
use sha2::{Digest, Sha256};

/// The address a remote device would have.
const PEER: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));

/// A private IPv4 address that passes every bind address rule.
const LAN_ADDRESS: &str = "192.168.1.5";

/// Another private IPv4 address.
const OTHER_LAN_ADDRESS: &str = "10.0.0.7";

/// The LAN listener port.
const LAN_PORT: u16 = 8428;

/// Another port.
const OTHER_PORT: u16 = 8429;

/// Where every test's clock starts.
fn t0() -> DateTime<Utc> {
    DateTime::parse_from_rfc3339("2026-12-24T12:00:00Z")
        .unwrap()
        .with_timezone(&Utc)
}

/// `now` moved forward by `seconds`.
fn seconds_later(now: DateTime<Utc>, seconds: i64) -> DateTime<Utc> {
    now + TimeDelta::seconds(seconds)
}

fn pairing() -> LanPairingConfig {
    LanPairingConfig::default()
}

fn session() -> LanSessionConfig {
    LanSessionConfig::default()
}

/// The authority with one address.
fn authority() -> AuthoritySet {
    authority_on(LAN_ADDRESS, LAN_PORT)
}

/// The authority with `address` on `port`.
fn authority_on(address: &str, port: u16) -> AuthoritySet {
    AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: address.to_string(),
        }],
        port,
    )
}

/// A loaded store for `dir`, loaded at `now`.
fn load(dir: &Path, now: DateTime<Utc>) -> LanCredentialStore {
    LanCredentialStore::load(dir, now).expect("the state file loads")
}

/// The text of `lan-state.json` in `dir`.
fn state_text(dir: &Path) -> String {
    std::fs::read_to_string(dir.join("lan-state.json"))
        .expect("the store has written the state file")
}

/// `lan-state.json` in `dir` as JSON.
fn state_json(dir: &Path) -> serde_json::Value {
    serde_json::from_str(&state_text(dir)).expect("the state file is JSON")
}

/// Lower-case hex SHA-256 of `text`, computed independently of the store.
fn sha256_hex(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}

/// Runs the whole pairing flow and returns the session it issued.
fn issue(store: &LanCredentialStore, device: &str, now: DateTime<Utc>) -> CollectedSession {
    let created = store
        .create_invite(&pairing(), now)
        .expect("an invite is created");
    let redemption = store
        .redeem(&pairing(), created.code.normalized(), device, PEER, now)
        .expect("the invite is redeemed");
    assert!(store
        .approve(&redemption.pending_id, now)
        .expect("the request exists"));
    match store.poll(
        &session(),
        &authority(),
        redemption.poll_token.expose(),
        now,
    ) {
        Ok(PollOutcome::Approved(collected)) => *collected,
        other => panic!("an approved request yields its session, got {other:?}"),
    }
}

/// Authenticates `token` and asserts that it names no live session.
fn assert_refused(store: &LanCredentialStore, token: &str, now: DateTime<Utc>) {
    assert!(
        store
            .authenticate(token, now)
            .expect("the state is readable")
            .is_none(),
        "the token must be refused"
    );
}

#[test]
fn session_stores_only_hash() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());
    let session_token = collected.session_token.expose().to_string();
    let csrf_token = collected.csrf_token.expose().to_string();

    assert_eq!(
        session_token.len(),
        43,
        "the session token has 256 bits in base64url"
    );
    assert_eq!(
        csrf_token.len(),
        43,
        "the CSRF token has 256 bits in base64url"
    );
    assert_ne!(session_token, csrf_token);

    let text = state_text(dir.path());
    assert!(
        !text.contains(&session_token),
        "the session token is not in the state file"
    );
    assert!(
        !text.contains(&csrf_token),
        "the CSRF token is not in the state file"
    );
    assert!(
        text.contains(&sha256_hex(&session_token)),
        "the session hash is in the state file"
    );
    assert!(
        text.contains(&sha256_hex(&csrf_token)),
        "the CSRF hash is in the state file"
    );

    let state = state_json(dir.path());
    assert_eq!(
        state["sessions"][0]["token_hash"],
        sha256_hex(&session_token)
    );
    assert_eq!(
        state["sessions"][0]["csrf_token_hash"],
        sha256_hex(&csrf_token)
    );
    assert_eq!(state["sessions"][0]["id"], collected.session.id);
    // The record has exactly these fields: none besides the two hashes can
    // hold a token.
    let record = state["sessions"][0]
        .as_object()
        .expect("a session is a JSON object");
    let mut keys: Vec<&str> = record.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(
        keys,
        [
            "authority",
            "csrf_token_hash",
            "device_name",
            "expires_at",
            "id",
            "invite_seq",
            "issued_at",
            "last_seen_at",
            "token_hash",
        ]
    );
    assert_eq!(
        state["pending"],
        serde_json::json!([]),
        "the collected request is gone"
    );

    // The debug output of the store names no hash either.
    let debug = format!("{store:?}");
    assert!(!debug.contains(&sha256_hex(&session_token)));
}

#[test]
fn session_binds_device_and_authority() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "Living Room", t0());

    assert_eq!(collected.session.device_name, "Living Room");
    assert_eq!(collected.session.authority, authority());
    assert_eq!(collected.session.authority.san().len(), 1);
    assert_eq!(collected.session.authority.port(), LAN_PORT);

    let state = state_json(dir.path());
    assert_eq!(state["sessions"][0]["device_name"], "Living Room");
    assert_eq!(
        state["sessions"][0]["authority"]["port"],
        u64::from(LAN_PORT)
    );
    assert_eq!(state["sessions"][0]["authority"]["san"][0]["type"], "ip");
    assert_eq!(
        state["sessions"][0]["authority"]["san"][0]["value"],
        LAN_ADDRESS
    );

    // The binding survives a restart and is what the authenticated request gets.
    let restarted = load(dir.path(), seconds_later(t0(), 10));
    let authenticated = restarted
        .authenticate(collected.session_token.expose(), seconds_later(t0(), 10))
        .unwrap()
        .expect("the session survives the restart");
    assert_eq!(authenticated.device_name, "Living Room");
    assert_eq!(authenticated.authority, authority());
    assert_eq!(authenticated.id, collected.session.id);
}

#[test]
fn session_binds_authority_set_at_issue() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());

    // The authority changes afterwards: another address and another port.
    let moved = authority_on(OTHER_LAN_ADDRESS, OTHER_PORT);
    let now = seconds_later(t0(), 1);
    assert!(
        store
            .all_sessions_match_authority(&authority(), now)
            .unwrap(),
        "the issuing authority still matches"
    );
    assert!(
        !store.all_sessions_match_authority(&moved, now).unwrap(),
        "a changed authority no longer matches"
    );
    // A new port alone is a change.
    assert!(!store
        .all_sessions_match_authority(&authority_on(LAN_ADDRESS, OTHER_PORT), now)
        .unwrap());
    // A new address alone is a change.
    assert!(!store
        .all_sessions_match_authority(&authority_on(OTHER_LAN_ADDRESS, LAN_PORT), now)
        .unwrap());

    // The session keeps the set it was issued for until it is invalidated.
    let listed = store.list_sessions(now).unwrap();
    assert_eq!(listed[0].authority, authority());
    assert_eq!(listed[0].authority, collected.session.authority);

    // What the stored set accepts and refuses as a Host header.
    let bound = collected.session.authority;
    for host in ["192.168.1.5:8428", "192.168.1.5:8428 "] {
        assert!(
            bound.allows_authority(host),
            "{host} is an authority of the session"
        );
    }
    for host in [
        "192.168.1.5",
        "192.168.1.5:8429",
        "10.0.0.7:8428",
        "192.168.1.50:8428",
        "[::1]:8428",
        "[::1",
        "192.168.1.5:",
        ":8428",
        "",
    ] {
        assert!(
            !bound.allows_authority(host),
            "{host} is not an authority of the session"
        );
    }

    // A certificate with a host name matches that name case-insensitively.
    let named = AuthoritySet::new(
        [
            LanSanEntry {
                kind: LanSanEntryType::Dns,
                value: "Harbor.test".to_string(),
            },
            LanSanEntry {
                kind: LanSanEntryType::Ip,
                value: LAN_ADDRESS.to_string(),
            },
        ],
        LAN_PORT,
    );
    assert!(named.allows_authority("harbor.TEST:8428"));
    assert!(named.allows_authority("192.168.1.5:8428"));
    assert!(!named.allows_authority("harbor.test.:8428"));
    assert!(!named.allows_authority("192.168.1.5"));
    assert!(!named.allows_authority("192.168.1.5:443"));
    // An https authority without a port means port 443.
    let default_port = AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Dns,
            value: "harbor.test".to_string(),
        }],
        443,
    );
    assert!(default_port.allows_authority("harbor.test"));
    assert!(!default_port.allows_authority("harbor.test:8428"));
    // An IPv6 authority in brackets is split into its address.
    let v6 = AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: "::1".to_string(),
        }],
        8428,
    );
    assert!(v6.allows_authority("[::1]:8428"));
    assert!(
        v6.allows_authority("[0:0:0:0:0:0:0:1]:8428"),
        "an IP matches in any notation"
    );
    assert!(v6.allows_host("::1"));
    assert!(!v6.allows_authority("[::1]"));
    assert!(!v6.allows_authority("::1:8428"));

    // The same entries in another order are the same set.
    let reordered = AuthoritySet::new(
        [
            LanSanEntry {
                kind: LanSanEntryType::Dns,
                value: "harbor.test".to_string(),
            },
            LanSanEntry {
                kind: LanSanEntryType::Ip,
                value: LAN_ADDRESS.to_string(),
            },
            LanSanEntry {
                kind: LanSanEntryType::Ip,
                value: LAN_ADDRESS.to_string(),
            },
        ],
        LAN_PORT,
    );
    assert_eq!(named, reordered);
    assert_eq!(reordered.san().len(), 2, "duplicates are dropped");

    // Authorities are split into host and port the same way everywhere.
    assert_eq!(
        split_authority("192.168.1.5:8428"),
        Some(("192.168.1.5", Some(8428)))
    );
    assert_eq!(
        split_authority("[fe80::1]:8428"),
        Some(("fe80::1", Some(8428)))
    );
    assert_eq!(split_authority("[::1]"), Some(("::1", None)));
    assert_eq!(split_authority("harbor.test"), Some(("harbor.test", None)));
    assert_eq!(split_authority("host:99999"), None);
}

#[test]
fn sessions_survive_process_restart() {
    let dir = tempfile::tempdir().unwrap();
    let collected = {
        let store = load(dir.path(), t0());
        issue(&store, "TV", t0())
    };
    let token = collected.session_token.expose().to_string();

    // A new process loads the same directory: the session is still valid.
    let later = seconds_later(t0(), 3_600);
    let restarted = load(dir.path(), later);
    let authenticated = restarted
        .authenticate(&token, later)
        .unwrap()
        .expect("the session survived");
    assert_eq!(authenticated.id, collected.session.id);
    assert_eq!(authenticated.expires_at, collected.session.expires_at);
    assert_eq!(
        restarted.list_sessions(later).unwrap().len(),
        1,
        "process start is not a trigger that invalidates sessions"
    );

    // A revocation in that process outlives the next one.
    assert!(restarted
        .revoke_session(&collected.session.id, seconds_later(later, 60))
        .unwrap());
    drop(restarted);
    let much_later = seconds_later(later, 120);
    let third = load(dir.path(), much_later);
    assert_refused(&third, &token, much_later);
    assert!(third.list_sessions(much_later).unwrap().is_empty());
    assert_eq!(state_json(dir.path())["sessions"], serde_json::json!([]));

    // A live session whose time is over is not loaded, and leaves the file.
    let dir = tempfile::tempdir().unwrap();
    let collected = {
        let store = load(dir.path(), t0());
        issue(&store, "TV", t0())
    };
    assert_eq!(
        state_json(dir.path())["sessions"].as_array().unwrap().len(),
        1
    );
    let expired_at = collected.session.expires_at;
    let next = load(dir.path(), expired_at);
    assert!(next.list_sessions(expired_at).unwrap().is_empty());
    assert_refused(&next, collected.session_token.expose(), expired_at);
    let _unused = next;
}

#[test]
fn absolute_expiry_is_enforced() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());
    let token = collected.session_token.expose();
    let expires_at = collected.session.expires_at;

    // Seven days after issuance, to the second.
    assert_eq!(expires_at, seconds_later(t0(), 604_800));

    // Valid one second before, gone at the expiry instant and after it.
    let before = seconds_later(expires_at, -1);
    assert!(store.authenticate(token, before).unwrap().is_some());
    assert_refused(&store, token, expires_at);
    assert_refused(&store, token, seconds_later(expires_at, 1));
    assert!(
        store.list_sessions(expires_at).unwrap().is_empty(),
        "the expired session is removed"
    );
    assert!(!store
        .session_is_live(&collected.session.id, expires_at)
        .unwrap());
    assert_eq!(state_json(dir.path())["sessions"], serde_json::json!([]));

    // The lifetime is the configured one.
    let shorter = LanSessionConfig {
        absolute_ttl_secs: 600,
        renewal_allowed: false,
    };
    let created = store.create_invite(&pairing(), t0()).unwrap();
    let redemption = store
        .redeem(&pairing(), created.code.normalized(), "TV", PEER, t0())
        .unwrap();
    assert!(store.approve(&redemption.pending_id, t0()).unwrap());
    let outcome = store
        .poll(&shorter, &authority(), redemption.poll_token.expose(), t0())
        .unwrap();
    let PollOutcome::Approved(collected) = outcome else {
        panic!("the approved request yields its session");
    };
    assert_eq!(collected.session.expires_at, seconds_later(t0(), 600));
}

/// The source of the LAN modules that handle credentials.
fn credential_sources() -> Vec<(PathBuf, String)> {
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("src")
        .join("lan");
    ["pairing.rs", "session.rs"]
        .into_iter()
        .map(|name| {
            let path = root.join(name);
            let text = std::fs::read_to_string(&path).expect("the LAN source is part of the crate");
            (path, text)
        })
        .collect()
}

#[test]
fn no_renewal_path_exists() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());
    let token = collected.session_token.expose().to_string();
    let expires_at = collected.session.expires_at;

    // The session is used every day of its life. Its end never moves.
    let file_before = state_json(dir.path())["sessions"][0]["expires_at"].clone();
    for day in 1..7 {
        let now = seconds_later(t0(), day * 86_400);
        assert!(
            store.authenticate(&token, now).unwrap().is_some(),
            "day {day}"
        );
        assert_eq!(store.list_sessions(now).unwrap()[0].expires_at, expires_at);
        assert_eq!(
            state_json(dir.path())["sessions"][0]["expires_at"],
            file_before,
            "the file keeps the original expiry on day {day}"
        );
    }

    // No operation renews a session: the module has no such function, and
    // the configuration cannot ask for one.
    for (path, text) in credential_sources() {
        for name in [
            "renew",
            "refresh",
            "extend",
            "slide",
            "prolong",
            "touch_session",
        ] {
            assert!(
                !text.contains(&format!("fn {name}")),
                "{} must not have a function named {name}",
                path.display()
            );
        }
    }
    let renewing = LanConfig {
        session: LanSessionConfig {
            renewal_allowed: true,
            ..LanSessionConfig::default()
        },
        ..LanConfig::default()
    };
    assert!(
        renewing.validate().is_err(),
        "a configuration that allows renewal is invalid"
    );
}

#[tokio::test]
async fn revoke_invalidates_immediately() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let mut events = store.subscribe_revocations();
    let first = issue(&store, "TV", t0());
    let second = issue(&store, "Phone", seconds_later(t0(), 1));
    let mut unrelated = store.subscribe_revocations();

    // Revoking a session that does not exist reports that and revokes nothing.
    assert!(!store.revoke_session("no-such-session", t0()).unwrap());

    let now = seconds_later(t0(), 2);
    assert!(store.revoke_session(&first.session.id, now).unwrap());
    assert_refused(&store, first.session_token.expose(), now);
    assert!(
        store
            .authenticate(second.session_token.expose(), now)
            .unwrap()
            .is_some(),
        "the other session is untouched"
    );

    // The runtime is told which session ended and why, once.
    let event = events.recv().await.expect("a revocation event arrives");
    assert_eq!(
        event,
        RevocationEvent::Session {
            session_id: first.session.id.clone(),
            reason: SessionEndReason::OwnerRevoked,
        }
    );
    assert_eq!(
        unrelated.recv().await.expect("every subscriber is told"),
        event
    );
    assert!(!store.session_is_live(&first.session.id, now).unwrap());
    assert!(store.session_is_live(&second.session.id, now).unwrap());

    // The file no longer holds the hash of the revoked session.
    let state = state_json(dir.path());
    let sessions = state["sessions"].as_array().unwrap();
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0]["id"], second.session.id);

    // A second revocation of the same session has nothing left to revoke.
    assert!(!store.revoke_session(&first.session.id, now).unwrap());
}

#[tokio::test]
async fn authority_change_invalidates_all() {
    let dir = tempfile::tempdir().unwrap();
    let store = Arc::new(load(dir.path(), t0()));
    let first = issue(&store, "TV", t0());
    let second = issue(&store, "Phone", seconds_later(t0(), 1));
    let mut events = store.subscribe_revocations();

    // The authority changed: the sessions were issued for another set.
    let current = authority_on(OTHER_LAN_ADDRESS, LAN_PORT);
    let now = seconds_later(t0(), 2);
    assert!(!store.all_sessions_match_authority(&current, now).unwrap());

    // The context holds the store as its invalidator.
    let invalidator: Arc<dyn SessionInvalidator> = store.clone();
    invalidator.invalidate_all(InvalidateReason::AuthorityChanged);

    assert_refused(&store, first.session_token.expose(), now);
    assert_refused(&store, second.session_token.expose(), now);
    assert!(store.list_sessions(now).unwrap().is_empty());

    let event = events.recv().await.expect("a revocation event arrives");
    assert_eq!(
        event,
        RevocationEvent::All {
            reason: InvalidateReason::AuthorityChanged,
        }
    );

    // The invalidation outlives a restart.
    let restarted = load(dir.path(), seconds_later(t0(), 3));
    assert_refused(
        &restarted,
        first.session_token.expose(),
        seconds_later(t0(), 3),
    );
    assert_eq!(state_json(dir.path())["sessions"], serde_json::json!([]));

    // With no session left, every authority matches, so nothing is invalidated again.
    assert!(store.all_sessions_match_authority(&current, now).unwrap());
}

#[tokio::test]
async fn revoke_all_publishes_one_event() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let mut events = store.subscribe_revocations();
    issue(&store, "TV", t0());
    issue(&store, "Phone", seconds_later(t0(), 1));

    let count = store
        .revoke_all(InvalidateReason::OwnerRevokeAll, seconds_later(t0(), 2))
        .unwrap();
    assert_eq!(count, 2);
    assert_eq!(
        events.recv().await.unwrap(),
        RevocationEvent::All {
            reason: InvalidateReason::OwnerRevokeAll,
        }
    );
    assert_eq!(
        store
            .revoke_all(InvalidateReason::LanDisabled, seconds_later(t0(), 3))
            .unwrap(),
        0,
        "revoking again finds nothing, and is still published"
    );
    assert_eq!(
        events.recv().await.unwrap(),
        RevocationEvent::All {
            reason: InvalidateReason::LanDisabled,
        }
    );
    drop(events);
}

#[tokio::test]
async fn revocation_stream_ends_with_the_store() {
    let dir = tempfile::tempdir().unwrap();
    let mut events = {
        let store = load(dir.path(), t0());
        store.subscribe_revocations()
    };
    assert_eq!(events.recv().await, Err(RevocationStreamError::Closed));
}

#[test]
fn constant_time_compare_used() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let first = issue(&store, "TV", t0());
    let second = issue(&store, "Phone", seconds_later(t0(), 1));
    let session_id = first.session.id.clone();
    let csrf = first.csrf_token.expose().to_string();
    let now = seconds_later(t0(), 2);

    // A session token is accepted only when it is exactly the issued one.
    let token = first.session_token.expose().to_string();
    assert!(store.authenticate(&token, now).unwrap().is_some());
    let mut flipped = token.clone();
    flipped.pop();
    flipped.push(if token.ends_with('A') { 'B' } else { 'A' });
    let extended = format!("{token}x");
    let shortened = token[..token.len() - 1].to_string();
    let uppercased = token.to_uppercase();
    let lowercased = token.to_lowercase();
    let padded = format!(" {token} ");
    for wrong in [
        flipped.as_str(),
        extended.as_str(),
        shortened.as_str(),
        uppercased.as_str(),
        lowercased.as_str(),
    ] {
        assert!(
            store.authenticate(wrong, now).unwrap().is_none(),
            "{wrong:?} must be refused"
        );
    }
    // Surrounding whitespace of a header value is not part of the token.
    assert!(store.authenticate(&padded, now).unwrap().is_some());
    // The token of another session names that other session, nothing else.
    assert_eq!(
        store
            .authenticate(second.session_token.expose(), now)
            .unwrap()
            .map(|session| session.id),
        Some(second.session.id.clone())
    );

    // The CSRF token of a session is checked against that session alone.
    assert!(store.verify_csrf(&session_id, &csrf, now).unwrap());
    assert!(store
        .verify_csrf(&session_id, &format!(" {csrf} "), now)
        .unwrap());
    let mut other = csrf.clone();
    other.pop();
    other.push(if csrf.ends_with('A') { 'B' } else { 'A' });
    assert!(
        !store.verify_csrf(&session_id, &other, now).unwrap(),
        "a wrong CSRF token is refused"
    );
    assert!(!store.verify_csrf(&session_id, "", now).unwrap());
    assert!(
        !store.verify_csrf(&second.session.id, &csrf, now).unwrap(),
        "the CSRF token of one session does not serve another"
    );
    assert!(!store.verify_csrf("no-such-session", &csrf, now).unwrap());

    // The comparison helper itself never depends on where two values differ.
    assert!(constant_time_eq(b"abc", b"abc"));
    assert!(!constant_time_eq(b"abc", b"abd"));
    assert!(!constant_time_eq(b"abc", b"ab"));

    // The raw compare goes through subtle for every credential, and never
    // through a comparison that stops at the first difference.
    let sources = credential_sources();
    let joined: String = sources.iter().map(|(_, text)| text.as_str()).collect();
    assert!(
        joined.contains("use subtle::ConstantTimeEq"),
        "a LAN credential module imports subtle"
    );
    assert!(
        joined.contains(".ct_eq("),
        "the raw comparison is the one of subtle"
    );
    for (path, text) in &sources {
        let path = path.as_path();
        let text = text.as_str();
        for field in ["token_hash", "csrf_token_hash", "poll_token_hash", "digest"] {
            for direct in [
                format!("{field} == "),
                format!("{field}.eq("),
                format!("{field}.eq_ignore_ascii_case("),
                format!("== {field}"),
                format!("{field}.find("),
            ] {
                assert!(
                    !text.contains(&direct),
                    "{} must not compare {field} directly: {direct:?}",
                    path.display()
                );
            }
        }
        assert!(
            !path.ends_with("pairing.rs") || !text.contains("impl PartialEq for SecretString"),
            "a secret has no equality that could short-circuit",
        );
    }

    // A secret does not print itself, alone or inside a larger value.
    let printed = format!(
        "{:?} {:?} {} {}",
        first.session_token, first, first.csrf_token, first.session_token
    );
    assert!(
        !printed.contains(&token),
        "Debug and Display of a secret redact it"
    );
    assert!(!printed.contains(&csrf));
    assert!(printed.contains("[redacted]"));
}

#[test]
fn store_cannot_be_installed_twice() {
    // The only test in this binary that publishes the process-wide store.
    let first = tempfile::tempdir().unwrap();
    let second = tempfile::tempdir().unwrap();
    let before = repoharbor_server::lan::pairing::get().map(|store| store.path().to_path_buf());

    if before.is_none() {
        let store = Arc::new(load(first.path(), t0()));
        repoharbor_server::lan::pairing::install(store.clone())
            .expect("the first install succeeds");
        assert_eq!(
            repoharbor_server::lan::pairing::get()
                .as_ref()
                .map(Arc::as_ptr),
            Some(Arc::as_ptr(&store))
        );

        // A second install is refused and changes nothing.
        let other = Arc::new(load(second.path(), t0()));
        let error = repoharbor_server::lan::pairing::install(other)
            .expect_err("a second install is refused");
        assert_eq!(
            error,
            repoharbor_server::lan::pairing::StoreInstallError::AlreadyInstalled
        );
        assert_eq!(
            repoharbor_server::lan::pairing::get()
                .as_ref()
                .map(Arc::as_ptr),
            Some(Arc::as_ptr(&store))
        );
    } else {
        // Another test binary may have published a store first only if this
        // test ran twice in one process, which it never does. Reachable
        // only if the order of tests changed: a second install still fails.
        let other = Arc::new(load(second.path(), t0()));
        assert!(repoharbor_server::lan::pairing::install(other).is_err());
    }
}

#[test]
fn session_activity_is_written_at_most_once_a_minute() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());
    let token = collected.session_token.expose();
    assert_eq!(
        state_json(dir.path())["sessions"][0]["last_seen_at"],
        serde_json::Value::Null
    );

    // The first request records the time and writes it.
    let first = seconds_later(t0(), 1);
    store
        .authenticate(token, first)
        .unwrap()
        .expect("the session is live");
    assert_eq!(
        state_json(dir.path())["sessions"][0]["last_seen_at"],
        serde_json::to_value(first).unwrap()
    );

    // A request five seconds later moves the time in memory only.
    let soon = seconds_later(first, 5);
    store.authenticate(token, soon).unwrap();
    assert_eq!(
        store.list_sessions(soon).unwrap()[0].last_seen_at,
        Some(soon)
    );
    assert_eq!(
        state_json(dir.path())["sessions"][0]["last_seen_at"],
        serde_json::to_value(first).unwrap(),
        "the file is not rewritten for every request"
    );

    // Once a minute has passed, the next request writes the time again.
    let later = seconds_later(first, LAST_SEEN_PERSIST_SECS);
    store.authenticate(token, later).unwrap();
    assert_eq!(
        state_json(dir.path())["sessions"][0]["last_seen_at"],
        serde_json::to_value(later).unwrap()
    );
}

#[test]
fn a_store_that_cannot_be_written_refuses_to_issue_a_credential() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let live = issue(&store, "TV", t0());
    let token = live.session_token.expose().to_string();

    // A directory in place of the state file: every write fails from here on.
    let state_file = dir.path().join("lan-state.json");
    std::fs::remove_file(&state_file).unwrap();
    std::fs::create_dir(&state_file).unwrap();

    // A credential that cannot be made durable is not issued, and does not
    // exist in memory either.
    let error = store.create_invite(&pairing(), seconds_later(t0(), 1));
    let error = error.expect_err("an invite needs a durable file");
    assert!(matches!(error, PairingError::Store(_)), "{error}");
    assert_eq!(
        error.error_code(),
        repoharbor_server::lan::dto::LanErrorCode::LanUnavailable
    );
    assert!(store
        .list_invites(seconds_later(t0(), 1))
        .unwrap()
        .is_empty());

    // A revocation is kept in memory even when the file cannot be written;
    // the error says that the removal is not durable.
    let error = store
        .revoke_session(&live.session.id, seconds_later(t0(), 2))
        .expect_err("the removal is not durable");
    assert!(error.to_string().contains("state file"), "{error}");
    assert!(store
        .authenticate(&token, seconds_later(t0(), 2))
        .unwrap()
        .is_none());
    assert!(store
        .list_sessions(seconds_later(t0(), 2))
        .unwrap()
        .is_empty());

    // A read of the blocked file is an error too: nothing falls back to an
    // empty state.
    assert!(LanCredentialStore::load(dir.path(), seconds_later(t0(), 3)).is_err());
}

#[test]
fn invite_code_normalization_matches_the_displayed_form() {
    let grouped = "abcde-fghij-klmno-pqrst-uvwxy-z2345";
    assert_eq!(
        normalize_invite_code(grouped),
        "ABCDEFGHIJKLMNOPQRSTUVWXYZ2345"
    );
    assert_eq!(normalize_invite_code(" A B\tC\nD-E "), "ABCDE");
}

#[tokio::test]
async fn a_subscriber_that_falls_behind_rechecks_live_sessions() {
    let dir = tempfile::tempdir().unwrap();
    let store = load(dir.path(), t0());
    let collected = issue(&store, "TV", t0());

    // A subscriber that never reads while the store publishes more events
    // than the channel holds.
    let mut idle = store.subscribe_revocations();
    assert!(store
        .revoke_session(&collected.session.id, seconds_later(t0(), 1))
        .unwrap());
    for step in 2..1_100 {
        let _unused = store.revoke_all(InvalidateReason::HostPaused, seconds_later(t0(), step));
    }

    // The reader fell behind: it is told how many events it missed.
    let skipped = match idle.recv().await {
        Err(RevocationStreamError::Lagged(skipped)) => skipped,
        other => panic!("a subscriber that fell behind is told so, got {other:?}"),
    };
    assert!(skipped >= 1, "{skipped} events were missed");

    // The missed events are not repeated. The reader finds out for itself
    // which of its connections still belong to a live session.
    assert!(!store
        .session_is_live(&collected.session.id, seconds_later(t0(), 2_000))
        .unwrap());

    // The stream stays usable: the newest events are still delivered.
    let next = idle.recv().await;
    assert_eq!(
        next,
        Ok(RevocationEvent::All {
            reason: InvalidateReason::HostPaused,
        })
    );
}
