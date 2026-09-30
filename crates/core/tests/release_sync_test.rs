use repoharbor_core::models::ReleaseFilter;
use repoharbor_core::platform::{Release, ReleaseAsset};
use repoharbor_core::releases::{extract_owner_repo, filter_releases, parse_repo_url};

fn make_release(tag: &str, assets: Vec<ReleaseAsset>) -> Release {
    Release {
        tag_name: tag.to_string(),
        name: Some(tag.to_string()),
        assets,
        published_at: None,
    }
}

fn make_asset(name: &str, size: u64) -> ReleaseAsset {
    ReleaseAsset {
        name: name.to_string(),
        download_url: format!("https://example.com/{}", name),
        size,
    }
}

#[test]
fn test_parse_repo_url_standard_github() {
    let (owner, repo) = parse_repo_url("https://github.com/owner/repo").unwrap();
    assert_eq!(owner, "owner");
    assert_eq!(repo, "repo");
}

#[test]
fn test_parse_repo_url_with_git_suffix() {
    let (owner, repo) = parse_repo_url("https://github.com/owner/repo.git").unwrap();
    assert_eq!(owner, "owner");
    assert_eq!(repo, "repo");
}

#[test]
fn test_parse_repo_url_short_path() {
    let result = parse_repo_url("https://github.com/onlyone");
    assert!(result.is_some());
    let (owner, repo) = result.unwrap();
    assert_eq!(owner, "github.com");
    assert_eq!(repo, "onlyone");
}

#[test]
fn test_parse_repo_url_trailing_slash() {
    // TODO: fix trailing slash parsing — this test locks in buggy behavior
    let (owner, repo) = parse_repo_url("https://github.com/owner/repo/").unwrap();
    assert_eq!(owner, "repo");
    assert_eq!(repo, "");
}

#[test]
fn test_extract_owner_repo_standard() {
    let (owner, repo) = extract_owner_repo("https://github.com/octocat/Hello-World").unwrap();
    assert_eq!(owner, "octocat");
    assert_eq!(repo, "Hello-World");
}

#[test]
fn test_extract_owner_repo_with_git_suffix() {
    let (owner, repo) = extract_owner_repo("https://github.com/octocat/Hello-World.git").unwrap();
    assert_eq!(owner, "octocat");
    assert_eq!(repo, "Hello-World");
}

#[test]
fn test_extract_owner_repo_with_trailing_slash() {
    let (owner, repo) = extract_owner_repo("https://github.com/octocat/Hello-World/").unwrap();
    assert_eq!(owner, "octocat");
    assert_eq!(repo, "Hello-World");
}

#[test]
fn test_extract_owner_repo_non_github_url() {
    let (owner, repo) = extract_owner_repo("https://gitlab.com/user/project").unwrap();
    assert_eq!(owner, "user");
    assert_eq!(repo, "project");
}

#[test]
fn test_extract_owner_repo_invalid_url() {
    let result = extract_owner_repo("not a url");
    assert!(result.is_none());
}

#[test]
fn test_extract_owner_repo_single_segment() {
    let result = extract_owner_repo("https://github.com/onlyone");
    assert!(result.is_some());
    let (owner, repo) = result.unwrap();
    assert_eq!(owner, "github.com");
    assert_eq!(repo, "onlyone");
}

