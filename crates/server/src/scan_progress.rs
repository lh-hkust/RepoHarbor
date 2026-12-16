//! The disk scan behind the storage snapshot: what it is doing right now and
//! how its last run ended.
//!
//! The record lives in memory only, in [`AppState::scan_progress`]. The status
//! endpoint `GET /api/stats/storage-snapshot` reads it, so a page opened or
//! reconnected in the middle of a scan shows that scan without a replay of the
//! event stream. Every scan — the "scan disk" button, the collection after
//! startup and the one at UTC midnight — runs under a [`ScanOutcomeGuard`],
//! which keeps the record current, emits the scan's progress events and
//! records the outcome however the scan ends.

use crate::event_broadcaster::EventBroadcaster;
use crate::state::AppState;
use repoharbor_core::models::Dock;
use repoharbor_core::paths::{WalkProgress, WalkResult};
use serde::Serialize;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// Longest `current_path` and `last_error` that is reported, in characters.
pub const MAX_REPORTED_PATH_CHARS: usize = 120;

/// Shortest time between two progress events that are not boundary events, so
/// that a scan emits at most four of them per second.
pub const PROGRESS_INTERVAL: Duration = Duration::from_millis(250);

/// Why a disk scan failed; the values of [`ScanOutcome::error_code`].
pub mod error_code {
    /// The dock list could not be read.
    pub const LIST_DOCKS_FAILED: &str = "list_docks_failed";
    /// Measuring a dock folder failed, so nothing was written.
    pub const WALK_FAILED: &str = "walk_failed";
    /// The scan task panicked.
    pub const PANICKED: &str = "panicked";
    /// The service stopped before the scan finished.
    pub const ABORTED: &str = "aborted";
}

/// What a running disk scan is doing.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanPhase {
    /// Waiting for the running sync tasks to finish.
    Waiting,
    /// Measuring the dock folders.
    Scanning,
    /// Writing the snapshot rows and cleaning up.
    Finalizing,
}

impl ScanPhase {
    /// The `phase` of the scan's progress events.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Waiting => "waiting",
            Self::Scanning => "scanning",
            Self::Finalizing => "finalizing",
        }
    }
}

/// How a disk scan ended.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanOutcome {
    /// Whether every dock was measured and the snapshot was written.
    pub success: bool,
    pub docks_total: u64,
    /// Docks whose measurement completed.
    pub docks_done: u64,
    /// Docks whose measurement failed.
    pub docks_failed: Vec<String>,
    /// Files counted across the measured docks.
    pub files_count: u64,
    /// Bytes counted across the measured docks.
    pub total_size: u64,
    /// Entries that could not be read and are missing from the counts.
    pub errors: u64,
    /// The entry that failed last, as `<relative path>: <error>`.
    pub last_error: Option<String>,
    pub duration_secs: f64,
    /// One of [`error_code`]; `None` for a complete scan.
    pub error_code: Option<String>,
    /// Why the scan failed.
    pub error: Option<String>,
    /// Present when the scan completed but entries could not be read, which
    /// means the counts are smaller than the disk usage.
    pub warning: Option<String>,
}

/// The record of one disk scan: its progress while it runs and, once it ended,
/// its outcome. The status endpoint returns it as it is.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanProgress {
    pub task_id: String,
    pub phase: ScanPhase,
    /// When the scan started, RFC 3339.
    pub started_at: String,
    pub docks_total: u64,
    pub docks_done: u64,
    pub current_dock_id: Option<String>,
    pub current_dock_name: Option<String>,
    /// Files counted so far in this scan.
    pub files_scanned: u64,
    /// Bytes counted so far in this scan.
    pub bytes_scanned: u64,
    /// Sum of the previous snapshot sizes of the docks; only used for the
    /// percentage and the remaining time. `None` when a dock has no snapshot.
    pub total_bytes_expected: Option<u64>,
    /// Last entry the walk reached, relative to the dock folder.
    pub current_path: Option<String>,
    /// Entries that could not be read so far in this scan.
    pub errors: u64,
    /// The entry that failed last, as `<relative path>: <error>`.
    pub last_error: Option<String>,
    /// Time spent measuring and writing, without the waiting phase.
    pub elapsed_secs: f64,
    /// Set once the scan ended.
    pub outcome: Option<ScanOutcome>,
}

