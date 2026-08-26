mod common;
use repoharbor_core::models::*;

#[test]
fn test_checksum_mismatch_serialize_deserialize() {
    let m = ChecksumMismatch {
        path: "v1.0/app.tar.gz".to_string(),
        old_checksum: "abc123".to_string(),
        new_checksum: "def456".to_string(),
    };
    let json = serde_json::to_string(&m).unwrap();
    let parsed: ChecksumMismatch = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.path, m.path);
    assert_eq!(parsed.old_checksum, m.old_checksum);
    assert_eq!(parsed.new_checksum, m.new_checksum);
}

#[test]
fn test_checksum_action_default_is_overwrite() {
    let action: ChecksumAction = ChecksumAction::default();
    assert!(matches!(action, ChecksumAction::Overwrite));
}

#[test]
fn test_checksum_action_serde_snake_case() {
    let action = ChecksumAction::SkipMismatched;
    let json = serde_json::to_string(&action).unwrap();
    assert!(json.contains("skip_mismatched"));
    let parsed: ChecksumAction = serde_json::from_str(&json).unwrap();
    assert!(matches!(parsed, ChecksumAction::SkipMismatched));
}

#[test]
fn test_sync_result_has_checksum_mismatches() {
    let result = SyncResult {
        files_added: 0,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: vec![ChecksumMismatch {
            path: "test".to_string(),
            old_checksum: "old".to_string(),
            new_checksum: "new".to_string(),
        }],
    };
    assert_eq!(result.checksum_mismatches.len(), 1);
}

#[test]
fn test_release_filter_default_checksum_protection_true() {
    let filter = ReleaseFilter::default();
    assert!(filter.checksum_protection);
}

fn setup_manifest_with_entry(dest_dir: &std::path::Path, rel_key: &str, sha256: &str) {
    let manifest = repoharbor_core::releases::ReleaseManifest {
        files: vec![repoharbor_core::releases::ManifestEntry {
            path: rel_key.to_string(),
            sha256: sha256.to_string(),
            size: 100,
        }],
    };
    let manifest_path = dest_dir.join(".repoharbor-manifest.json");
    let json = serde_json::to_string_pretty(&manifest).unwrap();
    std::fs::write(&manifest_path, json).unwrap();
}

#[tokio::test]
async fn test_detect_mismatches_finds_checksum_mismatch() {
    let dest_dir = tempfile::TempDir::new().unwrap();
    let old_hash = "0000000000000000000000000000000000000000000000000000000000000000";
    setup_manifest_with_entry(dest_dir.path(), "v1.0/test.txt", old_hash);
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("test.txt"), "hello world").unwrap();

    let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches(
        dest_dir.path(), &manifest,
    );
    assert!(!mismatches.is_empty());
    assert_eq!(mismatches[0].path, "v1.0/test.txt");
    assert_eq!(mismatches[0].old_checksum, old_hash);
    assert_ne!(mismatches[0].new_checksum, old_hash);
}

#[tokio::test]
async fn test_detect_mismatches_returns_empty_when_checksum_matches() {
    let dest_dir = tempfile::TempDir::new().unwrap();
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("test.txt"), "hello").unwrap();
    let file_path = release_dir.join("test.txt");
    let hash = repoharbor_core::releases::compute_sha256(&file_path).unwrap();
    setup_manifest_with_entry(dest_dir.path(), "v1.0/test.txt", &hash);

    let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches(
        dest_dir.path(), &manifest,
    );
    assert!(mismatches.is_empty());
}

#[test]
fn test_detect_mismatches_empty_when_no_manifest_entry() {
    let dest_dir = tempfile::TempDir::new().unwrap();
    let release_dir = dest_dir.path().join("v1.0");
    std::fs::create_dir_all(&release_dir).unwrap();
    std::fs::write(release_dir.join("app.tar.gz"), "content").unwrap();

    let manifest = repoharbor_core::releases::ReleaseManifest { files: vec![] };
    let manifest_path = dest_dir.path().join(".repoharbor-manifest.json");
    let json = serde_json::to_string_pretty(&manifest).unwrap();
    std::fs::write(&manifest_path, json).unwrap();

    let manifest = repoharbor_core::releases::load_manifest(dest_dir.path());
    let mismatches = repoharbor_core::releases::detect_mismatches(
        dest_dir.path(), &manifest,
    );
    assert!(mismatches.is_empty());
}

#[test]
fn test_checksum_action_keep_existing_serializes() {
    let action = ChecksumAction::KeepExisting;
    let json = serde_json::to_string(&action).unwrap();
    assert!(json.contains("keep_existing"));
    let parsed: ChecksumAction = serde_json::from_str(&json).unwrap();
    assert!(matches!(parsed, ChecksumAction::KeepExisting));
}

#[test]
fn test_sync_result_checksum_mismatches_serializes() {
    let result = SyncResult {
        files_added: 1,
        files_modified: 0,
        files_deleted: 0,
        checksum_mismatches: vec![ChecksumMismatch {
            path: "v1.0/app.tar.gz".to_string(),
            old_checksum: "aaa".to_string(),
            new_checksum: "bbb".to_string(),
        }],
    };
    let json = serde_json::to_string(&result).unwrap();
    assert!(json.contains("checksum_mismatches"));
    assert!(json.contains("v1.0/app.tar.gz"));
    let parsed: SyncResult = serde_json::from_str(&json).unwrap();
    assert_eq!(parsed.checksum_mismatches.len(), 1);
}
