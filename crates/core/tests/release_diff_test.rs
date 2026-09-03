use repoharbor_core::releases::compute_release_diff;
use std::collections::HashMap;
use std::fs;
use std::io::Write;

fn create_file(dir: &std::path::Path, rel_path: &str, content: &[u8]) {
    let path = dir.join(rel_path);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    let mut file = fs::File::create(&path).unwrap();
    file.write_all(content).unwrap();
}

fn make_expected(entries: &[(&str, u64)]) -> HashMap<String, u64> {
    entries.iter().map(|(k, v)| (k.to_string(), *v)).collect()
}

#[test]
fn test_first_sync_dest_dir_not_exists() {
    let dest_dir = std::path::PathBuf::from("/tmp/repoharbor_test_nonexistent_dir_12345");
    let expected = make_expected(&[("v1.0.0/app.exe", 1000), ("v1.0.0/data.zip", 500)]);
    let preview = compute_release_diff(&expected, &dest_dir, false);

    assert_eq!(preview.total_download_count, 2);
    assert_eq!(preview.total_delete_count, 0);
    assert_eq!(preview.total_unchanged_count, 0);
    assert!(!preview.requires_secondary_confirmation);
    assert!(!preview.checksum_protection_enabled);
}

#[test]
fn test_unchanged_files() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/app.exe", &vec![0u8; 1000]);
    create_file(tmp.path(), "v1.0.0/data.zip", &vec![0u8; 500]);

    let expected = make_expected(&[("v1.0.0/app.exe", 1000), ("v1.0.0/data.zip", 500)]);
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_download_count, 0);
    assert_eq!(preview.total_delete_count, 0);
    assert_eq!(preview.total_unchanged_count, 2);
}

#[test]
fn test_size_mismatch_to_download() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/app.exe", &vec![0u8; 500]);

    let expected = make_expected(&[("v1.0.0/app.exe", 1000)]);
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_download_count, 1);
    assert_eq!(preview.total_delete_count, 0);
    assert_eq!(preview.total_unchanged_count, 0);
    assert_eq!(preview.to_download[0].path, "v1.0.0/app.exe");
    assert_eq!(preview.to_download[0].size, 1000);
}

#[test]
fn test_local_only_files_to_delete() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/app.exe", &vec![0u8; 1000]);
    create_file(tmp.path(), "v0.9.0/old_app.exe", &vec![0u8; 800]);
    create_file(tmp.path(), "v0.9.0/old_data.zip", &vec![0u8; 300]);

    let expected = make_expected(&[("v1.0.0/app.exe", 1000)]);
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_download_count, 0);
    assert_eq!(preview.total_delete_count, 2);
    assert_eq!(preview.total_unchanged_count, 1);
    let delete_paths: Vec<&str> = preview.to_delete.iter().map(|e| e.path.as_str()).collect();
    assert!(delete_paths.contains(&"v0.9.0/old_app.exe"));
    assert!(delete_paths.contains(&"v0.9.0/old_data.zip"));
}

#[test]
fn test_manifest_exclusion() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/app.exe", &vec![0u8; 1000]);
    create_file(tmp.path(), ".repoharbor-manifest.json", b"{}");

    let expected = make_expected(&[("v1.0.0/app.exe", 1000)]);
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_delete_count, 0);
    assert_eq!(preview.total_unchanged_count, 1);
    let unchanged_paths: Vec<&str> = preview.unchanged.iter().map(|e| e.path.as_str()).collect();
    assert!(!unchanged_paths.contains(&".repoharbor-manifest.json"));
}

#[test]
fn test_mixed_scenario() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/keep.exe", &vec![0u8; 1000]);
    create_file(tmp.path(), "v1.0.0/update.zip", &vec![0u8; 500]);
    create_file(tmp.path(), "v0.8.0/delete.exe", &vec![0u8; 200]);

    let expected = make_expected(&[
        ("v1.0.0/keep.exe", 1000),
        ("v1.0.0/update.zip", 1000),
        ("v1.0.0/new_file.zip", 300),
    ]);
    let preview = compute_release_diff(&expected, tmp.path(), true);

    assert_eq!(preview.total_download_count, 2);
    assert_eq!(preview.total_delete_count, 1);
    assert_eq!(preview.total_unchanged_count, 1);
    assert!(preview.checksum_protection_enabled);

    let download_paths: Vec<&str> = preview
        .to_download
        .iter()
        .map(|e| e.path.as_str())
        .collect();
    assert!(download_paths.contains(&"v1.0.0/update.zip"));
    assert!(download_paths.contains(&"v1.0.0/new_file.zip"));
    assert_eq!(preview.to_delete[0].path, "v0.8.0/delete.exe");
    assert_eq!(preview.unchanged[0].path, "v1.0.0/keep.exe");
}

