use crate::event_broadcaster::{EventBroadcaster, SystemEvent};
use repoharbor_core::models::Settings;
use std::sync::{Arc, RwLock};
use std::time::Duration;
use tokio::sync::broadcast;
use tokio::sync::Semaphore;

const MAX_RETRIES: u32 = 3;
const REQUEST_TIMEOUT_SECS: u64 = 10;
const BACKOFF_BASE_SECS: u64 = 1;
const MAX_CONCURRENT_DISPATCHES: usize = 8;

pub struct WebhookDispatcher {
    client: reqwest::Client,
    settings: Arc<RwLock<Settings>>,
    semaphore: Arc<Semaphore>,
}

impl WebhookDispatcher {
    pub fn new(settings: Arc<RwLock<Settings>>) -> Self {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .build()
            .expect("Failed to build webhook HTTP client");
        Self {
            client,
            settings,
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_DISPATCHES)),
        }
    }

    pub fn start(self, broadcaster: &EventBroadcaster) {
        let mut rx = broadcaster.subscribe();
        let semaphore = self.semaphore.clone();
        tokio::spawn(async move {
            loop {
                match rx.recv().await {
                    Ok(event) => {
                        let settings = self.settings.read().unwrap_or_else(|e| {
                            tracing::warn!("webhook: settings RwLock poisoned, recovering");
                            e.into_inner()
                        });
                        let url = match &settings.webhook_url {
                            Some(u) => u.clone(),
                            None => continue,
                        };
                        let template = settings.webhook_payload_template.clone();
                        drop(settings);

                        let dispatcher = WebhookDispatchRunner {
                            client: self.client.clone(),
                            semaphore: semaphore.clone(),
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
            let event_type_json = serde_json::Value::String(event.event_type.clone()).to_string();
            let timestamp_json = serde_json::Value::String(event.timestamp.clone()).to_string();
            let data_as_string = serde_json::to_string(&event.data).unwrap_or_default();
            let data_as_value = event.data.to_string();

            let json = tmpl
                .replace("\"{data}\"", &data_as_string)
                .replace("\"{event_type}\"", &event_type_json)
                .replace("\"{timestamp}\"", &timestamp_json)
                .replace(
                    "{event_type}",
                    &event.event_type.replace('\\', "\\\\").replace('"', "\\\""),
                )
                .replace(
                    "{timestamp}",
                    &event.timestamp.replace('\\', "\\\\").replace('"', "\\\""),
                )
                .replace("{data}", &data_as_value);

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
    semaphore: Arc<Semaphore>,
}

impl WebhookDispatchRunner {
    async fn dispatch(&self, url: &str, event: &SystemEvent, template: Option<&str>) {
        if let Err(e) = repoharbor_core::config::validate_webhook_url(url).await {
            tracing::warn!(
                url = %sanitize_url(url),
                error = %e,
                "webhook: URL failed validation, skipping dispatch"
            );
            return;
        }

        let payload = WebhookDispatcher::build_payload(event, template);
        let sanitized_url = sanitize_url(url);

        let _permit = match self.semaphore.acquire().await {
            Ok(permit) => permit,
            Err(e) => {
                tracing::error!(
                    error = %e,
                    "webhook: failed to acquire semaphore permit"
                );
                return;
            }
        };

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
    let without_creds = if let Some(scheme_end) = url.find("://") {
        let after_scheme = &url[scheme_end + 3..];
        if let Some(at_pos) = after_scheme.find('@') {
            let before = &url[..scheme_end + 3];
            let after = &after_scheme[at_pos + 1..];
            format!("{}***@{}", before, after)
        } else {
            url.to_string()
        }
    } else {
        url.to_string()
    };

    if let Some(idx) = without_creds.find('?') {
        format!("{}?key=***", &without_creds[..idx])
    } else {
        without_creds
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

    let host_trimmed = host.trim_end_matches('.');
    let host_for_parse = host_trimmed.trim_matches(|c| c == '[' || c == ']');

    if matches!(
        host_trimmed,
        "localhost" | "127.0.0.1" | "0.0.0.0" | "::1" | "[::1]" | "localhost.localdomain"
    ) || host_trimmed.starts_with("127.")
    {
        return Err(format!("localhost/reserved host not allowed: {}", host));
    }

    if let Ok(ip) = host_for_parse.parse::<std::net::IpAddr>() {
        let canonical = ip.to_canonical();
        let blocked = match canonical {
            std::net::IpAddr::V4(v4) => {
                let octets = v4.octets();
                v4.is_loopback()
                    || v4.is_private()
                    || v4.is_link_local()
                    || v4.is_unspecified()
                    || v4.is_broadcast()
                    || v4.is_documentation()
                    || v4.is_multicast()
                    || (octets[0] == 192 && octets[1] == 0 && octets[2] == 2)
            }
            std::net::IpAddr::V6(v6) => {
                let octets = v6.octets();
                v6.is_loopback()
                    || v6.is_unspecified()
                    || v6.is_multicast()
                    || (octets[0] == 0xfc || octets[0] == 0xfd)
                    || (octets[0] == 0xfe && (octets[1] & 0xc0) == 0x80)
                    || (octets[0] == 0x20
                        && octets[1] == 0x01
                        && octets[2] == 0x0d
                        && octets[3] == 0xb8)
            }
        };
        if blocked {
            return Err(format!(
                "Private/reserved IP address {} is not allowed",
                canonical
            ));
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
            id: uuid::Uuid::new_v4().to_string(),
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
            id: uuid::Uuid::new_v4().to_string(),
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
    fn test_payload_serialization_template_with_data() {
        let event = SystemEvent {
            id: uuid::Uuid::new_v4().to_string(),
            event_type: "sync_completed".to_string(),
            data: serde_json::json!({"dock_id": "test", "count": 42}),
            timestamp: "2026-01-01T00:00:00Z".to_string(),
        };
        let template = r#"{"event":"{event_type}","ts":"{timestamp}","payload":{data}}"#;
        let payload = WebhookDispatcher::build_payload(&event, Some(template));
        assert_eq!(payload["event"], "sync_completed");
        assert_eq!(payload["ts"], "2026-01-01T00:00:00Z");
        assert_eq!(payload["payload"]["dock_id"], "test");
        assert_eq!(payload["payload"]["count"], 42);
    }

    #[test]
    fn test_payload_serialization_invalid_template_falls_back() {
        let event = SystemEvent {
            id: uuid::Uuid::new_v4().to_string(),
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
        assert!(validate_webhook_url("http://0.0.0.0/webhook").is_err());
        assert!(validate_webhook_url("http://255.255.255.255/webhook").is_err());
        assert!(validate_webhook_url("http://[::1]/webhook").is_err());
        assert!(validate_webhook_url("http://[fc00::1]/webhook").is_err());
        assert!(validate_webhook_url("http://[fd00::1]/webhook").is_err());
        assert!(validate_webhook_url("http://[fe80::1]/webhook").is_err());
        assert!(validate_webhook_url("http://[::ffff:127.0.0.1]/webhook").is_err());
        assert!(validate_webhook_url("http://224.0.0.1/webhook").is_err());
        assert!(validate_webhook_url("http://[ff00::1]/webhook").is_err());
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

    #[test]
    fn test_url_sanitization_with_credentials() {
        assert_eq!(
            sanitize_url("https://user:pass@example.com/hook?token=secret"),
            "https://***@example.com/hook?key=***"
        );
        assert_eq!(
            sanitize_url("https://token@example.com/hook"),
            "https://***@example.com/hook"
        );
    }
}
