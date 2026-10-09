mod common;
use common::*;
use repoharbor_core::error::SyncException;
use repoharbor_core::git::{CliGitBackend, GitBackend};
use repoharbor_core::models::*;
use repoharbor_core::sync::*;
use std::fs::FileTimes;
use std::sync::Arc;
use std::time::{Duration, SystemTime};

fn set_old_mtime(path: &std::path::Path) {
    let past = SystemTime::now() - Duration::from_secs(60);
    let _ = std::fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|f| f.set_times(FileTimes::new().set_modified(past)));
}

#[test]
fn test_collect_files_includes_git() {
    let dir = create_test_git_repo();
    commit_file(dir.path(), "file1.txt", "hello");
    let files = collect_files(dir.path());
    assert!(files.iter().any(|f| f.to_string_lossy().contains(".git")));
    assert!(files.iter().any(|f| f == std::path::Path::new("file1.txt")));
}

#[test]
fn test_compare_detects_add() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    assert_eq!(changes.len(), 1);
    assert!(matches!(changes[0].kind, ChangeKind::Add));
}

#[test]
fn test_compare_detects_modify() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "new").unwrap();
    set_old_mtime(&s.path().join("a.txt"));
    std::fs::write(d.path().join("a.txt"), "old").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    assert!(matches!(changes[0].kind, ChangeKind::Modify));
}

#[test]
fn test_compare_detects_delete() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("a.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    assert!(matches!(changes[0].kind, ChangeKind::Delete));
}

#[test]
fn test_compare_same_no_change() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "same").unwrap();
    std::fs::write(d.path().join("a.txt"), "same").unwrap();
    assert!(compare_trees(s.path(), d.path(), &[], None).is_empty());
}

#[test]
fn test_apply_adds_files() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "x").unwrap();
    let r = apply_sync(s.path(), d.path(), false, &[], None).unwrap();
    assert_eq!(r.files_added, 1);
    assert!(d.path().join("a.txt").exists());
}

#[test]
fn test_apply_mirror_deletes() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("old.txt"), "x").unwrap();
    let r = apply_sync(s.path(), d.path(), true, &[], None).unwrap();
    assert_eq!(r.files_deleted, 1);
    assert!(!d.path().join("old.txt").exists());
}

#[test]
fn test_detect_mass_deletion() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    for i in 0..10 {
        std::fs::write(d.path().join(format!("f{}.txt", i)), "x").unwrap();
    }
    let changes = compare_trees(s.path(), d.path(), &[], None);
    let exc = detect_exceptions(&changes, s.path(), d.path());
    assert!(exc
        .iter()
        .any(|e| matches!(e, SyncException::MassDeletion { .. })));
}

#[test]
fn test_no_mass_deletion_under_threshold() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    for i in 0..10 {
        std::fs::write(s.path().join(format!("f{}.txt", i)), "x").unwrap();
    }
    std::fs::write(d.path().join("old.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    let exc = detect_exceptions(&changes, s.path(), d.path());
    assert!(!exc
        .iter()
        .any(|e| matches!(e, SyncException::MassDeletion { .. })));
}

#[test]
fn test_files_equal_large_identical() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    let content = "A".repeat(200_000);
    std::fs::write(s.path().join("big.txt"), &content).unwrap();
    std::fs::write(d.path().join("big.txt"), &content).unwrap();
    assert!(compare_trees(s.path(), d.path(), &[], None).is_empty());
}

#[test]
fn test_files_equal_large_different() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    let content_a = "A".repeat(200_000);
    let mut content_b = "A".repeat(200_000);
    content_b.replace_range(150_000..150_001, "B");
    std::fs::write(s.path().join("big.txt"), &content_a).unwrap();
    set_old_mtime(&s.path().join("big.txt"));
    std::fs::write(d.path().join("big.txt"), &content_b).unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    assert_eq!(changes.len(), 1);
    assert!(matches!(changes[0].kind, ChangeKind::Modify));
}

#[test]
fn test_files_equal_different_size() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "short").unwrap();
    std::fs::write(d.path().join("a.txt"), "much longer content").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[], None);
    assert_eq!(changes.len(), 1);
    assert!(matches!(changes[0].kind, ChangeKind::Modify));
}

#[tokio::test]
async fn test_prepare_source_reuse_cache() {
    let repo_dir = create_test_git_repo();
    commit_file(repo_dir.path(), "file1.txt", "hello");

    let cache_dir = tempfile::tempdir().unwrap();
    let now = chrono::Utc::now();
    let item = SyncItem {
        id: "test-item".to_string(),
        repo_id: "test-repo".to_string(),
        dock_id: "test-dock".to_string(),
        item_type: "git".to_string(),
        branch: String::new(),
        source_path: String::new(),
        mirror: false,
        proxy: None,
        exclude_patterns: vec![],
        release_filter: None,
        local_path_override: None,
        sync_frequency: None,
        last_status: None,
        last_synced_at: None,
        last_commit: None,
        created_at: now,
        updated_at: now,
        current_state: "active".to_string(),
        dirty: false,
        dirty_old_path: None,
        storage_size: 0,
        paused: false,
        priority: 0,
        last_commit_date: None,
        latest_release_date: None,
        sync_timeout_seconds: None,
    };

    let repo_url = repo_dir.path().to_string_lossy().to_string();
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));

    let (_source_dir1, commit1) = prepare_source(&PrepareSourceParams {
        item: &item,
        repo_url: &repo_url,
        cache_dir: cache_dir.path(),
        proxy: None,
        reuse_cache: false,
        token: None,
        platform: "github",
        git_backend: &git_backend,
        progress: None,
    })
    .await
    .unwrap();

    let (_source_dir2, commit2) = prepare_source(&PrepareSourceParams {
        item: &item,
        repo_url: &repo_url,
        cache_dir: cache_dir.path(),
        proxy: None,
        reuse_cache: true,
        token: None,
        platform: "github",
        git_backend: &git_backend,
        progress: None,
    })
    .await
    .unwrap();

    assert_eq!(commit1, commit2);
    assert!(!commit1.is_empty());
}

#[tokio::test]
async fn test_prepare_source_with_token() {
    let repo_dir = create_test_git_repo();
    commit_file(repo_dir.path(), "file1.txt", "hello");

    let cache_dir = tempfile::tempdir().unwrap();
    let now = chrono::Utc::now();
    let item = SyncItem {
        id: "test-item-token".to_string(),
        repo_id: "test-repo".to_string(),
        dock_id: "test-dock".to_string(),
        item_type: "git".to_string(),
        branch: String::new(),
        source_path: String::new(),
        mirror: false,
        proxy: None,
        exclude_patterns: vec![],
        release_filter: None,
        local_path_override: None,
        sync_frequency: None,
        last_status: None,
        last_synced_at: None,
        last_commit: None,
        created_at: now,
        updated_at: now,
        current_state: "active".to_string(),
        dirty: false,
        dirty_old_path: None,
        storage_size: 0,
        paused: false,
        priority: 0,
        last_commit_date: None,
        latest_release_date: None,
        sync_timeout_seconds: None,
    };

    let repo_url = repo_dir.path().to_string_lossy().to_string();
    let git_backend: Arc<dyn GitBackend> = Arc::new(CliGitBackend::new(None));

    let (_source_dir, commit) = prepare_source(&PrepareSourceParams {
        item: &item,
        repo_url: &repo_url,
        cache_dir: cache_dir.path(),
        proxy: None,
        reuse_cache: false,
        token: Some("test-token"),
        platform: "github",
        git_backend: &git_backend,
        progress: None,
    })
    .await
    .unwrap();

    assert!(!commit.is_empty());
}
