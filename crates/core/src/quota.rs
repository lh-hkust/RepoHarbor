use chrono::{DateTime, TimeZone, Utc};
use reqwest::header::HeaderMap;
use serde::Serialize;
use std::sync::{Arc, RwLock};

#[derive(Debug, Clone, Default)]
pub struct QuotaState {
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset_at: Option<DateTime<Utc>>,
    pub updated_at: Option<DateTime<Utc>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct QuotaStatus {
    pub remaining: Option<u32>,
    pub limit: Option<u32>,
    pub reset_at: Option<String>,
    pub reset_in_secs: Option<i64>,
}

#[derive(Clone)]
pub struct QuotaTracker {
    state: Arc<RwLock<QuotaState>>,
}

impl Default for QuotaTracker {
    fn default() -> Self {
        Self::new()
    }
}

impl QuotaTracker {
    pub fn new() -> Self {
        Self {
            state: Arc::new(RwLock::new(QuotaState::default())),
        }
    }

    pub fn update_from_headers(&self, headers: &HeaderMap) {
        let remaining = headers
            .get("x-ratelimit-remaining")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());

        let limit = headers
            .get("x-ratelimit-limit")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u32>().ok());

        let reset_at = headers
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<i64>().ok())
            .map(|ts| Utc.timestamp_opt(ts, 0).single().unwrap_or_default());

        if remaining.is_some() || limit.is_some() || reset_at.is_some() {
            let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
            if remaining.is_some() {
                state.remaining = remaining;
            }
            if limit.is_some() {
                state.limit = limit;
            }
            if reset_at.is_some() {
                state.reset_at = reset_at;
            }
            state.updated_at = Some(Utc::now());
        }
    }

    pub fn update_state(
        &self,
        remaining: Option<u32>,
        limit: Option<u32>,
        reset_at: Option<DateTime<Utc>>,
    ) {
        let mut state = self.state.write().unwrap_or_else(|e| e.into_inner());
        if remaining.is_some() {
            state.remaining = remaining;
        }
        if limit.is_some() {
            state.limit = limit;
        }
        if reset_at.is_some() {
            state.reset_at = reset_at;
        }
        state.updated_at = Some(Utc::now());
    }

    pub fn status(&self) -> QuotaStatus {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        let now = Utc::now();
        let (reset_at_str, reset_in_secs) = match state.reset_at {
            Some(ra) if ra > now => (Some(ra.to_rfc3339()), Some((ra - now).num_seconds())),
            _ => (None, None),
        };
        let (remaining, limit) = if reset_in_secs.is_some() || state.reset_at.is_none() {
            (state.remaining, state.limit)
        } else {
            (None, None)
        };
        QuotaStatus {
            remaining,
            limit,
            reset_at: reset_at_str,
            reset_in_secs,
        }
    }

    pub fn is_quota_low(&self, threshold: u32) -> bool {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        match state.remaining {
            Some(r) => r < threshold,
            None => false,
        }
    }

    pub fn get_reset_at(&self) -> Option<DateTime<Utc>> {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        state.reset_at
    }

    pub fn is_stale(&self) -> bool {
        let state = self.state.read().unwrap_or_else(|e| e.into_inner());
        match state.updated_at {
            None => true,
            Some(updated) => (Utc::now() - updated).num_seconds() > 300,
        }
    }

    #[deprecated(note = "use PlatformQuotaTracker::refresh_if_stale instead")]
    pub async fn refresh_if_stale(&self, client: &reqwest::Client) -> Result<(), reqwest::Error> {
        if !self.is_stale() {
            return Ok(());
        }

        let resp = client
            .head("https://api.github.com/rate_limit")
            .header("User-Agent", "RepoHarbor")
            .send()
            .await?;

        self.update_from_headers(resp.headers());
        Ok(())
    }
}

pub struct PlatformQuotaTracker {
    trackers: std::sync::RwLock<std::collections::HashMap<String, QuotaTracker>>,
}

impl PlatformQuotaTracker {
    pub fn new() -> Self {
        Self {
            trackers: std::sync::RwLock::new(std::collections::HashMap::new()),
        }
    }

