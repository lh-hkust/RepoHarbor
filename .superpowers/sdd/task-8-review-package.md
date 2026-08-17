diff --git a/crates/core/src/sync.rs b/crates/core/src/sync.rs
index e69de29..3ecf1d8 100644
--- a/crates/core/src/sync.rs
+++ b/crates/core/src/sync.rs
@@ -0,0 +1,137 @@
+use std::path::{Path, PathBuf};
+use std::collections::HashSet;
+use walkdir::WalkDir;
+use crate::error::{SyncError, SyncException};
+use crate::git::GitCommand;
+use crate::license::detect_license_change;
+use crate::models::{ChangeKind, PreviewChange, SyncItem, SyncResult};
+
+const HARDCODED_EXCLUSIONS: &[&str] = &[".git", "node_modules", ".DS_Store"];
+
+pub fn prepare_source(item: &SyncItem, cache_dir: &Path, proxy: Option<&str>) -> Result<(PathBuf, String), SyncError> {
+    let item_cache_dir = cache_dir.join(&item.id);
+    if item_cache_dir.exists() {
+        std::fs::remove_dir_all(&item_cache_dir).map_err(|e| SyncError::Other(anyhow::anyhow!("cache dir cleanup: {}", e)))?;
+    }
+    std::fs::create_dir_all(&item_cache_dir).map_err(|e| SyncError::Other(anyhow::anyhow!("create cache dir: {}", e)))?;
+    let git = GitCommand::new(None);
+    let commit = git.clone_shallow(&item.repo_url, &item.branch, &item_cache_dir, proxy)?;
+    if !item.source_path.is_empty() {
+        git.sparse_checkout_set(&item_cache_dir, &item.source_path)?;
+    }
+    let source_dir = if item.source_path.is_empty() {
+        item_cache_dir
+    } else {
+        item_cache_dir.join(&item.source_path)
+    };
+    Ok((source_dir, commit))
+}
+
+pub fn collect_files(dir: &Path) -> Vec<PathBuf> {
+    let mut files = Vec::new();
+    let hardcoded: HashSet<&str> = HARDCODED_EXCLUSIONS.iter().cloned().collect();
+    for entry in WalkDir::new(dir).into_iter().filter_map(|e| e.ok()) {
+        if !entry.file_type().is_file() { continue; }
+        let rel = entry.path().strip_prefix(dir).unwrap_or(entry.path());
+        let top = rel.iter().next().and_then(|c| c.to_str()).unwrap_or("");
+        if hardcoded.contains(top) { continue; }
+        files.push(rel.to_path_buf());
+    }
+    files.sort();
+    files
+}
+
+fn is_excluded(path: &Path, excludes: &[String]) -> bool {
+    let path_str = path.to_string_lossy();
+    excludes.iter().any(|e| path_str.contains(e))
+}
+
+fn files_equal(a: &Path, b: &Path) -> bool {
+    match (std::fs::metadata(a), std::fs::metadata(b)) {
+        (Ok(ma), Ok(mb)) => {
+            if ma.len() != mb.len() { return false; }
+            std::fs::read(a).unwrap_or_default() == std::fs::read(b).unwrap_or_default()
+        }
+        _ => false,
+    }
+}
+
+pub fn compare_trees(source: &Path, dest: &Path, excludes: &[String]) -> Vec<PreviewChange> {
+    let source_files = collect_files(source);
+    let dest_files = if dest.exists() { collect_files(dest) } else { Vec::new() };
+    let source_set: HashSet<PathBuf> = source_files.iter().cloned().collect();
+    let dest_set: HashSet<PathBuf> = dest_files.iter().cloned().collect();
+    let mut changes = Vec::new();
+    for f in &source_files {
+        if is_excluded(f, excludes) { continue; }
+        if !dest_set.contains(f) {
+            changes.push(PreviewChange { path: f.clone(), kind: ChangeKind::Add });
+        } else if !files_equal(&source.join(f), &dest.join(f)) {
+            changes.push(PreviewChange { path: f.clone(), kind: ChangeKind::Modify });
+        }
+    }
+    for f in &dest_files {
+        if is_excluded(f, excludes) { continue; }
+        if !source_set.contains(f) {
+            changes.push(PreviewChange { path: f.clone(), kind: ChangeKind::Delete });
+        }
+    }
+    changes.sort_by(|a, b| a.path.cmp(&b.path));
+    changes
+}
+
+pub fn apply_sync(source: &Path, dest: &Path, mirror: bool, excludes: &[String]) -> Result<SyncResult, SyncError> {
+    let changes = compare_trees(source, dest, excludes);
+    let mut result = SyncResult { files_added: 0, files_modified: 0, files_deleted: 0 };
+    for change in &changes {
+        match change.kind {
+            ChangeKind::Add | ChangeKind::Modify => {
+                let src_file = source.join(&change.path);
+                let dest_file = dest.join(&change.path);
+                if let Some(parent) = dest_file.parent() {
+                    std::fs::create_dir_all(parent).map_err(|e| SyncError::Other(anyhow::anyhow!("mkdir: {}", e)))?;
+                }
+                std::fs::copy(&src_file, &dest_file).map_err(|e| SyncError::Other(anyhow::anyhow!("copy: {}", e)))?;
+                if matches!(change.kind, ChangeKind::Add) { result.files_added += 1; } else { result.files_modified += 1; }
+            }
+            ChangeKind::Delete => {
+                if mirror {
+                    std::fs::remove_file(dest.join(&change.path)).map_err(|e| SyncError::Other(anyhow::anyhow!("delete: {}", e)))?;
+                    result.files_deleted += 1;
+                }
+            }
+        }
+    }
+    if mirror { clean_empty_dirs(dest); }
+    Ok(result)
+}
+
+fn clean_empty_dirs(dir: &Path) {
+    let mut dirs: Vec<PathBuf> = WalkDir::new(dir).into_iter().filter_map(|e| e.ok())
+        .filter(|e| e.file_type().is_dir()).map(|e| e.path().to_path_buf()).collect();
+    dirs.sort_by(|a, b| b.cmp(a));
+    for d in dirs {
+        if d == dir { continue; }
+        let _ = std::fs::remove_dir(&d);
+    }
+}
+
+pub fn detect_exceptions(changes: &[PreviewChange], source: &Path, dest: &Path) -> Vec<SyncException> {
+    let mut exceptions = Vec::new();
+    let deleted_count = changes.iter().filter(|c| matches!(c.kind, ChangeKind::Delete)).count();
+    let total_count = changes.len();
+    if total_count > 0 {
+        let ratio = deleted_count as f64 / total_count as f64;
+        if ratio > 0.5 {
+            let deleted_files: Vec<String> = changes.iter().filter(|c| matches!(c.kind, ChangeKind::Delete))
+                .map(|c| c.path.to_string_lossy().to_string()).collect();
+            exceptions.push(SyncException::MassDeletion {
+                deleted_count, total_count, ratio, files: deleted_files,
+            });
+        }
+    }
+    if let Some(exc) = detect_license_change(changes, source, dest) {
+        exceptions.push(exc);
+    }
+    exceptions
+}
diff --git a/crates/core/tests/sync_test.rs b/crates/core/tests/sync_test.rs
new file mode 100644
index 0000000..d745d1e
--- /dev/null
+++ b/crates/core/tests/sync_test.rs
@@ -0,0 +1,93 @@
+mod common;
+use common::*;
+use repomirror_core::sync::*;
+use repomirror_core::models::*;
+use repomirror_core::error::SyncException;
+
+#[test]
+fn test_collect_files_excludes_git() {
+    let dir = create_test_git_repo();
+    commit_file(dir.path(), "file1.txt", "hello");
+    let files = collect_files(dir.path());
+    assert!(!files.iter().any(|f| f.to_string_lossy().contains(".git")));
+    assert!(files.iter().any(|f| f == std::path::Path::new("file1.txt")));
+}
+
+#[test]
+fn test_compare_detects_add() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(s.path().join("a.txt"), "x").unwrap();
+    let changes = compare_trees(s.path(), d.path(), &[]);
+    assert_eq!(changes.len(), 1);
+    assert!(matches!(changes[0].kind, ChangeKind::Add));
+}
+
+#[test]
+fn test_compare_detects_modify() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(s.path().join("a.txt"), "new").unwrap();
+    std::fs::write(d.path().join("a.txt"), "old").unwrap();
+    let changes = compare_trees(s.path(), d.path(), &[]);
+    assert!(matches!(changes[0].kind, ChangeKind::Modify));
+}
+
+#[test]
+fn test_compare_detects_delete() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(d.path().join("a.txt"), "x").unwrap();
+    let changes = compare_trees(s.path(), d.path(), &[]);
+    assert!(matches!(changes[0].kind, ChangeKind::Delete));
+}
+
+#[test]
+fn test_compare_same_no_change() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(s.path().join("a.txt"), "same").unwrap();
+    std::fs::write(d.path().join("a.txt"), "same").unwrap();
+    assert!(compare_trees(s.path(), d.path(), &[]).is_empty());
+}
+
+#[test]
+fn test_apply_adds_files() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(s.path().join("a.txt"), "x").unwrap();
+    let r = apply_sync(s.path(), d.path(), false, &[]).unwrap();
+    assert_eq!(r.files_added, 1);
+    assert!(d.path().join("a.txt").exists());
+}
+
+#[test]
+fn test_apply_mirror_deletes() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    std::fs::write(d.path().join("old.txt"), "x").unwrap();
+    let r = apply_sync(s.path(), d.path(), true, &[]).unwrap();
+    assert_eq!(r.files_deleted, 1);
+    assert!(!d.path().join("old.txt").exists());
+}
+
+#[test]
+fn test_detect_mass_deletion() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    for i in 0..10 { std::fs::write(d.path().join(format!("f{}.txt", i)), "x").unwrap(); }
+    let changes = compare_trees(s.path(), d.path(), &[]);
+    let exc = detect_exceptions(&changes, s.path(), d.path());
+    assert!(exc.iter().any(|e| matches!(e, SyncException::MassDeletion { .. })));
+}
+
+#[test]
+fn test_no_mass_deletion_under_threshold() {
+    let s = tempfile::tempdir().unwrap();
+    let d = tempfile::tempdir().unwrap();
+    for i in 0..10 { std::fs::write(s.path().join(format!("f{}.txt", i)), "x").unwrap(); }
+    std::fs::write(d.path().join("old.txt"), "x").unwrap();
+    let changes = compare_trees(s.path(), d.path(), &[]);
+    let exc = detect_exceptions(&changes, s.path(), d.path());
+    assert!(!exc.iter().any(|e| matches!(e, SyncException::MassDeletion { .. })));
+}
