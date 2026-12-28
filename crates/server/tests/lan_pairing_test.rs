//! Tests of the pairing flow: invite codes, `poll_token` values, pending
//! approvals and what `lan-state.json` holds of them (task T2.2).
//!
//! Every test works on a store in a temporary directory and passes the
//! current time explicitly, so no test waits for anything. The assertions
//! about storage read `lan-state.json` as text: a plaintext credential must
//! be absent from it and its digest must be present. The digests are
//! recomputed here with `sha2`, independently of the store.
//!
//! No test here installs the process-wide store and none opens a socket.
//!
//! The redeem itself approves the pairing and issues the session, so the
//! share-link flow needs no decision and no poll. The `poll_token` and the
//! pending records of the decision flow remain covered: a `lan-state.json`
//! of an earlier version can still hold a request that waits for the
//! owner, and the tests write exactly that state by hand.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::Path;

use chrono::{DateTime, TimeDelta, Utc};
use repoharbor_server::lan::config::{
    LanConfig, LanPairingConfig, LanSanEntry, LanSanEntryType, LanSessionConfig,
};
use repoharbor_server::lan::dto::{CreateInviteResponse, PendingRequestSummary};
use repoharbor_server::lan::dto::{
    LanErrorBody, LanErrorCode, LanSettingsResponse, PairingState, RedeemRequest, RedeemResponse,
    StatusPollRequest, UpdateLanSettingsRequest, CSRF_COOKIE, SESSION_COOKIE,
};
use repoharbor_server::lan::listener;
use repoharbor_server::lan::owner;
use repoharbor_server::lan::pairing::{
    sanitize_device_name, DeviceNameError, InviteCode, LanCredentialStore, LanStoreError,
    PairingError, PendingState, PollOutcome, RedeemedSession, DEVICE_NAME_MAX_CHARS,
    INVITE_CODE_CHARS,
};
use repoharbor_server::lan::session::AuthoritySet;
use sha2::{Digest, Sha256};

/// The address a remote device would have.
const PEER: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));

/// A private IPv4 address that passes every bind address rule.
const LAN_ADDRESS: &str = "192.168.1.5";

/// The LAN listener port.
const LAN_PORT: u16 = 8428;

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

/// A well-formed invite code that was never issued: 26 zero bits groups.
const UNKNOWN_CODE: &str = "AAAAAAAAAAAAAAAAAAAAAAAAAA";

/// A canonical invite code for parser checks: 25 letters and a last
/// character whose padding bits are zero.
const CANONICAL_CODE: &str = "ABCDEFGHIJKLMNOPQRSTUVWXY4";

/// The pairing limits the configuration gives by default.
fn pairing() -> LanPairingConfig {
    LanPairingConfig::default()
}

/// The session limits the configuration gives by default.
fn session() -> LanSessionConfig {
    LanSessionConfig::default()
}

/// The authority a session is issued for.
fn authority() -> AuthoritySet {
    AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: LAN_ADDRESS.to_string(),
        }],
        LAN_PORT,
    )
}

/// A loaded store for `dir`, with its clock at [`t0`].
fn new_store(dir: &Path) -> LanCredentialStore {
    LanCredentialStore::load(dir, t0()).expect("a missing state file loads as empty")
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

/// Creates an invite and asserts that it succeeded.
fn invite(
    store: &LanCredentialStore,
    now: DateTime<Utc>,
) -> repoharbor_server::lan::pairing::InviteCreated {
    store
        .create_invite(&pairing(), now)
        .expect("an invite is created")
}

/// Redeems the code from [`PEER`] as `device`, and asserts that it issued a
/// session at once.
fn redeem(
    store: &LanCredentialStore,
    code: &str,
    device: &str,
    now: DateTime<Utc>,
) -> RedeemedSession {
    store
        .redeem(&session(), &authority(), code, device, PEER, now, None)
        .expect("a valid invite is redeemed")
}

/// Asserts that `result` is the uniform rejection of a pairing credential.
fn assert_rejected<T: std::fmt::Debug>(result: Result<T, PairingError>) {
    match result {
        Err(PairingError::Rejected) => {}
        other => panic!("expected the uniform rejection, got {other:?}"),
    }
}

/// A pairing request that waits for the owner, as a state file of an
/// earlier version holds it: written by hand, then loaded.
///
/// The device that redeemed it keeps the `poll_token`; the owner decides
/// through `approve` or `reject`.
struct LegacyPending {
    /// The store over the hand-written state.
    store: LanCredentialStore,
    /// The `poll_token` the waiting device holds.
    poll_token: String,
    /// The identifier of the pairing request.
    pending_id: String,
    /// The directory of the state file.
    dir: std::path::PathBuf,
}

/// Writes a state file with one pairing request in the `pending` state —
/// a redeem of the previous version, still waiting for the owner — and
/// loads the store over it.
fn legacy_pending(dir: &Path) -> LegacyPending {
    let poll_token = "legacy-poll-token-of-the-previous-version";
    let state = serde_json::json!({
        "next_invite_seq": 2,
        "invites": [],
        "pending": [{
            "id": "legacy-pending-1",
            "invite_id": "legacy-invite-1",
            "invite_seq": 1,
            "device_name": "TV",
            "peer_ip": PEER.to_string(),
            "poll_token_hash": sha256_hex(poll_token),
            "state": "pending",
            "requested_at": t0(),
            "expires_at": seconds_later(t0(), 900),
            "decided_at": null,
        }],
        "sessions": [],
    });
    std::fs::write(dir.join("lan-state.json"), state.to_string())
        .expect("the hand-written state is saved");
    LegacyPending {
        store: LanCredentialStore::load(dir, t0()).expect("the hand-written state file loads"),
        poll_token: poll_token.to_string(),
        pending_id: "legacy-pending-1".to_string(),
        dir: dir.to_path_buf(),
    }
}

/// The base32 value of one character of the RFC 4648 alphabet.
fn base32_value(ch: u8) -> u32 {
    match ch {
        b'A'..=b'Z' => u32::from(ch - b'A'),
        b'2'..=b'7' => u32::from(ch - b'2') + 26,
        other => panic!("character {} is outside base32", other as char),
    }
}

#[test]
fn invite_stores_only_digest() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());

    let created = invite(&store, t0());

    let text = state_text(dir.path());
    let normalized = created.code.normalized().to_string();
    let display = created.code.display();
    assert!(
        !text.contains(&normalized),
        "the normalized code must not be in the state file"
    );
    assert!(
        !text.contains(&display),
        "the displayed code must not be in the state file"
    );

    let digest = sha256_hex(&normalized);
    assert!(
        text.contains(&digest),
        "the digest of the normalized code must be in the state file"
    );
    let state = state_json(dir.path());
    assert_eq!(state["invites"][0]["digest"], digest);
    assert_eq!(state["invites"][0]["id"], created.id);
    assert_eq!(state["invites"][0]["seq"], 1);
    // The record has exactly these fields: none of them can hold a code.
    let record = state["invites"][0]
        .as_object()
        .expect("an invite is a JSON object");
    let mut keys: Vec<&str> = record.keys().map(String::as_str).collect();
    keys.sort_unstable();
    assert_eq!(keys, ["created_at", "digest", "expires_at", "id", "seq"]);
}

