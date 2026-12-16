use crate::state::AppState;
use repoharbor_core::load_monitor::RESERVED_SLOTS_FOR_MANUAL;
use repoharbor_core::models::{ItemPatch, SyncItem};
use repoharbor_core::task_manager::TaskSource;

/// Check if a sync item's operation consumes platform API quota.
fn consumes_platform_api(item: &SyncItem, _platform: &str) -> bool {
    match item.item_type.as_str() {
        "release" => true,
        _ => item.last_synced_at.is_none(),
    }
}

/// Check if a paused item should be auto-resumed based on its age.
fn should_auto_resume(item: &SyncItem, cutoff: chrono::DateTime<chrono::Utc>) -> bool {
    item.paused && item.updated_at < cutoff
}

pub async fn cleanup_orphaned_tasks(state: &AppState) {
    let task_db = &*state.sync_task_repo;
    let orphaned = match task_db.find_orphaned().await {
        Ok(tasks) => tasks,
        Err(e) => {
            tracing::error!(error = %e, "orphan_cleanup: failed to scan");
            return;
        }
    };
    if orphaned.is_empty() {
        return;
    }
    let ids: Vec<String> = orphaned.iter().map(|t| t.id.clone()).collect();
    tracing::warn!(count = ids.len(), "orphan_cleanup: found interrupted tasks");
    for task in &orphaned {
        tracing::warn!(
            task_id = %task.id,
            item_id = %task.sync_item_id,
            "orphan_cleanup: marking as interrupted"
        );
    }
    if let Err(e) = task_db.mark_interrupted(&ids).await {
        tracing::error!(error = %e, "orphan_cleanup: failed to mark interrupted");
    }
    let item_db = &*state.sync_item_repo;
    for task in &orphaned {
        if let Err(e) = item_db
            .update_current_state(&task.sync_item_id, "idle")
            .await
        {
            tracing::error!(
                item_id = %task.sync_item_id,
                error = %e,
                "orphan_cleanup: failed to reset item"
            );
        }
    }
}