    pub fn get(&self, platform: &str) -> QuotaTracker {
        let trackers = self.trackers.read().unwrap_or_else(|e| e.into_inner());
        trackers
            .get(platform)
            .cloned()
            .unwrap_or_else(QuotaTracker::new)
    }

    pub fn update_from_headers(&self, platform: &str, headers: &HeaderMap) {
        let mut trackers = self.trackers.write().unwrap_or_else(|e| e.into_inner());
        let tracker = trackers.entry(platform.to_string()).or_default();
        tracker.update_from_headers(headers);
    }

    pub async fn refresh_if_stale(
        &self,
        platform: &str,
        client: &reqwest::Client,
        registry: &crate::platform::PlatformRegistry,
    ) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
        let is_stale = {
            let trackers = self.trackers.read().unwrap_or_else(|e| e.into_inner());
            trackers.get(platform).map(|t| t.is_stale()).unwrap_or(true)
        };
        if !is_stale {
            return Ok(());
        }

        let platform_impl = registry
            .get(platform)
            .ok_or_else(|| format!("Platform '{}' not found in registry", platform))?;

        let tracker = {
            let mut trackers = self.trackers.write().unwrap_or_else(|e| e.into_inner());
            trackers.entry(platform.to_string()).or_default().clone()
        };

        platform_impl.fetch_rate_limit(client, &tracker).await?;

        Ok(())
    }

    pub fn is_quota_low(&self, platform: &str, threshold: u32) -> bool {
        self.get(platform).is_quota_low(threshold)
    }

    pub fn status(&self, platform: &str) -> QuotaStatus {
        self.get(platform).status()
    }
}

impl Default for PlatformQuotaTracker {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_headers(remaining: &str, limit: &str, reset: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert("x-ratelimit-remaining", remaining.parse().unwrap());
        headers.insert("x-ratelimit-limit", limit.parse().unwrap());
        headers.insert("x-ratelimit-reset", reset.parse().unwrap());
        headers
    }

    fn future_timestamp() -> i64 {
        Utc::now().timestamp() + 3600
    }

    #[test]
    fn test_update_from_headers_populates_state() {
        let tracker = QuotaTracker::new();
        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        tracker.update_from_headers(&headers);

        let status = tracker.status();
        assert_eq!(status.remaining, Some(42));
        assert_eq!(status.limit, Some(5000));
    }

    #[test]
    fn test_status_empty_when_no_data() {
        let tracker = QuotaTracker::new();
        let status = tracker.status();
        assert!(status.remaining.is_none());
        assert!(status.limit.is_none());
        assert!(status.reset_at.is_none());
        assert!(status.reset_in_secs.is_none());
    }

    #[test]
    fn test_is_quota_low() {
        let tracker = QuotaTracker::new();
        assert!(!tracker.is_quota_low(5));

        let ts = future_timestamp();
        let headers = make_headers("3", "5000", &ts.to_string());
        tracker.update_from_headers(&headers);
        assert!(tracker.is_quota_low(5));
        assert!(!tracker.is_quota_low(2));
    }

    #[test]
    fn test_get_reset_at() {
        let tracker = QuotaTracker::new();
        assert!(tracker.get_reset_at().is_none());

        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        tracker.update_from_headers(&headers);
        assert!(tracker.get_reset_at().is_some());
    }

    #[tokio::test]
    #[allow(deprecated)]
    async fn test_refresh_if_stale_skips_when_fresh() {
        let tracker = QuotaTracker::new();
        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        tracker.update_from_headers(&headers);

        let client = reqwest::Client::new();
        let result = tracker.refresh_if_stale(&client).await;
        assert!(result.is_ok());

        let status = tracker.status();
        assert_eq!(status.remaining, Some(42));
    }

    #[test]
    fn test_is_stale_when_never_updated() {
        let tracker = QuotaTracker::new();
        assert!(tracker.is_stale());
    }

    #[test]
    fn test_is_stale_when_recently_updated() {
        let tracker = QuotaTracker::new();
        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        tracker.update_from_headers(&headers);
        assert!(!tracker.is_stale());
    }

