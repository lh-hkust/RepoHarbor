use crate::platform::detection;

pub struct RepoIdentity {
    pub owner: String,
    pub repo: String,
    pub short_name: String,
}

pub fn parse_repo_identity(url: &str, gitlab_instances: &[String]) -> Option<RepoIdentity> {
    let url = url.trim();

    let cleaned = strip_query_fragment(url);
    let no_git = cleaned.trim_end_matches(".git").trim_end_matches('/');

    if let Some(rest) = no_git.strip_prefix("git@") {
        if let Some(colon_pos) = rest.find(':') {
            let path = &rest[colon_pos + 1..];
            let result = parse_path_segments(path)?;
            let _ = gitlab_instances;
            let _ = detection::detect_platform(url, gitlab_instances);
            return Some(result);
        }
    }

    let without_credentials = strip_credentials(no_git);

    let without_scheme = without_credentials
        .strip_prefix("https://")
        .or_else(|| without_credentials.strip_prefix("http://"))
        .unwrap_or(&without_credentials);

    let _host = without_scheme.split('/').next().unwrap_or("unknown");

    let path = without_scheme
        .find('/')
        .map(|i| &without_scheme[i + 1..])
        .unwrap_or("");

    if path.is_empty() {
        return None;
    }

    let result = parse_path_segments(path)?;
    let _ = gitlab_instances;
    let _ = detection::detect_platform(url, gitlab_instances);
    Some(result)
}

fn strip_query_fragment(url: &str) -> &str {
    let url = url.split('?').next().unwrap_or(url);
    url.split('#').next().unwrap_or(url)
}

fn strip_credentials(url: &str) -> String {
    if let Some(scheme_end) = url.find("://") {
        let scheme = &url[..scheme_end + 3];
        let after_scheme = &url[scheme_end + 3..];
        if let Some(at_pos) = after_scheme.find('@') {
            let host_part = &after_scheme[at_pos + 1..];
            return format!("{}{}", scheme, host_part);
        }
    }
    url.to_string()
}

fn parse_path_segments(path: &str) -> Option<RepoIdentity> {
    let parts: Vec<&str> = path.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 {
        let owner = parts[parts.len() - 2].to_string();
        let repo = parts[parts.len() - 1].to_string();
        let short_name = format!("{}/{}", owner, repo);
        Some(RepoIdentity {
            owner,
            repo,
            short_name,
        })
    } else {
        None
    }
}

pub fn parse_owner_repo(url: &str) -> Option<(String, String)> {
    parse_repo_identity(url, &[]).map(|id| (id.owner, id.repo))
}

pub fn extract_owner_repo(source_url: &str) -> Option<(String, String)> {
    parse_owner_repo(source_url)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_standard_github() {
        let id = parse_repo_identity("https://github.com/owner/repo", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
        assert_eq!(id.short_name, "owner/repo");
    }

    #[test]
    fn test_github_with_git_suffix() {
        let id = parse_repo_identity("https://github.com/owner/repo.git", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_gitlab_subgroups() {
        let id = parse_repo_identity("https://gitlab.com/group/subgroup/repo", &[]).unwrap();
        assert_eq!(id.owner, "subgroup");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_ssh_url() {
        let id = parse_repo_identity("git@github.com:owner/repo.git", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_url_with_credentials() {
        let id = parse_repo_identity("https://user:token@github.com/owner/repo.git", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_url_with_query_fragment() {
        let id =
            parse_repo_identity("https://github.com/owner/repo?tab=readme#section", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_trailing_slash() {
        let id = parse_repo_identity("https://github.com/owner/repo/", &[]).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }

    #[test]
    fn test_single_segment() {
        let result = parse_repo_identity("https://github.com/onlyone", &[]);
        assert!(result.is_none());
    }

    #[test]
    fn test_self_hosted_gitlab() {
        let instances = vec!["gitlab.example.com".to_string()];
        let id = parse_repo_identity("https://gitlab.example.com/owner/repo", &instances).unwrap();
        assert_eq!(id.owner, "owner");
        assert_eq!(id.repo, "repo");
    }
}