impl ScanProgress {
    /// The record of the scan `task_id` as it starts: waiting, with nothing measured.
    pub fn waiting(task_id: &str) -> Self {
        Self {
            task_id: task_id.to_string(),
            phase: ScanPhase::Waiting,
            started_at: chrono::Utc::now().to_rfc3339(),
            docks_total: 0,
            docks_done: 0,
            current_dock_id: None,
            current_dock_name: None,
            files_scanned: 0,
            bytes_scanned: 0,
            total_bytes_expected: None,
            current_path: None,
            errors: 0,
            last_error: None,
            elapsed_secs: 0.0,
            outcome: None,
        }
    }
}

/// The slot the record of the newest scan is kept in; the type of
/// [`AppState::scan_progress`].
pub type ScanProgressStore = Arc<Mutex<Option<ScanProgress>>>;

fn lock(store: &ScanProgressStore) -> std::sync::MutexGuard<'_, Option<ScanProgress>> {
    store.lock().unwrap_or_else(|e| e.into_inner())
}

/// Stores the record of the scan `task_id` that is about to start, replacing
/// the outcome of the previous scan. Callers store it as soon as they accept a
/// scan, so the status endpoint reports the scan before its task has started.
pub fn record_start(store: &ScanProgressStore, task_id: &str) -> ScanProgress {
    let record = ScanProgress::waiting(task_id);
    *lock(store) = Some(record.clone());
    record
}

/// Applies `change` to the record of the scan `task_id` and returns the result.
/// `None` when the slot holds no record of that scan, which only happens once
/// another scan has replaced it.
fn update_record(
    store: &ScanProgressStore,
    task_id: &str,
    change: impl FnOnce(&mut ScanProgress),
) -> Option<ScanProgress> {
    let mut slot = lock(store);
    let record = slot.as_mut().filter(|record| record.task_id == task_id)?;
    change(record);
    Some(record.clone())
}

/// The record of the newest scan, if there is one.
pub fn current(store: &ScanProgressStore) -> Option<ScanProgress> {
    lock(store).clone()
}

/// Whether a disk scan is running, as the status endpoint reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ScanState {
    /// No scan ran since the service started.
    Idle,
    Waiting,
    Scanning,
    Finalizing,
    Completed,
    Failed,
}

/// The response of `GET /api/stats/storage-snapshot`: the `state` and, unless
/// idle, the record of the scan it describes.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScanStatus {
    pub state: ScanState,
    #[serde(flatten)]
    pub record: Option<ScanProgress>,
}

/// The status endpoint's view of the disk scan: the scan that runs now, or how
/// the last one ended.
pub fn status(store: &ScanProgressStore) -> ScanStatus {
    let record = current(store);
    let state = match &record {
        None => ScanState::Idle,
        Some(record) => match &record.outcome {
            None => match record.phase {
                ScanPhase::Waiting => ScanState::Waiting,
                ScanPhase::Scanning => ScanState::Scanning,
                ScanPhase::Finalizing => ScanState::Finalizing,
            },
            Some(outcome) if outcome.success => ScanState::Completed,
            Some(_) => ScanState::Failed,
        },
    };
    ScanStatus { state, record }
}

/// Lets progress events through at most once per [`PROGRESS_INTERVAL`],
/// however often samples arrive behind it. The clock comes from the caller, so
/// the limit can be tested with an injected one.
#[derive(Debug, Default)]
pub struct ProgressGate {
    last_emit: Option<Instant>,
}

impl ProgressGate {
    /// A gate whose interval started at `now`, as if an event was emitted then.
    pub fn last_emitted_at(now: Instant) -> Self {
        Self {
            last_emit: Some(now),
        }
    }

