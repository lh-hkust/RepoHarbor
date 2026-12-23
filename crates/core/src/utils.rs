use std::sync::OnceLock;

static REDACT_RE: OnceLock<regex::Regex> = OnceLock::new();

pub fn redact_credentials(s: &str) -> String {
    let re = REDACT_RE.get_or_init(|| regex::Regex::new(r"(https?://)[^@\s]+@").unwrap());
    re.replace_all(s, "${1}***@").to_string()
}

pub fn reinject_credential(url: &str, credential: &str) -> String {
    if credential.is_empty() {
        return url.to_string();
    }
    if let Some(scheme_end) = url.find("://") {
        let scheme = &url[..scheme_end + 3];
        let after_scheme = &url[scheme_end + 3..];
        return format!("{}{}@{}", scheme, credential, after_scheme);
    }
    url.to_string()
}

/// The proxy address that outgoing requests use, or `None` for a direct
/// connection. It is assembled from the stored `default_proxy` setting the
/// way the task manager assembles it: the settings routes keep the
/// credentials of the proxy in the keyring and store the address with a
/// `***` placeholder in their place, so an address that shows the
/// placeholder only gets its credentials back when `credential` supplies
/// them. A proxy without a placeholder is used as it is configured.
pub fn resolve_global_proxy(
    default_proxy: Option<&str>,
    credential: Option<&str>,
) -> Option<String> {
    let proxy = default_proxy
        .map(str::trim)
        .filter(|proxy| !proxy.is_empty())?;
    match credential {
        Some(credential) if proxy.contains("***@") => Some(reinject_credential(proxy, credential)),
        _ => Some(proxy.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{redact_credentials, reinject_credential, resolve_global_proxy};

    #[test]
    fn redact_http_url() {
        let input = "fatal: could not read from http://user:pass@example.com/repo.git";
        let result = redact_credentials(input);
        assert!(!result.contains("user:pass"));
        assert!(result.contains("http://***@example.com"));
    }

    #[test]
    fn redact_https_url() {
        let input = "error: https://ghp_token@github.com/owner/repo.git not found";
        let result = redact_credentials(input);
        assert!(!result.contains("ghp_token"));
        assert!(result.contains("https://***@github.com"));
    }

    #[test]
    fn redact_no_credentials_unchanged() {
        let input = "fatal: not a git repository";
        let result = redact_credentials(input);
        assert_eq!(result, input);
    }

    #[test]
    fn redact_empty_string() {
        let result = redact_credentials("");
        assert_eq!(result, "");
    }

    #[test]
    fn global_proxy_is_a_direct_connection_when_none_is_configured() {
        assert_eq!(resolve_global_proxy(None, None), None, "no setting");
        assert_eq!(resolve_global_proxy(None, Some("user:pass")), None);
        assert_eq!(resolve_global_proxy(Some(""), None), None, "empty setting");
        assert_eq!(
            resolve_global_proxy(Some("   "), None),
            None,
            "blank setting"
        );
    }

    #[test]
    fn global_proxy_without_credentials_is_the_configured_address() {
        assert_eq!(
            resolve_global_proxy(Some("http://proxy.example.com:8080"), None).as_deref(),
            Some("http://proxy.example.com:8080")
        );
        // Credentials are only put back where the setting shows the
        // placeholder; they are never appended to a plain address.
        assert_eq!(
            resolve_global_proxy(Some(" http://proxy.example.com:8080 "), Some("user:pass"))
                .as_deref(),
            Some("http://proxy.example.com:8080")
        );
    }

    #[test]
    fn global_proxy_with_credentials_carries_them_into_the_address() {
        // What the settings routes store for `http://user:pass@proxy.example.com:8080`.
        let stored = "http://***@proxy.example.com:8080";
        let proxy = resolve_global_proxy(Some(stored), Some("user:pass")).unwrap();

        // Assembled exactly as the task manager assembles it.
        assert_eq!(proxy, reinject_credential(stored, "user:pass"));
        assert!(proxy.starts_with("http://user:pass@"), "{proxy}");
        assert!(proxy.ends_with("proxy.example.com:8080"), "{proxy}");
    }

    #[test]
    fn global_proxy_keeps_the_stored_address_when_no_credential_is_available() {
        // The keyring is unavailable in some builds; the proxy then stays
        // what the setting holds.
        assert_eq!(
            resolve_global_proxy(Some("http://***@proxy.example.com:8080"), None).as_deref(),
            Some("http://***@proxy.example.com:8080")
        );
    }
}
