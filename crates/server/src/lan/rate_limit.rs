//! The LAN rate limits: the per-IP buckets for unauthenticated and pairing
//! requests and the global ceiling above them (§4.10).
//!
//! # Scope
//!
//! The limits cover the requests of the LAN listener that carry no session:
//! requests to paths that are not public, and the two pairing endpoints.
//! Each group has its own bucket per source address, and `status` polling
//! has a bucket of its own, so that a device that polls often can still
//! redeem a code. A global count over all three buckets caps what many
//! addresses can achieve together. An authenticated request is never
//! passed here: the pipeline decides that, and the limits it inherits from
//! the router apply to it instead.
//!
//! # Source address
//!
//! A bucket belongs to the socket address of the peer and to nothing else.
//! [`PeerIp`] is built from the `ConnectInfo` of the request, which is the
//! only source the pipeline may use. The headers a proxy sends to name the
//! original client are ignored by construction: no function here accepts a
//! header, so no header value can select a bucket. A request whose peer
//! address is unknown is refused through [`PeerIp::Unknown`]: it is never
//! allowed.
//!
//! This is deliberately not the limiter of `crate::middleware::rate_limit`:
//! that one lets a request without a peer address through and exempts the
//! loopback address, and the LAN listener can afford neither.
//!
//! # No long lockout
//!
//! A bucket holds a sliding window of one minute. When a request does not
//! fit, the answer says how long to wait: the time until a place in the
//! window frees, doubled for every request that arrives before that time is
//! over, and never more than `backoff_max_secs` nor than 30 seconds. An
//! address that keeps sending therefore waits longer, up to that limit and
//! no longer; an address that waits as told is served again as soon as its
//! window has room. Nothing is blocked for a fixed long time, so one device
//! cannot shut another device out.
//!
//! # Time
//!
//! [`LanRateLimiter::check`] takes the current [`Instant`], which keeps
//! the limits testable without waiting.

use std::collections::{HashMap, VecDeque};
use std::net::{IpAddr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use crate::lan::config::LanRateLimitConfig;

/// Length of every window.
pub const WINDOW: Duration = Duration::from_secs(60);

/// How many rejections in a row still double the wait. The sixth doubles
/// from 16 to 32 seconds, which the configured limit cuts to 30.
const MAX_DOUBLINGS: u32 = 6;

/// Smallest wait the limiter reports.
const MIN_RETRY_AFTER: Duration = Duration::from_secs(1);

/// Longest wait the limiter reports, whatever the configuration says. The
/// configuration admits at most 30 seconds as well; the limiter does not
/// rely on that validation, so that a long lockout is impossible even for a
/// limit that was never checked.
const MAX_BACKOFF: Duration = Duration::from_secs(30);

/// How often addresses that stopped sending are forgotten.
const SWEEP_INTERVAL: Duration = WINDOW;

/// One group of limited requests.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum RateLimitBucket {
    /// A request with no session to a path that is not one of the public
    /// endpoints.
    Unauthenticated,
    /// `POST /lan/pairing/redeem`.
    PairingRedeem,
    /// `POST /lan/pairing/status`.
    PairingStatus,
}

impl RateLimitBucket {
    /// The wire name of the bucket, for logs and the audit trail.
    pub const fn name(self) -> &'static str {
        match self {
            Self::Unauthenticated => "unauthenticated",
            Self::PairingRedeem => "pairing_redeem",
            Self::PairingStatus => "pairing_status",
        }
    }
}

/// Whether the peer address of a request is known.
///
/// Build it with [`PeerIp::from_connect_info`] and pass it to
/// [`LanRateLimiter::check`]. `Unknown` is a refusal: a request without a
/// peer address has no bucket and is never allowed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PeerIp {
    /// The socket address of the peer is known.
    Known(IpAddr),
    /// The request carries no peer address.
    Unknown,
}

impl PeerIp {
    /// The peer address of a request, taken from its `ConnectInfo`
    /// extension and from nothing else.
    #[must_use]
    pub fn from_connect_info(peer: Option<SocketAddr>) -> Self {
        match peer {
            Some(address) => Self::Known(address.ip()),
            None => Self::Unknown,
        }
    }
}