    /// Whether the sample taken at `now` may be emitted. A forced sample — a
    /// phase or dock boundary — is always emitted; every emitted sample
    /// restarts the interval.
    pub fn should_emit(&mut self, now: Instant, force: bool) -> bool {
        let interval_overdue = self
            .last_emit
            .is_none_or(|last| now.saturating_duration_since(last) >= PROGRESS_INTERVAL);
        if !(force || interval_overdue) {
            return false;
        }
        self.last_emit = Some(now);
        true
    }
}

/// `text` with the separators of a reported path (`/`) and cut to
/// [`MAX_REPORTED_PATH_CHARS`] characters. A longer text keeps its end, behind
/// a leading ellipsis: the end of a path tells where the scan is.
pub fn reported_text(text: &str) -> String {
    let text = text.replace('\\', "/");
    if text.chars().count() <= MAX_REPORTED_PATH_CHARS {
        return text;
    }
    let tail: String = text
        .chars()
        .rev()
        .take(MAX_REPORTED_PATH_CHARS - 1)
        .collect();
    format!("…{}", tail.chars().rev().collect::<String>())
}

/// `path` as it is reported: see [`reported_text`]. The callers pass paths
/// relative to the dock folder, so the absolute folder is never reported.
pub fn reported_path(path: &Path) -> String {
    reported_text(&path.to_string_lossy())
}

/// Files, bytes and unreadable entries counted by the docks measured so far.
#[derive(Debug, Clone, Copy, Default)]
struct WalkTotals {
    files: u64,
    bytes: u64,
    errors: u64,
}

/// Reports the walk of one dock folder from the blocking thread that runs it.
/// The walk calls [`Self::on_progress`] with its samples; each sample that the
/// [`ProgressGate`] lets through updates the scan record and is emitted.
pub struct DockProgressReporter {
    store: ScanProgressStore,
    broadcaster: EventBroadcaster,
    task_id: String,
    /// Position of the dock in the scan, counted from one.
    dock_index: u64,
    /// Totals of the docks measured before this one.
    done: WalkTotals,
    /// When measuring began; elapsed times exclude the waiting phase.
    scan_started: Instant,
    gate: ProgressGate,
}

impl DockProgressReporter {
    /// Records a sample of the walk and emits it unless it comes too soon
    /// after the previous event.
    pub fn on_progress(&mut self, progress: WalkProgress<'_>) {
        let now = Instant::now();
        if !self.gate.should_emit(now, false) {
            return;
        }
        let current_path = Some(reported_path(progress.dir));
        let record = update_record(&self.store, &self.task_id, |record| {
            record.files_scanned = self.done.files + progress.files;
            record.bytes_scanned = self.done.bytes + progress.bytes;
            record.errors = self.done.errors + progress.errors;
            record.current_path.clone_from(&current_path);
            record.elapsed_secs = now
                .saturating_duration_since(self.scan_started)
                .as_secs_f64();
        });
        if let Some(record) = record {
            self.broadcaster
                .broadcast_scan_progress(&record, Some(self.dock_index));
        }
    }
}

/// Tracks one disk scan from its start to its end: it keeps the scan record
/// current and emits the scan's events. Dropping it ends the scan. A scan that
/// recorded no outcome — it returned early because the service is stopping —
/// is then recorded as [`error_code::ABORTED`] and gets its completion event;
/// during a panic only the record is updated, because
/// [`crate::event_broadcaster::spawn_with_panic_recovery`] emits that event.
pub struct ScanOutcomeGuard<'a> {
    store: ScanProgressStore,
    broadcaster: EventBroadcaster,
    task_id: &'a str,
    /// When the docks were listed and measuring began; `None` while the scan
    /// still waits for the running sync tasks.
    scan_started: Option<Instant>,
    docks_total: u64,
    docks_done: u64,
    /// Position of the current dock in the scan, counted from one.
    current_dock_index: Option<u64>,
    done: WalkTotals,
    last_error: Option<String>,
    outcome_recorded: bool,
}

