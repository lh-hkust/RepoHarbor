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
}