#[test]
fn invite_code_is_rfc4648_base32_unpadded_26_chars() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());

    let mut seen = std::collections::BTreeSet::new();
    for number in 0..16u32 {
        let now = seconds_later(t0(), i64::from(number));
        let created = invite(&store, now);
        let code = created.code.normalized();
        assert_eq!(code.len(), INVITE_CODE_CHARS, "a code has 26 characters");
        assert!(!code.contains('='), "a code is not padded");
        assert!(
            code.bytes()
                .all(|byte| byte.is_ascii_uppercase() || (b'2'..=b'7').contains(&byte)),
            "a code uses the RFC 4648 base32 alphabet only: {number}"
        );
        let last = base32_value(*code.as_bytes().last().unwrap());
        assert_eq!(
            last % 4,
            0,
            "the two padding bits of the last character are zero"
        );

        // Decoded without the store, the code is exactly 128 bits.
        let mut bits = String::new();
        for byte in code.bytes() {
            bits.push_str(&format!("{:05b}", base32_value(byte)));
        }
        let bits = &bits[..128];
        let bytes: Vec<u8> = bits
            .as_bytes()
            .chunks(8)
            .map(|chunk| u8::from_str_radix(std::str::from_utf8(chunk).unwrap(), 2).unwrap())
            .collect();
        assert_eq!(bytes.len(), 16);
        assert!(
            bytes.iter().any(|byte| *byte != 0),
            "random bytes are not all zero"
        );

        // The displayed form groups the same code in fives.
        let display = created.code.display();
        let groups: Vec<&str> = display.split('-').collect();
        assert_eq!(
            groups.iter().map(|group| group.len()).collect::<Vec<_>>(),
            [5, 5, 5, 5, 5, 1]
        );
        assert_eq!(display.replace('-', ""), code);

        assert!(seen.insert(code.to_string()), "codes do not repeat");
        assert!(store
            .revoke_invite(&created.id, now)
            .expect("the invite exists"));
    }
}

#[test]
fn invite_is_single_use() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let code = created.code.normalized().to_string();

    let first = store.redeem(&session(), &authority(), &code, "TV", PEER, t0(), None);
    assert!(first.is_ok(), "the first redeem of a code succeeds");

    let second = store.redeem(
        &session(),
        &authority(),
        &code,
        "TV",
        PEER,
        seconds_later(t0(), 1),
        None,
    );

    // The refusal says no more than the refusal of a code that never existed.
    let unknown = store.redeem(
        &session(),
        &authority(),
        UNKNOWN_CODE,
        "TV",
        PEER,
        seconds_later(t0(), 1),
        None,
    );
    assert_eq!(
        second.as_ref().err().map(PairingError::error_code),
        unknown.as_ref().err().map(PairingError::error_code)
    );
    assert_rejected(second);
    assert_rejected(unknown);

    let counts = store.counts(seconds_later(t0(), 1)).unwrap();
    assert_eq!(counts.sessions, 1, "the code produced exactly one session");
    assert_eq!(
        (counts.invites, counts.pending),
        (0, 0),
        "a redeemed invite is gone and nothing waits for a decision"
    );
}

#[test]
fn expired_invite_is_rejected() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());

    let first = invite(&store, t0());
    let last_valid = seconds_later(t0(), 299);
    assert!(store
        .list_invites(last_valid)
        .unwrap()
        .iter()
        .any(|invite| invite.id == first.id));
    redeem(&store, first.code.normalized(), "TV", last_valid);
    assert_eq!(
        state_json(dir.path())["sessions"][0]["invite_seq"],
        first.seq,
        "the session names the invite it came from"
    );

    // The second invite lives for the full 300 seconds and no longer.
    let created_at = seconds_later(t0(), 1);
    let second = invite(&store, created_at);
    let expired_at = seconds_later(created_at, 300);
    assert_rejected(store.redeem(
        &session(),
        &authority(),
        second.code.normalized(),
        "TV",
        PEER,
        expired_at,
        None,
    ));
    assert!(
        store.list_invites(expired_at).unwrap().is_empty(),
        "an expired invite is no longer listed"
    );

    // With the first invite expired too, the limit is free again.
    let third = store
        .create_invite(&pairing(), seconds_later(t0(), 300))
        .unwrap();
    assert_eq!(third.seq, 3, "invite numbers keep growing");
}

#[test]
fn only_one_valid_invite() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());

    let first = invite(&store, t0());
    let error = store
        .create_invite(&pairing(), seconds_later(t0(), 1))
        .expect_err("a second invite is refused while the first is valid");
    assert!(matches!(error, PairingError::InviteLimitReached));
    assert_eq!(error.error_code(), LanErrorCode::InviteLimitReached);

    let listed = store.list_invites(seconds_later(t0(), 1)).unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(listed[0].id, first.id);

    // Revoking the invite frees the limit.
    assert!(store
        .revoke_invite(&first.id, seconds_later(t0(), 2))
        .unwrap());
    let second = store
        .create_invite(&pairing(), seconds_later(t0(), 2))
        .unwrap();
    assert_eq!(second.seq, 2);

    // The limit is the configured one.
    assert!(store
        .revoke_invite(&second.id, seconds_later(t0(), 3))
        .unwrap());
    let wider = LanPairingConfig {
        max_concurrent_invites: 2,
        ..pairing()
    };
    let now = seconds_later(t0(), 3);
    assert!(store.create_invite(&wider, now).is_ok());
    assert!(store.create_invite(&wider, now).is_ok());
    assert!(matches!(
        store.create_invite(&wider, now),
        Err(PairingError::InviteLimitReached)
    ));
}

