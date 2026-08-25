use std::path::PathBuf;
use crate::models::{Dock, GitRepository, Settings, SyncItem};

pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repoharbor")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repoharbor")
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("~/.local/share")).join("repoharbor")
    }
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("repoharbor.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}

pub fn resolve_dest_path(dock: &Dock, repo: &GitRepository, item: &SyncItem) -> PathBuf {
    if let Some(ref override_path) = item.local_path_override {
        return PathBuf::from(override_path);
    }
    let type_name = match item.item_type.as_str() {
        "repo" => "source",
        "release" => "releases",
        other => other,
    };
    let host = repo.url.strip_prefix("https://")
        .or_else(|| repo.url.strip_prefix("http://"))
        .and_then(|u| u.split('/').next())
        .unwrap_or("github.com");
    let sub_path = dock.naming_strategy
        .replace("{owner}", &repo.owner)
        .replace("{repo}", &repo.repo)
        .replace("{branch}", &item.branch)
        .replace("{type}", type_name)
        .replace("{host}", host);
    let path = PathBuf::from(&dock.root_path).join(&sub_path);
    if !dock.naming_strategy.contains("{type}") && item.item_type == "release" {
        let last = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        if !last.is_empty() {
            let with_suffix = format!("{}-releases", last);
            path.with_file_name(with_suffix)
        } else {
            path
        }
    } else {
        path
    }
}