/// Whether a limited request may proceed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RateLimitDecision {
    /// The request fits its buckets.
    Allowed,
    /// A bucket is full. The requester may retry after the given wait,
    /// which goes into `Retry-After`.
    Limited {
        /// How long to wait. It is never more than `backoff_max_secs`, nor
        /// more than 30 seconds.
        retry_after: Duration,
    },
    /// The peer address is unknown. The request is refused outright: this
    /// is not a rate limit and retrying does not help.
    PeerUnknown,
}

impl RateLimitDecision {
    /// The wait a limited requester should observe, in whole seconds, or
    /// `None` for a decision that is not a rate limit.
    #[must_use]
    pub fn retry_after_secs(&self) -> Option<u64> {
        match self {
            Self::Allowed | Self::PeerUnknown => None,
            Self::Limited { retry_after } => Some(retry_after.as_secs().max(1)),
        }
    }
}

/// The window of one bucket of one address.
#[derive(Debug, Default, Clone)]
struct BucketState {
    /// When the allowed requests arrived.
    attempts: VecDeque<Instant>,
    /// Requests in a row that arrived before the announced wait was over.
    early_arrivals: u32,
    /// When the current backoff ends.
    backoff_until: Option<Instant>,
}

/// Every bucket of one address.
#[derive(Debug, Default, Clone)]
struct PeerState {
    buckets: [BucketState; 3],
}

/// What the limiter remembers between requests.
#[derive(Debug, Default)]
struct LimiterState {
    peers: HashMap<IpAddr, PeerState>,
    /// When the allowed requests of all addresses arrived.
    global: VecDeque<Instant>,
    last_sweep: Option<Instant>,
}

/// The LAN rate limits of one listener.
pub struct LanRateLimiter {
    config: LanRateLimitConfig,
    state: Mutex<LimiterState>,
}

impl std::fmt::Debug for LanRateLimiter {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("LanRateLimiter")
            .field("config", &self.config)
            .finish_non_exhaustive()
    }
}

impl LanRateLimiter {
    /// Builds the limiter with the limits of the configuration.
    #[must_use]
    pub fn new(config: LanRateLimitConfig) -> Self {
        Self {
            config,
            state: Mutex::new(LimiterState::default()),
        }
    }

    /// The limits this limiter applies.
    #[must_use]
    pub fn config(&self) -> &LanRateLimitConfig {
        &self.config
    }

    /// Decides whether one limited request may proceed.
    ///
    /// `peer` is the address the bucket belongs to, `bucket` the group the
    /// request belongs to, and `now` the current instant. A request counts
    /// against its own bucket and against the global count only when it is
    /// allowed.
    pub fn check(&self, peer: PeerIp, bucket: RateLimitBucket, now: Instant) -> RateLimitDecision {
        let PeerIp::Known(address) = peer else {
            return RateLimitDecision::PeerUnknown;
        };
        let mut state = match self.state.lock() {
            Ok(state) => state,
            // The limiter holds counters only. An earlier panic in this
            // critical section must not stop limiting, so the lock is taken
            // over.
            Err(poisoned) => poisoned.into_inner(),
        };
        state.forget_idle_peers(now);
        state
            .global
            .retain(|attempt| now.duration_since(*attempt) < WINDOW);

        if state.global.len() >= self.global_limit() {
            return RateLimitDecision::Limited {
                retry_after: self.cap(wait_until_free(now, &state.global)),
            };
        }

        let index = bucket_index(bucket);
        let limit = self.limit(bucket);
        // The entry is created before it is borrowed, so that the limiter
        // keeps a record even for an address that is over its limit.
        let peer = state.peers.entry(address).or_default();
        let bucket = &mut peer.buckets[index];
        bucket
            .attempts
            .retain(|attempt| now.duration_since(*attempt) < WINDOW);

        if let Some(until) = bucket.backoff_until {
            if now < until {
                // The address did not wait as it was told: the wait doubles.
                bucket.early_arrivals = bucket.early_arrivals.saturating_add(1);
                let retry = self.doubled(
                    wait_until_free(now, &bucket.attempts),
                    bucket.early_arrivals,
                );
                bucket.backoff_until = now.checked_add(retry);
                return RateLimitDecision::Limited { retry_after: retry };
            }
        }
        // The address waited as it was told, or was never told to wait.
        bucket.early_arrivals = 0;
        bucket.backoff_until = None;

        if bucket.attempts.len() >= limit {
            let retry = self.doubled(wait_until_free(now, &bucket.attempts), 1);
            bucket.backoff_until = now.checked_add(retry);
            return RateLimitDecision::Limited { retry_after: retry };
        }

        bucket.attempts.push_back(now);
        state.global.push_back(now);
        RateLimitDecision::Allowed
    }