#[test]
fn redeem_auto_approves_and_returns_session() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());

    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());

    // The session exists at once, with its tokens in plaintext here and
    // nowhere else.
    assert_eq!(redeemed.session.device_name, "TV");
    assert_eq!(redeemed.session.expires_at, seconds_later(t0(), 604_800));
    assert_eq!(
        state_json(dir.path())["sessions"][0]["invite_seq"],
        created.seq
    );
    let token = redeemed.session_token.expose();
    assert_eq!(
        token.len(),
        43,
        "the session token has 256 bits in base64url without padding"
    );
    assert!(
        token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'),
        "the session token is base64url without padding"
    );

    // The session token works: the store authenticates it.
    let authenticated = store.authenticate(token, t0(), None).unwrap();
    assert!(
        authenticated.is_some(),
        "the session of the redeem is a live session"
    );

    // Nothing waits for a decision, in memory or in the file.
    assert!(store.list_pending(t0()).unwrap().is_empty());
    let counts = store.counts(t0()).unwrap();
    assert_eq!((counts.invites, counts.pending, counts.sessions), (0, 0, 1));

    // The state file holds the session by its hashes; no token is in it.
    let state = state_json(dir.path());
    assert_eq!(state["pending"], serde_json::json!([]));
    assert_eq!(state["sessions"].as_array().unwrap().len(), 1);
    let text = state_text(dir.path());
    assert!(
        !text.contains(token),
        "the session token is not in the file"
    );
    assert!(
        !text.contains(redeemed.csrf_token.expose()),
        "the CSRF token is not in the file"
    );
    assert!(
        text.contains(&sha256_hex(token)),
        "the hash of the session token is in the file"
    );

    // The redeem response is the 200 approved body of the contract.
    let response = RedeemResponse::approved();
    assert_eq!(response.state, PairingState::Approved);
    assert_eq!(
        serde_json::to_value(response).unwrap(),
        serde_json::json!({"state": "approved"})
    );
}

#[test]
fn poll_token_stores_only_hash() {
    // A pending record of the legacy decision flow, written by hand, still
    // stores only the hash of its `poll_token`.
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());

    let text = state_text(&legacy.dir);
    assert!(
        !text.contains(&legacy.poll_token),
        "the poll_token must not be in the state file"
    );
    let digest = sha256_hex(&legacy.poll_token);
    assert!(
        text.contains(&digest),
        "the hash of the poll_token must be in the state file"
    );
    let state = state_json(&legacy.dir);
    assert_eq!(state["pending"][0]["poll_token_hash"], digest);
    assert_eq!(state["pending"][0]["device_name"], "TV");
    assert_eq!(state["pending"][0]["state"], "pending");
}

#[test]
fn status_requires_poll_token() {
    // The legacy decision flow: a request that waits, and is then approved.
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let token = &legacy.poll_token;

    // Without the token nobody learns that the request was approved.
    let now = seconds_later(t0(), 1);
    for missing in ["", " ", "not-a-token", UNKNOWN_CODE] {
        let result = legacy.store.poll(&session(), &authority(), missing, now);
        assert_rejected(result);
    }
    let other = legacy.store.redeem(
        &session(),
        &authority(),
        UNKNOWN_CODE,
        "TV",
        PEER,
        now,
        None,
    );
    assert_rejected(other);

    // The owner approves; with the token the approved request is collected.
    assert!(legacy.store.approve(&legacy.pending_id, now).unwrap());
    let outcome = legacy
        .store
        .poll(&session(), &authority(), token, now)
        .expect("the poll_token is valid once");
    assert!(
        matches!(outcome, PollOutcome::Approved(_)),
        "an approved request yields its session"
    );

    // Before the owner decides, the token reports pending and nothing else does.
    let dir = tempfile::tempdir().unwrap();
    let waiting = legacy_pending(dir.path());
    let now = seconds_later(t0(), 1);
    assert_rejected(waiting.store.poll(&session(), &authority(), "", now));
    assert!(matches!(
        waiting
            .store
            .poll(&session(), &authority(), &waiting.poll_token, now),
        Ok(PollOutcome::Pending)
    ));
}

#[test]
fn poll_token_is_single_use() {
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let token = legacy.poll_token.clone();
    let pending_id = legacy.pending_id.clone();
    let store = legacy.store;
    let now = seconds_later(t0(), 1);

    assert!(store.approve(&pending_id, now).unwrap());
    let first = store.poll(&session(), &authority(), &token, now);
    assert!(matches!(first, Ok(PollOutcome::Approved(_))));

    // The same token again, immediately after: refused, with no grace period.
    assert_rejected(store.poll(&session(), &authority(), &token, now));
    assert_rejected(store.poll(&session(), &authority(), &token, seconds_later(t0(), 2)));

    let listed = store.list_pending(seconds_later(t0(), 2)).unwrap();
    assert!(
        !listed.iter().any(|request| request.id == pending_id),
        "a collected request is gone"
    );
    let counts = store.counts(seconds_later(t0(), 2)).unwrap();
    assert_eq!(
        (counts.pending, counts.sessions),
        (0, 1),
        "exactly one session exists"
    );
}

#[test]
fn status_without_token_never_sets_cookie() {
    // A legacy request that at first waits for a decision and is then
    // approved.
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let valid = legacy.poll_token.clone();
    let store = legacy.store;
    assert!(store
        .approve(&legacy.pending_id, seconds_later(t0(), 1))
        .unwrap());

    let stages: [(DateTime<Utc>, &str); 2] =
        [(t0(), "waiting"), (seconds_later(t0(), 1), "approved")];

    for (now, stage) in stages {
        // Without a valid poll_token no call may return a session token or
        // a CSRF token, which are what the two cookies are made of.
        for token in ["", " ", "wrong", UNKNOWN_CODE] {
            let result = store.poll(&session(), &authority(), token, now);
            match &result {
                Err(PairingError::Rejected) => {}
                other => panic!("without a valid token the answer is the rejection, got {other:?}"),
            }
            assert!(
                !matches!(result, Ok(PollOutcome::Approved(_))),
                "no token means no session ({stage})"
            );
        }
    }

    // Only the valid token of the approved request collects a session.
    let collected = store.poll(&session(), &authority(), &valid, seconds_later(t0(), 2));
    assert!(matches!(collected, Ok(PollOutcome::Approved(_))));

    // A store whose approved request was never polled with the right token
    // holds no session at all.
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let store = legacy.store;
    assert!(store.approve(&legacy.pending_id, t0()).unwrap());
    for token in ["", " ", "wrong", UNKNOWN_CODE] {
        assert_rejected(store.poll(&session(), &authority(), token, seconds_later(t0(), 1)));
    }
    assert!(store
        .list_sessions(seconds_later(t0(), 1))
        .unwrap()
        .is_empty());
    assert_eq!(state_json(dir.path())["sessions"], serde_json::json!([]));
}

