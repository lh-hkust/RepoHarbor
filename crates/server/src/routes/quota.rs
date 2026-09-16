use crate::state::AppState;
use axum::{extract::State, Json};
use repoharbor_core::quota::QuotaStatus;
use std::sync::Arc;

pub async fn get_quota(State(state): State<Arc<AppState>>) -> Json<QuotaStatus> {
    let status = state.platform_quota.status("github");
    if status.remaining.is_none() && status.reset_at.is_none() {
        if let Ok(client) = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(10))
            .build()
        {
            let _ = state
                .platform_quota
                .refresh_if_stale("github", &client, &state.platform_registry)
                .await;
            return Json(state.platform_quota.status("github"));
        }
    }
    Json(status)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_quota_status_serialization() {
        let status = QuotaStatus {
            remaining: Some(42),
            limit: Some(5000),
            reset_at: Some("2024-01-01T00:00:00Z".to_string()),
            reset_in_secs: Some(3600),
        };
        let json = serde_json::to_string(&status).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(v["remaining"], 42);
        assert_eq!(v["limit"], 5000);
        assert_eq!(v["reset_at"], "2024-01-01T00:00:00Z");
        assert_eq!(v["reset_in_secs"], 3600);
    }

    #[test]
    fn test_quota_status_serialization_null_fields() {
        let status = QuotaStatus {
            remaining: None,
            limit: None,
            reset_at: None,
            reset_in_secs: None,
        };
        let json = serde_json::to_string(&status).unwrap();
        let v: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert!(v["remaining"].is_null());
        assert!(v["limit"].is_null());
        assert!(v["reset_at"].is_null());
        assert!(v["reset_in_secs"].is_null());
    }
}