impl<'a> ScanOutcomeGuard<'a> {
    /// Starts tracking the scan `task_id` of `state` and announces its waiting phase.
    pub fn begin(state: &'a AppState, task_id: &'a str) -> Self {
        Self::start(
            state.scan_progress.clone(),
            state.event_broadcaster.clone(),
            task_id,
        )
    }

    /// Starts tracking the scan `task_id`, whose record goes to `store` and
    /// whose events go to `broadcaster`.
    fn start(store: ScanProgressStore, broadcaster: EventBroadcaster, task_id: &'a str) -> Self {
        let record = record_start(&store, task_id);
        let guard = Self {
            store,
            broadcaster,
            task_id,
            scan_started: None,
            docks_total: 0,
            docks_done: 0,
            current_dock_index: None,
            done: WalkTotals::default(),
            last_error: None,
            outcome_recorded: false,
        };
        // Entering the waiting phase is the first boundary event of a scan.
        guard.broadcaster.broadcast_scan_progress(&record, None);
        guard
    }

    /// The time spent since measuring began, without the waiting phase.
    fn elapsed(&self) -> f64 {
        self.scan_started
            .map_or(0.0, |start| start.elapsed().as_secs_f64())
    }

    /// Applies `change` to the scan record, refreshing its elapsed time, and
    /// emits it when `emit` is set.
    fn update(&self, emit: bool, change: impl FnOnce(&mut ScanProgress)) {
        let elapsed_secs = self.elapsed();
        let record = update_record(&self.store, self.task_id, |record| {
            change(record);
            record.elapsed_secs = elapsed_secs;
        });
        if emit {
            if let Some(record) = record {
                self.broadcaster
                    .broadcast_scan_progress(&record, self.current_dock_index);
            }
        }
    }

    /// The docks are known: `docks_total` docks are about to be measured, and
    /// their previous snapshots sum to `total_bytes_expected` where known.
    /// Measuring started at `started_at`.
    pub fn enter_scanning(
        &mut self,
        docks_total: u64,
        total_bytes_expected: Option<u64>,
        started_at: Instant,
    ) {
        self.scan_started = Some(started_at);
        self.docks_total = docks_total;
        // Not announced: the first dock announces itself right after.
        self.update(false, |record| {
            record.phase = ScanPhase::Scanning;
            record.docks_total = docks_total;
            record.total_bytes_expected = total_bytes_expected;
        });
    }

    /// Makes the dock at `index` (counted from zero) the current one, announces
    /// that its measurement starts and returns the reporter its walk reports to.
    pub fn enter_dock(&mut self, dock: &Dock, index: u64) -> DockProgressReporter {
        self.current_dock_index = Some(index + 1);
        self.update(true, |record| {
            record.phase = ScanPhase::Scanning;
            record.docks_done = index;
            record.current_dock_id = Some(dock.id.clone());
            record.current_dock_name = Some(dock.name.clone());
            record.current_path = None;
        });
        DockProgressReporter {
            store: self.store.clone(),
            broadcaster: self.broadcaster.clone(),
            task_id: self.task_id.to_string(),
            dock_index: index + 1,
            done: self.done,
            scan_started: self.scan_started.unwrap_or_else(Instant::now),
            gate: ProgressGate::last_emitted_at(Instant::now()),
        }
    }

    /// Records the final numbers of the dock that was measured and announces them.
    pub fn dock_measured(&mut self, measured: &WalkResult) {
        self.docks_done += 1;
        self.done.files += measured.files_count;
        self.done.bytes += measured.total_size;
        self.done.errors += measured.errors;
        if let Some(last_error) = &measured.last_error {
            self.last_error = Some(reported_text(last_error));
        }
        let done = self.done;
        let docks_done = self.docks_done;
        let last_error = self.last_error.clone();
        self.update(true, |record| {
            record.docks_done = docks_done;
            record.files_scanned = done.files;
            record.bytes_scanned = done.bytes;
            record.errors = done.errors;
            record.last_error = last_error;
            record.current_path = None;
        });
    }

