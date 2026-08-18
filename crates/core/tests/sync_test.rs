mod common;
use common::*;
use repoharbor_core::sync::*;
use repoharbor_core::models::*;
use repoharbor_core::error::SyncException;

#[test]
fn test_collect_files_excludes_git() {
    let dir = create_test_git_repo();
    commit_file(dir.path(), "file1.txt", "hello");
    let files = collect_files(dir.path());
    assert!(!files.iter().any(|f| f.to_string_lossy().contains(".git")));
    assert!(files.iter().any(|f| f == std::path::Path::new("file1.txt")));
}

#[test]
fn test_compare_detects_add() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[]);
    assert_eq!(changes.len(), 1);
    assert!(matches!(changes[0].kind, ChangeKind::Add));
}

#[test]
fn test_compare_detects_modify() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "new").unwrap();
    std::fs::write(d.path().join("a.txt"), "old").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[]);
    assert!(matches!(changes[0].kind, ChangeKind::Modify));
}

#[test]
fn test_compare_detects_delete() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("a.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[]);
    assert!(matches!(changes[0].kind, ChangeKind::Delete));
}

#[test]
fn test_compare_same_no_change() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "same").unwrap();
    std::fs::write(d.path().join("a.txt"), "same").unwrap();
    assert!(compare_trees(s.path(), d.path(), &[]).is_empty());
}

#[test]
fn test_apply_adds_files() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(s.path().join("a.txt"), "x").unwrap();
    let r = apply_sync(s.path(), d.path(), false, &[]).unwrap();
    assert_eq!(r.files_added, 1);
    assert!(d.path().join("a.txt").exists());
}

#[test]
fn test_apply_mirror_deletes() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    std::fs::write(d.path().join("old.txt"), "x").unwrap();
    let r = apply_sync(s.path(), d.path(), true, &[]).unwrap();
    assert_eq!(r.files_deleted, 1);
    assert!(!d.path().join("old.txt").exists());
}

#[test]
fn test_detect_mass_deletion() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    for i in 0..10 { std::fs::write(d.path().join(format!("f{}.txt", i)), "x").unwrap(); }
    let changes = compare_trees(s.path(), d.path(), &[]);
    let exc = detect_exceptions(&changes, s.path(), d.path());
    assert!(exc.iter().any(|e| matches!(e, SyncException::MassDeletion { .. })));
}

#[test]
fn test_no_mass_deletion_under_threshold() {
    let s = tempfile::tempdir().unwrap();
    let d = tempfile::tempdir().unwrap();
    for i in 0..10 { std::fs::write(s.path().join(format!("f{}.txt", i)), "x").unwrap(); }
    std::fs::write(d.path().join("old.txt"), "x").unwrap();
    let changes = compare_trees(s.path(), d.path(), &[]);
    let exc = detect_exceptions(&changes, s.path(), d.path());
    assert!(!exc.iter().any(|e| matches!(e, SyncException::MassDeletion { .. })));
}
