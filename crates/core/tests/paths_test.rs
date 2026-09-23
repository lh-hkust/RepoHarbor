use chrono::Utc;
use repoharbor_core::models::{Dock, GitRepository, SyncItem};
use repoharbor_core::paths::resolve_dest_path;
use std::path::PathBuf;

fn make_dock() -> Dock {
    Dock {
        id: "dock-1".to_string(),
        name: "Test Dock".to_string(),
        root_path: "/data/mirror".to_string(),
        naming_strategy: "{host}/{owner}/{repo}/{type}".to_string(),
        default_proxy: None,
        default_sync_frequency: None,
        scheduler_enabled: true,
        path_size: None,
        path_files_count: None,
        group_name: None,
        created_at: Utc::now(),
        migration_state: None,
        sort_order: None,
    }
}

fn make_repo() -> GitRepository {
    GitRepository {
        id: "repo-1".to_string(),
        url: "https://github.com/octocat/hello-world".to_string(),
        protocol: "https".to_string(),
        platform: "github".to_string(),
        owner: "octocat".to_string(),
        repo: "hello-world".to_string(),
        repo_created_at: None,
        repo_updated_at: None,
        created_at: Utc::now(),
        license: None,
        description: None,
        default_branch: None,
    }
}

fn make_item(item_type: &str) -> SyncItem {
    SyncItem {
        id: "item-1".to_string(),
        repo_id: "repo-1".to_string(),
        dock_id: "dock-1".to_string(),
        item_type: item_type.to_string(),
        branch: "main".to_string(),
        source_path: "/".to_string(),
        mirror: false,
        proxy: None,
        exclude_patterns: vec![],
        release_filter: None,
        local_path_override: None,
        sync_frequency: None,
        last_status: None,
        last_synced_at: None,
        last_commit: None,
        created_at: Utc::now(),
        updated_at: Utc::now(),
        current_state: "idle".to_string(),
        dirty: false,
        dirty_old_path: None,
        storage_size: 0,
        paused: false,
        priority: 0,
        last_commit_date: None,
        latest_release_date: None,
    }
}

#[test]
fn test_resolve_dest_path_repo() {
    let dock = make_dock();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/github.com/octocat/hello-world/source")
    );
}

#[test]
fn test_resolve_dest_path_release() {
    let dock = make_dock();
    let repo = make_repo();
    let item = make_item("release");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/github.com/octocat/hello-world/releases")
    );
}

#[test]
fn test_resolve_dest_path_override() {
    let dock = make_dock();
    let repo = make_repo();
    let mut item = make_item("repo");
    item.local_path_override = Some("/data/mirror/custom".to_string());
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(path, std::path::PathBuf::from("/data/mirror/custom"));
}

#[test]
fn test_resolve_dest_path_override_outside_dock_rejected() {
    let dock = make_dock();
    let repo = make_repo();
    let mut item = make_item("repo");
    item.local_path_override = Some("/custom/override/path".to_string());
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        std::path::PathBuf::from("/data/mirror").join("override_rejected")
    );
}

#[test]
fn test_resolve_dest_path_owner_repo_only() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(path, PathBuf::from("/data/mirror/octocat/hello-world"));
}

#[test]
fn test_resolve_dest_path_type_owner_repo() {
    let mut dock = make_dock();
    dock.naming_strategy = "{type}/{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/source/octocat/hello-world")
    );
}

#[test]
fn test_resolve_dest_path_with_branch() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}/{branch}".to_string();
    let repo = make_repo();
    let mut item = make_item("repo");
    item.branch = "develop".to_string();
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/octocat/hello-world/develop")
    );
}

#[test]
fn test_resolve_dest_path_release_without_type_placeholder() {
    let mut dock = make_dock();
    dock.naming_strategy = "{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("release");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/octocat/hello-world-releases")
    );
}

#[test]
fn test_resolve_dest_path_host_placeholder() {
    let mut dock = make_dock();
    dock.naming_strategy = "{host}/{owner}/{repo}".to_string();
    let repo = make_repo();
    let item = make_item("repo");
    let path = resolve_dest_path(&dock, &repo, &item);
    assert_eq!(
        path,
        PathBuf::from("/data/mirror/github.com/octocat/hello-world")
    );
}
