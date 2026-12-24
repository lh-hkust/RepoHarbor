//! Tests of the LAN rate limits (task T2.2).
//!
//! The limiter takes the current instant as an argument, so no test waits:
//! each one moves a clock forward. Every test builds its own limiter, so
//! nothing is shared between tests and no socket is opened.

use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::time::{Duration, Instant};

use axum::extract::ConnectInfo;
use axum::http::Request;
use repoharbor_server::lan::config::LanRateLimitConfig;
use repoharbor_server::lan::rate_limit::{
    LanRateLimiter, PeerIp, RateLimitBucket, RateLimitDecision, WINDOW,
};

/// A peer address on a private network.
const PEER: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 20));

/// A second peer address.
const OTHER_PEER: IpAddr = IpAddr::V4(Ipv4Addr::new(192, 168, 1, 21));

/// The n-th address of a private network.
fn peer(n: u8) -> IpAddr {
    IpAddr::V4(Ipv4Addr::new(10, 0, 0, n))
}

/// Where every test's clock starts.
fn t0() -> Instant {
    Instant::now()
}

/// `start` moved forward by `seconds`.
fn at(start: Instant, seconds: u64) -> Instant {
    start + Duration::from_secs(seconds)
}

/// Asserts that the limiter allowed the request.
fn assert_allowed(limiter: &LanRateLimiter, peer: PeerIp, bucket: RateLimitBucket, now: Instant) {
    assert_eq!(
        limiter.check(peer, bucket, now),
        RateLimitDecision::Allowed,
        "the request must be allowed"
    );
}

/// Asserts that the limiter rate-limited the request, and returns the wait.
fn assert_limited(
    limiter: &LanRateLimiter,
    peer: PeerIp,
    bucket: RateLimitBucket,
    now: Instant,
) -> Duration {
    match limiter.check(peer, bucket, now) {
        RateLimitDecision::Limited { retry_after } => retry_after,
        other => panic!("the request must be rate-limited, got {other:?}"),
    }
}

#[test]
fn xff_is_ignored() {
    // The smallest configuration that still validates.
    let limiter = LanRateLimiter::new(LanRateLimitConfig {
        unauthenticated_per_minute_per_ip: 5,
        pairing_redeem_per_minute_per_ip: 2,
        pairing_status_per_minute_per_ip: 5,
        global_per_minute: 30,
        backoff_max_secs: 30,
    });
    let socket = SocketAddr::new(PEER, 40_000);
    let now = t0();

    // The headers a proxy would set. Each request claims a different
    // origin, but all of them come from the same socket address.
    let spoofed = [
        ("x-forwarded-for", vec!["203.0.113.1"]),
        ("forwarded", vec!["for=203.0.113.2"]),
        ("x-real-ip", vec!["203.0.113.3"]),
        ("cf-connecting-ip", vec!["203.0.113.4"]),
        ("x-forwarded-for", vec!["203.0.113.5", "203.0.113.6"]),
        ("forwarded", vec!["for=198.51.100.7;proto=https"]),
        ("x-real-ip", vec!["198.51.100.8"]),
        ("cf-connecting-ip", vec!["198.51.100.9"]),
    ];

    // The pipeline takes the peer address from ConnectInfo and from nothing
    // else; this is the extraction it performs.
    let mut allowed = 0;
    let mut limited = 0;
    for (name, values) in spoofed {
        let mut request = Request::builder().uri("/lan/pairing/redeem");
        for value in &values {
            request = request.header(name, *value);
        }
        let mut request = request.body(()).unwrap();
        request.extensions_mut().insert(ConnectInfo(socket));
        let peer_ip = PeerIp::from_connect_info(
            request
                .extensions()
                .get::<ConnectInfo<SocketAddr>>()
                .map(|info| info.0),
        );
        match limiter.check(peer_ip, RateLimitBucket::PairingRedeem, now) {
            RateLimitDecision::Allowed => allowed += 1,
            RateLimitDecision::Limited { .. } => limited += 1,
            RateLimitDecision::PeerUnknown => panic!("the peer address is known"),
        }
    }
    assert_eq!(
        (allowed, limited),
        (2, 6),
        "the bucket belongs to the socket address, whatever the headers say"
    );

    // A different socket address has its own bucket.
    let other = PeerIp::from_connect_info(Some(SocketAddr::new(OTHER_PEER, 40_001)));
    assert_allowed(&limiter, other, RateLimitBucket::PairingRedeem, now);

    // Two minutes later the window has moved on.
    assert_allowed(
        &limiter,
        PeerIp::Known(PEER),
        RateLimitBucket::PairingRedeem,
        at(now, 60),
    );
}

