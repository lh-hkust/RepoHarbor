use crate::models::SyncItem;
use chrono::{DateTime, Duration, Utc};

pub struct SchedulerState {
    pub enabled: bool,
}

pub fn parse_frequency(freq: &str) -> Option<Duration> {
    let mut total = Duration::zero();
    let mut remaining = freq.trim();
    if remaining.is_empty() {
        return None;
    }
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
            "d" => total = total + Duration::days(value),
            "h" => total = total + Duration::hours(value),
            "m" => total = total + Duration::minutes(value),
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
}
