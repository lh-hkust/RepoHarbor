pub fn detect_platform(
    url: &str,
    gitlab_instances: &[String],
) -> Result<String, String> {
    let host = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .ok_or("无法解析 URL")?;

    if host == "github.com" {
        return Ok("github".to_string());
    }
    if host == "gitlab.com" {
        return Ok("gitlab".to_string());
    }
    if gitlab_instances.iter().any(|h| h == host) {
        return Ok("gitlab".to_string());
    }
    Err(format!("无法识别的 Git 平台: {}", host))
}

pub fn extract_base_url(url: &str) -> Option<String> {
    let (scheme, rest) = if let Some(r) = url.strip_prefix("https://") {
        ("https", r)
    } else if let Some(r) = url.strip_prefix("http://") {
        ("http", r)
    } else {
        return None;
    };
    let host = rest.split('/').next()?;
    if host == "gitlab.com" || host == "github.com" {
        None
    } else {
        Some(format!("{}://{}", scheme, host))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_github() {
        let result = detect_platform("https://github.com/owner/repo", &[]);
        assert_eq!(result.unwrap(), "github");
    }

    #[test]
    fn test_detect_gitlab() {
        let result = detect_platform("https://gitlab.com/owner/repo", &[]);
        assert_eq!(result.unwrap(), "gitlab");
    }

    #[test]
    fn test_detect_self_hosted_gitlab() {
        let instances = vec!["gitlab.example.com".to_string()];
        let result = detect_platform("https://gitlab.example.com/owner/repo", &instances);
        assert_eq!(result.unwrap(), "gitlab");
    }

    #[test]
    fn test_detect_unknown() {
        let result = detect_platform("https://unknown.com/owner/repo", &[]);
        assert!(result.is_err());
    }

    #[test]
    fn test_extract_base_url_gitlab_com_returns_none() {
        assert_eq!(extract_base_url("https://gitlab.com/owner/repo"), None);
    }

    #[test]
    fn test_extract_base_url_github_com_returns_none() {
        assert_eq!(extract_base_url("https://github.com/owner/repo"), None);
    }

    #[test]
    fn test_extract_base_url_self_hosted_returns_some() {
        let result = extract_base_url("https://gitlab.example.com/owner/repo");
        assert_eq!(result, Some("https://gitlab.example.com".to_string()));
    }

    #[test]
    fn test_extract_base_url_http_returns_some() {
        let result = extract_base_url("http://gitlab.internal.com/owner/repo");
        assert_eq!(result, Some("http://gitlab.internal.com".to_string()));
    }

    #[test]
    fn test_extract_base_url_https_preserved() {
        let result = extract_base_url("https://gitlab.secure.com/owner/repo");
        assert_eq!(result, Some("https://gitlab.secure.com".to_string()));
    }

    #[test]
    fn test_extract_base_url_invalid_returns_none() {
        assert_eq!(extract_base_url("not-a-url"), None);
    }
}