#[test]
fn missing_connect_info_is_rejected() {
    // The address is unknown: the default configuration.
    let limiter = LanRateLimiter::new(LanRateLimitConfig::default());
    let unknown = PeerIp::from_connect_info(None);
    assert_eq!(unknown, PeerIp::Unknown);

    // Every bucket refuses the request, every time.
    let now = t0();
    for bucket in [
        RateLimitBucket::Unauthenticated,
        RateLimitBucket::PairingRedeem,
        RateLimitBucket::PairingStatus,
    ] {
        for offset in [0, 1, 61, 3_600] {
            let decision = limiter.check(unknown, bucket, at(now, offset));
            assert_eq!(
                decision,
                RateLimitDecision::PeerUnknown,
                "a request without a peer address is refused"
            );
            assert_eq!(
                decision.retry_after_secs(),
                None,
                "refusal is not a rate limit"
            );
        }
    }

    // Not one refusal was counted against any address: a known peer still
    // has an empty bucket.
    assert_allowed(
        &limiter,
        PeerIp::Known(PEER),
        RateLimitBucket::Unauthenticated,
        now,
    );
}

#[test]
fn status_has_own_bucket() {
    let limiter = LanRateLimiter::new(LanRateLimitConfig::default());
    let peer = PeerIp::Known(PEER);
    let now = t0();

    // Five redeems from one address are allowed; the sixth is not.
    for _ in 0..5 {
        assert_allowed(&limiter, peer, RateLimitBucket::PairingRedeem, now);
    }
    let wait = assert_limited(&limiter, peer, RateLimitBucket::PairingRedeem, now);
    assert!(
        wait <= Duration::from_secs(30),
        "the wait never exceeds the backoff limit"
    );

    // Polling the status has its own, larger bucket and is not affected.
    for _ in 0..30 {
        assert_allowed(&limiter, peer, RateLimitBucket::PairingStatus, now);
    }
    assert_limited(&limiter, peer, RateLimitBucket::PairingStatus, now);

    // Neither bucket touched the unauthenticated bucket.
    for _ in 0..30 {
        assert_allowed(&limiter, peer, RateLimitBucket::Unauthenticated, now);
    }
    assert_limited(&limiter, peer, RateLimitBucket::Unauthenticated, now);

    // The redeem bucket is still exhausted for this address.
    assert_limited(&limiter, peer, RateLimitBucket::PairingRedeem, at(now, 30));
    assert_allowed(&limiter, peer, RateLimitBucket::PairingRedeem, at(now, 60));
}

#[test]
fn global_limit_caps_ip_rotation() {
    let limiter = LanRateLimiter::new(LanRateLimitConfig::default());
    let now = t0();
    let per_ip = 5;

    // Every address stays below its own limit; together they exceed the
    // global ceiling: 24 addresses use it up, the 25th finds none left.
    for number in 1..=25u8 {
        let address = PeerIp::Known(peer(number));
        for _ in 0..per_ip {
            if number <= 24 {
                assert_allowed(&limiter, address, RateLimitBucket::PairingRedeem, now);
            } else {
                let wait = assert_limited(&limiter, address, RateLimitBucket::PairingRedeem, now);
                assert!(
                    wait <= Duration::from_secs(30),
                    "the global wait respects the backoff limit"
                );
            }
        }
    }

    // A brand-new address with an empty bucket is capped too, in every
    // bucket, because the ceiling is over all limited requests.
    let newcomer = PeerIp::Known(peer(200));
    assert_limited(&limiter, newcomer, RateLimitBucket::PairingStatus, now);
    assert_limited(&limiter, newcomer, RateLimitBucket::Unauthenticated, now);

    // Once the oldest requests leave the window, the ceiling rises again.
    assert_allowed(
        &limiter,
        newcomer,
        RateLimitBucket::PairingStatus,
        at(now, 61),
    );
}

