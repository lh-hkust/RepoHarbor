use repoharbor_core::models::ReleaseFilter;
use repoharbor_core::releases::{filter_releases, GitHubAsset, GitHubRelease};

fn make_release(tag: &str, asset_names: &[&str]) -> GitHubRelease {
    GitHubRelease {
        tag_name: tag.to_string(),
        name: Some(tag.to_string()),
        assets: asset_names
            .iter()
            .map(|n| GitHubAsset {
                name: n.to_string(),
                download_url: format!("https://example.com/{}", n),
                size: 1000,
            })
            .collect(),
        published_at: None,
    }
}

fn filtered_names(releases: Vec<GitHubRelease>, filter: &ReleaseFilter) -> Vec<String> {
    let result = filter_releases(releases, filter);
    result
        .into_iter()
        .flat_map(|(_, assets)| assets.into_iter().map(|a| a.name))
        .collect()
}

#[test]
fn test_empty_platforms_passes_all() {
    let releases = vec![make_release("v1.0.0", &["app.exe", "app.deb", "app.dmg"])];
    let filter = ReleaseFilter {
        platforms: vec![],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names.len(), 3);
}

#[test]
fn test_match_windows_by_exe_extension() {
    let releases = vec![make_release("v1.0.0", &["app.exe", "app.deb", "app.dmg"])];
    let filter = ReleaseFilter {
        platforms: vec!["windows".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app.exe"]);
}

#[test]
fn test_match_linux_by_keyword() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-linux-x64.tar.gz", "app.exe", "app.dmg"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["linux".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-linux-x64.tar.gz"]);
}

#[test]
fn test_match_macos_by_dmg_extension() {
    let releases = vec![make_release("v1.0.0", &["app.exe", "app.deb", "app.dmg"])];
    let filter = ReleaseFilter {
        platforms: vec!["macos".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app.dmg"]);
}

#[test]
fn test_arch_filter_excludes_asset_without_arch() {
    let releases = vec![make_release("v1.0.0", &["app.exe"])];
    let filter = ReleaseFilter {
        platforms: vec!["windows".to_string()],
        architectures: vec!["x64".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert!(
        names.is_empty(),
        "app.exe has no arch info, should not match x64 filter"
    );
}

#[test]
fn test_os_identified_arch_unknown_still_matches() {
    let releases = vec![make_release("v1.0.0", &["myapp-1.0.dmg"])];
    let filter = ReleaseFilter {
        platforms: vec!["macos".to_string()],
        architectures: vec![],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["myapp-1.0.dmg"]);
}

#[test]
fn test_unclassifiable_asset_not_matched() {
    let releases = vec![make_release("v1.0.0", &["readme.txt"])];
    let filter = ReleaseFilter {
        platforms: vec!["windows".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert!(
        names.is_empty(),
        "readme.txt has no OS markers, should not match any platform"
    );
}

#[test]
fn test_architecture_filter_x64() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-windows-x64.exe", "app-windows-arm64.exe"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["windows".to_string()],
        architectures: vec!["x64".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-windows-x64.exe"]);
}

#[test]
fn test_architecture_filter_arm64() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-linux-x64.tar.gz", "app-linux-arm64.tar.gz"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["linux".to_string()],
        architectures: vec!["arm64".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-linux-arm64.tar.gz"]);
}

#[test]
fn test_empty_architectures_passes_all() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-windows-x64.exe", "app-windows-arm64.exe"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["windows".to_string()],
        architectures: vec![],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names.len(), 2);
}

#[test]
fn test_backward_compat_win_keyword() {
    let releases = vec![make_release(
        "v1.0.0",
        &["myapp-win-x64.zip", "app-linux.tar.gz"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["win".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["myapp-win-x64.zip"]);
}

#[test]
fn test_backward_compat_darwin_keyword() {
    let releases = vec![make_release("v1.0.0", &["app-darwin-x64.dmg", "app.exe"])];
    let filter = ReleaseFilter {
        platforms: vec!["darwin".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-darwin-x64.dmg"]);
}

#[test]
fn test_word_boundary_twin_not_matched_by_win() {
    let releases = vec![make_release("v1.0.0", &["twin-viewer.zip", "app-win.exe"])];
    let filter = ReleaseFilter {
        platforms: vec!["win".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-win.exe"]);
}

#[test]
fn test_architecture_alias_amd64() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-linux-amd64.tar.gz", "app-linux-arm64.tar.gz"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["linux".to_string()],
        architectures: vec!["amd64".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-linux-amd64.tar.gz"]);
}

#[test]
fn test_architecture_alias_aarch64() {
    let releases = vec![make_release(
        "v1.0.0",
        &["app-linux-aarch64.tar.gz", "app-linux-x64.tar.gz"],
    )];
    let filter = ReleaseFilter {
        platforms: vec!["linux".to_string()],
        architectures: vec!["aarch64".to_string()],
        ..Default::default()
    };
    let names = filtered_names(releases, &filter);
    assert_eq!(names, vec!["app-linux-aarch64.tar.gz"]);
}