    /// Every dock is measured: the snapshot rows are about to be written.
    pub fn enter_finalizing(&mut self) {
        self.update(true, |record| {
            record.phase = ScanPhase::Finalizing;
            record.current_path = None;
        });
    }

    /// The outcome of the scan as it stands: the counts and the elapsed time,
    /// without success or failure.
    fn outcome(&self, duration_secs: f64) -> ScanOutcome {
        ScanOutcome {
            success: false,
            docks_total: self.docks_total,
            docks_done: self.docks_done,
            docks_failed: Vec::new(),
            files_count: self.done.files,
            total_size: self.done.bytes,
            errors: self.done.errors,
            last_error: self.last_error.clone(),
            duration_secs,
            error_code: None,
            error: None,
            warning: None,
        }
    }

    /// Stores `outcome` as the record's outcome and, unless `announce` is
    /// clear, emits the scan's completion event.
    fn record_outcome(&mut self, outcome: ScanOutcome, announce: bool) {
        self.outcome_recorded = true;
        let summary = outcome.clone();
        let elapsed_secs = outcome.duration_secs;
        update_record(&self.store, self.task_id, |record| {
            record.outcome = Some(summary);
            record.docks_total = self.docks_total;
            record.docks_done = self.docks_done;
            record.files_scanned = self.done.files;
            record.bytes_scanned = self.done.bytes;
            record.errors = self.done.errors;
            record.last_error = self.last_error.clone();
            record.elapsed_secs = elapsed_secs;
        });
        if announce {
            let summary = serde_json::to_value(&outcome).ok();
            self.broadcaster.broadcast_operation_completed(
                self.task_id,
                "",
                outcome.success,
                summary,
            );
        }
    }

    /// Ends the scan with a complete result after `duration_secs` and announces
    /// it. Entries that could not be read are missing from the snapshot, so the
    /// announcement says that the result may be smaller than the disk usage.
    pub fn finish_success(&mut self, duration_secs: f64) {
        let errors = self.done.errors;
        let warning = (errors > 0).then(|| {
            let entries = if errors == 1 { "entry" } else { "entries" };
            format!(
                "{errors} {entries} could not be read, so the reported sizes may be understated"
            )
        });
        let outcome = ScanOutcome {
            success: true,
            warning,
            ..self.outcome(duration_secs)
        };
        self.record_outcome(outcome, true);
    }

    /// Ends the scan with the failure `code`, explained by `error`, and
    /// announces it. `failed_dock` names the dock whose measurement failed.
    pub fn finish_failed(
        &mut self,
        code: &str,
        error: &str,
        failed_dock: Option<&str>,
        duration_secs: f64,
    ) {
        let outcome = ScanOutcome {
            success: false,
            docks_failed: failed_dock.into_iter().map(str::to_string).collect(),
            error_code: Some(code.to_string()),
            error: Some(error.to_string()),
            ..self.outcome(duration_secs)
        };
        self.record_outcome(outcome, true);
    }
}