pub async fn scheduler_tick(state: &AppState) {
    if !*state
        .scheduler_enabled
        .read()
        .unwrap_or_else(|e| e.into_inner())
    {
        return;
    }
    if state
        .snapshot_in_progress
        .load(std::sync::atomic::Ordering::SeqCst)
    {
        return;
    }
    let db = &*state.sync_item_repo;
    let mut items = match db.list_with_frequency().await {
        Ok(items) => items,
        Err(e) => {
            tracing::error!(error = %e, "scheduler: failed to list items");
            return;
        }
    };
    // U4b: an item with an open mass-deletion decision point has its
    // scheduling paused until the user decides — the parked task row stays
    // the single decision point (a forced sync settles it as confirmed, a
    // cancel dismisses it, and scheduling then resumes on its own). Without
    // this gate every tick would re-detect the deletion, park a fresh row,
    // and send another failure notification; the `last_synced_at` bump the
    // park performs is only a secondary backstop. Checksum-mismatch parks
    // (T9) are deliberately absent from this set: they are settled by
    // release actions, not by re-syncing, and must not block scheduling.
    let mass_deletion_parked: std::collections::HashSet<String> = match state
        .sync_task_repo
        .find_mass_deletion_parked_item_ids()
        .await
    {
        Ok(ids) => ids.into_iter().collect(),
        Err(e) => {
            tracing::error!(error = %e, "scheduler: failed to list mass-deletion parked items");
            return;
        }
    };
    let now = chrono::Utc::now();
    let mut git_submitted = 0;
    let mut release_submitted = 0;
    let git_effective_max = state.task_manager.effective_max_concurrency();
    let git_reserved = if git_effective_max >= 2 {
        RESERVED_SLOTS_FOR_MANUAL.min(git_effective_max.saturating_sub(1))
    } else {
        1
    };
    let git_available = state
        .task_manager
        .available_permits()
        .saturating_sub(git_reserved);
    let release_max = state.task_manager.max_concurrent_release_syncs();
    let release_reserved = if release_max >= 2 {
        RESERVED_SLOTS_FOR_MANUAL.min(release_max.saturating_sub(1))
    } else {
        1
    };
    let release_available = state
        .task_manager
        .available_release_permits()
        .saturating_sub(release_reserved);

    let quota_threshold = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        settings.api_quota_threshold
    };

    let repos = match state.git_repo.list().await {
        Ok(r) => r,
        Err(e) => {
            tracing::error!(error = %e, "scheduler: failed to list repos");
            return;
        }
    };
    let repo_platforms: std::collections::HashMap<String, String> = repos
        .iter()
        .map(|r| (r.id.clone(), r.platform.clone()))
        .collect();

    items.sort_by_key(|item| std::cmp::Reverse(item.priority));
    for item in items {
        let is_release = item.item_type == "release";
        let (submitted, available) = if is_release {
            (&mut release_submitted, release_available)
        } else {
            (&mut git_submitted, git_available)
        };
        if *submitted >= available {
            continue;
        }
        if !repoharbor_core::scheduler::should_sync_now(&item, now) {
            continue;
        }
        if state.task_manager.is_item_running(&item.id).await {
            continue;
        }
        if mass_deletion_parked.contains(&item.id) {
            tracing::debug!(
                item_id = %item.id,
                "scheduler: skipping item with open mass-deletion decision"
            );
            continue;
        }
        let platform = repo_platforms
            .get(&item.repo_id)
            .cloned()
            .unwrap_or_else(|| "github".to_string());
        if state
            .platform_quota
            .is_quota_low(&platform, quota_threshold)
            && consumes_platform_api(&item, &platform)
        {
            let status = state.platform_quota.status(&platform);
            tracing::debug!(
                item_id = %item.id,
                platform = %platform,
                remaining = ?status.remaining,
                "scheduler: skipping api-consuming task due to low quota"
            );
            continue;
        }
        tracing::debug!(item_id = %item.id, "scheduler: submitting sync for item");
        let result = if is_release {
            state
                .task_manager
                .submit_release(item.id.clone(), TaskSource::Scheduler, None, None)
                .await
        } else {
            state
                .task_manager
                .submit(item.id.clone(), TaskSource::Scheduler)
                .await
        };
        match result {
            Ok(task_id) => {
                tracing::debug!(task_id = %task_id, item_id = %item.id, "scheduler: submitted task for item");
                *submitted += 1;
            }
            Err(e) => {
                tracing::error!(
                    item_id = %item.id,
                    error = %e,
                    "scheduler: failed to submit sync"
                );
            }
        }
    }

    let pause_hours = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        settings.pause_timeout_hours
    };
    if pause_hours > 0 {
        let now = chrono::Utc::now();
        let cutoff = now - chrono::Duration::hours(pause_hours as i64);
        match db.find_paused_before(pause_hours, now).await {
            Ok(paused_items) => {
                for item in &paused_items {
                    if should_auto_resume(item, cutoff) {
                        let patch = ItemPatch {
                            paused: Some(false),
                            ..Default::default()
                        };
                        if let Err(e) = db.update(&item.id, patch).await {
                            tracing::error!(
                                "scheduler: failed to auto-resume item {}: {}",
                                item.id,
                                e
                            );
                        } else {
                            tracing::info!(
                                "scheduler: auto-resumed paused item {} (paused since {})",
                                item.id,
                                item.updated_at.format("%Y-%m-%d %H:%M:%S")
                            );
                        }
                    }
                }
            }
            Err(e) => {
                tracing::error!(error = %e, "scheduler: failed to find paused items");
            }
        }
    }

    let interval = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        settings.log_auto_cleanup_interval
    };
    let should_cleanup = {
        let last = state
            .last_log_cleanup
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        match *last {
            None => true,
            Some(t) => t.elapsed().as_secs() >= interval as u64,
        }
    };
    if should_cleanup {
        let (rt_days, log_days, log_count) = {
            let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
            (
                settings.runtime_config_retention_days,
                settings.log_retention_days,
                settings.log_retention_count,
            )
        };
        let db = &*state.sync_task_repo;

        if rt_days < log_days {
            if let Err(e) = db.cleanup_runtime_config_snapshots(rt_days).await {
                tracing::error!(error = %e, "scheduler: runtime config cleanup failed");
            }
        }

        match db.cleanup_old_tasks(log_days, log_count).await {
            Ok(deleted) => {
                if deleted > 0 {
                    tracing::debug!(count = deleted, "scheduler: auto log cleanup deleted tasks");
                }
                *state
                    .last_log_cleanup
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = Some(std::time::Instant::now());
            }
            Err(e) => {
                tracing::error!(error = %e, "scheduler: auto log cleanup DB error, will retry");
            }
        }
    }

    let cache_interval = {
        let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
        settings.cache_cleanup_interval
    };
    if cache_interval > 0 {
        let last_cache_cleanup = {
            let settings = state.settings.read().unwrap_or_else(|e| e.into_inner());
            settings.last_cache_cleanup.clone()
        };
        let should_cleanup = match &last_cache_cleanup {
            None => true,
            Some(ts) => match chrono::DateTime::parse_from_rfc3339(ts) {
                Ok(parsed) => {
                    let now = chrono::Utc::now();
                    let elapsed = now.signed_duration_since(parsed);
                    let threshold = match cache_interval {
                        1 => chrono::Duration::hours(24),
                        2 => chrono::Duration::days(7),
                        3 => chrono::Duration::days(30),
                        _ => chrono::Duration::days(30),
                    };
                    elapsed >= threshold
                }
                Err(_) => true,
            },
        };
        if should_cleanup {
            match state.task_manager.clear_cache().await {
                Ok(freed_bytes) => {
                    let now = chrono::Utc::now().to_rfc3339();
                    if let Err(e) = state.settings_repo.set("last_cache_cleanup", &now).await {
                        tracing::warn!(error = %e, "scheduler: failed to update last_cache_cleanup timestamp");
                    }
                    tracing::info!(
                        freed_bytes = freed_bytes,
                        "scheduler: auto cache cleanup completed"
                    );
                }
                Err(e) => {
                    tracing::warn!(error = %e, "scheduler: auto cache cleanup failed, will retry");
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Utc;
    use repoharbor_core::models::SyncItem;

    fn make_item(item_type: &str, last_synced_at: Option<chrono::DateTime<Utc>>) -> SyncItem {
        SyncItem {
            id: "test-item".to_string(),
            repo_id: "repo-1".to_string(),
            dock_id: "dock-1".to_string(),
            item_type: item_type.to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: false,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            last_status: None,
            last_synced_at,
            last_commit: None,
            created_at: Utc::now(),
            updated_at: Utc::now(),
            current_state: "idle".to_string(),
            dirty: false,
            dirty_old_path: None,
            storage_size: 0,
            paused: false,
            priority: 0,
            last_commit_date: None,
            latest_release_date: None,
            sync_timeout_seconds: None,
        }
    }

    #[test]
    fn test_consumes_github_api_release_always_consumes() {
        let item = make_item("release", Some(Utc::now()));
        assert!(consumes_platform_api(&item, "github"));
    }

    #[test]
    fn test_consumes_github_api_non_release_no_sync_consumes() {
        let item = make_item("git", None);
        assert!(consumes_platform_api(&item, "github"));
    }

    #[test]
    fn test_consumes_github_api_non_release_with_sync_does_not_consume() {
        let item = make_item("git", Some(Utc::now()));
        assert!(!consumes_platform_api(&item, "github"));
    }

    #[test]
    fn test_consumes_github_api_release_no_sync_consumes() {
        let item = make_item("release", None);
        assert!(consumes_platform_api(&item, "github"));
    }

    #[test]
    fn test_quota_tracker_is_low_below_threshold() {
        let tracker = repoharbor_core::quota::QuotaTracker::new();
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-ratelimit-remaining", "3".parse().unwrap());
        tracker.update_from_headers(&headers);
        assert!(tracker.is_quota_low(5));
    }

    #[test]
    fn test_quota_tracker_not_low_at_or_above_threshold() {
        let tracker = repoharbor_core::quota::QuotaTracker::new();
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert("x-ratelimit-remaining", "5".parse().unwrap());
        tracker.update_from_headers(&headers);
        assert!(!tracker.is_quota_low(5));
    }

    #[test]
    fn test_quota_tracker_not_low_when_unknown() {
        let tracker = repoharbor_core::quota::QuotaTracker::new();
        assert!(!tracker.is_quota_low(5));
    }

    #[test]
    fn test_settings_api_quota_threshold_default() {
        let settings = repoharbor_core::models::Settings::default();
        assert_eq!(settings.api_quota_threshold, 5);
    }

    #[test]
    fn test_should_auto_resume_paused_old_item() {
        let mut item = make_item("git", None);
        item.paused = true;
        item.updated_at = Utc::now() - chrono::Duration::hours(25);
        let cutoff = Utc::now() - chrono::Duration::hours(24);
        assert!(should_auto_resume(&item, cutoff));
    }

    #[test]
    fn test_should_auto_resume_not_paused() {
        let mut item = make_item("git", None);
        item.paused = false;
        item.updated_at = Utc::now() - chrono::Duration::hours(25);
        let cutoff = Utc::now() - chrono::Duration::hours(24);
        assert!(!should_auto_resume(&item, cutoff));
    }

    #[test]
    fn test_should_auto_resume_paused_recent_item() {
        let mut item = make_item("git", None);
        item.paused = true;
        item.updated_at = Utc::now() - chrono::Duration::hours(1);
        let cutoff = Utc::now() - chrono::Duration::hours(24);
        assert!(!should_auto_resume(&item, cutoff));
    }

    #[test]
    fn test_should_auto_resume_paused_exactly_at_cutoff() {
        let now = Utc::now();
        let mut item = make_item("git", None);
        item.paused = true;
        item.updated_at = now - chrono::Duration::hours(24);
        let cutoff = now - chrono::Duration::hours(24);
        assert!(!should_auto_resume(&item, cutoff));
    }
}