#[test]
fn global_limit_counts_all_limited_requests() {
    // A global ceiling that is easy to reach with mixed requests.
    let limiter = LanRateLimiter::new(LanRateLimitConfig {
        unauthenticated_per_minute_per_ip: 30,
        pairing_redeem_per_minute_per_ip: 5,
        pairing_status_per_minute_per_ip: 30,
        global_per_minute: 12,
        backoff_max_secs: 30,
    });
    let peer = PeerIp::Known(PEER);
    let now = t0();

    let plan = [
        (RateLimitBucket::Unauthenticated, 8),
        (RateLimitBucket::PairingRedeem, 3),
        (RateLimitBucket::PairingStatus, 1),
    ];
    for (bucket, count) in plan {
        for _ in 0..count {
            assert_allowed(&limiter, peer, bucket, now);
        }
    }
    // The thirteenth request of any bucket is over the ceiling.
    for bucket in [
        RateLimitBucket::Unauthenticated,
        RateLimitBucket::PairingRedeem,
        RateLimitBucket::PairingStatus,
    ] {
        assert_limited(&limiter, peer, bucket, now);
        assert_limited(&limiter, PeerIp::Known(OTHER_PEER), bucket, now);
    }
}

#[test]
fn no_long_lockout() {
    let limiter = LanRateLimiter::new(LanRateLimitConfig {
        unauthenticated_per_minute_per_ip: 5,
        pairing_redeem_per_minute_per_ip: 5,
        pairing_status_per_minute_per_ip: 30,
        global_per_minute: 100_000,
        backoff_max_secs: 30,
    });
    let address = PeerIp::Known(PEER);
    let start = t0();
    let backoff_max = Duration::from_secs(30);

    for _ in 0..5 {
        assert_allowed(&limiter, address, RateLimitBucket::PairingRedeem, start);
    }

    // An address that keeps hammering never waits longer than the limit.
    for (offset, round) in [(0, 1), (0, 2), (1, 3), (5, 4), (5, 5), (20, 6), (59, 7)] {
        let now = at(start, offset);
        for _ in 0..25 {
            let wait = assert_limited(&limiter, address, RateLimitBucket::PairingRedeem, now);
            assert!(
                wait <= backoff_max,
                "round {round}: the wait is cut at backoff_max_secs, got {wait:?}"
            );
            assert!(wait >= Duration::from_secs(1));
        }
    }

    // The address stops at 59 seconds and then waits as long as it is told
    // each time. It is served again as soon as its window has room, which
    // is far sooner than any fixed lockout would allow.
    let mut now = at(start, 59);
    let mut waited = Duration::ZERO;
    let mut served = false;
    for _ in 0..8 {
        match limiter.check(address, RateLimitBucket::PairingRedeem, now) {
            RateLimitDecision::Allowed => {
                served = true;
                break;
            }
            RateLimitDecision::Limited { retry_after } => {
                assert!(
                    retry_after <= backoff_max,
                    "no wait exceeds backoff_max_secs"
                );
                waited += retry_after;
                now += retry_after;
            }
            RateLimitDecision::PeerUnknown => panic!("the peer address is known"),
        }
    }
    assert!(served, "an address that waits as told is served again");
    assert!(
        waited <= WINDOW,
        "an address is never locked out for longer than one window, waited {waited:?}"
    );

    // Other addresses were never affected.
    assert_allowed(
        &limiter,
        PeerIp::Known(OTHER_PEER),
        RateLimitBucket::PairingRedeem,
        at(start, 59),
    );
}

#[test]
fn limiter_source_names_no_forwarding_header() {
    // The only source of a bucket is the socket address of the peer. The
    // limiter could not read a header even if a caller wanted it to: its
    // source names none of the headers a proxy uses and takes no request.
    let source = std::fs::read_to_string(
        std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("src")
            .join("lan")
            .join("rate_limit.rs"),
    )
    .expect("the limiter is part of the crate");
    let lowered = source.to_ascii_lowercase();
    for name in [
        "x-forwarded-for",
        "x-forwarded",
        "forwarded",
        "x-real-ip",
        "cf-connecting-ip",
        "true-client-ip",
        "headermap",
        "http::",
        "axum::",
    ] {
        assert!(
            !lowered.contains(name),
            "rate_limit.rs must not name {name}"
        );
    }
    assert!(
        lowered.contains("connectinfo"),
        "the peer address comes from ConnectInfo"
    );
}
