use repoharbor_core::sync::{apply_multi_destination, ProgressCallback};
use std::fs;
use std::path::PathBuf;

fn create_source_tree(dir: &std::path::Path) {
    fs::write(dir.join("file1.txt"), "content1").unwrap();
    fs::write(dir.join("file2.txt"), "content2").unwrap();
    let sub = dir.join("subdir");
    fs::create_dir_all(&sub).unwrap();
    fs::write(sub.join("nested.txt"), "nested content").unwrap();
}

#[test]
fn test_copy_mode_creates_files_in_destination() {
    let primary = tempfile::tempdir().unwrap();
    let dest1 = tempfile::tempdir().unwrap();
    let dest2 = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    let secondary_dests: Vec<(PathBuf, String)> = vec![
        (dest1.path().to_path_buf(), "copy".to_string()),
        (dest2.path().to_path_buf(), "copy".to_string()),
    ];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 2);
    for (mode, result) in &results {
        assert_eq!(mode, "copy");
        assert!(result.is_ok());
    }

    assert!(dest1.path().join("file1.txt").exists());
    assert!(dest1.path().join("file2.txt").exists());
    assert!(dest1.path().join("subdir").join("nested.txt").exists());

    assert!(dest2.path().join("file1.txt").exists());
    assert!(dest2.path().join("file2.txt").exists());
    assert!(dest2.path().join("subdir").join("nested.txt").exists());
}

fn can_create_symlinks() -> bool {
    let tmp = tempfile::tempdir().unwrap();
    let link = tmp.path().join("test_link");
    #[cfg(windows)]
    {
        use std::os::windows::fs;
        fs::symlink_dir(tmp.path(), &link).is_ok()
    }
    #[cfg(not(windows))]
    {
        std::os::unix::fs::symlink(tmp.path(), &link).is_ok()
    }
}

