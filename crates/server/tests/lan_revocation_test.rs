//! Revocation tests for the LAN listener.
//!
//! These tests exercise the connection registry and the cancellation
//! tokens that end event streams when a session is revoked.

use std::sync::Arc;
use std::time::Duration;

use chrono::Utc;
use repoharbor_server::lan::config::{LanSanEntry, LanSanEntryType};
use repoharbor_server::lan::listener::{CancelToken, ConnectionHandle, ConnectionRegistry};
use repoharbor_server::lan::pairing::LanCredentialStore;
use repoharbor_server::lan::session::{AuthoritySet, RevocationEvent};
use repoharbor_server::lan::state_store::InvalidateReason;

fn test_store() -> Arc<LanCredentialStore> {
    let temp = tempfile::tempdir().unwrap();
    Arc::new(LanCredentialStore::load(temp.path(), Utc::now()).unwrap())
}

fn test_authority() -> AuthoritySet {
    AuthoritySet::new(
        [LanSanEntry {
            kind: LanSanEntryType::Ip,
            value: "127.0.0.1".to_string(),
        }],
        8428,
    )
}

#[tokio::test]
async fn cancel_token_fires_once() {
    let token = CancelToken::new();
    assert!(!token.is_cancelled());
    token.cancel();
    assert!(token.is_cancelled());
    // Firing again is a no-op.
    token.cancel();
    assert!(token.is_cancelled());
}

#[tokio::test]
async fn registry_aborts_session_connections() {
    let registry = ConnectionRegistry::new();
    let (handle, _abort_rx) = ConnectionHandle::new(Some("session-1".to_string()));
    let handle = Arc::new(handle);
    registry.bind(Arc::clone(&handle), "session-1").await;

    // The handle should not be retired yet.
    assert!(!handle.is_retired());

    // Abort the session's connections.
    registry.abort_session("session-1").await;

    // The handle should now be retired.
    assert!(handle.is_retired());
}

#[tokio::test]
async fn registry_aborts_all_connections() {
    let registry = ConnectionRegistry::new();
    let (handle1, _) = ConnectionHandle::new(Some("session-1".to_string()));
    let (handle2, _) = ConnectionHandle::new(Some("session-2".to_string()));
    let handle1 = Arc::new(handle1);
    let handle2 = Arc::new(handle2);
    registry.bind(Arc::clone(&handle1), "session-1").await;
    registry.bind(Arc::clone(&handle2), "session-2").await;

    registry.abort_all().await;

    assert!(handle1.is_retired());
    assert!(handle2.is_retired());
}

#[tokio::test]
async fn registry_stream_end_token_fires_on_abort() {
    let registry = ConnectionRegistry::new();
    let (handle, _) = ConnectionHandle::new(Some("session-1".to_string()));
    let handle = Arc::new(handle);
    registry.bind(Arc::clone(&handle), "session-1").await;

    let token = registry.stream_end_token("session-1").await;
    assert!(!token.is_cancelled());

    registry.abort_session("session-1").await;

    // Give the abort a moment to propagate.
    tokio::time::sleep(Duration::from_millis(10)).await;
    assert!(token.is_cancelled());
}

#[tokio::test]
async fn registry_reap_dead_removes_non_live_sessions() {
    let registry = ConnectionRegistry::new();
    let (handle, _) = ConnectionHandle::new(Some("session-1".to_string()));
    let handle = Arc::new(handle);
    registry.bind(Arc::clone(&handle), "session-1").await;

    // Reap with session-1 marked as not live.
    registry
        .reap_dead(|session_id| session_id != "session-1")
        .await;

    assert!(handle.is_retired());
}

#[tokio::test]
async fn revoke_all_publishes_event() {
    let store = test_store();
    let mut rx = store.subscribe_revocations();
    let count = store
        .revoke_all(InvalidateReason::OwnerRevokeAll, Utc::now())
        .unwrap();
    assert_eq!(count, 0); // No sessions to revoke.
    let event = rx.recv().await.unwrap();
    match event {
        RevocationEvent::All { reason } => {
            assert_eq!(reason, InvalidateReason::OwnerRevokeAll);
        }
        _ => panic!("expected All event"),
    }
}

#[tokio::test]
async fn revoked_session_fails_next_request() {
    let store = test_store();
    let authority = test_authority();
    let config = repoharbor_server::lan::config::LanConfig::default();

    // Create an invite and redeem it to set up a pairing flow.
    let invite = store.create_invite(&config.pairing, Utc::now()).unwrap();

    // Redeem the invite code.
    let redemption = store
        .redeem(
            &config.pairing,
            invite.code.normalized(),
            "test-device",
            "127.0.0.1".parse().unwrap(),
            Utc::now(),
        )
        .unwrap();

    // Approve the pairing request.
    store.approve(&redemption.pending_id, Utc::now()).unwrap();

    // Poll to get the session.
    let outcome = store
        .poll(
            &config.session,
            &authority,
            redemption.poll_token.expose(),
            Utc::now(),
        )
        .unwrap();

    let collected = match outcome {
        repoharbor_server::lan::pairing::PollOutcome::Approved(c) => c,
        _ => panic!("expected approved"),
    };

    // Authenticate with the session token.
    let authenticated = store
        .authenticate(collected.session_token.expose(), Utc::now())
        .unwrap();
    assert!(authenticated.is_some());
    let session_id = authenticated.as_ref().unwrap().id.clone();

    // Revoke the session.
    let revoked = store.revoke_session(&session_id, Utc::now()).unwrap();
    assert!(revoked);

    // The next authentication should fail.
    let authenticated = store
        .authenticate(collected.session_token.expose(), Utc::now())
        .unwrap();
    assert!(authenticated.is_none());
}