impl Drop for ScanOutcomeGuard<'_> {
    fn drop(&mut self) {
        if self.outcome_recorded {
            return;
        }
        let panicking = std::thread::panicking();
        let (code, error) = if panicking {
            (error_code::PANICKED, "internal task panic")
        } else {
            (
                error_code::ABORTED,
                "the scan was interrupted before it finished",
            )
        };
        let outcome = ScanOutcome {
            error_code: Some(code.to_string()),
            error: Some(error.to_string()),
            ..self.outcome(self.elapsed())
        };
        // The handler of the spawned task announces a panic with its own
        // completion event; a second one would end the scan twice.
        self.record_outcome(outcome, !panicking);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn store() -> ScanProgressStore {
        Arc::new(Mutex::new(None))
    }

    fn events_of(
        receiver: &mut tokio::sync::broadcast::Receiver<crate::event_broadcaster::SystemEvent>,
    ) -> Vec<crate::event_broadcaster::SystemEvent> {
        std::iter::from_fn(|| receiver.try_recv().ok()).collect()
    }

    fn outcome_of(store: &ScanProgressStore) -> ScanOutcome {
        status(store)
            .record
            .and_then(|record| record.outcome)
            .expect("the scan must have recorded an outcome")
    }

    // B-T4
    #[test]
    fn progress_gate_emits_again_only_after_the_interval() {
        let start = Instant::now();
        let mut gate = ProgressGate::default();
        assert!(
            gate.should_emit(start, false),
            "the first sample is emitted"
        );

        assert!(!gate.should_emit(start + Duration::from_millis(249), false));
        assert!(gate.should_emit(start + Duration::from_millis(250), false));
        assert!(!gate.should_emit(start + Duration::from_millis(499), false));
    }

    // B-T4
    #[test]
    fn progress_gate_always_emits_a_forced_sample() {
        let start = Instant::now();
        let mut gate = ProgressGate::last_emitted_at(start);
        for millis in [0, 1, 2, 3] {
            assert!(gate.should_emit(start + Duration::from_millis(millis), true));
        }
    }

    // B-T4
    #[test]
    fn progress_gate_passes_at_most_four_samples_a_second() {
        let start = Instant::now();
        let mut gate = ProgressGate::default();
        let passes: Vec<u64> = (0..2000u64)
            .filter(|millis| gate.should_emit(start + Duration::from_millis(*millis), false))
            .collect();

        assert_eq!(passes, [0, 250, 500, 750, 1000, 1250, 1500, 1750]);
        for window_start in 0..1000u64 {
            let window = window_start..window_start + 1000;
            let in_window = passes.iter().filter(|ms| window.contains(*ms)).count();
            assert!(
                in_window <= 4,
                "{in_window} events in the second starting at {window_start} ms"
            );
        }
    }

    #[test]
    fn reported_text_keeps_the_end_of_a_long_path() {
        assert_eq!(reported_text("owner/repo/src"), "owner/repo/src");
        assert_eq!(reported_text(r"owner\repo\src"), "owner/repo/src");
        assert_eq!(reported_text("a/b:c"), "a/b:c");

        let long = format!("owner/repo/{}", "x".repeat(200));
        let reported = reported_text(&long);
        assert_eq!(reported.chars().count(), MAX_REPORTED_PATH_CHARS);
        let tail: String = long
            .chars()
            .rev()
            .take(MAX_REPORTED_PATH_CHARS - 1)
            .collect();
        assert_eq!(
            reported,
            format!("…{}", tail.chars().rev().collect::<String>())
        );
    }

    #[test]
    fn reported_path_is_cut_to_the_limit() {
        let deep = Path::new("a").join("b".repeat(300)).join("c");
        let reported = reported_path(&deep);
        assert_eq!(reported.chars().count(), MAX_REPORTED_PATH_CHARS);
        assert!(reported.ends_with("c"));
    }

    // B-T7 (unit level): the three shapes of the status endpoint.
    #[test]
    fn status_is_idle_without_a_record() {
        let value = serde_json::to_value(status(&store())).unwrap();
        assert_eq!(value, json!({"state": "idle"}));
    }

    #[test]
    fn status_follows_the_phase_of_a_running_scan() {
        let store = store();
        let broadcaster = EventBroadcaster::new(16);
        let mut scan = ScanOutcomeGuard::start(store.clone(), broadcaster, "task-1");
        assert_eq!(status(&store).state, ScanState::Waiting);

        scan.enter_scanning(1, Some(4096), Instant::now());
        assert_eq!(status(&store).state, ScanState::Scanning);
        assert_eq!(
            status(&store).record.unwrap().total_bytes_expected,
            Some(4096)
        );

        scan.enter_finalizing();
        assert_eq!(status(&store).state, ScanState::Finalizing);
    }

    #[test]
    fn finished_scan_records_its_counts_and_warning() {
        let store = store();
        let broadcaster = EventBroadcaster::new(16);
        let mut events = broadcaster.subscribe();
        let mut scan = ScanOutcomeGuard::start(store.clone(), broadcaster.clone(), "task-3");
        scan.enter_scanning(1, Some(4096), Instant::now());
        let dock = Dock {
            id: "dock-1".to_string(),
            name: "Dock One".to_string(),
            root_path: "/docks/one".to_string(),
            naming_strategy: "{owner}/{repo}".to_string(),
            default_proxy: None,
            default_sync_frequency: None,
            scheduler_enabled: true,
            path_size: None,
            path_files_count: None,
            group_name: None,
            created_at: chrono::Utc::now(),
            migration_state: None,
            sort_order: None,
        };
        let mut reporter = scan.enter_dock(&dock, 0);
        reporter.on_progress(WalkProgress {
            files: 10,
            bytes: 100,
            dir: Path::new("owner/repo"),
            errors: 0,
        });
        scan.dock_measured(&WalkResult {
            files_count: 300,
            total_size: 4096,
            errors: 2,
            root_unreadable: false,
            last_error: Some("owner/repo/secret: permission denied".to_string()),
        });
        scan.finish_success(1.5);

        let status = status(&store);
        assert_eq!(status.state, ScanState::Completed);
        let record = status.record.unwrap();
        assert_eq!(
            record.outcome.as_ref().unwrap().warning.as_deref(),
            Some("2 entries could not be read, so the reported sizes may be understated")
        );
        assert_eq!(record.files_scanned, 300);
        assert_eq!(record.bytes_scanned, 4096);

        let events = events_of(&mut events);
        let completed = events
            .iter()
            .find(|e| e.event_type == "operation_completed")
            .expect("the scan must be announced");
        assert_eq!(completed.data["summary"]["success"], true);
        assert_eq!(completed.data["summary"]["errors"], 2);
        assert_eq!(
            completed.data["summary"]["warning"],
            "2 entries could not be read, so the reported sizes may be understated"
        );
        assert_eq!(
            completed.data["summary"]["last_error"],
            "owner/repo/secret: permission denied"
        );
    }

    // B-T9 (a)
    #[test]
    fn outcome_guard_records_an_aborted_scan_when_dropped_without_a_result() {
        let store = store();
        let broadcaster = EventBroadcaster::new(16);
        let mut events = broadcaster.subscribe();
        {
            let mut scan = ScanOutcomeGuard::start(store.clone(), broadcaster.clone(), "task-4");
            scan.enter_scanning(2, None, Instant::now());
        }

        assert_eq!(status(&store).state, ScanState::Failed);
        let outcome = outcome_of(&store);
        assert!(!outcome.success);
        assert_eq!(outcome.error_code.as_deref(), Some(error_code::ABORTED));

        let events = events_of(&mut events);
        let completed: Vec<_> = events
            .iter()
            .filter(|e| e.event_type == "operation_completed")
            .collect();
        assert_eq!(
            completed.len(),
            1,
            "exactly one completion event, got {completed:?}"
        );
        assert_eq!(completed[0].data["task_id"], "task-4");
        assert_eq!(completed[0].data["success"], false);
        assert_eq!(completed[0].data["summary"]["error_code"], "aborted");
    }

    #[test]
    fn outcome_guard_records_a_panicking_scan_in_memory_only() {
        let store = store();
        let broadcaster = EventBroadcaster::new(32);
        let mut events = broadcaster.subscribe();
        let prev_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| {}));
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let _scan = ScanOutcomeGuard::start(store.clone(), broadcaster.clone(), "task-5");
            panic!("injected scan panic");
        }));
        std::panic::set_hook(prev_hook);
        assert!(result.is_err(), "the injected panic must be caught");

        assert_eq!(
            outcome_of(&store).error_code.as_deref(),
            Some(error_code::PANICKED)
        );
        assert_eq!(status(&store).state, ScanState::Failed);
        assert!(
            !events_of(&mut events)
                .iter()
                .any(|e| e.event_type == "operation_completed"),
            "the panic handler of the spawned task announces the failure"
        );
    }
}