#[test]
fn test_symlink_mode_creates_symlink_in_destination() {
    if !can_create_symlinks() {
        return;
    }

    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    let secondary_dests: Vec<(PathBuf, String)> =
        vec![(dest.path().join("link_to_primary"), "symlink".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 1);
    let (mode, result) = &results[0];
    assert_eq!(mode, "symlink");
    assert!(
        result.is_ok(),
        "symlink creation should succeed: {:?}",
        result
    );

    let link_path = dest.path().join("link_to_primary");
    assert!(link_path.exists());
    assert!(link_path.is_dir());
    assert!(link_path.join("file1.txt").exists());
    assert!(link_path.join("subdir").join("nested.txt").exists());
}

#[test]
fn test_copy_mode_overwrites_existing_destination() {
    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    fs::write(dest.path().join("old_file.txt"), "old content").unwrap();

    let secondary_dests: Vec<(PathBuf, String)> =
        vec![(dest.path().to_path_buf(), "copy".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 1);
    assert!(results[0].1.is_ok());

    assert!(dest.path().join("file1.txt").exists());
    assert!(dest.path().join("file2.txt").exists());
    assert!(!dest.path().join("old_file.txt").exists());
}

#[test]
fn test_empty_source_directory_copy_mode() {
    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let secondary_dests: Vec<(PathBuf, String)> =
        vec![(dest.path().join("empty_copy"), "copy".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 1);
    assert!(results[0].1.is_ok());
    assert!(dest.path().join("empty_copy").exists());
    assert!(dest.path().join("empty_copy").is_dir());
}

#[test]
fn test_unknown_mode_returns_ok_noop() {
    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    let secondary_dests: Vec<(PathBuf, String)> =
        vec![(dest.path().join("noop_dest"), "invalid_mode".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 1);
    let (mode, result) = &results[0];
    assert_eq!(mode, "copy");
    assert!(result.is_ok());

    assert!(!dest.path().join("noop_dest").join("file1.txt").exists());
}

#[test]
fn test_empty_secondary_dests() {
    let primary = tempfile::tempdir().unwrap();
    create_source_tree(primary.path());

    let secondary_dests: Vec<(PathBuf, String)> = vec![];
    let results = apply_multi_destination(primary.path(), &secondary_dests, None);
    assert!(results.is_empty());
}

#[test]
fn test_copy_preserves_file_contents() {
    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let content = "unique test content with special chars: \n\t\x00";
    fs::write(primary.path().join("data.bin"), content).unwrap();

    let secondary_dests: Vec<(PathBuf, String)> =
        vec![(dest.path().to_path_buf(), "copy".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);
    assert!(results[0].1.is_ok());

    let copied = fs::read_to_string(dest.path().join("data.bin")).unwrap();
    assert_eq!(copied, content);
}

#[test]
fn test_multiple_destinations_mixed_modes() {
    let primary = tempfile::tempdir().unwrap();
    let dest_copy = tempfile::tempdir().unwrap();
    let dest_link = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    let can_symlink = can_create_symlinks();
    let secondary_dests: Vec<(PathBuf, String)> = if can_symlink {
        vec![
            (dest_copy.path().to_path_buf(), "copy".to_string()),
            (dest_link.path().join("sym"), "symlink".to_string()),
        ]
    } else {
        vec![
            (dest_copy.path().to_path_buf(), "copy".to_string()),
            (dest_link.path().join("sym"), "copy".to_string()),
        ]
    };

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);

    assert_eq!(results.len(), 2);
    assert_eq!(results[0].0, "copy");
    assert!(results[0].1.is_ok());

    assert!(dest_copy.path().join("file1.txt").exists());
    assert!(dest_link.path().join("sym").join("file1.txt").exists());
}

#[test]
fn test_symlink_overwrites_existing_symlink() {
    if !can_create_symlinks() {
        return;
    }

    let primary = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    create_source_tree(primary.path());

    let link_path = dest.path().join("link");
    let secondary_dests: Vec<(PathBuf, String)> = vec![(link_path.clone(), "symlink".to_string())];

    let results = apply_multi_destination(primary.path(), &secondary_dests, None);
    assert!(results[0].1.is_ok());
    assert!(link_path.join("file1.txt").exists());

    let results2 = apply_multi_destination(primary.path(), &secondary_dests, None);
    assert!(results2[0].1.is_ok());
    assert!(link_path.join("file1.txt").exists());
}

#[test]
fn test_clean_empty_dirs_via_mirror_sync() {
    let source = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let dest_sub = dest.path().join("old_dir");
    fs::create_dir_all(&dest_sub).unwrap();
    fs::write(dest_sub.join("old_file.txt"), "old").unwrap();

    fs::write(source.path().join("new_file.txt"), "new").unwrap();

    let result =
        repoharbor_core::sync::apply_sync(source.path(), dest.path(), true, &[], None).unwrap();

    assert_eq!(result.files_deleted, 1);
    assert!(!dest.path().join("old_dir").join("old_file.txt").exists());
    assert!(
        !dest.path().join("old_dir").exists(),
        "empty directory should be cleaned up by mirror sync"
    );
    assert!(dest.path().join("new_file.txt").exists());
}

#[test]
fn test_clean_empty_dirs_preserves_dirs_with_files() {
    let source = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let source_sub = source.path().join("keep_dir");
    fs::create_dir_all(&source_sub).unwrap();
    fs::write(source_sub.join("keep_file.txt"), "keep").unwrap();

    let dest_sub = dest.path().join("keep_dir");
    fs::create_dir_all(&dest_sub).unwrap();
    fs::write(dest_sub.join("keep_file.txt"), "old content").unwrap();

    let result =
        repoharbor_core::sync::apply_sync(source.path(), dest.path(), true, &[], None).unwrap();

    assert_eq!(result.files_modified, 1);
    assert!(dest.path().join("keep_dir").exists());
    assert!(dest.path().join("keep_dir").join("keep_file.txt").exists());
}

#[test]
fn test_clean_empty_dirs_deeply_nested() {
    let source = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let deep_dir = dest.path().join("a").join("b").join("c");
    fs::create_dir_all(&deep_dir).unwrap();
    fs::write(deep_dir.join("old.txt"), "old").unwrap();

    fs::write(source.path().join("root.txt"), "root").unwrap();

    let result =
        repoharbor_core::sync::apply_sync(source.path(), dest.path(), true, &[], None).unwrap();

    assert_eq!(result.files_deleted, 1);
    assert!(
        !dest.path().join("a").exists(),
        "parent empty dirs should be cleaned"
    );
    assert!(dest.path().join("root.txt").exists());
}

#[test]
fn test_clean_empty_dirs_no_empty_dirs() {
    let source = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    fs::write(source.path().join("file1.txt"), "content1").unwrap();
    fs::write(source.path().join("file2.txt"), "content2").unwrap();

    let result =
        repoharbor_core::sync::apply_sync(source.path(), dest.path(), true, &[], None).unwrap();

    assert_eq!(result.files_added, 2);
    assert!(dest.path().join("file1.txt").exists());
    assert!(dest.path().join("file2.txt").exists());
}

#[test]
fn test_non_mirror_does_not_clean_empty_dirs() {
    let source = tempfile::tempdir().unwrap();
    let dest = tempfile::tempdir().unwrap();

    let dest_sub = dest.path().join("empty_dir");
    fs::create_dir_all(&dest_sub).unwrap();

    fs::write(source.path().join("file.txt"), "content").unwrap();

    let result =
        repoharbor_core::sync::apply_sync(source.path(), dest.path(), false, &[], None).unwrap();

    assert_eq!(result.files_added, 1);
    assert!(
        dest.path().join("empty_dir").exists(),
        "non-mirror sync should not clean empty dirs"
    );
}

#[test]
fn test_apply_multi_destination_with_progress_callback() {
    let temp = tempfile::tempdir().unwrap();
    let primary = temp.path().join("primary");
    let secondary = temp.path().join("secondary");

    std::fs::create_dir_all(&primary).unwrap();

    for i in 0..250 {
        std::fs::write(primary.join(format!("file_{:03}.txt", i)), b"content").unwrap();
    }

    let call_count = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
    let last_count = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));

    let cc = call_count.clone();
    let lc = last_count.clone();
    let callback: ProgressCallback = Box::new(move |current: u64, total: u64| {
        cc.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        lc.store(current, std::sync::atomic::Ordering::SeqCst);
        assert!(total >= 250, "total should be >= 250, got {}", total);
    });

    let results = apply_multi_destination(
        &primary,
        &[(secondary.clone(), "copy".to_string())],
        Some(&callback),
    );

    assert_eq!(results.len(), 1);
    assert!(results[0].1.is_ok());

    let calls = call_count.load(std::sync::atomic::Ordering::SeqCst);
    assert!(
        calls >= 2,
        "callback should be called at least 2 times (throttled), got {}",
        calls
    );
    assert!(
        calls < 250,
        "callback should be throttled (< 250 calls), got {}",
        calls
    );

    let last = last_count.load(std::sync::atomic::Ordering::SeqCst);
    assert!(
        last >= 200,
        "last count should be >= 200 (throttled), got {}",
        last
    );

    assert!(secondary.exists());
    assert_eq!(std::fs::read_dir(&secondary).unwrap().count(), 250);
}
