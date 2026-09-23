use axum::extract::ConnectInfo;
use axum::http::{Request, StatusCode};
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

const RATE_LIMIT_WINDOW: Duration = Duration::from_secs(60);
const RATE_LIMIT_MAX_REQUESTS: usize = 120;

struct RateLimitEntry {
    requests: Vec<Instant>,
}

struct RateLimiter {
    entries: Mutex<HashMap<IpAddr, RateLimitEntry>>,
}

static RATE_LIMITER: OnceLock<RateLimiter> = OnceLock::new();

fn get_limiter() -> &'static RateLimiter {
    RATE_LIMITER.get_or_init(|| RateLimiter {
        entries: Mutex::new(HashMap::new()),
    })
}

pub async fn rate_limit(req: Request<axum::body::Body>, next: Next) -> Response {
    let ip = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|ci| ci.0.ip());

    let now = Instant::now();

    let allowed = match ip {
        Some(ip) => {
            if ip.is_loopback() {
                true
            } else {
                let limiter = get_limiter();
                let mut entries = limiter.entries.lock().unwrap();
                let entry = entries.entry(ip).or_insert_with(|| RateLimitEntry {
                    requests: Vec::new(),
                });
                entry
                    .requests
                    .retain(|t| now.duration_since(*t) < RATE_LIMIT_WINDOW);
                let count = entry.requests.len();
                if count >= RATE_LIMIT_MAX_REQUESTS {
                    tracing::warn!(
                        ip = %ip,
                        count = count,
                        max = RATE_LIMIT_MAX_REQUESTS,
                        "rate_limit: blocking request"
                    );
                    false
                } else {
                    entry.requests.push(now);
                    true
                }
            }
        }
        None => true,
    };

    if !allowed {
        return (
            StatusCode::TOO_MANY_REQUESTS,
            "Rate limit exceeded. Try again later.",
        )
            .into_response();
    }

    next.run(req).await
}
