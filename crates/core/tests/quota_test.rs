use repoharbor_core::quota::QuotaTracker;
use reqwest::header::HeaderMap;

#[test]
fn test_update_from_headers_parses_all_fields() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "45".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    headers.insert("x-ratelimit-reset", "2000000000".parse().unwrap());

    tracker.update_from_headers(&headers);
    let status = tracker.status();

    assert_eq!(status.remaining, Some(45));
    assert_eq!(status.limit, Some(60));
}

#[test]
fn test_update_from_headers_missing_fields_keeps_state() {
    let tracker = QuotaTracker::new();
    let headers = HeaderMap::new();
    tracker.update_from_headers(&headers);
    let status = tracker.status();
    assert_eq!(status.remaining, None);
}

#[test]
fn test_is_quota_low_below_threshold() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "3".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    tracker.update_from_headers(&headers);
    assert!(tracker.is_quota_low(5));
}

#[test]
fn test_is_quota_low_above_threshold() {
    let tracker = QuotaTracker::new();
    let mut headers = HeaderMap::new();
    headers.insert("x-ratelimit-remaining", "45".parse().unwrap());
    headers.insert("x-ratelimit-limit", "60".parse().unwrap());
    tracker.update_from_headers(&headers);
    assert!(!tracker.is_quota_low(5));
}

#[test]
fn test_is_quota_low_none_returns_false() {
    let tracker = QuotaTracker::new();
    assert!(!tracker.is_quota_low(5));
}