#[test]
fn approved_pending_record_expires_without_session() {
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let store = legacy.store;
    let token = legacy.poll_token.clone();
    let pending_id = legacy.pending_id.clone();
    assert!(store.approve(&pending_id, t0()).unwrap());

    // The approved request lives for pending_ttl_secs, like every request.
    let last_valid = seconds_later(t0(), 899);
    let state = state_json(dir.path());
    assert_eq!(state["pending"][0]["state"], "approved");
    assert_eq!(
        state["sessions"],
        serde_json::json!([]),
        "approval creates no session"
    );

    // One second later it is gone, and with it the poll_token.
    let gone = seconds_later(t0(), 900);
    assert_rejected(store.poll(&session(), &authority(), &token, gone));
    assert!(
        store
            .list_pending(gone)
            .unwrap()
            .iter()
            .all(|request| request.id != pending_id),
        "the expired request is lazily removed"
    );
    assert!(store.list_sessions(gone).unwrap().is_empty());
    let state = state_json(dir.path());
    assert_eq!(state["pending"], serde_json::json!([]));
    assert_eq!(state["sessions"], serde_json::json!([]));

    // Collected in time, the same request does produce its session.
    let dir = tempfile::tempdir().unwrap();
    let other = legacy_pending(dir.path());
    let store = other.store;
    assert!(store.approve(&other.pending_id, t0()).unwrap());
    assert!(matches!(
        store.poll(&session(), &authority(), &other.poll_token, last_valid),
        Ok(PollOutcome::Approved(_))
    ));
}

#[test]
fn invalid_invite_variants_are_indistinguishable() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let now = seconds_later(t0(), 1);

    // Four invalid invites, each invalid for its own reason.
    let consumed = invite(&store, t0());
    redeem(&store, consumed.code.normalized(), "TV", t0());
    let revoked = store.create_invite(&pairing(), t0()).unwrap();
    assert!(store.revoke_invite(&revoked.id, now).unwrap());
    let expiring = store.create_invite(&pairing(), t0()).unwrap();
    let after_expiry = seconds_later(t0(), 300);

    let variants: [(&str, String); 4] = [
        ("unknown", UNKNOWN_CODE.to_string()),
        ("consumed", consumed.code.normalized().to_string()),
        ("revoked", revoked.code.normalized().to_string()),
        ("expired", expiring.code.normalized().to_string()),
    ];

    let before = state_text(dir.path());
    let mut first: Option<PairingError> = None;
    for (name, code) in &variants {
        // The expired variant is redeemed after its time; the others now.
        let at = if *name == "expired" {
            after_expiry
        } else {
            now
        };
        let error = match store.redeem(&session(), &authority(), code, "TV", PEER, at, None) {
            Err(error) => error,
            Ok(redemption) => panic!(
                "the {name} invite was redeemed as {:?}",
                redemption.session.id
            ),
        };
        // One variant, without any payload: there is nothing to tell apart.
        assert!(matches!(error, PairingError::Rejected), "{name}: {error}");
        assert_eq!(error.error_code(), LanErrorCode::PairingRejected);
        assert_eq!(error.to_string(), "pairing credential refused", "{name}");
        assert_eq!(
            error.error_code().body().to_json(),
            "{\"error\":\"pairing_rejected\"}"
        );
        assert_eq!(
            error.error_code().http_status(),
            axum::http::StatusCode::UNAUTHORIZED
        );
        if let Some(previous) = &first {
            assert_eq!(previous.error_code(), error.error_code());
        }
        first = Some(error);
    }

    // No variant left a trace: the pending list and the file are as they were.
    assert!(store.list_pending(now).unwrap().is_empty());
    let sessions = store.list_sessions(now).unwrap();
    assert_eq!(
        sessions.len(),
        1,
        "only the earlier redeem issued a session"
    );
    assert_eq!(
        state_json(dir.path())["sessions"][0]["invite_seq"],
        1,
        "the session belongs to the invite the successful redeem consumed"
    );
    assert_eq!(state_text(dir.path()), before);
}

#[test]
fn device_name_is_sanitized() {
    // Control characters, line breaks and invisible format characters go.
    assert_eq!(
        sanitize_device_name("  Living\x00\r\nRoom\u{7f}\tTV  ").unwrap(),
        "LivingRoomTV"
    );
    assert_eq!(
        sanitize_device_name("\u{200b}Phone\u{202e}").unwrap(),
        "Phone"
    );
    assert_eq!(sanitize_device_name("Plain name").unwrap(), "Plain name");
    // Tag characters can carry hidden text; the combining grapheme joiner
    // is invisible as well.
    assert_eq!(
        sanitize_device_name("TV\u{e0041}\u{e0042}\u{034f}").unwrap(),
        "TV"
    );

    // The limit counts Unicode scalar values, not bytes.
    let longest = "设".repeat(DEVICE_NAME_MAX_CHARS);
    assert_eq!(sanitize_device_name(&longest).unwrap(), longest);
    assert!(matches!(
        sanitize_device_name(&format!("{longest}备")),
        Err(DeviceNameError::TooLong(65))
    ));

    // Control characters are stripped before the length is checked.
    let padded = format!("{}\u{2028}", "a".repeat(64));
    assert_eq!(sanitize_device_name(&padded).unwrap().len(), 64);

    // A name of which nothing is left is not a name.
    for empty in ["", "   ", "\r\n\t", "\u{200b}", "\u{2028}\u{2029}"] {
        assert!(
            matches!(sanitize_device_name(empty), Err(DeviceNameError::Empty)),
            "{empty:?}"
        );
    }

    // The store keeps the cleaned name and refuses the others as invalid requests.
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(
        &store,
        created.code.normalized(),
        "Bed\r\nroom\u{200b} TV",
        t0(),
    );
    assert_eq!(redeemed.session.device_name, "Bedroom TV");
    assert_eq!(
        store.list_sessions(t0()).unwrap()[0].device_name,
        "Bedroom TV"
    );

    let second = store.create_invite(&pairing(), t0()).unwrap();
    let error = store
        .redeem(
            &session(),
            &authority(),
            second.code.normalized(),
            "  \r\n ",
            PEER,
            t0(),
            None,
        )
        .expect_err("an empty device name is an invalid request");
    assert!(matches!(error, PairingError::InvalidRequest(_)));
    assert_eq!(error.error_code(), LanErrorCode::InvalidRequest);
    // The refused request did not consume the invite.
    assert_eq!(store.counts(t0()).unwrap().invites, 1);
    assert_eq!(store.counts(t0()).unwrap().sessions, 1);
}

