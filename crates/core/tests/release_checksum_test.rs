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