    /// The limit of `bucket` per address.
    fn limit(&self, bucket: RateLimitBucket) -> usize {
        let limit = match bucket {
            RateLimitBucket::Unauthenticated => self.config.unauthenticated_per_minute_per_ip,
            RateLimitBucket::PairingRedeem => self.config.pairing_redeem_per_minute_per_ip,
            RateLimitBucket::PairingStatus => self.config.pairing_status_per_minute_per_ip,
        };
        limit as usize
    }

    /// The limit over all addresses.
    fn global_limit(&self) -> usize {
        self.config.global_per_minute as usize
    }

    /// The wait until the oldest entry of a full window leaves it, doubled
    /// for every early arrival before it, and never more than the
    /// configured maximum or [`MAX_BACKOFF`].
    fn doubled(&self, base: Duration, early_arrivals: u32) -> Duration {
        let factor = 1u32 << early_arrivals.min(MAX_DOUBLINGS);
        base.saturating_mul(factor)
            .max(MIN_RETRY_AFTER)
            .min(self.backoff_max())
    }

    /// Cuts `wait` to the configured maximum.
    fn cap(&self, wait: Duration) -> Duration {
        wait.max(MIN_RETRY_AFTER).min(self.backoff_max())
    }

    /// The longest wait this limiter reports: the configured maximum, held
    /// between one second and [`MAX_BACKOFF`].
    fn backoff_max(&self) -> Duration {
        Duration::from_secs(u64::from(self.config.backoff_max_secs))
            .max(MIN_RETRY_AFTER)
            .min(MAX_BACKOFF)
    }
}

impl LimiterState {
    /// Forgets addresses whose every window is empty for a whole period.
    fn forget_idle_peers(&mut self, now: Instant) {
        let Some(last) = self.last_sweep else {
            self.last_sweep = Some(now);
            return;
        };
        if now.duration_since(last) < SWEEP_INTERVAL {
            return;
        }
        self.global
            .retain(|attempt| now.duration_since(*attempt) < WINDOW);
        self.peers.retain(|_, peer| {
            peer.buckets.iter().any(|bucket| {
                bucket
                    .attempts
                    .back()
                    .is_some_and(|attempt| now.duration_since(*attempt) < SWEEP_INTERVAL)
                    || bucket.backoff_until.is_some_and(|until| until > now)
            })
        });
        self.last_sweep = Some(now);
    }
}

/// How long until the oldest entry of a full window leaves it. At least one
/// second, so that the answer is never a zero wait.
fn wait_until_free(now: Instant, window: &VecDeque<Instant>) -> Duration {
    match window.front() {
        Some(oldest) => WINDOW
            .saturating_sub(now.duration_since(*oldest))
            .max(MIN_RETRY_AFTER),
        None => MIN_RETRY_AFTER,
    }
}

/// The position of `bucket` in the per-address array.
const fn bucket_index(bucket: RateLimitBucket) -> usize {
    match bucket {
        RateLimitBucket::Unauthenticated => 0,
        RateLimitBucket::PairingRedeem => 1,
        RateLimitBucket::PairingStatus => 2,
    }
}