    #[test]
    fn test_is_stale_when_old_timestamp() {
        let tracker = QuotaTracker::new();
        {
            let mut state = tracker.state.write().unwrap_or_else(|e| e.into_inner());
            state.updated_at = Some(Utc::now() - chrono::Duration::seconds(301));
        }
        assert!(tracker.is_stale());
    }

    #[test]
    fn test_is_stale_boundary_300_secs() {
        let tracker = QuotaTracker::new();
        {
            let mut state = tracker.state.write().unwrap_or_else(|e| e.into_inner());
            state.updated_at = Some(Utc::now() - chrono::Duration::seconds(300));
        }
        assert!(!tracker.is_stale());
    }

    #[test]
    fn test_update_state_populates_fields() {
        let tracker = QuotaTracker::new();
        let ts = future_timestamp();
        tracker.update_state(
            Some(10),
            Some(100),
            Some(Utc.timestamp_opt(ts, 0).single().unwrap()),
        );

        let status = tracker.status();
        assert_eq!(status.remaining, Some(10));
        assert_eq!(status.limit, Some(100));
    }

    #[test]
    fn test_update_state_partial_update() {
        let tracker = QuotaTracker::new();
        let ts = future_timestamp();
        tracker.update_state(
            Some(50),
            Some(500),
            Some(Utc.timestamp_opt(ts, 0).single().unwrap()),
        );

        tracker.update_state(Some(30), None, None);

        let status = tracker.status();
        assert_eq!(status.remaining, Some(30));
        assert_eq!(status.limit, Some(500));
    }

    #[test]
    fn test_platform_quota_get_missing_returns_new() {
        let pqt = PlatformQuotaTracker::new();
        let tracker = pqt.get("github");
        let status = tracker.status();
        assert!(status.remaining.is_none());
        assert!(status.limit.is_none());
    }

    #[test]
    fn test_platform_quota_update_from_headers() {
        let pqt = PlatformQuotaTracker::new();
        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        pqt.update_from_headers("github", &headers);

        let tracker = pqt.get("github");
        let status = tracker.status();
        assert_eq!(status.remaining, Some(42));
        assert_eq!(status.limit, Some(5000));
    }

    #[test]
    fn test_platform_quota_isolates_platforms() {
        let pqt = PlatformQuotaTracker::new();
        let ts = future_timestamp();
        let headers = make_headers("42", "5000", &ts.to_string());
        pqt.update_from_headers("github", &headers);

        let github_tracker = pqt.get("github");
        let gitlab_tracker = pqt.get("gitlab");
        let github_status = github_tracker.status();
        let gitlab_status = gitlab_tracker.status();

        assert_eq!(github_status.remaining, Some(42));
        assert!(gitlab_status.remaining.is_none());
    }

    #[test]
    fn test_platform_quota_update_from_headers_accumulates() {
        let pqt = PlatformQuotaTracker::new();
        let ts1 = Utc::now().timestamp() + 3600;
        let ts2 = ts1 + 100;

        let headers1 = make_headers("42", "5000", &ts1.to_string());
        pqt.update_from_headers("github", &headers1);

        let headers2 = make_headers("10", "5000", &ts2.to_string());
        pqt.update_from_headers("github", &headers2);

        let status = pqt.status("github");
        assert_eq!(status.remaining, Some(10));
    }

    #[tokio::test]
    async fn test_platform_quota_refresh_if_stale_no_panic() {
        use crate::platform::{github::GitHubPlatform, PlatformRegistry};
        let pqt = PlatformQuotaTracker::new();
        let client = reqwest::Client::new();
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(GitHubPlatform::default()));
        let _ = pqt.refresh_if_stale("github", &client, &registry).await;
    }

    #[tokio::test]
    async fn test_platform_quota_refresh_uses_registry() {
        use crate::platform::{github::GitHubPlatform, PlatformRegistry};
        let pqt = PlatformQuotaTracker::new();
        let mut registry = PlatformRegistry::new();
        registry.register(Box::new(GitHubPlatform::default()));

        let client = reqwest::Client::new();
        let result = pqt.refresh_if_stale("github", &client, &registry).await;
        let _ = result;

        let result2 = pqt.refresh_if_stale("unknown", &client, &registry).await;
        assert!(result2.is_err());
    }
}
