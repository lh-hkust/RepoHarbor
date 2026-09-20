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

#[cfg(test)]
mod tests {
    use super::redact_credentials;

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
}
