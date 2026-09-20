#[cfg(target_os = "linux")]
use tracing::info;

#[cfg(target_os = "linux")]
use std::os::unix::fs::OpenOptionsExt;

#[cfg(target_os = "linux")]
use std::io::Write;

const SERVICE_NAME: &str = "RepoHarbor";

pub fn store_credential(key: &str, value: &str) -> Result<(), String> {
    #[cfg(not(target_os = "linux"))]
    {
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Failed to create keyring entry: {}", e))?;
        entry
            .set_password(value)
            .map_err(|e| format!("Failed to store credential: {}", e))?;
        Ok(())
    }

    #[cfg(target_os = "linux")]
    {
        match keyring::Entry::new(SERVICE_NAME, key) {
            Ok(entry) => match entry.set_password(value) {
                Ok(()) => Ok(()),
                Err(_) => fallback_store(key, value),
            },
            Err(_) => fallback_store(key, value),
        }
    }
}

pub fn get_credential(key: &str) -> Result<Option<String>, String> {
    #[cfg(not(target_os = "linux"))]
    {
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Failed to create keyring entry: {}", e))?;
        match entry.get_password() {
            Ok(v) => Ok(Some(v)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(format!("Failed to get credential: {}", e)),
        }
    }

    #[cfg(target_os = "linux")]
    {
        match keyring::Entry::new(SERVICE_NAME, key) {
            Ok(entry) => match entry.get_password() {
                Ok(v) => Ok(Some(v)),
                Err(keyring::Error::NoEntry) => Ok(None),
                Err(_) => fallback_get(key),
            },
            Err(_) => fallback_get(key),
        }
    }
}

pub fn delete_credential(key: &str) -> Result<(), String> {
    #[cfg(not(target_os = "linux"))]
    {
        let entry = keyring::Entry::new(SERVICE_NAME, key)
            .map_err(|e| format!("Failed to create keyring entry: {}", e))?;
        match entry.delete_credential() {
            Ok(()) => Ok(()),
            Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(format!("Failed to delete credential: {}", e)),
        }
    }

    #[cfg(target_os = "linux")]
    {
        match keyring::Entry::new(SERVICE_NAME, key) {
            Ok(entry) => match entry.delete_credential() {
                Ok(()) => Ok(()),
                Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => fallback_delete(key),
            },
            Err(_) => fallback_delete(key),
        }
    }
}

#[cfg(target_os = "linux")]
fn fallback_store(key: &str, value: &str) -> Result<(), String> {
    info!("OS keyring unavailable, using file-based fallback for credential storage");
    let dir = std::env::var("REPOHARBOR_DATA_DIR").unwrap_or_else(|_| ".".to_string());
    let path = std::path::Path::new(&dir).join(".repoharbor_credentials");
    let mut content = std::fs::read_to_string(&path).unwrap_or_default();
    let line = format!("{}={}\n", key, value);
    if !content.contains(&format!("{}=", key)) {
        content.push_str(&line);
    } else {
        content = content
            .lines()
            .map(|l| {
                if l.starts_with(&format!("{}=", key)) {
                    format!("{}={}", key, value)
                } else {
                    l.to_string()
                }
            })
            .collect::<Vec<_>>()
            .join("\n");
        if !content.ends_with('\n') {
            content.push('\n');
        }
    }
    std::fs::OpenOptions::new()
        .write(true)
        .truncate(true)
        .create(true)
        .mode(0o600)
        .open(&path)
        .and_then(|mut f| f.write_all(content.as_bytes()))
        .map_err(|e| format!("Failed to write fallback credential file: {}", e))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn fallback_get(key: &str) -> Result<Option<String>, String> {
    let dir = std::env::var("REPOHARBOR_DATA_DIR").unwrap_or_else(|_| ".".to_string());
    let path = std::path::Path::new(&dir).join(".repoharbor_credentials");
    let content = match std::fs::read_to_string(&path) {
        Ok(c) => c,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("Failed to read fallback credential file: {}", e)),
    };
    for line in content.lines() {
        if let Some(value) = line.strip_prefix(&format!("{}=", key)) {
            return Ok(Some(value.to_string()));
        }
    }
    Ok(None)
}

#[cfg(target_os = "linux")]
fn fallback_delete(key: &str) -> Result<(), String> {
    let dir = std::env::var("REPOHARBOR_DATA_DIR").unwrap_or_else(|_| ".".to_string());
    let path = std::path::Path::new(&dir).join(".repoharbor_credentials");
    let content = std::fs::read_to_string(&path).unwrap_or_default();
    let new_content: String = content
        .lines()
        .filter(|l| !l.starts_with(&format!("{}=", key)))
        .collect::<Vec<_>>()
        .join("\n");
    std::fs::OpenOptions::new()
        .write(true)
        .truncate(true)
        .create(true)
        .mode(0o600)
        .open(&path)
        .and_then(|mut f| f.write_all(new_content.as_bytes()))
        .map_err(|e| format!("Failed to write fallback credential file: {}", e))?;
    Ok(())
}