#[test]
fn non_canonical_invite_code_is_invalid_request() {
    // Lower-case, grouped and padded with spaces: the same code.
    let reference = InviteCode::parse(CANONICAL_CODE).unwrap();
    let casual = InviteCode::parse(" abcde fghij klmno-pqrst uvwxy  4 ").unwrap();
    assert_eq!(reference.normalized(), casual.normalized());
    assert_eq!(
        sha256_hex(reference.normalized()),
        sha256_hex(casual.normalized())
    );

    // Each of these is not canonical base32 of 128 bits.
    for (raw, name) in [
        ("ABCDEFGHIJKLMNOPQRSTUVWXY", "25 characters"),
        ("ABCDEFGHIJKLMNOPQRSTUVWXY4A", "27 characters"),
        ("ABCDEFGHIJKLMNOPQRSTUVWXY4=", "padding"),
        (
            "1BCDEFGHIJKLMNOPQRSTUVWXY4",
            "digit 1 is outside the alphabet",
        ),
        (
            "ABCDEFGHIJKLMNOPQRSTUVWXY2",
            "padding bits of the last character are set",
        ),
    ] {
        assert!(InviteCode::parse(raw).is_err(), "{name}");
    }

    // A malformed code is an invalid request, which says nothing about invites,
    // and leaves every invite untouched.
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let error = store
        .redeem(&session(), &authority(), "1NVITE", "TV", PEER, t0(), None)
        .expect_err("a malformed code is refused");
    assert!(matches!(error, PairingError::InvalidRequest(_)));
    assert_eq!(
        error.error_code().http_status(),
        axum::http::StatusCode::BAD_REQUEST
    );
    assert_eq!(store.counts(t0()).unwrap().invites, 1);
    assert_eq!(store.list_invites(t0()).unwrap()[0].id, created.id);

    // Spacing inside the normalized code does not make it another code.
    redeem(&store, &created.code.display(), "TV", t0());
    assert_eq!(
        state_json(dir.path())["sessions"][0]["invite_seq"],
        created.seq
    );
}

#[test]
fn state_file_is_loaded_or_fails_closed() {
    // A missing file is an empty store.
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    assert!(
        !dir.path().join("lan-state.json").exists(),
        "nothing is written before a change"
    );
    assert!(store.list_invites(t0()).unwrap().is_empty());

    // A file that is not JSON is an error: the caller fails closed.
    std::fs::write(dir.path().join("lan-state.json"), "not json").unwrap();
    let error = LanCredentialStore::load(dir.path(), t0()).expect_err("a corrupt file is an error");
    assert!(matches!(error, LanStoreError::Storage(_)), "{error}");

    // A file that is JSON of another shape is an error too.
    std::fs::write(dir.path().join("lan-state.json"), "{\"sessions\": 7}").unwrap();
    assert!(LanCredentialStore::load(dir.path(), t0()).is_err());
}

