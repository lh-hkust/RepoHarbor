use repoharbor_core::db::SqliteRepository;
use std::process::Command;
use tempfile::TempDir;

pub async fn setup_test_db() -> SqliteRepository {
    let tmp = tempfile::NamedTempFile::new().unwrap();
    let path = tmp.path().to_str().unwrap().to_string();
    std::mem::forget(tmp);
    SqliteRepository::new(&path).await.unwrap()
}

pub fn create_test_git_repo() -> TempDir {
    let dir = tempfile::tempdir().unwrap();
    Command::new("git")
        .arg("init")
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.email", "test@test.com"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    Command::new("git")
        .args(["config", "user.name", "Test"])
        .current_dir(dir.path())
        .output()
        .unwrap();
    dir
}

pub fn commit_file(dir: &std::path::Path, name: &str, content: &str) {
    std::fs::write(dir.join(name), content).unwrap();
    Command::new("git")
        .args(["add", "."])
        .current_dir(dir)
        .output()
        .unwrap();
    Command::new("git")
        .args(["commit", "-m", &format!("add {}", name)])
        .current_dir(dir)
        .output()
        .unwrap();
}
