use crate::event_broadcaster::{EventBroadcaster, SystemEvent};
use repoharbor_core::models::Settings;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::broadcast;

const MAX_RETRIES: u32 = 3;
const REQUEST_TIMEOUT_SECS: u64 = 10;
const BACKOFF_BASE_SECS: u64 = 1;

pub struct WebhookDispatcher {
    client: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
}

impl WebhookDispatcher {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .build()
            .expect("Failed to build webhook HTTP client");
        Self { client, settings }
    }

    pub fn start(self, broadcaster: &EventBroadcaster) {
        let mut rx = broadcaster.subscribe();
        tokio::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(event) => {
                        let settings = self.settings.read().unwrap_or_else(|e| e.into_inner());
                        let url = match &settings.webhook_url {
                            Some(u) => u.clone(),
                            None => continue,
                        };
                        let template = settings.webhook_payload_template.clone();
                        drop(settings);

                        let dispatcher = WebhookDispatchRunner {
                            client: self.client.clone(),
                        };
                        tokio::spawn(async move {
                            dispatcher.dispatch(&url, &event, template.as_deref()).await;
                        });
                    }
                    Err(broadcast::error::RecvError::Closed) => {
                        tracing::info!("WebhookDispatcher: broadcast channel closed, stopping");
                        break;
                    }
                    Err(broadcast::error::RecvError::Lagged(n)) => {
                        tracing::warn!("WebhookDispatcher: lagged by {} events", n);
                    }
                }
            }
        });
    }

    pub fn build_payload(event: &SystemEvent, template: Option<&str>) -> serde_json::Value {
        if let Some(tmpl) = template {
            let json = tmpl
                .replace("{event_type}", &event.event_type)
                .replace("{timestamp}", &event.timestamp)
                .replace("{data}", &event.data.to_string());
            if let Ok(v) = serde_json::from_str::<serde_json::Value>(&json) {
                return v;
            }
        }
        serde_json::json!({
            "event_type": event.event_type,
            "timestamp": event.timestamp,
            "data": event.data,
        })
    }
}

struct WebhookDispatchRunner {
    client: reqwest::Client,
}

impl WebhookDispatchRunner {
    async fn dispatch(&self, url: &str, event: &SystemEvent, template: Option<&str>) {
        let payload = WebhookDispatcher::build_payload(event, template);
        let sanitized_url = sanitize_url(url);

        for attempt in 0..MAX_RETRIES {
            let result = self
                .client
                .post(url)
                .header("Content-Type", "application/json")
                .json(&payload)
                .send()
                .await;

            match result {
                Ok(resp) if resp.status().is_success() => {
                    tracing::debug!(
                        "Webhook delivered to {} (attempt {})",
                        sanitized_url,
                        attempt + 1
                    );
                    return;
                }
                Ok(resp) => {
                    tracing::warn!(
                        "Webhook to {} returned HTTP {} (attempt {}/{})",
                        sanitized_url,
                        resp.status(),
                        attempt + 1,
                        MAX_RETRIES
                    );
                }
                Err(e) => {
                    tracing::warn!(
                        "Webhook to {} failed: {} (attempt {}/{})",
                        sanitized_url,
                        e,
                        attempt + 1,
                        MAX_RETRIES
                    );
                }
            }

            if attempt + 1 < MAX_RETRIES {
                let backoff = BACKOFF_BASE_SECS * 2u64.pow(attempt);
                tokio::time::sleep(Duration::from_secs(backoff)).await;
            }
        }

        tracing::error!(
            "Webhook to {} exhausted all {} retries",
            sanitized_url,
            MAX_RETRIES
        );
    }
}

fn sanitize_url(url: &str) -> String {
    if let Some(idx) = url.find('?') {
        format!("{}?key=***", &url[..idx])
    } else {
        url.to_string()
    }
}

#[deprecated(note = "use repoharbor_core::config::validate_webhook_url instead")]
pub fn validate_webhook_url(url: &str) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|e| format!("Invalid URL: {}", e))?;

    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(format!(
                "URL scheme '{}' not allowed, only http/https",
                other
            ))
        }
    }

    let host = parsed.host_str().ok_or("URL missing host")?;

    if host == "localhost" {
        return Err("localhost is not allowed".to_string());
    }

    if let Ok(ip) = host.parse::<std::net::IpAddr>() {
        let blocked = match ip {
            std::net::IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
            std::net::IpAddr::V6(v6) => v6.is_loopback(),
        };
        if blocked {
            return Err(format!("Private/reserved IP address {} is not allowed", ip));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_payload_serialization_default() {
        let event = SystemEvent {
            event_type: "sync_completed".to_string(),
            data: serde_json::json!({"dock_id": "test"}),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
        };
        let payload = WebhookDispatcher::build_payload(&event, None);
        assert_eq!(payload["event_type"], "sync_completed");
        assert_eq!(payload["data"]["dock_id"], "test");
        assert_eq!(payload["timestamp"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn test_payload_serialization_template() {
        let event = SystemEvent {
            event_type: "sync_failed".to_string(),
            data: serde_json::json!({"error": "timeout"}),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
        };
        let template = r#"{"type":"{event_type}","ts":"{timestamp}"}"#;
        let payload = WebhookDispatcher::build_payload(&event, Some(template));
        assert_eq!(payload["type"], "sync_failed");
        assert_eq!(payload["ts"], "2026-01-01T00:00:00Z");
    }

    #[test]
    fn test_payload_serialization_invalid_template_falls_back() {
        let event = SystemEvent {
            event_type: "test".to_string(),
            data: serde_json::json!({}),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
        };
        let payload = WebhookDispatcher::build_payload(&event, Some("not valid json {event_type}"));
        assert_eq!(payload["event_type"], "test");
    }

    #[test]
    fn test_retry_exponential_backoff() {
        assert_eq!(BACKOFF_BASE_SECS * 2u64.pow(0), 1);
        assert_eq!(BACKOFF_BASE_SECS * 2u64.pow(1), 2);
        assert_eq!(BACKOFF_BASE_SECS * 2u64.pow(2), 4);
        assert_eq!(MAX_RETRIES, 3);
    }

    #[test]
    fn test_request_timeout() {
        assert_eq!(REQUEST_TIMEOUT_SECS, 10);
    }

    #[test]
    #[allow(deprecated)]
    fn test_ssrf_rejection() {
        assert!(validate_webhook_url("http://127.0.0.1/webhook").is_err());
        assert!(validate_webhook_url("http://localhost/webhook").is_err());
        assert!(validate_webhook_url("http://10.0.0.1/webhook").is_err());
        assert!(validate_webhook_url("http://172.16.0.1/webhook").is_err());
        assert!(validate_webhook_url("http://192.168.1.1/webhook").is_err());
        assert!(validate_webhook_url("http://169.254.1.1/webhook").is_err());
        assert!(validate_webhook_url("ftp://example.com/webhook").is_err());
        assert!(validate_webhook_url("not a url").is_err());
    }

    #[test]
    #[allow(deprecated)]
    fn test_ssrf_acceptance() {
        assert!(validate_webhook_url("https://example.com/webhook").is_ok());
        assert!(validate_webhook_url("http://example.com/webhook").is_ok());
        assert!(validate_webhook_url("https://hooks.slack.com/services/T00/B00/XX").is_ok());
    }

    #[test]
    fn test_url_sanitization() {
        assert_eq!(
            sanitize_url("https://example.com/hook?token=secret"),
            "https://example.com/hook?key=***"
        );
        assert_eq!(
            sanitize_url("https://example.com/hook"),
            "https://example.com/hook"
        );
    }
}