#[test]
fn pairing_contracts_have_the_documented_json_shape() {
    // The error body is exactly {"error":"<code>"} for every code.
    let expected: [(LanErrorCode, u16, &str); 16] = [
        (LanErrorCode::Unauthenticated, 401, "unauthenticated"),
        (LanErrorCode::PairingRejected, 401, "pairing_rejected"),
        (LanErrorCode::Forbidden, 403, "forbidden"),
        (LanErrorCode::InvalidRequest, 400, "invalid_request"),
        (LanErrorCode::InvalidLanConfig, 400, "invalid_lan_config"),
        (LanErrorCode::NotFound, 404, "not_found"),
        (LanErrorCode::LanDisabled, 409, "lan_disabled"),
        (LanErrorCode::PortInUse, 409, "port_in_use"),
        (LanErrorCode::CertSanMismatch, 409, "cert_san_mismatch"),
        (LanErrorCode::CertExpired, 409, "cert_expired"),
        (
            LanErrorCode::InviteLimitReached,
            409,
            "invite_limit_reached",
        ),
        (LanErrorCode::ForcedOffByEnv, 409, "forced_off_by_env"),
        (LanErrorCode::CertMissing, 409, "cert_missing"),
        (
            LanErrorCode::TlsMaterialDirUnsupported,
            400,
            "tls_material_dir_unsupported",
        ),
        (LanErrorCode::RateLimited, 429, "rate_limited"),
        (LanErrorCode::LanUnavailable, 503, "lan_unavailable"),
    ];
    for (code, status, name) in expected {
        assert_eq!(code.code(), name);
        assert_eq!(code.http_status().as_u16(), status, "{name}");
        let body: LanErrorBody = serde_json::from_str(&code.body().to_json()).unwrap();
        assert_eq!(body.error, code);
        assert_eq!(code.body().to_json(), format!("{{\"error\":\"{name}\"}}"));
        assert_eq!(LanErrorCode::from_code(name), Some(code));
    }
    assert_eq!(LanErrorCode::from_code("bind_failed"), None);

    // Pairing requests refuse unknown fields and serialize as documented.
    let redeem: RedeemRequest =
        serde_json::from_str(r#"{"invite":"AAAAA","device_name":"TV"}"#).unwrap();
    assert_eq!(redeem.device_name, "TV");
    assert!(serde_json::from_str::<RedeemRequest>(r#"{"invite":"AAAAA"}"#).is_err());
    assert!(serde_json::from_str::<RedeemRequest>(
        r#"{"invite":"AAAAA","device_name":"TV","poll_token":"x"}"#
    )
    .is_err());
    let status: StatusPollRequest = serde_json::from_str(r#"{"poll_token":"abc"}"#).unwrap();
    assert_eq!(status.poll_token, "abc");

    // The redeem response is the approved body; the session tokens travel
    // in cookies, never here.
    let redeem = RedeemResponse::approved();
    assert_eq!(
        serde_json::to_value(redeem).unwrap(),
        serde_json::json!({"state": "approved"})
    );

    let status = repoharbor_server::lan::dto::StatusPollResponse::new(PairingState::Rejected);
    assert_eq!(
        serde_json::to_value(status).unwrap(),
        serde_json::json!({"state": "rejected"})
    );

    // The settings update changes only the fields it names.
    let update: UpdateLanSettingsRequest = serde_json::from_str(r#"{"port": 9000}"#).unwrap();
    let mut config = repoharbor_server::lan::config::LanConfig {
        bind_address: Some(LAN_ADDRESS.to_string()),
        ..Default::default()
    };
    update.apply(&mut config, t0());
    assert_eq!(config.port, 9000);
    assert_eq!(config.bind_address.as_deref(), Some(LAN_ADDRESS));
    assert!(serde_json::from_str::<UpdateLanSettingsRequest>(r#"{"enabled": true}"#).is_err());
    // Binding every interface clears the address; naming an address ends
    // binding every interface. The two ways to bind stay exclusive.
    let all: UpdateLanSettingsRequest =
        serde_json::from_str(r#"{"bind_all_interfaces": true, "bind_all_confirmed": true}"#)
            .unwrap();
    all.apply(&mut config, t0());
    assert_eq!(config.bind_address, None);
    assert!(config.bind_all_interfaces);
    assert_eq!(config.bind_all_confirmed_at, Some(t0()));
    let one: UpdateLanSettingsRequest =
        serde_json::from_str(r#"{"bind_address": "10.0.0.7"}"#).unwrap();
    one.apply(&mut config, t0());
    assert_eq!(config.bind_address.as_deref(), Some("10.0.0.7"));
    assert!(!config.bind_all_interfaces);
    let withdrawn: UpdateLanSettingsRequest =
        serde_json::from_str(r#"{"bind_all_confirmed": false}"#).unwrap();
    withdrawn.apply(&mut config, t0());
    assert_eq!(config.bind_all_confirmed_at, None);
    // An empty update changes nothing.
    UpdateLanSettingsRequest::default().apply(&mut config, t0());
    assert_eq!(config.bind_address.as_deref(), Some("10.0.0.7"));

    let settings = LanSettingsResponse::from(&config);
    assert_eq!(settings.port, 9000);
    assert_eq!(settings.pairing.invite_ttl_secs, 300);
}

#[test]
fn dto_debug_output_hides_secrets() {
    let redeem: RedeemRequest =
        serde_json::from_str(r#"{"invite":"INVITE_SENTINEL","device_name":"TV"}"#).unwrap();
    let response = RedeemResponse::approved();
    let status: StatusPollRequest =
        serde_json::from_str(r#"{"poll_token":"POLL_TOKEN_SENTINEL"}"#).unwrap();
    let invite = CreateInviteResponse {
        id: "invite-1".to_string(),
        seq: 1,
        code: "INVITE_SENTINEL".to_string(),
        share_url: Some("https://192.168.1.5:8428/lan/pairing?invite=INVITE_SENTINEL".to_string()),
        expires_at: t0(),
    };

    let printed = format!("{redeem:?} | {response:?} | {status:?} | {invite:?}");
    assert!(!printed.is_empty(), "the debug output is not empty");
    for secret in ["INVITE_SENTINEL", "POLL_TOKEN_SENTINEL"] {
        assert!(
            !printed.contains(secret),
            "Debug must not print a secret: {printed}"
        );
    }
    assert_eq!(printed.matches("[redacted]").count(), 4, "{printed}");

    // What is not a secret stays visible.
    assert!(printed.contains("device_name: \"TV\""), "{printed}");
    assert!(printed.contains("\"invite-1\""), "{printed}");
    assert!(printed.contains("state: Approved"), "{printed}");

    // On the wire the plaintext appears exactly where it belongs: in the one
    // response that hands it over — code and share link, once — and nowhere
    // else.
    let wire = serde_json::to_string(&invite).unwrap();
    assert_eq!(wire.matches("INVITE_SENTINEL").count(), 2, "{wire}");
    assert_eq!(
        serde_json::to_string(&response).unwrap(),
        r#"{"state":"approved"}"#
    );
}

#[test]
fn pending_summary_carries_state_and_decision_time() {
    let summary = PendingRequestSummary {
        id: "pending-1".to_string(),
        device_name: "TV".to_string(),
        peer_ip: "192.168.1.20".to_string(),
        requested_at: t0(),
        expires_at: seconds_later(t0(), 900),
        invite_seq: 3,
        state: PairingState::Approved,
        decided_at: Some(seconds_later(t0(), 5)),
        client: None,
    };
    let value = serde_json::to_value(&summary).unwrap();
    assert_eq!(value["state"], "approved");
    assert_eq!(
        value["decided_at"],
        serde_json::to_value(seconds_later(t0(), 5)).unwrap()
    );

    // A request that waits has no decision time.
    let waiting = PendingRequestSummary {
        state: PairingState::Pending,
        decided_at: None,
        ..summary
    };
    let value = serde_json::to_value(&waiting).unwrap();
    assert_eq!(value["state"], "pending");
    assert_eq!(value["decided_at"], serde_json::Value::Null);

    // The store reports the same two facts about a real request.
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    let store = &legacy.store;
    let pending_id = legacy.pending_id.clone();
    let listed = store.list_pending(t0()).unwrap();
    assert_eq!(
        (listed[0].state, listed[0].decided_at),
        (PendingState::Pending, None)
    );

    let decided_at = seconds_later(t0(), 7);
    assert!(store.approve(&pending_id, decided_at).unwrap());
    let listed = store.list_pending(decided_at).unwrap();
    assert_eq!(
        listed.len(),
        1,
        "an approved request stays listed until it is collected"
    );
    assert_eq!(listed[0].state, PendingState::Approved);
    assert_eq!(listed[0].decided_at, Some(decided_at));

    // Only requests that wait for a decision count as pending.
    let counts = store.counts(decided_at).unwrap();
    assert_eq!(counts.pending, 0);
}

#[test]
fn share_url_contains_invite_code() {
    // The share link the owner hands out is the pairing page with the
    // invite code as the `invite` query parameter.
    let code = "ABCDE-FGHIJ-KLMNO-PQRST-UVWXY";
    let link = owner::share_link(Some("https://192.168.1.5:8428"), code);
    assert_eq!(
        link.as_deref(),
        Some("https://192.168.1.5:8428/lan/pairing?invite=ABCDE-FGHIJ-KLMNO-PQRST-UVWXY")
    );

    // Without an access URL there is no link; the owner shares the code by
    // hand.
    assert_eq!(owner::share_link(None, code), None);

    // The response DTO carries the link next to the code, once.
    let response = CreateInviteResponse {
        id: "invite-1".to_string(),
        seq: 1,
        code: code.to_string(),
        share_url: link,
        expires_at: t0(),
    };
    let value = serde_json::to_value(&response).unwrap();
    assert_eq!(
        value["share_url"],
        "https://192.168.1.5:8428/lan/pairing?invite=ABCDE-FGHIJ-KLMNO-PQRST-UVWXY"
    );
    assert_eq!(value["code"], code);

    // A response without a link skips the field instead of writing null.
    let without_link = CreateInviteResponse {
        share_url: None,
        ..response
    };
    assert!(serde_json::to_value(&without_link)
        .unwrap()
        .get("share_url")
        .is_none());
}

#[tokio::test]
async fn redeem_sets_session_cookies() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    // The handler reads the real clock, so the invite has to be valid at
    // the real now, not at the test's frozen one.
    let created = store
        .create_invite(&pairing(), Utc::now())
        .expect("an invite is created");
    let authority = authority();
    let peer: SocketAddr = "192.168.1.20:51000".parse().unwrap();

    let response = listener::handle_redeem(
        std::sync::Arc::new(store),
        &authority,
        &LanConfig::default(),
        peer,
        &axum::http::HeaderMap::new(),
        axum::body::Bytes::from(
            serde_json::to_vec(&serde_json::json!({
                "invite": created.code.normalized(),
                "device_name": "TV",
            }))
            .unwrap(),
        ),
    )
    .await;

    // The redeem answers 200 approved, and the session travels in the two
    // cookies of the response, never in the body.
    assert_eq!(response.status(), axum::http::StatusCode::OK);
    let cookies: Vec<&str> = response
        .headers()
        .get_all(axum::http::header::SET_COOKIE)
        .iter()
        .map(|value| value.to_str().unwrap())
        .collect();
    assert_eq!(cookies.len(), 2, "the redeem sets both cookies");
    let session_cookie = cookies
        .iter()
        .find(|cookie| cookie.starts_with(SESSION_COOKIE))
        .expect("the session cookie is set");
    assert!(session_cookie.contains("HttpOnly"), "{session_cookie}");
    assert!(session_cookie.contains("Secure"), "{session_cookie}");
    assert!(
        cookies.iter().any(|cookie| cookie.starts_with(CSRF_COOKIE)),
        "the CSRF cookie is set"
    );
}

#[test]
fn legacy_state_file_loads_without_client_fields() {
    let dir = tempfile::tempdir().unwrap();
    // A state file of an earlier version: no `client`, `peer_ip`,
    // `hostname` or `user_name` fields on the session record.
    let state = serde_json::json!({
        "next_invite_seq": 1,
        "invites": [],
        "pending": [],
        "sessions": [{
            "id": "legacy-session-1",
            "token_hash": sha256_hex("legacy-token"),
            "csrf_token_hash": sha256_hex("legacy-csrf"),
            "device_name": "TV",
            "authority": {
                "san": [{"type": "ip", "value": "192.168.1.5"}],
                "port": 8428,
            },
            "invite_seq": 1,
            "issued_at": t0(),
            "expires_at": seconds_later(t0(), 3600),
            "last_seen_at": null,
        }],
    });
    std::fs::write(dir.path().join("lan-state.json"), state.to_string())
        .expect("the hand-written state is saved");

    let store = LanCredentialStore::load(dir.path(), t0())
        .expect("a legacy state file loads without error");
    let sessions = store.list_sessions(t0()).expect("the sessions list");
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].device_name, "TV");
    // The fields that the legacy file does not carry are None.
    assert!(sessions[0].client.is_none());
    assert!(sessions[0].peer_ip.is_none());
    assert!(sessions[0].hostname.is_none());
    assert!(sessions[0].user_name.is_none());
}

#[test]
fn redeem_stores_client_info_and_peer_ip() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());

    let client = repoharbor_server::lan::client_info::ClientInfo {
        browser: Some("Microsoft Edge".to_string()),
        browser_version: Some("120".to_string()),
        os: Some("Windows".to_string()),
        mobile: false,
        language: Some("en-US".to_string()),
    };
    let redeemed = store
        .redeem(
            &session(),
            &authority(),
            created.code.normalized(),
            "TV",
            PEER,
            t0(),
            Some(client.clone()),
        )
        .expect("a valid invite is redeemed");

    let state = state_json(dir.path());
    let session = &state["sessions"][0];
    assert_eq!(session["device_name"], "TV");
    assert_eq!(session["peer_ip"], PEER.to_string());
    assert_eq!(session["client"]["browser"], "Microsoft Edge");
    assert_eq!(session["client"]["browser_version"], "120");
    assert_eq!(session["client"]["os"], "Windows");
    assert_eq!(session["client"]["language"], "en-US");
    assert_eq!(
        redeemed.session.client.as_ref().unwrap().browser.as_deref(),
        Some("Microsoft Edge")
    );
    assert_eq!(redeemed.session.peer_ip.as_deref(), Some("192.168.1.20"));
}

#[test]
fn redeem_replaces_legacy_default_device_name() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());

    let client = repoharbor_server::lan::client_info::ClientInfo {
        browser: Some("Google Chrome".to_string()),
        browser_version: Some("120".to_string()),
        os: Some("Android".to_string()),
        mobile: true,
        language: None,
    };
    // The device sends the legacy default name "Android browser".
    let redeemed = store
        .redeem(
            &session(),
            &authority(),
            created.code.normalized(),
            "Android browser",
            PEER,
            t0(),
            Some(client),
        )
        .expect("a valid invite is redeemed");

    // The legacy name is replaced with the more informative default.
    assert_eq!(redeemed.session.device_name, "Google Chrome · Android");
}

#[test]
fn redeem_keeps_custom_device_name_when_not_legacy_default() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());

    let client = repoharbor_server::lan::client_info::ClientInfo {
        browser: Some("Google Chrome".to_string()),
        browser_version: Some("120".to_string()),
        os: Some("Windows".to_string()),
        mobile: false,
        language: None,
    };
    // The device sends a custom name.
    let redeemed = store
        .redeem(
            &session(),
            &authority(),
            created.code.normalized(),
            "My Laptop",
            PEER,
            t0(),
            Some(client),
        )
        .expect("a valid invite is redeemed");

    assert_eq!(redeemed.session.device_name, "My Laptop");
}

#[test]
fn authenticate_backfills_client_info_on_legacy_session() {
    let dir = tempfile::tempdir().unwrap();
    // A legacy session with no client info.
    let state = serde_json::json!({
        "next_invite_seq": 1,
        "invites": [],
        "pending": [],
        "sessions": [{
            "id": "legacy-session-2",
            "token_hash": sha256_hex("legacy-token-2"),
            "csrf_token_hash": sha256_hex("legacy-csrf-2"),
            "device_name": "TV",
            "authority": {
                "san": [{"type": "ip", "value": "192.168.1.5"}],
                "port": 8428,
            },
            "invite_seq": 1,
            "issued_at": t0(),
            "expires_at": seconds_later(t0(), 3600),
            "last_seen_at": null,
        }],
    });
    std::fs::write(dir.path().join("lan-state.json"), state.to_string())
        .expect("the hand-written state is saved");
    let store = LanCredentialStore::load(dir.path(), t0()).expect("the legacy state file loads");

    // The first authenticate call carries client info; it is backfilled.
    let client = repoharbor_server::lan::client_info::ClientInfo {
        browser: Some("Safari".to_string()),
        browser_version: Some("17".to_string()),
        os: Some("macOS".to_string()),
        mobile: false,
        language: None,
    };
    let authenticated = store
        .authenticate("legacy-token-2", t0(), Some(&client))
        .expect("the store is available")
        .expect("the session authenticates");
    assert_eq!(authenticated.id, "legacy-session-2");

    // The backfill is persisted.
    let state = state_json(dir.path());
    assert_eq!(state["sessions"][0]["client"]["browser"], "Safari");
    assert_eq!(state["sessions"][0]["client"]["os"], "macOS");
}

#[test]
fn authenticate_does_not_backfill_empty_client_info() {
    let dir = tempfile::tempdir().unwrap();
    // A legacy session with no client info.
    let state = serde_json::json!({
        "next_invite_seq": 1,
        "invites": [],
        "pending": [],
        "sessions": [{
            "id": "legacy-session-empty",
            "token_hash": sha256_hex("legacy-token-empty"),
            "csrf_token_hash": sha256_hex("legacy-csrf-empty"),
            "device_name": "TV",
            "authority": {
                "san": [{"type": "ip", "value": "192.168.1.5"}],
                "port": 8428,
            },
            "invite_seq": 1,
            "issued_at": t0(),
            "expires_at": seconds_later(t0(), 3600),
            "last_seen_at": null,
        }],
    });
    std::fs::write(dir.path().join("lan-state.json"), state.to_string())
        .expect("the hand-written state is saved");
    let store = LanCredentialStore::load(dir.path(), t0()).expect("the legacy state file loads");

    // An empty ClientInfo (no browser, no OS, no language, not mobile) must
    // not trigger a backfill or a write.
    let empty = repoharbor_server::lan::client_info::ClientInfo::default();
    let _ = store
        .authenticate("legacy-token-empty", t0(), Some(&empty))
        .expect("the store is available")
        .expect("the session authenticates");

    // The session still has no client info: the empty payload was not written.
    let sessions = store.list_sessions(t0()).unwrap();
    assert!(
        sessions[0].client.is_none(),
        "empty client info is not backfilled"
    );
}

#[test]
fn authenticate_exposes_peer_ip_and_has_hostname_for_lazy_resolution() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());
    let token = redeemed.session_token.expose();

    // A freshly redeemed session has a peer_ip and no hostname yet.
    let authenticated = store
        .authenticate(token, t0(), None)
        .expect("the store is available")
        .expect("the session authenticates");
    assert_eq!(
        authenticated.peer_ip.as_deref(),
        Some("192.168.1.20"),
        "the authenticated session carries the peer IP for lazy resolution"
    );
    assert!(
        !authenticated.has_hostname,
        "a fresh session has no hostname yet"
    );

    // After a hostname is set (as the lazy resolver would do), has_hostname
    // becomes true.
    assert!(store
        .update_session_hostname(
            &redeemed.session.id,
            Some("laptop-7".to_string()),
            None,
            t0(),
        )
        .expect("the store is available"));
    let authenticated = store
        .authenticate(token, t0(), None)
        .expect("the store is available")
        .expect("the session authenticates");
    assert!(
        authenticated.has_hostname,
        "after a hostname is set, has_hostname is true"
    );
}

#[test]
fn rename_session_updates_device_name() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());

    let updated = store
        .rename_session(&redeemed.session.id, "Living Room", t0())
        .expect("the session is renamed");
    assert_eq!(updated.device_name, "Living Room");

    // The rename is persisted.
    let state = state_json(dir.path());
    assert_eq!(state["sessions"][0]["device_name"], "Living Room");
}

