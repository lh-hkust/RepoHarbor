pub fn extract_host(url: &str) -> &str {
    if url.is_empty() {
        return "";
    }

    if let Some(scheme_end) = url.find("://") {
        let rest = &url[scheme_end + 3..];
        let after_userinfo = rest.find('@').map(|p| &rest[p + 1..]).unwrap_or(rest);
        let end = after_userinfo
            .find(|c| c == ':' || c == '/')
            .unwrap_or(after_userinfo.len());
        return &after_userinfo[..end];
    }

    if let Some(at_pos) = url.find('@') {
        let after_at = &url[at_pos + 1..];
        let end = after_at.find(':').unwrap_or(after_at.len());
        return &after_at[..end];
    }

    ""
}

pub fn detect_platform(url: &str) -> String {
    let host = extract_host(url);
    match host {
        "github.com" => "github".to_string(),
        "gitee.com" => "gitee".to_string(),
        "gitlab.com" => "gitlab".to_string(),
        _ => "unknown".to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_https_github() {
        assert_eq!(detect_platform("https://github.com/user/repo.git"), "github");
    }

    #[test]
    fn test_ssh_github() {
        assert_eq!(detect_platform("git@github.com:user/repo.git"), "github");
    }

    #[test]
    fn test_ssh_with_port() {
        assert_eq!(
            detect_platform("ssh://git@github.com:22/user/repo.git"),
            "github"
        );
    }

    #[test]
    fn test_https_with_port() {
        assert_eq!(
            detect_platform("https://github.com:443/user/repo.git"),
            "github"
        );
    }

    #[test]
    fn test_no_git_suffix() {
        assert_eq!(detect_platform("https://github.com/user/repo"), "github");
    }

    #[test]
    fn test_trailing_slash() {
        assert_eq!(detect_platform("https://github.com/user/repo/"), "github");
    }

    #[test]
    fn test_gitee() {
        assert_eq!(
            detect_platform("https://gitee.com/user/repo.git"),
            "gitee"
        );
    }

    #[test]
    fn test_gitlab() {
        assert_eq!(
            detect_platform("https://gitlab.com/user/repo.git"),
            "gitlab"
        );
    }

    #[test]
    fn test_unknown_host() {
        assert_eq!(
            detect_platform("https://bitbucket.org/user/repo.git"),
            "unknown"
        );
    }

    #[test]
    fn test_empty_url() {
        assert_eq!(detect_platform(""), "unknown");
    }

    #[test]
    fn test_extract_host_https() {
        assert_eq!(extract_host("https://github.com/user/repo.git"), "github.com");
    }

    #[test]
    fn test_extract_host_ssh() {
        assert_eq!(extract_host("git@github.com:user/repo.git"), "github.com");
    }

    #[test]
    fn test_extract_host_ssh_with_port() {
        assert_eq!(
            extract_host("ssh://git@github.com:22/user/repo.git"),
            "github.com"
        );
    }

    #[test]
    fn test_extract_host_https_with_port() {
        assert_eq!(
            extract_host("https://github.com:443/user/repo.git"),
            "github.com"
        );
    }

    #[test]
    fn test_extract_host_empty() {
        assert_eq!(extract_host(""), "");
    }
}
