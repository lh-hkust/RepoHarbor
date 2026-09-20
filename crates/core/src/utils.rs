use regex::Regex;

/// Redact credentials from a URL string (supports both http:// and https://).
/// Replaces the credentials portion with ***.
pub fn redact_credentials(s: &str) -> String {
    let re = Regex::new(r"(https?://)[^@\s]+@").unwrap();
    re.replace_all(s, "${1}***@").to_string()
}

#[cfg(test)]
mod tests {
    use super::redact_credentials;

    #[test]
    fn test_redact_https_credentials() {
        let url = "https://user:pass@proxy.example.com:8080";
        assert_eq!(
            redact_credentials(url),
            "https://***@proxy.example.com:8080"
        );
    }

    #[test]
    fn test_redact_http_credentials() {
        let url = "http://user:pass@proxy.example.com:8080";
        assert_eq!(redact_credentials(url), "http://***@proxy.example.com:8080");
    }

    #[test]
    fn test_redact_no_credentials() {
        let url = "https://proxy.example.com:8080";
        assert_eq!(redact_credentials(url), url);
    }
}
