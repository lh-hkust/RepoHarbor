use std::path::PathBuf;
use crate::models::Settings;

pub fn default_data_dir() -> PathBuf {
    if cfg!(target_os = "windows") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repomirror")
    } else if cfg!(target_os = "macos") {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from(".")).join("repomirror")
    } else {
        dirs::data_dir().unwrap_or_else(|| PathBuf::from("~/.local/share")).join("repomirror")
    }
}

pub fn resolve_db_path(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("repomirror.db")
}

pub fn resolve_cache_dir(settings: &Settings) -> PathBuf {
    let data_dir = settings.db_path.as_ref().map(PathBuf::from).unwrap_or_else(default_data_dir);
    data_dir.join("cache")
}
