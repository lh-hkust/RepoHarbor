use chrono::{DateTime, Duration, Utc};
use repoharbor_core::models::SyncItem;
use repoharbor_core::scheduler::should_sync_now;

fn make_item(sync_frequency: Option<&str>, last_synced_at: Option<DateTime<Utc>>) -> SyncItem {
    let now = Utc::now();
    SyncItem {
        id: "test-item".to_string(),
        repo_id: "test-repo".to_string(),
        dock_id: "test-dock".to_string(),
        item_type: "git".to_string(),
        branch: String::new(),
        source_path: String::new(),
        mirror: false,
        proxy: None,
        exclude_patterns: vec![],
        release_filter: None,
        local_path_override: None,
        sync_frequency: sync_frequency.map(|s| s.to_string()),
        last_status: None,
        last_synced_at,
        last_commit: None,
        created_at: now,
        updated_at: now,
        current_state: "active".to_string(),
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
fn test_never_synced_before_should_sync() {
    let item = make_item(Some("1h"), None);
    let now = Utc::now();
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_last_sync_within_window_should_not_sync() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(30);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_last_sync_beyond_window_should_sync() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(2);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_no_sync_frequency_should_not_sync() {
    let now = Utc::now();
    let item = make_item(None, None);
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_empty_sync_frequency_should_not_sync() {
    let now = Utc::now();
    let item = make_item(Some(""), None);
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_invalid_frequency_should_not_sync() {
    let now = Utc::now();
    let item = make_item(Some("abc"), None);
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_invalid_unit_should_not_sync() {
    let now = Utc::now();
    let item = make_item(Some("5x"), None);
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_zero_value_frequency_should_not_sync() {
    let now = Utc::now();
    let item = make_item(Some("0h"), None);
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_frequency_below_minimum_should_not_sync() {
    let now = Utc::now();
    let last_synced = now - Duration::seconds(10);
    let item = make_item(Some("30s"), Some(last_synced));
    assert!(
        !should_sync_now(&item, now),
        "frequencies below 1 minute should be rejected by parse_frequency"
    );
}

#[test]
fn test_boundary_exactly_at_duration() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(1);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(
        should_sync_now(&item, now),
        "when elapsed time equals frequency, should sync (>= comparison)"
    );
}

#[test]
fn test_boundary_just_before_duration() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(59);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_boundary_just_after_duration() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(61);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_daily_frequency_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(12);
    let item = make_item(Some("1d"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_daily_frequency_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(25);
    let item = make_item(Some("1d"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_daily_frequency_exactly_at_boundary() {
    let now = Utc::now();
    let last_synced = now - Duration::days(1);
    let item = make_item(Some("1d"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_weekly_frequency_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(3);
    let item = make_item(Some("7d"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_weekly_frequency_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(8);
    let item = make_item(Some("7d"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_combined_frequency_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(1);
    let item = make_item(Some("1h30m"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_combined_frequency_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(2);
    let item = make_item(Some("1h30m"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_combined_frequency_exactly_at_boundary() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(1) - Duration::minutes(30);
    let item = make_item(Some("1h30m"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_minutes_frequency_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(10);
    let item = make_item(Some("30m"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_minutes_frequency_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(31);
    let item = make_item(Some("30m"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_minutes_frequency_exactly_at_boundary() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(30);
    let item = make_item(Some("30m"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_future_last_synced_does_not_sync() {
    let now = Utc::now();
    let last_synced = now + Duration::hours(1);
    let item = make_item(Some("1h"), Some(last_synced));
    assert!(
        !should_sync_now(&item, now),
        "last_synced in the future means now - last < duration, should not sync"
    );
}

// --- Named-schedule format tests ---

#[test]
fn test_hourly_never_synced() {
    let item = make_item(Some("hourly"), None);
    let now = Utc::now();
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_hourly_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::minutes(30);
    let item = make_item(Some("hourly"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_hourly_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(2);
    let item = make_item(Some("hourly"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_hourly_at_boundary() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(1);
    let item = make_item(Some("hourly"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_daily_with_time_never_synced() {
    let item = make_item(Some("daily:14:00"), None);
    let now = Utc::now();
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_daily_with_time_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(12);
    let item = make_item(Some("daily:14:00"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_daily_with_time_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(25);
    let item = make_item(Some("daily:14:00"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_daily_bare_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(12);
    let item = make_item(Some("daily"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_daily_bare_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::hours(25);
    let item = make_item(Some("daily"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_weekly_with_day_and_time_never_synced() {
    let item = make_item(Some("weekly:1:14:00"), None);
    let now = Utc::now();
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_weekly_with_day_and_time_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(3);
    let item = make_item(Some("weekly:1:14:00"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_weekly_with_day_and_time_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(8);
    let item = make_item(Some("weekly:1:14:00"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}

#[test]
fn test_weekly_bare_within_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(3);
    let item = make_item(Some("weekly"), Some(last_synced));
    assert!(!should_sync_now(&item, now));
}

#[test]
fn test_weekly_bare_beyond_window() {
    let now = Utc::now();
    let last_synced = now - Duration::days(8);
    let item = make_item(Some("weekly"), Some(last_synced));
    assert!(should_sync_now(&item, now));
}