#[test]
fn rename_session_rejects_empty_name() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());

    let result = store.rename_session(&redeemed.session.id, "   ", t0());
    assert!(matches!(result, Err(PairingError::InvalidRequest(_))));
}

#[test]
fn rename_session_unknown_id_is_not_found() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());

    let result = store.rename_session("does-not-exist", "New Name", t0());
    assert!(matches!(result, Err(PairingError::NotFound)));
}

#[test]
fn rename_pending_updates_device_name() {
    let dir = tempfile::tempdir().unwrap();
    let legacy = legacy_pending(dir.path());
    // The pending record is in the `pending` state; rename it.
    let updated = legacy
        .store
        .rename_pending(&legacy.pending_id, "Bedroom TV", t0())
        .expect("the pending request is renamed");
    assert_eq!(updated.device_name, "Bedroom TV");
}

#[test]
fn update_session_hostname_persists_hostname() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());

    let updated = store
        .update_session_hostname(
            &redeemed.session.id,
            Some("laptop-7".to_string()),
            Some("alice".to_string()),
            t0(),
        )
        .expect("the store is available");
    assert!(updated);

    let sessions = store.list_sessions(t0()).expect("the sessions list");
    assert_eq!(sessions[0].hostname.as_deref(), Some("laptop-7"));
    assert_eq!(sessions[0].user_name.as_deref(), Some("alice"));
}

#[test]
fn update_session_hostname_does_not_overwrite_existing() {
    let dir = tempfile::tempdir().unwrap();
    let store = new_store(dir.path());
    let created = invite(&store, t0());
    let redeemed = redeem(&store, created.code.normalized(), "TV", t0());

    // First update sets the hostname.
    store
        .update_session_hostname(
            &redeemed.session.id,
            Some("laptop-7".to_string()),
            Some("alice".to_string()),
            t0(),
        )
        .expect("the store is available");
    // Second update with a different hostname is a no-op: the hostname is
    // already set.
    let updated = store
        .update_session_hostname(
            &redeemed.session.id,
            Some("other-host".to_string()),
            Some("bob".to_string()),
            t0(),
        )
        .expect("the store is available");
    assert!(!updated);

    let sessions = store.list_sessions(t0()).expect("the sessions list");
    assert_eq!(sessions[0].hostname.as_deref(), Some("laptop-7"));
    assert_eq!(sessions[0].user_name.as_deref(), Some("alice"));
}
