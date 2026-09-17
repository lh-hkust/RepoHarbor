use crate::models::SyncItem;
use chrono::{DateTime, Duration, Utc};

pub struct SchedulerState {
    pub enabled: bool,
}

pub fn parse_frequency(freq: &str) -> Option<Duration> {
    let trimmed = freq.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Handle named-schedule formats from the frontend UI:
    //   "hourly"           -> 1 hour interval
    //   "daily"            -> 1 day interval (24 hours)
    //   "daily:HH:MM"      -> 1 day interval (time-of-day approximated)
    //   "weekly"           -> 7 day interval (168 hours)
    //   "weekly:D:HH:MM"   -> 7 day interval (day-of-week + time approximated)
    if trimmed == "hourly" {
        return Some(Duration::hours(1));
    }
    if trimmed == "daily" || trimmed.starts_with("daily:") {
        return Some(Duration::days(1));
    }
    if trimmed == "weekly" || trimmed.starts_with("weekly:") {
        return Some(Duration::days(7));
    }

    // Duration-based formats: "1d", "12h", "30m", "1h30m"
    let mut total = Duration::zero();
    let mut remaining = trimmed;
    while !remaining.is_empty() {
        let digit_end = remaining
            .find(|c: char| !c.is_ascii_digit())
            .unwrap_or(remaining.len());
        if digit_end == 0 {
            return None;
        }
        let value: i64 = remaining[..digit_end].parse().ok()?;
        if value <= 0 {
            return None;
        }
        remaining = &remaining[digit_end..];
        let unit_end = remaining
            .find(|c: char| c.is_ascii_digit())
            .unwrap_or(remaining.len());
        if unit_end == 0 {
            return None;
        }
        let unit = &remaining[..unit_end];
        remaining = &remaining[unit_end..];
        match unit {
            "d" => total += Duration::days(value),
            "h" => total += Duration::hours(value),
            "m" => total += Duration::minutes(value),
            _ => return None,
        }
    }
    if total == Duration::zero() {
        return None;
    }
    if total < Duration::minutes(1) {
        return None;
    }
    Some(total)
}

pub fn should_sync_now(item: &SyncItem, now: DateTime<Utc>) -> bool {
    let freq = match item.sync_frequency.as_deref() {
        Some(f) if !f.is_empty() => f,
        _ => return false,
    };
    let duration = match parse_frequency(freq) {
        Some(d) => d,
        None => return false,
    };
    match item.last_synced_at {
        None => true,
        Some(last) => now - last >= duration,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_frequency_days() {
        let d = parse_frequency("1d").unwrap();
        assert_eq!(d, Duration::days(1));
    }

    #[test]
    fn test_parse_frequency_hours() {
        let d = parse_frequency("12h").unwrap();
        assert_eq!(d, Duration::hours(12));
    }

    #[test]
    fn test_parse_frequency_minutes() {
        let d = parse_frequency("30m").unwrap();
        assert_eq!(d, Duration::minutes(30));
    }

    #[test]
    fn test_parse_frequency_combined() {
        let d = parse_frequency("1h30m").unwrap();
        assert_eq!(d, Duration::hours(1) + Duration::minutes(30));
    }

    #[test]
    fn test_parse_frequency_invalid() {
        assert!(parse_frequency("").is_none());
        assert!(parse_frequency("abc").is_none());
        assert!(parse_frequency("0d").is_none());
        assert!(parse_frequency("5x").is_none());
    }

    #[test]
    fn test_parse_frequency_hourly() {
        let d = parse_frequency("hourly").unwrap();
        assert_eq!(d, Duration::hours(1));
    }

    #[test]
    fn test_parse_frequency_daily_bare() {
        let d = parse_frequency("daily").unwrap();
        assert_eq!(d, Duration::days(1));
    }

    #[test]
    fn test_parse_frequency_daily_with_time() {
        let d = parse_frequency("daily:14:00").unwrap();
        assert_eq!(d, Duration::days(1));
    }

    #[test]
    fn test_parse_frequency_daily_with_time_midnight() {
        let d = parse_frequency("daily:00:00").unwrap();
        assert_eq!(d, Duration::days(1));
    }

    #[test]
    fn test_parse_frequency_weekly_bare() {
        let d = parse_frequency("weekly").unwrap();
        assert_eq!(d, Duration::days(7));
    }

    #[test]
    fn test_parse_frequency_weekly_with_day_and_time() {
        let d = parse_frequency("weekly:1:14:00").unwrap();
        assert_eq!(d, Duration::days(7));
    }

    #[test]
    fn test_parse_frequency_weekly_with_day_and_time_sunday() {
        let d = parse_frequency("weekly:0:23:59").unwrap();
        assert_eq!(d, Duration::days(7));
    }

    #[test]
    fn test_parse_frequency_named_with_whitespace() {
        let d = parse_frequency("  hourly  ").unwrap();
        assert_eq!(d, Duration::hours(1));
    }
}