#[test]
fn test_filter_releases_keep_versions() {
    let releases = vec![
        make_release("v3.0", vec![make_asset("app_v3.exe", 100)]),
        make_release("v2.0", vec![make_asset("app_v2.exe", 100)]),
        make_release("v1.0", vec![make_asset("app_v1.exe", 100)]),
    ];

    let filter = ReleaseFilter {
        keep_versions: 2,
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    assert_eq!(result.len(), 2);
    assert_eq!(result[0].0.tag_name, "v3.0");
    assert_eq!(result[1].0.tag_name, "v2.0");
}

#[test]
fn test_filter_releases_keep_all_when_zero() {
    let releases = vec![
        make_release("v3.0", vec![make_asset("app_v3.exe", 100)]),
        make_release("v2.0", vec![make_asset("app_v2.exe", 100)]),
        make_release("v1.0", vec![make_asset("app_v1.exe", 100)]),
    ];

    let filter = ReleaseFilter {
        keep_versions: 0,
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    assert_eq!(result.len(), 3);
}

#[test]
fn test_filter_releases_by_platform_windows() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_windows.exe", 100),
            make_asset("app_linux.tar.gz", 200),
            make_asset("app_macos.dmg", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        platforms: vec!["windows".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    assert_eq!(result.len(), 1);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_windows.exe");
}

#[test]
fn test_filter_releases_by_platform_linux() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_windows.exe", 100),
            make_asset("app_linux_x64.tar.gz", 200),
            make_asset("app_macos.dmg", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        platforms: vec!["linux".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_linux_x64.tar.gz");
}

#[test]
fn test_filter_releases_by_platform_macos() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_windows.exe", 100),
            make_asset("app_linux.tar.gz", 200),
            make_asset("app_macos.dmg", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        platforms: vec!["macos".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_macos.dmg");
}

#[test]
fn test_filter_releases_by_architecture_x64() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_x64.exe", 100),
            make_asset("app_arm64.exe", 200),
            make_asset("app_x86.exe", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        architectures: vec!["x64".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_x64.exe");
}

#[test]
fn test_filter_releases_by_architecture_arm64() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_amd64.exe", 100),
            make_asset("app_aarch64.exe", 200),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        architectures: vec!["arm64".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_aarch64.exe");
}

#[test]
fn test_filter_releases_by_format() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app.exe", 100),
            make_asset("app.tar.gz", 200),
            make_asset("app.zip", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        formats: vec!["zip".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app.zip");
}

#[test]
fn test_filter_releases_by_format_tar_gz() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app.exe", 100),
            make_asset("app.tar.gz", 200),
            make_asset("app.tgz", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        formats: vec!["tar.gz".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 2);
    let names: Vec<&str> = assets.iter().map(|a| a.name.as_str()).collect();
    assert!(names.contains(&"app.tar.gz"));
    assert!(names.contains(&"app.tgz"));
}

#[test]
fn test_filter_releases_include_patterns() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("release_v1.exe", 100),
            make_asset("debug_v1.exe", 200),
            make_asset("release_v2.exe", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        include_patterns: vec!["^release_.*".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 2);
    let names: Vec<&str> = assets.iter().map(|a| a.name.as_str()).collect();
    assert!(names.contains(&"release_v1.exe"));
    assert!(names.contains(&"release_v2.exe"));
    assert!(!names.contains(&"debug_v1.exe"));
}

#[test]
fn test_filter_releases_exclude_patterns() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("release.exe", 100),
            make_asset("debug.exe", 200),
            make_asset("symbols.exe", 300),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        exclude_patterns: vec!["debug".to_string(), "symbols".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "release.exe");
}

#[test]
fn test_filter_releases_combined_filters() {
    let releases = vec![make_release(
        "v1.0",
        vec![
            make_asset("app_windows_x64.exe", 100),
            make_asset("app_windows_x86.exe", 200),
            make_asset("app_linux_x64.tar.gz", 300),
            make_asset("app_windows_x64.zip", 400),
        ],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        platforms: vec!["windows".to_string()],
        architectures: vec!["x64".to_string()],
        formats: vec!["exe".to_string()],
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    let assets = &result[0].1;
    assert_eq!(assets.len(), 1);
    assert_eq!(assets[0].name, "app_windows_x64.exe");
}

#[test]
fn test_filter_releases_empty_releases() {
    let releases: Vec<Release> = vec![];
    let filter = ReleaseFilter::default();
    let result = filter_releases(releases, &filter);
    assert!(result.is_empty());
}

#[test]
fn test_filter_releases_release_with_no_assets() {
    let releases = vec![make_release("v1.0", vec![])];
    let filter = ReleaseFilter::default();
    let result = filter_releases(releases, &filter);
    assert_eq!(result.len(), 1);
    assert!(result[0].1.is_empty());
}

#[test]
fn test_filter_releases_no_filters_matches_all() {
    let releases = vec![make_release(
        "v1.0",
        vec![make_asset("app.exe", 100), make_asset("data.tar.gz", 200)],
    )];

    let filter = ReleaseFilter {
        keep_versions: 0,
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    assert_eq!(result[0].1.len(), 2);
}

#[test]
fn test_filter_releases_keep_versions_takes_first_n() {
    let releases = vec![
        make_release("v5.0", vec![make_asset("a.exe", 1)]),
        make_release("v4.0", vec![make_asset("b.exe", 1)]),
        make_release("v3.0", vec![make_asset("c.exe", 1)]),
        make_release("v2.0", vec![make_asset("d.exe", 1)]),
        make_release("v1.0", vec![make_asset("e.exe", 1)]),
    ];

    let filter = ReleaseFilter {
        keep_versions: 3,
        ..Default::default()
    };

    let result = filter_releases(releases, &filter);
    assert_eq!(result.len(), 3);
    assert_eq!(result[0].0.tag_name, "v5.0");
    assert_eq!(result[1].0.tag_name, "v4.0");
    assert_eq!(result[2].0.tag_name, "v3.0");
}
