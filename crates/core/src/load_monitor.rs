use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const CPU_HIGH_THRESHOLD: f32 = 80.0;
pub const CPU_LOW_THRESHOLD: f32 = 60.0;
pub const MEM_HIGH_THRESHOLD: f32 = 85.0;
pub const MEM_LOW_THRESHOLD: f32 = 70.0;
pub const LOAD_SAMPLE_INTERVAL_SECS: u64 = 10;
pub const LOAD_REDUCTION_FACTOR: f32 = 0.5;
pub const LOAD_DATA_STALE_SECS: u64 = 60;
pub const FRONTEND_ACTIVITY_WINDOW_SECS: u64 = 30;
pub const FRONTEND_ACTIVITY_REDUCTION_FACTOR: f32 = 0.5;
pub const RESERVED_SLOTS_FOR_MANUAL: usize = 1;

pub trait LoadMonitor: Send + Sync {
    fn is_load_high(&self) -> bool;
}

pub struct NoopLoadMonitor;

impl LoadMonitor for NoopLoadMonitor {
    fn is_load_high(&self) -> bool {
        false
    }
}

pub struct SysinfoLoadMonitor {
    cpu_high: Arc<AtomicBool>,
    mem_high: Arc<AtomicBool>,
    last_sample_secs: Arc<AtomicU64>,
}

impl SysinfoLoadMonitor {
    pub fn new() -> Self {
        let cpu_high = Arc::new(AtomicBool::new(false));
        let mem_high = Arc::new(AtomicBool::new(false));
        let last_sample_secs = Arc::new(AtomicU64::new(0));

        let monitor = Self {
            cpu_high: cpu_high.clone(),
            mem_high: mem_high.clone(),
            last_sample_secs: last_sample_secs.clone(),
        };
        monitor.start_sampling_thread(cpu_high, mem_high, last_sample_secs);
        monitor
    }

    fn start_sampling_thread(
        &self,
        cpu_high: Arc<AtomicBool>,
        mem_high: Arc<AtomicBool>,
        last_sample_secs: Arc<AtomicU64>,
    ) {
        let spawn_result = std::thread::Builder::new()
            .name("load-monitor".to_string())
            .spawn(move || {
                let mut sys = sysinfo::System::new();
                sys.refresh_cpu_usage();
                sys.refresh_memory();

                let mut prev_cpu_high = false;
                let mut prev_mem_high = false;

                loop {
                    std::thread::sleep(Duration::from_secs(LOAD_SAMPLE_INTERVAL_SECS));

                    sys.refresh_cpu_usage();
                    sys.refresh_memory();

                    let cpu = sys.global_cpu_usage();
                    let total_mem = sys.total_memory();
                    let used_mem = sys.used_memory();
                    let mem_usage = if total_mem > 0 {
                        (used_mem as f32 / total_mem as f32) * 100.0
                    } else {
                        0.0
                    };

                    if cpu > CPU_HIGH_THRESHOLD {
                        if !prev_cpu_high {
                            tracing::info!(
                                target: "load_monitor",
                                cpu_usage = cpu,
                                "cpu usage exceeded high threshold"
                            );
                        }
                        prev_cpu_high = true;
                    } else if cpu < CPU_LOW_THRESHOLD {
                        if prev_cpu_high {
                            tracing::info!(
                                target: "load_monitor",
                                cpu_usage = cpu,
                                "cpu usage recovered below low threshold"
                            );
                        }
                        prev_cpu_high = false;
                    }

                    if mem_usage > MEM_HIGH_THRESHOLD {
                        if !prev_mem_high {
                            tracing::info!(
                                target: "load_monitor",
                                mem_usage = mem_usage,
                                "memory usage exceeded high threshold"
                            );
                        }
                        prev_mem_high = true;
                    } else if mem_usage < MEM_LOW_THRESHOLD {
                        if prev_mem_high {
                            tracing::info!(
                                target: "load_monitor",
                                mem_usage = mem_usage,
                                "memory usage recovered below low threshold"
                            );
                        }
                        prev_mem_high = false;
                    }

                    cpu_high.store(prev_cpu_high, Ordering::Relaxed);
                    mem_high.store(prev_mem_high, Ordering::Relaxed);

                    let now = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .unwrap_or_default()
                        .as_secs();
                    last_sample_secs.store(now, Ordering::Relaxed);
                }
            });
        if let Err(e) = spawn_result {
            tracing::error!(error = %e, "load_monitor: failed to spawn sampling thread");
        }
    }
}

impl LoadMonitor for SysinfoLoadMonitor {
    fn is_load_high(&self) -> bool {
        let last = self.last_sample_secs.load(Ordering::Relaxed);
        if last == 0 {
            return false;
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if now.saturating_sub(last) > LOAD_DATA_STALE_SECS {
            tracing::warn!(
                target: "load_monitor",
                "load_monitor: sample stale, conservatively assuming high load"
            );
            return true;
        }
        self.cpu_high.load(Ordering::Relaxed) || self.mem_high.load(Ordering::Relaxed)
    }
}

impl Default for SysinfoLoadMonitor {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_noop_load_monitor_always_false() {
        let monitor = NoopLoadMonitor;
        assert!(!monitor.is_load_high());
    }

    #[test]
    fn test_sysinfo_load_monitor_starts_without_high_load() {
        let monitor = SysinfoLoadMonitor::new();
        assert!(!monitor.is_load_high());
    }

    #[test]
    fn test_reserved_slots_constant() {
        assert_eq!(RESERVED_SLOTS_FOR_MANUAL, 1);
    }

    #[test]
    fn test_threshold_constants() {
        assert_eq!(CPU_HIGH_THRESHOLD, 80.0);
        assert_eq!(CPU_LOW_THRESHOLD, 60.0);
        assert_eq!(MEM_HIGH_THRESHOLD, 85.0);
        assert_eq!(MEM_LOW_THRESHOLD, 70.0);
        assert_eq!(LOAD_SAMPLE_INTERVAL_SECS, 10);
        assert_eq!(LOAD_REDUCTION_FACTOR, 0.5);
        assert_eq!(LOAD_DATA_STALE_SECS, 60);
        assert_eq!(FRONTEND_ACTIVITY_WINDOW_SECS, 30);
        assert_eq!(FRONTEND_ACTIVITY_REDUCTION_FACTOR, 0.5);
    }
}
