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
            let mut state = self.state.write().unwrap();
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

    pub fn status(&self) -> QuotaStatus {
        let state = self.state.read().unwrap();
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
        let state = self.state.read().unwrap();
        match state.remaining {
            Some(r) => r < threshold,
            None => false,
        }
    }

    pub fn get_reset_at(&self) -> Option<DateTime<Utc>> {
        let state = self.state.read().unwrap();
        state.reset_at
    }
}