#[test]
fn test_secondary_confirmation_49_delete_files() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..49 {
        let path = format!("v0.0.0/old_file_{}.bin", i);
        create_file(tmp.path(), &path, &vec![0u8; 100]);
    }
    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(!preview.requires_secondary_confirmation);
    assert_eq!(preview.total_delete_count, 49);
}

#[test]
fn test_secondary_confirmation_50_delete_files() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..50 {
        let path = format!("v0.0.0/old_file_{}.bin", i);
        create_file(tmp.path(), &path, &vec![0u8; 100]);
    }
    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(!preview.requires_secondary_confirmation);
    assert_eq!(preview.total_delete_count, 50);
}

#[test]
fn test_secondary_confirmation_51_delete_files() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..51 {
        let path = format!("v0.0.0/old_file_{}.bin", i);
        create_file(tmp.path(), &path, &vec![0u8; 100]);
    }
    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(preview.requires_secondary_confirmation);
    assert_eq!(preview.total_delete_count, 51);
}

#[test]
fn test_secondary_confirmation_delete_size_threshold() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(
        tmp.path(),
        "v0.0.0/large_old.bin",
        &vec![0u8; 1_073_741_825],
    );

    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(preview.requires_secondary_confirmation);
    assert!(preview.total_delete_size > 1_073_741_824);
}

#[test]
fn test_secondary_confirmation_delete_size_exactly_1gb() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(
        tmp.path(),
        "v0.0.0/large_old.bin",
        &vec![0u8; 1_073_741_824],
    );

    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(!preview.requires_secondary_confirmation);
    assert_eq!(preview.total_delete_size, 1_073_741_824);
}

#[test]
fn test_secondary_confirmation_delete_size_just_under_1gb() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(
        tmp.path(),
        "v0.0.0/large_old.bin",
        &vec![0u8; 1_073_741_823],
    );

    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(!preview.requires_secondary_confirmation);
    assert!(preview.total_delete_size < 1_073_741_824);
}

#[test]
fn test_delete_files_count_towards_threshold() {
    let tmp = tempfile::tempdir().unwrap();
    for i in 0..51 {
        let path = format!("v0.0.0/old_file_{}.bin", i);
        create_file(tmp.path(), &path, &vec![0u8; 100]);
    }
    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);
    assert!(preview.requires_secondary_confirmation);
    assert_eq!(preview.total_delete_count, 51);
}

#[test]
fn test_checksum_protection_flag() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/app.exe", &vec![0u8; 1000]);

    let expected = make_expected(&[("v1.0.0/app.exe", 1000)]);
    let preview_off = compute_release_diff(&expected, tmp.path(), false);
    let preview_on = compute_release_diff(&expected, tmp.path(), true);

    assert!(!preview_off.checksum_protection_enabled);
    assert!(preview_on.checksum_protection_enabled);
}

#[test]
fn test_empty_expected_and_empty_dir() {
    let tmp = tempfile::tempdir().unwrap();
    let expected: HashMap<String, u64> = HashMap::new();
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_download_count, 0);
    assert_eq!(preview.total_delete_count, 0);
    assert_eq!(preview.total_unchanged_count, 0);
}

#[test]
fn test_nested_directories() {
    let tmp = tempfile::tempdir().unwrap();
    create_file(tmp.path(), "v1.0.0/nested/deep/app.exe", &vec![0u8; 1000]);
    create_file(tmp.path(), "v2.0.0/other.zip", &vec![0u8; 500]);

    let expected = make_expected(&[
        ("v1.0.0/nested/deep/app.exe", 1000),
        ("v2.0.0/other.zip", 500),
    ]);
    let preview = compute_release_diff(&expected, tmp.path(), false);

    assert_eq!(preview.total_unchanged_count, 2);
    assert_eq!(preview.total_download_count, 0);
    assert_eq!(preview.total_delete_count, 0);
}
