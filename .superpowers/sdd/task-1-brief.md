### Task 1: 数据模型 — ChecksumMismatch、ChecksumAction 与 SyncResult 扩展

**Files:**
- Modify: `crates/core/src/models.rs:117-137` (ReleaseFilter default)
- Modify: `crates/core/src/models.rs:272-275` (SyncResult)
- Test: `crates/core/tests/release_checksum_test.rs`

**Interfaces:**
- Produces: `ChecksumMismatch { path: String, old_checksum: String, new_checksum: String }`
- Produces: `ChecksumAction` enum with variants `Overwrite`, `KeepExisting`, `SkipMismatched` (serde rename_all = "snake_case", Default = Overwrite)
- Produces: `SyncResult.checksum_mismatches: Vec<ChecksumMismatch>` field
- Produces: `ReleaseFilter::default().checksum_protection == true`

- [ ] **Step 1: Write the failing test**

Create `crates/core/tests/release_checksum_test.rs`:

```rust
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: FAIL — `ChecksumMismatch` and `ChecksumAction` not found

- [ ] **Step 3: Add ChecksumMismatch and ChecksumAction types to models.rs**

Add after the `ReleaseFilter` impl block (after line 137) in `crates/core/src/models.rs`:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ChecksumMismatch {
    pub path: String,
    pub old_checksum: String,
    pub new_checksum: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ChecksumAction {
    #[default]
    Overwrite,
    KeepExisting,
    SkipMismatched,
}
```

- [ ] **Step 4: Add checksum_mismatches field to SyncResult**

Change `SyncResult` in `crates/core/src/models.rs:272-275`:

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncResult {
    pub files_added: usize, pub files_modified: usize, pub files_deleted: usize,
    #[serde(default)]
    pub checksum_mismatches: Vec<ChecksumMismatch>,
}
```

- [ ] **Step 5: Update ReleaseFilter default to checksum_protection = true**

In `crates/core/src/models.rs:134`, change:

```rust
checksum_protection: false,
```

to:

```rust
checksum_protection: true,
```

- [ ] **Step 6: Fix all existing SyncResult constructors to include checksum_mismatches**

Search for all `SyncResult { files_added:` patterns and add `checksum_mismatches: Vec::new()` to each. Locations:
- `crates/core/src/releases.rs:241`
- `crates/core/src/sync.rs:119`

For `crates/core/src/releases.rs:241`:
```rust
let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0, checksum_mismatches: Vec::new() };
```

For `crates/core/src/sync.rs:119`:
```rust
let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0, checksum_mismatches: Vec::new() };
```

- [ ] **Step 7: Run test to verify it passes**

Run: `cargo test -p repoharbor-core --test release_checksum_test -- 2>&1 | Select-Object -Last 20`
Expected: All 5 tests PASS

- [ ] **Step 8: Run full core test suite**

Run: `cargo test -p repoharbor-core -- 2>&1 | Select-Object -Last 30`
Expected: All tests PASS

- [ ] **Step 9: Commit**

```bash
git add crates/core/src/models.rs crates/core/src/releases.rs crates/core/src/sync.rs crates/core/tests/release_checksum_test.rs
git commit -m "feat: add ChecksumMismatch, ChecksumAction types and extend SyncResult"
```
