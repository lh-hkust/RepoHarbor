use crate::error::DbError;
use crate::git::GitBackend;
use crate::load_monitor::{
    LoadMonitor, FRONTEND_ACTIVITY_REDUCTION_FACTOR, FRONTEND_ACTIVITY_WINDOW_SECS,
    LOAD_REDUCTION_FACTOR, RESERVED_SLOTS_FOR_MANUAL,
};
use crate::models::*;
use crate::quota::QuotaTracker;
use crate::repository::{
    DockRepository, GitRepoRepository, SyncItemRepository, SyncTaskRepository,
};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::AtomicU64;
use std::sync::Arc;
use tokio::sync::broadcast;
use tokio::sync::{Mutex, Semaphore};
use tokio_util::sync::CancellationToken;

/// Resolve max retry attempts from settings, defaulting to 3.
pub fn resolve_max_retries(settings: &Settings) -> u32 {
    match settings.max_retry_attempts {
        Some(v) if v > 0 => v as u32,
        _ => 3,
    }
}

fn read_settings_poison_aware(
    settings: &Arc<std::sync::RwLock<Settings>>,
) -> std::sync::RwLockReadGuard<'_, Settings> {
    settings.read().unwrap_or_else(|e| {
        tracing::warn!("task_manager: settings RwLock was poisoned, recovering");
        e.into_inner()
    })
}

/// Task status: a release sync finished with checksum conflicts and no user
/// decision has been applied yet (ER-06 deep fix). The decision point is
/// persisted in task history instead of being recorded as `success`.
pub const TASK_STATUS_AWAITING_CONFIRMATION: &str = "awaiting_confirmation";

/// Task status: a checksum conflict was resolved by keeping the local version
/// of some files, so the item intentionally diverges from the remote.
pub const TASK_STATUS_PARTIAL: &str = "partial";

/// Error category recorded on conflict-state tasks (awaiting/partial) so the
/// conflict reason is visible and filterable in task history.
pub const ERROR_CATEGORY_CHECKSUM_MISMATCH: &str = "checksum_mismatch";

// U4b: the mass-deletion guard category lives next to `SyncError` (it is the
// variant's own `category()`), re-exported here so consumers import task
// categories from one place.
pub use crate::error::ERROR_CATEGORY_MASS_DELETION;

/// Error category recorded on a task whose worker panicked (ER-23).
pub const ERROR_CATEGORY_PANIC: &str = "panic";

/// Error message stored on a task whose worker panicked. Deliberately
/// generic: the real panic payload stays in the log.
pub const PANIC_ERROR_MESSAGE: &str = "An unexpected internal error occurred";

/// Task status of a sync the user asked to stop.
pub const TASK_STATUS_CANCELLED: &str = "cancelled";

/// Task status of a sync the service interrupted, for example by
/// restarting while it was running.
pub const TASK_STATUS_INTERRUPTED: &str = "interrupted";

/// Terminal outcome applied to an `awaiting_confirmation` task when the
/// conflict is resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConflictResolution {
    pub status: &'static str,
    pub error_message: Option<String>,
    pub error_category: Option<&'static str>,
}

/// Decide the terminal outcome for a resolved checksum conflict:
/// - keep-existing / skip-mismatched with files actually preserved ->
///   `partial` (the item intentionally diverges from the remote),
/// - anything else (overwrite, or nothing left to preserve) -> `success`.
pub fn conflict_resolution(
    action: Option<&ChecksumAction>,
    preserved_mismatch_count: usize,
) -> ConflictResolution {
    let preserved = preserved_mismatch_count > 0
        && matches!(
            action,
            Some(ChecksumAction::KeepExisting) | Some(ChecksumAction::SkipMismatched)
        );
    if preserved {
        ConflictResolution {
            status: TASK_STATUS_PARTIAL,
            error_message: Some(format!(
                "conflict resolved: kept local version for {} mismatched file(s)",
                preserved_mismatch_count
            )),
            error_category: Some(ERROR_CATEGORY_CHECKSUM_MISMATCH),
        }
    } else {
        ConflictResolution {
            status: "success",
            error_message: None,
            error_category: None,
        }
    }
}

/// A release sync that finished with checksum mismatches and no explicit user
/// action leaves the decision point pending: the task parks in
/// `awaiting_confirmation` instead of `success`. An explicit action (or a
/// scheduled-default policy applied by an action-bearing run) counts as a
/// decision only when the run itself carried `checksum_action`.
pub fn is_unresolved_checksum_conflict(
    mismatch_count: usize,
    checksum_action: Option<&ChecksumAction>,
) -> bool {
    mismatch_count > 0 && checksum_action.is_none()
}

/// Terminal status of a finished release sync's own task row: an unresolved
/// checksum conflict parks the task, anything else succeeds. Shared by the
/// persistence step and the terminal event so the two cannot disagree.
pub fn release_task_status(
    result: &SyncResult,
    checksum_action: Option<&ChecksumAction>,
) -> &'static str {
    if is_unresolved_checksum_conflict(result.checksum_mismatches.len(), checksum_action) {
        TASK_STATUS_AWAITING_CONFIRMATION
    } else {
        "success"
    }
}

/// Persist the terminal state of a finished release sync (T9, ER-06 deep
/// fix). An unresolved checksum conflict parks the task in
/// `awaiting_confirmation` — with the conflict reason recorded on the task —
/// instead of `success`. A run that applied an explicit action (or finished
/// clean) resolves every outstanding `awaiting_confirmation` task of the item
/// according to the real outcome. Returns the parked tasks that were
/// resolved, in the terminal state each was given, so the caller can announce
/// them (T19a); a run that parks its own conflict resolves none.
pub async fn record_release_outcome(
    task_repo: &dyn SyncTaskRepository,
    task_id: &str,
    item_id: &str,
    result: &SyncResult,
    checksum_action: Option<&ChecksumAction>,
    finished_at: DateTime<Utc>,
) -> Result<Vec<SyncTask>, DbError> {
    let mismatch_count = result.checksum_mismatches.len();
    let status = release_task_status(result, checksum_action);
    let unresolved = status == TASK_STATUS_AWAITING_CONFIRMATION;
    let (error_message, error_category) = if unresolved {
        (
            Some(format!(
                "checksum conflict: {} file(s) differ from the manifest; waiting for user decision",
                mismatch_count
            )),
            Some(ERROR_CATEGORY_CHECKSUM_MISMATCH),
        )
    } else {
        (None, None)
    };
    task_repo
        .update_task_status(
            task_id,
            status,
            Some(&finished_at.to_rfc3339()),
            Some(result.files_added as i64),
            Some(result.files_modified as i64),
            Some(result.files_deleted as i64),
            error_message.as_deref(),
            error_category,
            None,
        )
        .await?;
    if unresolved {
        // The decision point is parked on this task; conflicts parked on
        // other awaiting tasks of the item stay open.
        return Ok(Vec::new());
    }
    let resolution = conflict_resolution(checksum_action, mismatch_count);
    // T9 settle path: every awaiting row of the item belongs to this
    // conflict flow, so nothing is excluded (behavior unchanged).
    resolve_awaiting_tasks(task_repo, item_id, &resolution, &[]).await
}

/// Move every outstanding `awaiting_confirmation` task of the item to its
/// resolved terminal status, skipping rows whose `error_category` is listed
/// in `skip_categories` — those decision points belong to another flow and
/// must stay open for their own settle path (a checksum-mismatch park is
/// settled by its T9 three-way action or a cancel, never by a clean source
/// sync succeeding next to it). Per-task update failures are logged and
/// skipped so one bad row cannot block the others. Returns the tasks that
/// were resolved, each carrying the status and the conflict detail written
/// to it.
pub async fn resolve_awaiting_tasks(
    task_repo: &dyn SyncTaskRepository,
    item_id: &str,
    resolution: &ConflictResolution,
    skip_categories: &[&str],
) -> Result<Vec<SyncTask>, DbError> {
    let awaiting = task_repo.find_awaiting_by_item(item_id).await?;
    let mut resolved = Vec::with_capacity(awaiting.len());
    let mut skipped = 0usize;
    for mut task in awaiting {
        if task
            .error_category
            .as_deref()
            .is_some_and(|category| skip_categories.contains(&category))
        {
            skipped += 1;
            continue;
        }
        let finished_at = task.finished_at.map(|dt| dt.to_rfc3339());
        if let Err(e) = task_repo
            .update_task_status(
                &task.id,
                resolution.status,
                finished_at.as_deref(),
                None,
                None,
                None,
                resolution.error_message.as_deref(),
                resolution.error_category,
                None,
            )
            .await
        {
            tracing::warn!(
                error = %e,
                task_id = %task.id,
                item_id = %item_id,
                "task_manager: failed to resolve awaiting task"
            );
            continue;
        }
        tracing::info!(
            task_id = %task.id,
            item_id = %item_id,
            status = resolution.status,
            "task_manager: resolved checksum conflict task"
        );
        // Report the row as it is stored now, so an event built from it
        // cannot disagree with the task history.
        task.status = resolution.status.to_string();
        task.error_message = resolution.error_message.clone();
        task.error_category = resolution.error_category.map(str::to_string);
        resolved.push(task);
    }
    if skipped > 0 {
        tracing::info!(
            item_id = %item_id,
            count = skipped,
            "task_manager: left awaiting tasks of excluded categories open"
        );
    }
    Ok(resolved)
}

/// Record the mass-deletion detail the guard parks a sync with (U4b): the
/// counts and the ratio, plus the state the item is left in. Kept in one
/// place so the task row, the terminal event and the notification all tell
/// the same story.
fn mass_deletion_message(deleted_count: usize, total_count: usize, ratio: f64) -> String {
    format!(
        "mass deletion warning: {deleted_count} of {total_count} pending changes ({:.0}%) \
         are deletions, sync paused awaiting confirmation",
        ratio * 100.0
    )
}

/// One-line summary of a preview exception, used when a preview task is
/// parked on the exceptions it detected (U4b).
fn exception_summary(exception: &crate::error::SyncException) -> String {
    match exception {
        crate::error::SyncException::MassDeletion {
            deleted_count,
            total_count,
            ratio,
            ..
        } => mass_deletion_message(*deleted_count, *total_count, *ratio),
        crate::error::SyncException::LicenseTypeChange {
            old_type,
            new_type,
            file,
            ..
        } => {
            if new_type.as_str() == crate::license::LICENSE_TYPE_REMOVED_MARK {
                format!("license file removed (previously {old_type}) ({file})")
            } else {
                format!("license type changed from {old_type} to {new_type} ({file})")
            }
        }
        crate::error::SyncException::SourceUnavailable { category, message } => {
            format!("source unavailable ({category}): {message}")
        }
        crate::error::SyncException::SettingsParse { field, message } => {
            format!("settings parse error in {field}: {message}")
        }
    }
}

/// Summarize the exceptions a preview detected, for the `error_message`
/// recorded on the parked preview task (U4b).
fn preview_exceptions_message(exceptions: &[crate::error::SyncException]) -> String {
    let details: Vec<String> = exceptions.iter().map(exception_summary).collect();
    details.join("; ")
}

/// Stable `error_category` tag of a preview parked on exceptions (U4b): the
/// first exception decides, so a preview that also detected a mass deletion
/// is filterable under the guard's category. Only called for non-empty
/// exception lists.
fn preview_exception_category(exceptions: &[crate::error::SyncException]) -> &'static str {
    match exceptions.first() {
        Some(crate::error::SyncException::MassDeletion { .. }) => ERROR_CATEGORY_MASS_DELETION,
        Some(crate::error::SyncException::LicenseTypeChange { .. }) => "license_type_change",
        Some(crate::error::SyncException::SourceUnavailable { .. }) => "source_unavailable",
        Some(crate::error::SyncException::SettingsParse { .. }) => "settings_parse",
        None => "unknown",
    }
}

/// Walk a directory on the blocking thread pool and return the sum of its
/// logical file lengths (symbolic links skipped).
async fn measure_dir_size(dir: PathBuf) -> Result<u64, tokio::task::JoinError> {
    tokio::task::spawn_blocking(move || crate::paths::count_files_and_size_unbounded(&dir).1).await
}

/// Runtime of a persisted task row: from its start to its stored finish.
fn persisted_task_duration_secs(task: &SyncTask) -> u64 {
    task.finished_at
        .unwrap_or_else(chrono::Utc::now)
        .signed_duration_since(task.started_at)
        .num_seconds()
        .max(0) as u64
}

/// Terminal event for a task that is not running. It identifies the task the
/// way its row is stored (ids, dock, file counts, runtime). `error` and
/// `category` are passed in because they depend on how the task settled: a
/// kept-files outcome carries the persisted conflict detail, a cancellation
/// carries none — it is not a failure.
fn parked_task_event(
    task: &SyncTask,
    dock_id: &str,
    status: &str,
    error: Option<String>,
    category: Option<String>,
) -> TaskEvent {
    TaskEvent::TaskCompleted {
        task_id: task.id.clone(),
        dock_id: task.dock_id.clone().unwrap_or_else(|| dock_id.to_string()),
        item_id: task.sync_item_id.clone(),
        status: status.to_string(),
        duration_secs: persisted_task_duration_secs(task),
        files_added: Some(task.files_added.max(0) as u64),
        files_modified: Some(task.files_modified.max(0) as u64),
        files_deleted: Some(task.files_deleted.max(0) as u64),
        error,
        category,
        preview_id: None,
        preview: None,
        checksum_mismatches: None,
    }
}

/// Resolve disk space threshold in GB from settings, defaulting to 1.
pub fn resolve_disk_threshold_gb(settings: &Settings) -> u64 {
    let val = settings.disk_space_threshold_gb;
    if val == 0 {
        1
    } else {
        val
    }
}

/// Check if a cache entry has expired based on its creation time and TTL.
/// When `ttl_days` is 0, cache never expires.
pub fn is_cache_expired(paused_at: DateTime<Utc>, ttl_days: u64, now: DateTime<Utc>) -> bool {
    if ttl_days == 0 {
        return false;
    }
    let age_days = (now - paused_at).num_days().max(0) as u64;
    age_days >= ttl_days
}

/// Resolve sync timeout duration from settings, returning None when disabled.
pub fn resolve_sync_timeout(settings: &Settings) -> Option<std::time::Duration> {
    match settings.sync_timeout_minutes {
        Some(v) if v > 0 => Some(std::time::Duration::from_secs(v as u64 * 60)),
        _ => None,
    }
}

/// Resolve the mass-deletion guard threshold percent from settings, falling
/// back to 50 when the stored value is outside 1-100 (the default keeps the
/// pre-configuration behavior of parking deletions above half the tree).
pub fn resolve_mass_deletion_threshold_percent(settings: &Settings) -> u32 {
    match settings.mass_deletion_threshold_percent {
        v if (1..=100).contains(&v) => v,
        _ => 50,
    }
}

/// Check if a sync error is transient and should be retried.
pub fn is_retryable_error(e: &crate::error::SyncError) -> bool {
    matches!(
        e,
        crate::error::SyncError::Network(_)
            | crate::error::SyncError::ApiRateLimit { .. }
            | crate::error::SyncError::Timeout { .. }
    )
}

/// Calculate exponential backoff duration: 2^attempt seconds, saturating on overflow.
pub fn backoff_duration(attempt: u32) -> std::time::Duration {
    if attempt == 0 {
        return std::time::Duration::ZERO;
    }
    std::time::Duration::from_secs(2u64.saturating_pow(attempt))
}

/// Check if an error should be retried, given the current attempt and max retries.
pub fn should_retry(e: &crate::error::SyncError, attempt: u32, max_retries: u32) -> bool {
    is_retryable_error(e) && attempt < max_retries
}

#[derive(Debug, Clone, PartialEq)]
pub enum TaskPhase {
    Executing,
    Backoff,
}

#[derive(Debug, Clone, serde::Serialize)]
pub enum TaskSource {
    Manual,
    Scheduler,
}

impl std::fmt::Display for TaskSource {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            TaskSource::Manual => write!(f, "manual"),
            TaskSource::Scheduler => write!(f, "scheduler"),
        }
    }
}

impl std::str::FromStr for TaskSource {
    type Err = String;
    fn from_str(s: &str) -> Result<Self, Self::Err> {
        match s {
            "manual" => Ok(TaskSource::Manual),
            "scheduler" => Ok(TaskSource::Scheduler),
            _ => Err(format!("unknown task source: {}", s)),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SemaphoreKind {
    Git,
    Release,
}

#[derive(Debug, Clone)]
pub struct TaskManagerConfig {
    pub max_concurrent_syncs: usize,
    pub max_concurrent_release_syncs: usize,
    pub reserved_slots: usize,
}

impl Default for TaskManagerConfig {
    fn default() -> Self {
        Self {
            max_concurrent_syncs: 4,
            max_concurrent_release_syncs: 2,
            reserved_slots: RESERVED_SLOTS_FOR_MANUAL,
        }
    }
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum TaskEvent {
    PhaseChange {
        task_id: String,
        dock_id: String,
        item_id: String,
        phase: String,
        current: u64,
        total: u64,
    },
    CloneProgress {
        task_id: String,
        dock_id: String,
        item_id: String,
        percent: u8,
        current: u64,
        total: u64,
    },
    TaskCompleted {
        task_id: String,
        dock_id: String,
        item_id: String,
        status: String,
        duration_secs: u64,
        files_added: Option<u64>,
        files_modified: Option<u64>,
        files_deleted: Option<u64>,
        error: Option<String>,
        category: Option<String>,
        preview_id: Option<String>,
        preview: Option<serde_json::Value>,
        checksum_mismatches: Option<Vec<ChecksumMismatch>>,
    },
    TaskStarted {
        task_id: String,
        dock_id: String,
        item_id: String,
    },
}

impl TaskEvent {
    pub fn task_id(&self) -> &str {
        match self {
            TaskEvent::PhaseChange { task_id, .. } => task_id,
            TaskEvent::CloneProgress { task_id, .. } => task_id,
            TaskEvent::TaskCompleted { task_id, .. } => task_id,
            TaskEvent::TaskStarted { task_id, .. } => task_id,
        }
    }
}

#[derive(Debug, thiserror::Error)]
pub enum TaskError {
    #[error("item {0} is already running")]
    AlreadyRunning(String),
    #[error("task {0} not found")]
    NotFound(String),
    #[error("database error: {0}")]
    Db(#[from] DbError),
    #[error("internal error: {0}")]
    Internal(String),
    #[error("dock {0} migration in progress")]
    DockMigrationInProgress(String),
    #[error("conflict: {0}")]
    Conflict(String),
}

impl From<TaskError> for crate::error::DbError {
    fn from(e: TaskError) -> Self {
        match e {
            TaskError::Db(e) => e,
            TaskError::AlreadyRunning(msg) => DbError::Conflict(msg),
            TaskError::NotFound(msg) => DbError::NotFound(msg),
            TaskError::Internal(msg) => DbError::Sqlx(sqlx::Error::Protocol(msg)),
            TaskError::DockMigrationInProgress(msg) => DbError::Conflict(msg),
            TaskError::Conflict(msg) => DbError::Conflict(msg),
        }
    }
}

#[async_trait]
pub trait TaskManager: Send + Sync {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError>;
    /// Submit a full sync that is allowed to apply a detected mass deletion
    /// (U4b). `force = true` is the confirmation channel for a sync the guard
    /// parked as `awaiting_confirmation`: only such a run bypasses the
    /// mass-deletion check. The default implementation keeps the guard armed
    /// (force ignored), so existing implementations and test doubles inherit
    /// the safe behavior.
    async fn submit_with_force(
        &self,
        item_id: String,
        source: TaskSource,
        _force: bool,
    ) -> Result<String, TaskError> {
        self.submit(item_id, source).await
    }
    async fn submit_preview(
        &self,
        item_id: String,
        source: TaskSource,
    ) -> Result<String, TaskError>;
    async fn submit_release_preview(
        &self,
        item_id: String,
        source: TaskSource,
    ) -> Result<String, TaskError>;
    async fn submit_release(
        &self,
        item_id: String,
        source: TaskSource,
        checksum_action: Option<ChecksumAction>,
        preview_id: Option<String>,
    ) -> Result<String, TaskError>;
    async fn cancel(&self, task_id: &str) -> Result<(), TaskError>;
    async fn is_item_running(&self, item_id: &str) -> bool;
    async fn get_running_task_id_for_item(&self, item_id: &str) -> Option<String>;
    async fn running_count(&self) -> usize;
    fn subscribe(&self) -> broadcast::Receiver<TaskEvent>;
    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo>;
    fn available_permits(&self) -> usize;
    fn available_release_permits(&self) -> usize;
    fn effective_max_concurrency(&self) -> usize;
    fn max_concurrent_release_syncs(&self) -> usize;
    async fn update_cache_dir(&self, new_path: PathBuf) -> Result<(), TaskError>;
    async fn clear_cache(&self) -> Result<u64, TaskError>;
    async fn get_cache_size(&self) -> u64;
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct RunningTaskInfo {
    pub task_id: String,
    pub item_id: String,
    pub dock_id: String,
    pub source: String,
    pub phase: Option<String>,
    pub current: u64,
    pub total: u64,
    pub started_at: DateTime<Utc>,
}

#[derive(Clone)]
enum WorkerKind {
    /// Full sync. `force` carries the mass-deletion confirmation (U4b): a
    /// forced run applies a detected mass deletion, any other run is parked.
    Sync {
        force: bool,
    },
    Preview,
    ReleasePreview,
    Release {
        checksum_action: Option<ChecksumAction>,
        preview_id: Option<String>,
    },
}

impl WorkerKind {
    fn semaphore_kind(&self) -> SemaphoreKind {
        match self {
            WorkerKind::Sync { .. } | WorkerKind::Preview => SemaphoreKind::Git,
            WorkerKind::ReleasePreview | WorkerKind::Release { .. } => SemaphoreKind::Release,
        }
    }
}

pub struct InMemoryTaskManager {
    git_semaphore: Arc<Semaphore>,
    release_semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    item_repo: Arc<dyn SyncItemRepository>,
    task_repo: Arc<dyn SyncTaskRepository>,
    dock_repo: Arc<dyn DockRepository>,
    git_repo: Arc<dyn GitRepoRepository>,
    cache_dir: Arc<std::sync::RwLock<PathBuf>>,
    settings: Arc<std::sync::RwLock<Settings>>,
    preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
    dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
    quota_tracker: QuotaTracker,
    platform_token_repo: Arc<dyn crate::repository::PlatformTokenRepository>,
    config: TaskManagerConfig,
    load_monitor: Arc<dyn LoadMonitor>,
    last_activity_at: Arc<AtomicU64>,
    git_backend: Arc<dyn GitBackend>,
}

#[derive(Clone)]
struct RunningTask {
    item_id: String,
    dock_id: String,
    cancel_token: CancellationToken,
    started_at: DateTime<Utc>,
    task_id: String,
    task_source: TaskSource,
    phase: TaskPhase,
    backoff_retry_count: u32,
    semaphore_kind: SemaphoreKind,
}

#[derive(Clone)]
struct InMemoryTaskManagerRef {
    git_semaphore: Arc<Semaphore>,
    release_semaphore: Arc<Semaphore>,
    running: Arc<Mutex<HashMap<String, RunningTask>>>,
    progress_tx: broadcast::Sender<TaskEvent>,
    item_repo: Arc<dyn SyncItemRepository>,
    task_repo: Arc<dyn SyncTaskRepository>,
    dock_repo: Arc<dyn DockRepository>,
    git_repo: Arc<dyn GitRepoRepository>,
    cache_dir: Arc<std::sync::RwLock<PathBuf>>,
    settings: Arc<std::sync::RwLock<Settings>>,
    preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
    quota_tracker: QuotaTracker,
    platform_token_repo: Arc<dyn crate::repository::PlatformTokenRepository>,
    git_backend: Arc<dyn GitBackend>,
}

impl InMemoryTaskManager {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        item_repo: Arc<dyn SyncItemRepository>,
        task_repo: Arc<dyn SyncTaskRepository>,
        dock_repo: Arc<dyn DockRepository>,
        git_repo: Arc<dyn GitRepoRepository>,
        cache_dir: PathBuf,
        settings: Arc<std::sync::RwLock<Settings>>,
        preview_cache: Arc<Mutex<HashMap<uuid::Uuid, CachedPreview>>>,
        config: TaskManagerConfig,
        dock_migration_locks: Arc<std::sync::Mutex<HashSet<String>>>,
        quota_tracker: QuotaTracker,
        platform_token_repo: Arc<dyn crate::repository::PlatformTokenRepository>,
        load_monitor: Arc<dyn LoadMonitor>,
        last_activity_at: Arc<AtomicU64>,
        git_backend: Arc<dyn GitBackend>,
    ) -> Self {
        let (progress_tx, _) = broadcast::channel(256);
        let git_semaphore = Arc::new(Semaphore::new(config.max_concurrent_syncs));
        let release_semaphore = Arc::new(Semaphore::new(config.max_concurrent_release_syncs));
        Self {
            git_semaphore,
            release_semaphore,
            running: Arc::new(Mutex::new(HashMap::new())),
            progress_tx,
            item_repo,
            task_repo,
            dock_repo,
            git_repo,
            cache_dir: Arc::new(std::sync::RwLock::new(cache_dir)),
            settings,
            preview_cache,
            dock_migration_locks,
            quota_tracker,
            platform_token_repo,
            config,
            load_monitor,
            last_activity_at,
            git_backend,
        }
    }

    fn clone_for_spawn(&self) -> InMemoryTaskManagerRef {
        InMemoryTaskManagerRef {
            git_semaphore: self.git_semaphore.clone(),
            release_semaphore: self.release_semaphore.clone(),
            running: self.running.clone(),
            progress_tx: self.progress_tx.clone(),
            item_repo: self.item_repo.clone(),
            task_repo: self.task_repo.clone(),
            dock_repo: self.dock_repo.clone(),
            git_repo: self.git_repo.clone(),
            cache_dir: self.cache_dir.clone(),
            settings: self.settings.clone(),
            preview_cache: self.preview_cache.clone(),
            quota_tracker: self.quota_tracker.clone(),
            platform_token_repo: self.platform_token_repo.clone(),
            git_backend: self.git_backend.clone(),
        }
    }

    /// Cancel a task that is not running: only a persisted
    /// `awaiting_confirmation` task (a checksum conflict decision point) is
    /// cancellable — it moves to `cancelled` instead of lingering as a fake
    /// success record, and settles with its own terminal event like any
    /// other cancelled sync. Any other task keeps the "not found" semantics.
    async fn cancel_awaiting_task(&self, task_id: &str) -> Result<(), TaskError> {
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let task = task_db
            .get_by_id(task_id)
            .await?
            .ok_or_else(|| TaskError::NotFound(task_id.to_string()))?;
        if task.status != TASK_STATUS_AWAITING_CONFIRMATION {
            return Err(TaskError::NotFound(task_id.to_string()));
        }
        let finished_at = task.finished_at.map(|dt| dt.to_rfc3339());
        task_db
            .update_task_status(
                task_id,
                "cancelled",
                finished_at.as_deref(),
                None,
                None,
                None,
                task.error_message.as_deref(),
                task.error_category.as_deref(),
                None,
            )
            .await?;
        tracing::info!(
            task_id = %task_id,
            item_id = %task.sync_item_id,
            "task_manager: cancelled awaiting confirmation task"
        );
        // U4b: dismissing a mass-deletion decision point also clears the
        // item's parked `awaiting_confirmation` mark — the guard state must
        // not outlive the decision the user just made. Only the guard park
        // sets that mark: an exception preview parks its task without ever
        // touching the item, so cancelling one must not overwrite the item's
        // honest `last_status` (for example a previous success). Clear the
        // mark only when the item is actually parked; checksum conflicts
        // never park the item, so they keep the previous behavior.
        if task.error_category.as_deref() == Some(ERROR_CATEGORY_MASS_DELETION) {
            let item_db: &dyn SyncItemRepository = &*self.item_repo;
            let item_is_parked = match item_db.get(&task.sync_item_id).await {
                Ok(Some(item)) => {
                    item.last_status.as_deref() == Some(TASK_STATUS_AWAITING_CONFIRMATION)
                }
                Ok(None) => false,
                Err(e) => {
                    tracing::warn!(
                        error = %e,
                        task_id = %task_id,
                        item_id = %task.sync_item_id,
                        "task_manager: failed to load item before clearing awaiting status"
                    );
                    false
                }
            };
            if item_is_parked {
                if let Err(e) = item_db
                    .update_status(&task.sync_item_id, TASK_STATUS_CANCELLED, None, None)
                    .await
                {
                    tracing::warn!(
                        error = %e,
                        task_id = %task_id,
                        item_id = %task.sync_item_id,
                        "task_manager: failed to clear item awaiting status after cancel"
                    );
                }
            } else {
                tracing::debug!(
                    task_id = %task_id,
                    item_id = %task.sync_item_id,
                    "task_manager: item not parked, keeping last_status after cancel"
                );
            }
        }
        // Sent after the row is updated, so a refresh triggered by the event
        // finds the task already cancelled.
        let _ = self.progress_tx.send(parked_task_event(
            &task,
            "",
            TASK_STATUS_CANCELLED,
            None,
            None,
        ));
        Ok(())
    }

    /// Settle a release sync that finished successfully, the way the release
    /// worker does once its network phases are done. Exposed on the manager
    /// so the settle step can be driven on its own (integration tests).
    pub async fn settle_release_outcome(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        result: &SyncResult,
        checksum_action: Option<&ChecksumAction>,
        finished_at: DateTime<Utc>,
    ) -> &'static str {
        self.clone_for_spawn()
            .settle_release_outcome(
                task_id,
                item_id,
                dock_id,
                result,
                checksum_action,
                finished_at,
            )
            .await
    }

    #[tracing::instrument(skip(self, worker_kind), fields(item_id = %item_id))]
    async fn submit_task(
        &self,
        item_id: String,
        source: TaskSource,
        worker_kind: WorkerKind,
    ) -> Result<String, TaskError> {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = item_db
            .get(&item_id)
            .await?
            .ok_or_else(|| TaskError::NotFound(format!("Item {} not found", item_id)))?;

        {
            let locks = self.dock_migration_locks.lock().unwrap_or_else(|e| {
                tracing::warn!("task_manager: dock_migration_locks Mutex was poisoned, recovering");
                e.into_inner()
            });
            if locks.contains(&item.dock_id) {
                return Err(TaskError::DockMigrationInProgress(item.dock_id.clone()));
            }
        }

        let source_str = source.to_string();
        let cancel_token = CancellationToken::new();
        let started_at = chrono::Utc::now();
        let task = {
            let mut running = self.running.lock().await;
            if running.values().any(|t| t.item_id == item_id) {
                return Err(TaskError::AlreadyRunning(item_id));
            }
            let task_db: &dyn SyncTaskRepository = &*self.task_repo;
            let task = task_db
                .create(NewSyncTask {
                    sync_item_id: item_id.clone(),
                    dock_id: Some(item.dock_id.clone()),
                    status: "pending".to_string(),
                    commit: None,
                    files_added: 0,
                    files_modified: 0,
                    files_deleted: 0,
                    error_message: None,
                    error_category: None,
                    source: source_str,
                })
                .await?;
            running.insert(
                task.id.clone(),
                RunningTask {
                    item_id: item_id.clone(),
                    dock_id: item.dock_id.clone(),
                    cancel_token: cancel_token.clone(),
                    started_at,
                    task_id: task.id.clone(),
                    task_source: source,
                    phase: TaskPhase::Executing,
                    backoff_retry_count: 0,
                    semaphore_kind: worker_kind.semaphore_kind(),
                },
            );
            task
        };
        item_db.update_current_state(&item_id, "queued").await?;

        let tm_ref = self.clone_for_spawn();
        let tid = task.id.clone();
        let tm_ref_for_panic = self.clone_for_spawn();
        let tid_for_panic = task.id.clone();
        let iid_for_panic = item_id.clone();
        let dock_id_for_panic = item.dock_id.clone();
        let join_handle = tokio::spawn(async move {
            struct CleanupGuard {
                tm_ref: InMemoryTaskManagerRef,
                task_id: String,
            }
            impl Drop for CleanupGuard {
                fn drop(&mut self) {
                    match self.tm_ref.running.try_lock() {
                        Ok(mut running) => {
                            running.remove(&self.task_id);
                        }
                        Err(_) => {
                            let tm_ref = self.tm_ref.clone();
                            let task_id = self.task_id.clone();
                            tokio::spawn(async move {
                                let mut running = tm_ref.running.lock().await;
                                running.remove(&task_id);
                            });
                        }
                    }
                }
            }
            let _guard = CleanupGuard {
                tm_ref: tm_ref.clone(),
                task_id: tid.clone(),
            };
            match &worker_kind {
                WorkerKind::Sync { force } => {
                    tm_ref
                        .run_sync_worker(tid, item_id, cancel_token, *force)
                        .await;
                }
                WorkerKind::Preview => {
                    tm_ref.run_preview_worker(tid, item_id, cancel_token).await;
                }
                WorkerKind::ReleasePreview => {
                    tm_ref
                        .run_release_preview_worker(tid, item_id, cancel_token)
                        .await;
                }
                WorkerKind::Release {
                    checksum_action,
                    preview_id,
                } => {
                    tm_ref
                        .run_release_worker(
                            tid,
                            item_id,
                            cancel_token,
                            checksum_action.clone(),
                            preview_id.clone(),
                        )
                        .await;
                }
            }
        });
        tokio::spawn(async move {
            if let Err(panic) = join_handle.await {
                tm_ref_for_panic
                    .handle_worker_panic(
                        &tid_for_panic,
                        &iid_for_panic,
                        &dock_id_for_panic,
                        started_at,
                        &panic,
                    )
                    .await;
            }
        });

        Ok(task.id)
    }
}

#[async_trait]
impl TaskManager for InMemoryTaskManager {
    async fn submit(&self, item_id: String, source: TaskSource) -> Result<String, TaskError> {
        self.submit_task(item_id, source, WorkerKind::Sync { force: false })
            .await
    }

    async fn submit_with_force(
        &self,
        item_id: String,
        source: TaskSource,
        force: bool,
    ) -> Result<String, TaskError> {
        self.submit_task(item_id, source, WorkerKind::Sync { force })
            .await
    }

    async fn submit_preview(
        &self,
        item_id: String,
        source: TaskSource,
    ) -> Result<String, TaskError> {
        self.submit_task(item_id, source, WorkerKind::Preview).await
    }

    async fn submit_release_preview(
        &self,
        item_id: String,
        source: TaskSource,
    ) -> Result<String, TaskError> {
        self.submit_task(item_id, source, WorkerKind::ReleasePreview)
            .await
    }

    async fn submit_release(
        &self,
        item_id: String,
        source: TaskSource,
        checksum_action: Option<ChecksumAction>,
        preview_id: Option<String>,
    ) -> Result<String, TaskError> {
        self.submit_task(
            item_id,
            source,
            WorkerKind::Release {
                checksum_action,
                preview_id,
            },
        )
        .await
    }

    async fn cancel(&self, task_id: &str) -> Result<(), TaskError> {
        let cancel_token = {
            let running = self.running.lock().await;
            running.get(task_id).map(|t| t.cancel_token.clone())
        };
        match cancel_token {
            Some(cancel_token) => {
                let task_db: &dyn SyncTaskRepository = &*self.task_repo;
                if let Err(e) = task_db.set_cancel_requested(task_id).await {
                    tracing::warn!(
                        error = %e,
                        task_id = %task_id,
                        "task_manager: failed to set cancel requested in db"
                    );
                }
                cancel_token.cancel();
            }
            None => {
                // Not running. A persisted awaiting_confirmation task (a
                // checksum conflict decision point, ER-06) is still
                // cancellable: the user explicitly dismissed the conflict.
                self.cancel_awaiting_task(task_id).await?;
            }
        }
        Ok(())
    }

    async fn is_item_running(&self, item_id: &str) -> bool {
        self.running
            .lock()
            .await
            .values()
            .any(|t| t.item_id == item_id)
    }

    async fn get_running_task_id_for_item(&self, item_id: &str) -> Option<String> {
        self.running
            .lock()
            .await
            .values()
            .find(|t| t.item_id == item_id)
            .map(|t| t.task_id.clone())
    }

    async fn running_count(&self) -> usize {
        self.running.lock().await.len()
    }

    fn subscribe(&self) -> broadcast::Receiver<TaskEvent> {
        self.progress_tx.subscribe()
    }

    async fn get_task_status(&self, task_id: &str) -> Option<RunningTaskInfo> {
        self.running
            .lock()
            .await
            .get(task_id)
            .map(|t| RunningTaskInfo {
                task_id: t.task_id.clone(),
                item_id: t.item_id.clone(),
                dock_id: t.dock_id.clone(),
                source: t.task_source.to_string(),
                phase: Some(
                    match t.phase {
                        TaskPhase::Executing => "executing",
                        TaskPhase::Backoff => "backoff",
                    }
                    .to_string(),
                ),
                current: 0,
                total: 0,
                started_at: t.started_at,
            })
    }

    fn available_permits(&self) -> usize {
        let effective_max = self.effective_max_concurrency();
        let git_running = match self.running.try_lock() {
            Ok(running) => running
                .values()
                .filter(|t| t.semaphore_kind == SemaphoreKind::Git)
                .count(),
            Err(_) => {
                return self.git_semaphore.available_permits();
            }
        };
        effective_max.saturating_sub(git_running)
    }

    fn available_release_permits(&self) -> usize {
        let max_release = self.config.max_concurrent_release_syncs;
        let release_running = match self.running.try_lock() {
            Ok(running) => running
                .values()
                .filter(|t| t.semaphore_kind == SemaphoreKind::Release)
                .count(),
            Err(_) => {
                return self.release_semaphore.available_permits();
            }
        };
        max_release.saturating_sub(release_running)
    }

    fn effective_max_concurrency(&self) -> usize {
        let now_secs = chrono::Utc::now().timestamp() as u64;
        let last_activity = self
            .last_activity_at
            .load(std::sync::atomic::Ordering::Relaxed);

        compute_effective_max_concurrency(
            self.config.max_concurrent_syncs,
            self.load_monitor.is_load_high(),
            last_activity,
            now_secs,
        )
    }

    fn max_concurrent_release_syncs(&self) -> usize {
        self.config.max_concurrent_release_syncs
    }

    async fn update_cache_dir(&self, new_path: PathBuf) -> Result<(), TaskError> {
        if let Err(e) = std::fs::create_dir_all(&new_path) {
            tracing::error!(error = %e, "task_manager: failed to create new cache directory");
            return Err(TaskError::Internal(format!(
                "Failed to create cache directory: {}",
                e
            )));
        }
        {
            let mut guard = self.cache_dir.write().unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            });
            *guard = new_path;
        }
        tracing::info!("task_manager: cache directory updated at runtime");
        Ok(())
    }

    async fn clear_cache(&self) -> Result<u64, TaskError> {
        let running = self.running_count().await;
        if running > 0 {
            return Err(TaskError::Conflict(format!(
                "Cannot clear cache while {} task(s) are running",
                running
            )));
        }
        let cache_dir = self
            .cache_dir
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            })
            .clone();

        let (freed_bytes, _freed_count) = tokio::task::spawn_blocking(move || {
            let mut total_freed: u64 = 0;
            let mut freed_count: u64 = 0;
            if cache_dir.exists() {
                if let Ok(entries) = std::fs::read_dir(&cache_dir) {
                    for entry in entries.flatten() {
                        let path = entry.path();
                        if let Ok(meta) = std::fs::metadata(&path) {
                            if meta.is_dir() {
                                let (_, size) = crate::paths::count_files_and_size_unbounded(&path);
                                total_freed += size;
                                freed_count += 1;
                                let _ = std::fs::remove_dir_all(&path);
                            } else {
                                total_freed += meta.len();
                                freed_count += 1;
                                let _ = std::fs::remove_file(&path);
                            }
                        }
                    }
                }
            }
            (total_freed, freed_count)
        })
        .await
        .unwrap_or((0, 0));

        tracing::info!(
            freed_bytes = freed_bytes,
            "task_manager: cache cleared manually"
        );
        Ok(freed_bytes)
    }

    async fn get_cache_size(&self) -> u64 {
        let cache_dir = self
            .cache_dir
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            })
            .clone();
        tokio::task::spawn_blocking(move || {
            if !cache_dir.exists() {
                return 0u64;
            }
            crate::paths::count_files_and_size_unbounded(&cache_dir).1
        })
        .await
        .unwrap_or(0)
    }
}

fn compute_effective_max_concurrency(
    base: usize,
    is_load_high: bool,
    last_activity_secs: u64,
    now_secs: u64,
) -> usize {
    let load_factor = if is_load_high {
        LOAD_REDUCTION_FACTOR as f64
    } else {
        1.0
    };

    let activity_factor = if last_activity_secs > 0
        && now_secs.saturating_sub(last_activity_secs) <= FRONTEND_ACTIVITY_WINDOW_SECS
    {
        FRONTEND_ACTIVITY_REDUCTION_FACTOR as f64
    } else {
        1.0
    };

    let effective_factor = load_factor.min(activity_factor);

    ((base as f64) * effective_factor).round() as usize
}

impl InMemoryTaskManagerRef {
    async fn set_running_status(&self, task_id: &str, item_id: &str) {
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let now = chrono::Utc::now().to_rfc3339();
        if let Err(e) = task_db
            .update_task_status(
                task_id,
                "running",
                Some(&now),
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .await
        {
            tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to set task status to running");
        }
        if let Err(e) = item_db.update_current_state(item_id, "syncing").await {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to syncing");
        }
    }

    async fn get_started_at(&self, task_id: &str) -> DateTime<Utc> {
        self.running
            .lock()
            .await
            .get(task_id)
            .map(|t| t.started_at)
            .unwrap_or_else(chrono::Utc::now)
    }

    async fn handle_cancelled_result(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        duration: u64,
    ) {
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let finished_at = chrono::Utc::now().to_rfc3339();
        if let Err(e) = task_db
            .update_task_status(
                task_id,
                "cancelled",
                Some(&finished_at),
                None,
                None,
                None,
                None,
                None,
                None,
            )
            .await
        {
            tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status to cancelled");
        }
        if let Err(e) = item_db.update_current_state(item_id, "idle").await {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after cancellation");
        }
        let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
            task_id: task_id.to_string(),
            dock_id: dock_id.to_string(),
            item_id: item_id.to_string(),
            status: "cancelled".to_string(),
            duration_secs: duration,
            files_added: None,
            files_modified: None,
            files_deleted: None,
            error: None,
            category: None,
            preview_id: None,
            preview: None,
            checksum_mismatches: None,
        });
    }

    /// Settle a sync the mass-deletion guard stopped (U4b). Nothing was
    /// applied, so this is neither a success nor a failure: the task parks as
    /// `awaiting_confirmation` — the same decision-point state checksum
    /// conflicts park on (T9), cancellable through the same API — with the
    /// guard's reason on the row. The item records the decision point and the
    /// attempt time, so the scheduler backs off one interval instead of
    /// re-parking the guard every tick.
    #[tracing::instrument(skip(self), fields(task_id = %task_id, item_id = %item_id))]
    async fn handle_mass_deletion_park(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        message: &str,
        duration: u64,
    ) {
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let finished_at = chrono::Utc::now().to_rfc3339();
        if let Err(e) = task_db
            .update_task_status(
                task_id,
                TASK_STATUS_AWAITING_CONFIRMATION,
                Some(&finished_at),
                None,
                None,
                None,
                Some(message),
                Some(ERROR_CATEGORY_MASS_DELETION),
                None,
            )
            .await
        {
            tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status after mass-deletion guard");
        }
        if let Err(e) = item_db
            .update_status(item_id, TASK_STATUS_AWAITING_CONFIRMATION, None, None)
            .await
        {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to mark item awaiting confirmation after mass-deletion guard");
        }
        if let Err(e) = item_db.update_current_state(item_id, "idle").await {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after mass-deletion guard");
        }
        let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
            task_id: task_id.to_string(),
            dock_id: dock_id.to_string(),
            item_id: item_id.to_string(),
            status: TASK_STATUS_AWAITING_CONFIRMATION.to_string(),
            duration_secs: duration,
            files_added: None,
            files_modified: None,
            files_deleted: None,
            error: Some(message.to_string()),
            category: Some(ERROR_CATEGORY_MASS_DELETION.to_string()),
            preview_id: None,
            preview: None,
            checksum_mismatches: None,
        });
    }

    async fn handle_failed_result(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        err: &crate::error::SyncError,
        duration: u64,
        storage_size: Option<i64>,
    ) {
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let finished_at = chrono::Utc::now().to_rfc3339();
        let err_msg = err.to_string();
        let category = err.category().to_string();
        if let Err(e) = task_db
            .update_task_status(
                task_id,
                "failed",
                Some(&finished_at),
                None,
                None,
                None,
                Some(&err_msg),
                Some(&category),
                None,
            )
            .await
        {
            tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status to failed");
        }
        if let Err(e) = item_db
            .update_status(item_id, "failed", None, storage_size)
            .await
        {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to update item status to failed");
        }
        if let Err(e) = item_db.update_current_state(item_id, "error").await {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to error");
        }
        let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
            task_id: task_id.to_string(),
            dock_id: dock_id.to_string(),
            item_id: item_id.to_string(),
            status: "failed".to_string(),
            duration_secs: duration,
            files_added: None,
            files_modified: None,
            files_deleted: None,
            error: Some(err_msg),
            category: Some(category),
            preview_id: None,
            preview: None,
            checksum_mismatches: None,
        });
    }

    /// A worker task panicked (ER-23). The recovery mirrors
    /// `handle_failed_result`: the task row is marked `failed`, the item
    /// leaves the `queued`/`syncing` state so the next manual sync is not
    /// rejected with 409 `sync_in_progress`, and a terminal `TaskCompleted`
    /// event settles the task for SSE subscribers and for the dock batch
    /// accounting of the event bridge.
    #[tracing::instrument(skip(self, panic), fields(task_id = %task_id, item_id = %item_id))]
    async fn handle_worker_panic(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        started_at: DateTime<Utc>,
        panic: &tokio::task::JoinError,
    ) {
        let panic_text = crate::utils::redact_credentials(&panic.to_string());
        tracing::error!(
            task_id = %task_id,
            item_id = %item_id,
            panic = %panic_text,
            "task_manager: worker task panicked"
        );
        let task_db: &dyn SyncTaskRepository = &*self.task_repo;
        let finished_at = chrono::Utc::now().to_rfc3339();
        if let Err(e) = task_db
            .update_task_status(
                task_id,
                "failed",
                Some(&finished_at),
                None,
                None,
                None,
                Some(PANIC_ERROR_MESSAGE),
                Some(ERROR_CATEGORY_PANIC),
                None,
            )
            .await
        {
            tracing::warn!(
                error = %e,
                task_id = %task_id,
                "task_manager: failed to update task status to failed after worker panic"
            );
        }
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        if let Err(e) = item_db.update_status(item_id, "failed", None, None).await {
            tracing::warn!(
                error = %e,
                item_id = %item_id,
                "task_manager: failed to update item status to failed after worker panic"
            );
        }
        if let Err(e) = item_db.update_current_state(item_id, "error").await {
            tracing::warn!(
                error = %e,
                item_id = %item_id,
                "task_manager: failed to set item state to error after worker panic"
            );
        }
        let duration_secs = chrono::Utc::now()
            .signed_duration_since(started_at)
            .num_seconds()
            .max(0) as u64;
        let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
            task_id: task_id.to_string(),
            dock_id: dock_id.to_string(),
            item_id: item_id.to_string(),
            status: "failed".to_string(),
            duration_secs,
            files_added: None,
            files_modified: None,
            files_deleted: None,
            error: Some(PANIC_ERROR_MESSAGE.to_string()),
            category: Some(ERROR_CATEGORY_PANIC.to_string()),
            preview_id: None,
            preview: None,
            checksum_mismatches: None,
        });
    }

    async fn calculate_failed_storage_size(&self, item_id: &str) -> Option<i64> {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = match item_db.get(item_id).await {
            Ok(Some(item)) => item,
            Ok(None) => return None,
            Err(e) => {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to fetch item for storage size calculation");
                return None;
            }
        };
        let dock_db: &dyn DockRepository = &*self.dock_repo;
        let repo_db: &dyn GitRepoRepository = &*self.git_repo;
        let dock = match dock_db.get(&item.dock_id).await {
            Ok(Some(d)) => d,
            Ok(None) => return None,
            Err(e) => {
                tracing::warn!(error = %e, item_id = %item_id, dock_id = %item.dock_id, "task_manager: failed to fetch dock for storage size calculation");
                return None;
            }
        };
        let repo = match repo_db.get(&item.repo_id).await {
            Ok(Some(r)) => r,
            Ok(None) => return None,
            Err(e) => {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to fetch repo for storage size calculation");
                return None;
            }
        };
        let dest = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let (_, size) = match tokio::task::spawn_blocking(move || {
            crate::paths::count_files_and_size(&dest)
        })
        .await
        {
            Ok((_, size, _)) => (0u64, size),
            Err(e) => {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: spawn_blocking panicked during storage size calculation");
                (0, 0)
            }
        };
        Some(size as i64)
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn run_sync_worker(
        &self,
        task_id: String,
        item_id: String,
        cancel_token: CancellationToken,
        force: bool,
    ) {
        let dock_id = self
            .running
            .lock()
            .await
            .get(&task_id)
            .map(|t| t.dock_id.clone())
            .unwrap_or_default();
        self.set_running_status(&task_id, &item_id).await;
        tracing::info!(task_id = %task_id, item_id = %item_id, "task_manager: sync worker started");

        let started_at = self.get_started_at(&task_id).await;
        let max_retries = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_max_retries(&settings)
        };
        let result = self
            .with_backoff_retry(
                &self.git_semaphore,
                &task_id,
                &cancel_token,
                max_retries,
                || self.execute_sync_phases(&task_id, &item_id, &cancel_token, force),
            )
            .await;
        let is_cancelled = cancel_token.is_cancelled();
        let finished_at = chrono::Utc::now();
        let duration = finished_at
            .signed_duration_since(started_at)
            .num_seconds()
            .max(0) as u64;

        match &result {
            Ok(sync_result) => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: sync completed");
                let task_db: &dyn SyncTaskRepository = &*self.task_repo;
                let item_db: &dyn SyncItemRepository = &*self.item_repo;
                if let Err(e) = task_db
                    .update_task_status(
                        &task_id,
                        "success",
                        Some(&finished_at.to_rfc3339()),
                        Some(sync_result.files_added as i64),
                        Some(sync_result.files_modified as i64),
                        Some(sync_result.files_deleted as i64),
                        None,
                        None,
                        None,
                    )
                    .await
                {
                    tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status after git sync");
                }
                // U4b: a full sync that completes resolves the item's parked
                // decision points — mass-deletion guards and exception
                // previews. The run either applied a confirmed deletion or
                // finished without the anomaly, so the open decision is
                // settled, the same way a decision-bearing release run
                // settles checksum conflicts (T9). Checksum-mismatch parks
                // are excluded: their decision is settled by the T9
                // three-way action or a cancel, not by a clean source sync
                // succeeding next to them.
                let resolution = ConflictResolution {
                    status: "success",
                    error_message: None,
                    error_category: None,
                };
                match resolve_awaiting_tasks(
                    task_db,
                    &item_id,
                    &resolution,
                    &[ERROR_CATEGORY_CHECKSUM_MISMATCH],
                )
                .await
                {
                    Ok(resolved) if !resolved.is_empty() => {
                        tracing::info!(
                            task_id = %task_id,
                            item_id = %item_id,
                            count = resolved.len(),
                            "task_manager: resolved awaiting tasks after sync"
                        );
                    }
                    Ok(_) => {}
                    Err(e) => {
                        tracing::warn!(error = %e, task_id = %task_id, item_id = %item_id, "task_manager: failed to resolve awaiting tasks after sync");
                    }
                }
                if let Err(e) = item_db.update_current_state(&item_id, "idle").await {
                    tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after git sync");
                }
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    dock_id: dock_id.clone(),
                    item_id: item_id.clone(),
                    status: "success".to_string(),
                    duration_secs: duration,
                    files_added: Some(sync_result.files_added as u64),
                    files_modified: Some(sync_result.files_modified as u64),
                    files_deleted: Some(sync_result.files_deleted as u64),
                    error: None,
                    category: None,
                    preview_id: None,
                    preview: None,
                    checksum_mismatches: None,
                });
            }
            // The guard outranks a concurrent cancel: the decision point it
            // parks is what the user must act on next, and a parked task is
            // cancellable through the same API as any awaiting task.
            Err(e) if matches!(e, crate::error::SyncError::MassDeletion { .. }) => {
                let message = e.to_string();
                tracing::warn!(
                    task_id = %task_id,
                    item_id = %item_id,
                    duration_secs = duration,
                    error = %message,
                    "task_manager: sync parked by mass-deletion guard"
                );
                self.handle_mass_deletion_park(&task_id, &item_id, &dock_id, &message, duration)
                    .await;
            }
            Err(_) if is_cancelled => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: sync cancelled");
                self.handle_cancelled_result(&task_id, &item_id, &dock_id, duration)
                    .await;
            }
            Err(e) => {
                tracing::error!(task_id = %task_id, item_id = %item_id, duration_secs = duration, error = %e, "task_manager: sync failed");
                let storage_size = self.calculate_failed_storage_size(&item_id).await;
                self.handle_failed_result(&task_id, &item_id, &dock_id, e, duration, storage_size)
                    .await;
            }
        }
        self.running.lock().await.remove(&task_id);
    }

    async fn prepare_source_with_timeout(
        &self,
        task_id: &str,
        item: &SyncItem,
        repo: &GitRepository,
        proxy: Option<&str>,
        reuse_cache: bool,
    ) -> Result<(PathBuf, String), crate::error::SyncError> {
        let cache_dir = self
            .cache_dir
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            })
            .clone();
        let item_clone = item.clone();
        let repo_url = repo.url.clone();
        let proxy_clone = proxy.map(|s| s.to_string());
        let token = self
            .platform_token_repo
            .get_token(&repo.platform)
            .await
            .map_err(|e| crate::error::SyncError::Other(anyhow::anyhow!("token fetch: {}", e)))?;
        let token_clone = token.clone();
        let platform_clone = repo.platform.clone();
        let git_backend = self.git_backend.clone();
        let sync_timeout = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_sync_timeout(&settings)
        };
        let progress_tx = self.progress_tx.clone();
        let task_id_owned = task_id.to_string();
        let item_id_owned = item.id.clone();
        let dock_id_owned = item.dock_id.clone();
        let progress: crate::git::ProgressCallback =
            std::sync::Arc::new(move |pe: crate::git::ProgressEvent| {
                let _ = progress_tx.send(TaskEvent::CloneProgress {
                    task_id: task_id_owned.clone(),
                    dock_id: dock_id_owned.clone(),
                    item_id: item_id_owned.clone(),
                    percent: pe.percent,
                    current: pe.current,
                    total: pe.total,
                });
            });
        let params = crate::sync::PrepareSourceParams {
            item: &item_clone,
            repo_url: &repo_url,
            cache_dir: &cache_dir,
            proxy: proxy_clone.as_deref(),
            reuse_cache,
            token: token_clone.as_deref(),
            platform: &platform_clone,
            git_backend: &git_backend,
            progress: Some(progress),
        };
        let prepare_fut = crate::sync::prepare_source(&params);
        match sync_timeout {
            Some(dur) => tokio::time::timeout(dur, prepare_fut).await.map_err(|_| {
                crate::error::SyncError::Timeout {
                    minutes: dur.as_secs() / 60,
                }
            })?,
            None => prepare_fut.await,
        }
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn execute_sync_phases(
        &self,
        task_id: &str,
        item_id: &str,
        cancel_token: &CancellationToken,
        force: bool,
    ) -> Result<SyncResult, crate::error::SyncError> {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = item_db
            .get(item_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching item");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("item not found")))?;

        let repo_db: &dyn GitRepoRepository = &*self.git_repo;
        let repo = repo_db
            .get(&item.repo_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching repo");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("repo not found")))?;

        let dock_db: &dyn DockRepository = &*self.dock_repo;
        let dock = dock_db
            .get(&item.dock_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching dock");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("dock not found")))?;

        let default_proxy = read_settings_poison_aware(&self.settings)
            .default_proxy
            .clone()
            .map(|p| {
                if p.contains("***@") {
                    if let Ok(Some(cred)) = crate::keyring::get_credential("proxy_credential") {
                        return crate::utils::reinject_credential(&p, &cred);
                    }
                }
                p
            });
        let proxy = item.proxy.as_deref().or(default_proxy.as_deref());

        // Phase 0: Dirty cleanup
        let cleanup_action = decide_dirty_cleanup(item.dirty, item.mirror);
        match cleanup_action {
            DirtyCleanupAction::Skip => {}
            DirtyCleanupAction::KeepDirtyWarn => {
                tracing::warn!(
                    item_id = %item.id,
                    "task_manager: dirty item needs cleanup, but non-mirror mode does not auto-delete"
                );
            }
            DirtyCleanupAction::DeletePath => {
                let old_path = item.dirty_old_path.clone();
                let item_id = item.id.clone();
                let base_dir = std::path::PathBuf::from(&dock.root_path);
                let cleanup_result = tokio::task::spawn_blocking(move || {
                    perform_dirty_path_cleanup(old_path, &base_dir)
                })
                .await;
                match cleanup_result {
                    Ok(Ok(())) => {
                        if let Err(e) = item_db.clear_dirty(&item_id).await {
                            tracing::error!(
                                item_id = %item_id,
                                error = %e,
                                "task_manager: failed to clear dirty flag after cleanup"
                            );
                        }
                    }
                    Ok(Err(e)) => {
                        tracing::error!(
                            item_id = %item_id,
                            error = %e,
                            "task_manager: dirty cleanup failed, keeping dirty flag"
                        );
                    }
                    Err(e) => {
                        tracing::error!(
                            item_id = %item_id,
                            error = %e,
                            "task_manager: dirty cleanup task panicked, keeping dirty flag"
                        );
                    }
                }
            }
        }

        // Disk space check — clone phase
        let threshold = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_disk_threshold_gb(&settings)
        }
        .saturating_mul(1_073_741_824);

        let mut last_activity_at: Option<String> = None;
        let token = self
            .platform_token_repo
            .get_token(&repo.platform)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: token fetch failed");
                crate::error::SyncError::Other(anyhow::anyhow!("token fetch: {}", e))
            })?;

        let cache_dir_clone = self
            .cache_dir
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            })
            .clone();
        let cache_usage = tokio::task::spawn_blocking(move || {
            crate::disk_space::get_disk_usage(&cache_dir_clone)
        })
        .await
        .unwrap_or_default();

        if let Some(platform) = crate::platform::create_platform(&repo.platform, None) {
            match platform
                .fetch_repo_info(
                    &repo.owner,
                    &repo.repo,
                    proxy,
                    None,
                    &self.quota_tracker,
                    None,
                )
                .await
            {
                Ok(info) => {
                    crate::disk_space::check_disk_space(
                        cache_usage.available_bytes,
                        info.size,
                        threshold,
                    )?;
                }
                Err(crate::error::SyncError::ApiRateLimit { .. }) => {
                    tracing::warn!(item_id = %item.id, "API rate limited, skipping clone disk space check");
                }
                Err(e) => {
                    tracing::warn!(item_id = %item.id, error = %e, "Failed to fetch repo size, skipping clone disk space check");
                }
            }
        } else {
            tracing::debug!(item_id = %item.id, platform = %repo.platform, "Unknown platform, skipping clone disk space check");
        }

        // Cache TTL check — clean up expired cache before clone
        let cache_ttl_days = {
            let settings = read_settings_poison_aware(&self.settings);
            settings.cache_ttl_days
        };
        let item_cache_dir = self
            .cache_dir
            .read()
            .unwrap_or_else(|e| {
                tracing::warn!("task_manager: cache_dir RwLock poisoned, recovering");
                e.into_inner()
            })
            .join(&item.id);
        if item_cache_dir.exists() {
            let cache_dir_for_check = item_cache_dir.clone();
            let cache_expired = tokio::task::spawn_blocking(move || {
                match std::fs::metadata(&cache_dir_for_check) {
                    Ok(meta) => match meta.modified() {
                        Ok(modified) => {
                            let paused_at = modified
                                .duration_since(std::time::UNIX_EPOCH)
                                .ok()
                                .and_then(|d| {
                                    chrono::DateTime::from_timestamp(d.as_secs() as i64, 0)
                                })
                                .unwrap_or_else(chrono::Utc::now);
                            is_cache_expired(paused_at, cache_ttl_days as u64, chrono::Utc::now())
                        }
                        Err(_) => true,
                    },
                    Err(_) => true,
                }
            })
            .await
            .unwrap_or(true);

            if cache_expired {
                tracing::info!(
                    item_id = %item.id,
                    ttl_days = cache_ttl_days,
                    "cache expired, cleaning up"
                );
                let dir_to_remove = item_cache_dir.clone();
                let _ =
                    tokio::task::spawn_blocking(move || std::fs::remove_dir_all(&dir_to_remove))
                        .await;
            }
        }
        {
            if let Some(platform) = crate::platform::create_platform(&repo.platform, None) {
                match platform
                    .fetch_repo_info(
                        &repo.owner,
                        &repo.repo,
                        proxy,
                        token.as_deref(),
                        &self.quota_tracker,
                        None,
                    )
                    .await
                {
                    Ok(repo_info) => {
                        last_activity_at = repo_info.last_activity_at.clone();
                        crate::disk_space::check_disk_space(
                            cache_usage.available_bytes,
                            repo_info.size,
                            threshold,
                        )?;
                    }
                    Err(crate::error::SyncError::ApiRateLimit { .. }) => {
                        tracing::warn!(item_id = %item.id, "task_manager: api rate limited, skipping clone disk space check");
                    }
                    Err(e) => {
                        tracing::warn!(item_id = %item.id, error = %e, "task_manager: failed to fetch repo size, skipping clone disk space check");
                    }
                }
            } else {
                tracing::debug!(item_id = %item.id, platform = %repo.platform, "task_manager: unknown platform, skipping clone disk space check");
            }
        }

        // Phase 1: Clone
        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "clone", "task_manager: entering clone phase");
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "clone".to_string(),
            current: 0,
            total: 1,
        });
        let _ = self.progress_tx.send(TaskEvent::CloneProgress {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            percent: 0,
            current: 0,
            total: 1,
        });
        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }

        let reuse = self
            .preview_cache
            .lock()
            .await
            .values()
            .any(|c| c.item_id == item_id);
        let (source_dir, commit) = self
            .prepare_source_with_timeout(task_id, &item, &repo, proxy, reuse)
            .await?;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "clone".to_string(),
            current: 1,
            total: 1,
        });
        let _ = self.progress_tx.send(TaskEvent::CloneProgress {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            percent: 100,
            current: 1,
            total: 1,
        });

        // Phase 2: Compare
        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "compare", "task_manager: entering compare phase");
        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }
        let dest_dir = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let source_dir_clone = source_dir.clone();
        let dest_dir_clone = dest_dir.clone();
        let excludes = item.exclude_patterns.clone();
        let progress_tx = self.progress_tx.clone();
        let task_id_clone = task_id.to_string();
        let dock_id_clone = item.dock_id.clone();
        let item_id_clone = item_id.to_string();
        let progress_cb: crate::sync::ProgressCallback = Box::new(move |current, total| {
            let _ = progress_tx.send(TaskEvent::PhaseChange {
                task_id: task_id_clone.clone(),
                dock_id: dock_id_clone.clone(),
                item_id: item_id_clone.clone(),
                phase: "compare".to_string(),
                current,
                total,
            });
        });
        let changes = tokio::task::spawn_blocking(move || {
            crate::sync::compare_trees(&source_dir_clone, &dest_dir_clone, &excludes, Some(&progress_cb))
        })
        .await
        .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: spawn_blocking failed during compare");
                crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e))
            })?;

        let total_changes = changes.len() as u64;
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "compare".to_string(),
            current: total_changes,
            total: total_changes,
        });

        // Mass-deletion guard (U4b): every path that applies changes directly
        // — a scheduled sync, a manual execute, a retry — must honor the same
        // safety line the preview flow surfaces as exceptions, otherwise a
        // paused-looking item is silently wiped by the next timer tick. Only
        // `MassDeletion` is a red line here: other exception kinds stay
        // advisory, exactly as before. The threshold comes from the same
        // settings both detection paths read, so the guard and the preview
        // exceptions never disagree. A run confirmed with `force` applies
        // the deletion; every other run is parked by the worker. Mirror-only:
        // deletions propagate to the dock only in mirror mode (the `apply`
        // Delete branch is gated on `item.mirror`), so a non-mirror item has
        // nothing to protect — running the guard there would only interrupt
        // syncs with false parks.
        if !force && item.mirror && changes.iter().any(|c| matches!(c.kind, ChangeKind::Delete)) {
            let threshold_percent = resolve_mass_deletion_threshold_percent(
                &read_settings_poison_aware(&self.settings),
            );
            let changes_for_guard = changes.clone();
            let source_dir_guard = source_dir.clone();
            let dest_dir_guard = dest_dir.clone();
            let exceptions = tokio::task::spawn_blocking(move || {
                crate::sync::detect_exceptions(
                    &changes_for_guard,
                    &source_dir_guard,
                    &dest_dir_guard,
                    threshold_percent,
                )
            })
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: spawn_blocking failed during mass-deletion guard");
                crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e))
            })?;
            if let Some(crate::error::SyncException::MassDeletion {
                deleted_count,
                total_count,
                ratio,
                ..
            }) = exceptions
                .iter()
                .find(|e| matches!(e, crate::error::SyncException::MassDeletion { .. }))
            {
                return Err(crate::error::SyncError::MassDeletion {
                    message: mass_deletion_message(*deleted_count, *total_count, *ratio),
                });
            }
        }

        // Disk space check — apply phase
        let dest_dir_clone = dest_dir.clone();
        let dest_usage =
            tokio::task::spawn_blocking(move || crate::disk_space::get_disk_usage(&dest_dir_clone))
                .await
                .unwrap_or_default();

        let source_dir_clone = source_dir.clone();
        let changes_clone = changes.clone();
        let changes_size = tokio::task::spawn_blocking(move || {
            crate::disk_space::calculate_changes_size(&source_dir_clone, &changes_clone)
        })
        .await
        .unwrap_or(0);

        crate::disk_space::check_disk_space(dest_usage.available_bytes, changes_size, threshold)?;

        // Phase 3: Apply
        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "apply", "task_manager: entering apply phase");
        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }
        let source_dir_clone2 = source_dir.clone();
        let dest_dir_clone2 = dest_dir.clone();
        let excludes2 = item.exclude_patterns.clone();
        let mirror = item.mirror;
        let progress_tx2 = self.progress_tx.clone();
        let task_id_clone2 = task_id.to_string();
        let dock_id_clone2 = item.dock_id.clone();
        let item_id_clone2 = item_id.to_string();
        let apply_progress_cb: crate::sync::ProgressCallback = Box::new(move |current, total| {
            let _ = progress_tx2.send(TaskEvent::PhaseChange {
                task_id: task_id_clone2.clone(),
                dock_id: dock_id_clone2.clone(),
                item_id: item_id_clone2.clone(),
                phase: "apply".to_string(),
                current,
                total,
            });
        });
        let result = tokio::task::spawn_blocking(move || {
            crate::sync::apply_sync(&source_dir_clone2, &dest_dir_clone2, mirror, &excludes2, Some(&apply_progress_cb))
        })
        .await
        .map_err(|e| {
            tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: spawn_blocking failed during apply");
            crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e))
        })??;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "apply".to_string(),
            current: (result.files_added + result.files_modified + result.files_deleted) as u64,
            total: (result.files_added + result.files_modified + result.files_deleted) as u64,
        });

        let scan_dir = dest_dir.clone();
        let (_, size) = tokio::task::spawn_blocking(move || {
            crate::paths::count_files_and_size_unbounded(&scan_dir)
        })
        .await
        .unwrap_or((0, 0));

        if let Err(e) = item_db
            .update_status(item_id, "success", Some(&commit), Some(size as i64))
            .await
        {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to update item status to success after sync");
        }
        let commit_date = last_activity_at.or_else(|| {
            match self.git_backend.log_commit_date(&source_dir) {
                Ok(date) => Some(date),
                Err(e) => {
                    tracing::warn!(error = %e, item_id = %item_id, "task_manager: git log commit date failed");
                    None
                }
            }
        });
        if let Some(date) = &commit_date {
            if let Err(e) = item_db.update_commit_date(item_id, date).await {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to update commit_date");
            }
        }
        Ok(result)
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn run_preview_worker(
        &self,
        task_id: String,
        item_id: String,
        cancel_token: CancellationToken,
    ) {
        let dock_id = self
            .running
            .lock()
            .await
            .get(&task_id)
            .map(|t| t.dock_id.clone())
            .unwrap_or_default();
        self.set_running_status(&task_id, &item_id).await;
        tracing::info!(task_id = %task_id, item_id = %item_id, "task_manager: preview worker started");
        let started_at = self.get_started_at(&task_id).await;
        let max_retries = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_max_retries(&settings)
        };
        let result = self
            .with_backoff_retry(
                &self.git_semaphore,
                &task_id,
                &cancel_token,
                max_retries,
                || self.execute_preview_phases(&task_id, &item_id, &cancel_token),
            )
            .await;
        let is_cancelled = cancel_token.is_cancelled();
        let finished_at = chrono::Utc::now();
        let duration = finished_at
            .signed_duration_since(started_at)
            .num_seconds()
            .max(0) as u64;

        match &result {
            Ok((preview_id, preview_json, changes, exceptions, commit, source_dir)) => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: preview completed");
                let cached = CachedPreview {
                    preview_id: uuid::Uuid::parse_str(preview_id)
                        .unwrap_or_else(|_| uuid::Uuid::new_v4()),
                    item_id: item_id.clone(),
                    commit: commit.clone(),
                    cache_dir: source_dir.clone(),
                    changes: changes.clone(),
                    exceptions: exceptions.clone(),
                    created_at: finished_at,
                    expires_at: finished_at + chrono::Duration::minutes(30),
                    release_preview: None,
                };
                self.preview_cache.lock().await.insert(
                    uuid::Uuid::parse_str(preview_id).unwrap_or_else(|_| uuid::Uuid::new_v4()),
                    cached,
                );
                let task_db: &dyn SyncTaskRepository = &*self.task_repo;
                let item_db: &dyn SyncItemRepository = &*self.item_repo;
                // U4b false-success fix: a preview that detected exceptions is
                // a decision point, not a success. Park it as
                // `awaiting_confirmation` with the exception summary — the
                // same state checksum conflicts park on (T9) — so the task
                // history and the notification tell the truth instead of
                // recording success and broadcasting a completion. A clean
                // preview still records success.
                let (status, error_message, error_category) = if exceptions.is_empty() {
                    ("success", None, None)
                } else {
                    (
                        TASK_STATUS_AWAITING_CONFIRMATION,
                        Some(preview_exceptions_message(exceptions)),
                        Some(preview_exception_category(exceptions)),
                    )
                };
                if let Err(e) = task_db
                    .update_task_status(
                        &task_id,
                        status,
                        Some(&finished_at.to_rfc3339()),
                        None,
                        None,
                        None,
                        error_message.as_deref(),
                        error_category,
                        None,
                    )
                    .await
                {
                    tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status after preview sync");
                }
                if let Err(e) = item_db.update_current_state(&item_id, "idle").await {
                    tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after preview sync");
                }
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    dock_id: dock_id.clone(),
                    item_id: item_id.clone(),
                    status: status.to_string(),
                    duration_secs: duration,
                    files_added: None,
                    files_modified: None,
                    files_deleted: None,
                    // The parked reason rides on the event so the bridge can
                    // build an honest notification; subscribers that drive
                    // the confirm flow keep reading `preview`/`preview_id`.
                    error: error_message.clone(),
                    category: error_category.map(str::to_string),
                    preview_id: Some(preview_id.clone()),
                    preview: Some(preview_json.clone()),
                    checksum_mismatches: None,
                });
            }
            Err(_) if is_cancelled => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: preview cancelled");
                self.handle_cancelled_result(&task_id, &item_id, &dock_id, duration)
                    .await;
            }
            Err(e) => {
                tracing::error!(task_id = %task_id, item_id = %item_id, duration_secs = duration, error = %e, "task_manager: preview failed");
                self.handle_failed_result(&task_id, &item_id, &dock_id, e, duration, None)
                    .await;
            }
        }
        self.running.lock().await.remove(&task_id);
    }

    #[allow(clippy::type_complexity)]
    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn execute_preview_phases(
        &self,
        task_id: &str,
        item_id: &str,
        cancel_token: &CancellationToken,
    ) -> Result<
        (
            String,
            serde_json::Value,
            Vec<PreviewChange>,
            Vec<crate::error::SyncException>,
            String,
            PathBuf,
        ),
        crate::error::SyncError,
    > {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = item_db
            .get(item_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching item");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("item not found")))?;

        let repo_db: &dyn GitRepoRepository = &*self.git_repo;
        let repo = repo_db
            .get(&item.repo_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching repo");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("repo not found")))?;

        let dock_db: &dyn DockRepository = &*self.dock_repo;
        let dock = dock_db
            .get(&item.dock_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching dock");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("dock not found")))?;

        let default_proxy = read_settings_poison_aware(&self.settings)
            .default_proxy
            .clone()
            .map(|p| {
                if p.contains("***@") {
                    if let Ok(Some(cred)) = crate::keyring::get_credential("proxy_credential") {
                        return crate::utils::reinject_credential(&p, &cred);
                    }
                }
                p
            });
        let proxy = item.proxy.as_deref().or(default_proxy.as_deref());

        // Phase 1: Clone
        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "clone", "task_manager: entering clone phase");
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "clone".to_string(),
            current: 0,
            total: 1,
        });
        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }

        let (source_dir, commit) = self
            .prepare_source_with_timeout(task_id, &item, &repo, proxy, false)
            .await?;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "clone".to_string(),
            current: 1,
            total: 1,
        });

        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }
        let dest_dir = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let source_dir_clone = source_dir.clone();
        let dest_dir_clone = dest_dir.clone();
        let excludes = item.exclude_patterns.clone();
        let changes = tokio::task::spawn_blocking(move || {
            crate::sync::compare_trees(&source_dir_clone, &dest_dir_clone, &excludes, None)
        })
        .await
        .map_err(|e| {
            tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: spawn_blocking failed during compare");
            crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e))
            })?;

        let total_changes = changes.len() as u64;
        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "compare", "task_manager: entering compare phase");
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "compare".to_string(),
            current: total_changes,
            total: total_changes,
        });

        let source_dir_clone2 = source_dir.clone();
        let dest_dir_clone2 = dest_dir.clone();
        let changes_for_exceptions = changes.clone();
        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }
        let threshold_percent =
            resolve_mass_deletion_threshold_percent(&read_settings_poison_aware(&self.settings));
        let exceptions = tokio::task::spawn_blocking(move || {
            crate::sync::detect_exceptions(
                &changes_for_exceptions,
                &source_dir_clone2,
                &dest_dir_clone2,
                threshold_percent,
            )
        })
        .await
        .map_err(|e| {
            tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: spawn_blocking failed during exception detection");
            crate::error::SyncError::Other(anyhow::anyhow!("spawn_blocking: {}", e))
        })?;

        let preview_id = uuid::Uuid::new_v4().to_string();
        let preview_json = serde_json::json!({
            "changes": &changes,
            "exceptions": &exceptions,
        });

        Ok((
            preview_id,
            preview_json,
            changes,
            exceptions,
            commit,
            source_dir,
        ))
    }

    async fn with_backoff_retry<F, Fut, T>(
        &self,
        semaphore: &Arc<Semaphore>,
        task_id: &str,
        cancel_token: &CancellationToken,
        max_retries: u32,
        f: F,
    ) -> Result<T, crate::error::SyncError>
    where
        F: Fn() -> Fut,
        Fut: std::future::Future<Output = Result<T, crate::error::SyncError>>,
    {
        let (dock_id, item_id) = self
            .running
            .lock()
            .await
            .get(task_id)
            .map(|t| (t.dock_id.clone(), t.item_id.clone()))
            .unwrap_or_default();
        let mut backoff_retry_count: u32 = 0;
        let _ = self.progress_tx.send(TaskEvent::TaskStarted {
            task_id: task_id.to_string(),
            dock_id: dock_id.clone(),
            item_id: item_id.clone(),
        });
        loop {
            let _permit = tokio::select! {
                permit = semaphore.acquire() => {
                    match permit {
                        Ok(p) => p,
                        Err(_) => {
                            return Err(crate::error::SyncError::Other(
                                anyhow::anyhow!("semaphore closed"),
                            ));
                        }
                    }
                }
                _ = cancel_token.cancelled() => {
                    return Err(crate::error::SyncError::Other(
                        anyhow::anyhow!("cancelled"),
                    ));
                }
            };

            {
                let mut running = self.running.lock().await;
                if let Some(task) = running.get_mut(task_id) {
                    task.phase = TaskPhase::Executing;
                }
            }
            let _ = self.progress_tx.send(TaskEvent::PhaseChange {
                task_id: task_id.to_string(),
                dock_id: dock_id.clone(),
                item_id: item_id.clone(),
                phase: "executing".to_string(),
                current: 0,
                total: 1,
            });

            let attempt = f().await;

            match &attempt {
                Err(e)
                    if should_retry(e, backoff_retry_count, max_retries)
                        && !cancel_token.is_cancelled() =>
                {
                    drop(_permit);

                    let reset_at = match e {
                        crate::error::SyncError::ApiRateLimit { reset_at } => *reset_at,
                        _ => None,
                    };
                    let wait_time =
                        calculate_backoff_duration(reset_at, backoff_retry_count, Utc::now());

                    {
                        let mut running = self.running.lock().await;
                        if let Some(task) = running.get_mut(task_id) {
                            task.phase = TaskPhase::Backoff;
                            task.backoff_retry_count = backoff_retry_count + 1;
                        }
                    }
                    let _ = self.progress_tx.send(TaskEvent::PhaseChange {
                        task_id: task_id.to_string(),
                        dock_id: dock_id.clone(),
                        item_id: item_id.clone(),
                        phase: "backoff".to_string(),
                        current: (backoff_retry_count + 1) as u64,
                        total: max_retries as u64,
                    });

                    tracing::debug!(
                        task_id = %task_id,
                        retry_count = backoff_retry_count + 1,
                        wait_secs = wait_time.as_secs(),
                        "retryable error, entering backoff"
                    );

                    tokio::select! {
                        _ = tokio::time::sleep(wait_time) => {}
                        _ = cancel_token.cancelled() => {
                            let mut running = self.running.lock().await;
                            if let Some(task) = running.get_mut(task_id) {
                                task.phase = TaskPhase::Executing;
                            }
                            return Err(crate::error::SyncError::Other(
                                anyhow::anyhow!("cancelled"),
                            ));
                        }
                    }
                    backoff_retry_count += 1;
                }
                _ => return attempt,
            }
        }
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn run_release_preview_worker(
        &self,
        task_id: String,
        item_id: String,
        cancel_token: CancellationToken,
    ) {
        let dock_id = self
            .running
            .lock()
            .await
            .get(&task_id)
            .map(|t| t.dock_id.clone())
            .unwrap_or_default();
        self.set_running_status(&task_id, &item_id).await;
        tracing::info!(task_id = %task_id, item_id = %item_id, "task_manager: release preview worker started");

        let started_at = self.get_started_at(&task_id).await;
        let max_retries = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_max_retries(&settings)
        };
        let result = self
            .with_backoff_retry(
                &self.release_semaphore,
                &task_id,
                &cancel_token,
                max_retries,
                || self.execute_release_preview_phases(&task_id, &item_id, &cancel_token),
            )
            .await;
        let is_cancelled = cancel_token.is_cancelled();
        let finished_at = chrono::Utc::now();
        let duration = finished_at
            .signed_duration_since(started_at)
            .num_seconds()
            .max(0) as u64;

        match &result {
            Ok((preview_id, release_preview)) => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: release preview completed");
                let preview_json =
                    serde_json::to_value(release_preview).unwrap_or(serde_json::Value::Null);
                let cached = CachedPreview {
                    preview_id: uuid::Uuid::parse_str(preview_id)
                        .unwrap_or_else(|_| uuid::Uuid::new_v4()),
                    item_id: item_id.clone(),
                    commit: String::new(),
                    cache_dir: PathBuf::new(),
                    changes: Vec::new(),
                    exceptions: Vec::new(),
                    created_at: finished_at,
                    expires_at: finished_at + chrono::Duration::minutes(30),
                    release_preview: Some(release_preview.clone()),
                };
                self.preview_cache.lock().await.insert(
                    uuid::Uuid::parse_str(preview_id).unwrap_or_else(|_| uuid::Uuid::new_v4()),
                    cached,
                );
                let task_db: &dyn SyncTaskRepository = &*self.task_repo;
                let item_db: &dyn SyncItemRepository = &*self.item_repo;
                if let Err(e) = task_db
                    .update_task_status(
                        &task_id,
                        "success",
                        Some(&finished_at.to_rfc3339()),
                        None,
                        None,
                        None,
                        None,
                        None,
                        None,
                    )
                    .await
                {
                    tracing::warn!(error = %e, task_id = %task_id, "task_manager: failed to update task status after release preview sync");
                }
                if let Err(e) = item_db.update_current_state(&item_id, "idle").await {
                    tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after release preview sync");
                }
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    dock_id: dock_id.clone(),
                    item_id: item_id.clone(),
                    status: "success".to_string(),
                    duration_secs: duration,
                    files_added: None,
                    files_modified: None,
                    files_deleted: None,
                    error: None,
                    category: None,
                    preview_id: Some(preview_id.clone()),
                    preview: Some(preview_json),
                    checksum_mismatches: None,
                });
            }
            Err(_) if is_cancelled => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: release preview cancelled");
                self.handle_cancelled_result(&task_id, &item_id, &dock_id, duration)
                    .await;
            }
            Err(e) => {
                tracing::error!(task_id = %task_id, item_id = %item_id, duration_secs = duration, error = %e, "task_manager: release preview failed");
                self.handle_failed_result(&task_id, &item_id, &dock_id, e, duration, None)
                    .await;
            }
        }
        self.running.lock().await.remove(&task_id);
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn execute_release_preview_phases(
        &self,
        task_id: &str,
        item_id: &str,
        cancel_token: &CancellationToken,
    ) -> Result<(String, crate::models::ReleaseSyncPreview), crate::error::SyncError> {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = item_db
            .get(item_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching item");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("item not found")))?;

        let repo_db: &dyn GitRepoRepository = &*self.git_repo;
        let repo = repo_db
            .get(&item.repo_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching repo");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("repo not found")))?;

        let dock_db: &dyn DockRepository = &*self.dock_repo;
        let dock = dock_db
            .get(&item.dock_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching dock");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("dock not found")))?;

        let default_proxy = read_settings_poison_aware(&self.settings)
            .default_proxy
            .clone()
            .map(|p| {
                if p.contains("***@") {
                    if let Ok(Some(cred)) = crate::keyring::get_credential("proxy_credential") {
                        return crate::utils::reinject_credential(&p, &cred);
                    }
                }
                p
            });
        let proxy = item.proxy.as_deref().or(default_proxy.as_deref());

        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "compare", "task_manager: entering compare phase");
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "compare".to_string(),
            current: 0,
            total: 1,
        });

        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }

        let dest_dir = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let filter = item.release_filter.unwrap_or_default();
        let token = self
            .platform_token_repo
            .get_token(&repo.platform)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: token fetch failed");
                crate::error::SyncError::Other(anyhow::anyhow!("token fetch: {}", e))
            })?;
        let base_url = crate::platform::detection::extract_base_url(&repo.url);
        let release_preview = crate::releases::plan_release_sync(
            &repo.owner,
            &repo.repo,
            &filter,
            &dest_dir,
            proxy,
            self.quota_tracker.clone(),
            &repo.platform,
            base_url.as_deref(),
            token.as_deref(),
        )
        .await?;

        let preview_id = uuid::Uuid::new_v4().to_string();

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "compare".to_string(),
            current: (release_preview.total_download_count + release_preview.total_delete_count)
                as u64,
            total: (release_preview.total_download_count + release_preview.total_delete_count)
                as u64,
        });

        Ok((preview_id, release_preview))
    }

    /// Settle a release sync that finished successfully (T9, ER-06): persist
    /// its outcome, release its item and announce the parked
    /// `awaiting_confirmation` tasks the run resolved (T19a). Returns the
    /// status the run's own task row received; the caller reports it with
    /// the run's own terminal event, so the two cannot disagree even when
    /// that write fails.
    async fn settle_release_outcome(
        &self,
        task_id: &str,
        item_id: &str,
        dock_id: &str,
        result: &SyncResult,
        checksum_action: Option<&ChecksumAction>,
        finished_at: DateTime<Utc>,
    ) -> &'static str {
        let status = release_task_status(result, checksum_action);
        let settled = match record_release_outcome(
            &*self.task_repo,
            task_id,
            item_id,
            result,
            checksum_action,
            finished_at,
        )
        .await
        {
            Ok(settled) => settled,
            Err(e) => {
                tracing::warn!(
                    error = %e,
                    task_id = %task_id,
                    item_id = %item_id,
                    "task_manager: failed to update task status after release sync"
                );
                Vec::new()
            }
        };
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        if let Err(e) = item_db.update_current_state(item_id, "idle").await {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to set item state to idle after release sync");
        }
        // Announced last: by the time the first terminal event reaches a
        // subscriber, the task rows and the item are in their final state.
        self.announce_settled_awaiting_tasks(&settled, dock_id);
        status
    }

    /// Report the parked tasks a release sync settled. A parked task that
    /// ended as `partial` (the user kept the local files) sends its own
    /// terminal event, which the event bridge turns into an item-level
    /// `sync_partial` (T19a). One that ended as `success` stays silent: the
    /// decision run's own event already reports what the user asked for.
    fn announce_settled_awaiting_tasks(&self, settled: &[SyncTask], dock_id: &str) {
        for task in settled
            .iter()
            .filter(|task| task.status == TASK_STATUS_PARTIAL)
        {
            let _ = self.progress_tx.send(parked_task_event(
                task,
                dock_id,
                TASK_STATUS_PARTIAL,
                task.error_message.clone(),
                task.error_category.clone(),
            ));
        }
    }

    #[tracing::instrument(skip(self, cancel_token), fields(task_id = %task_id, item_id = %item_id))]
    async fn run_release_worker(
        &self,
        task_id: String,
        item_id: String,
        cancel_token: CancellationToken,
        checksum_action: Option<ChecksumAction>,
        preview_id: Option<String>,
    ) {
        let dock_id = self
            .running
            .lock()
            .await
            .get(&task_id)
            .map(|t| t.dock_id.clone())
            .unwrap_or_default();
        self.set_running_status(&task_id, &item_id).await;
        tracing::info!(task_id = %task_id, item_id = %item_id, "task_manager: release worker started");

        if let Some(pid) = &preview_id {
            if let Ok(uuid) = uuid::Uuid::parse_str(pid) {
                let cached = self.preview_cache.lock().await.get(&uuid).cloned();
                if let Some(cached_preview) = cached {
                    if let Some(ref rp) = cached_preview.release_preview {
                        tracing::debug!(
                            task_id = %task_id,
                            item_id = %item_id,
                            preview_id = %pid,
                            to_download = rp.total_download_count,
                            to_delete = rp.total_delete_count,
                            unchanged = rp.total_unchanged_count,
                            download_size = rp.total_download_size,
                            delete_size = rp.total_delete_size,
                            "task_manager: execute release sync with cached preview"
                        );
                    }
                }
            }
        }

        let started_at = self.get_started_at(&task_id).await;
        let max_retries = {
            let settings = read_settings_poison_aware(&self.settings);
            resolve_max_retries(&settings)
        };
        let result = self
            .with_backoff_retry(
                &self.release_semaphore,
                &task_id,
                &cancel_token,
                max_retries,
                || {
                    self.execute_release_phases(
                        &task_id,
                        &item_id,
                        &cancel_token,
                        checksum_action.clone(),
                    )
                },
            )
            .await;
        let is_cancelled = cancel_token.is_cancelled();
        let finished_at = chrono::Utc::now();
        let duration = finished_at
            .signed_duration_since(started_at)
            .num_seconds()
            .max(0) as u64;

        match &result {
            Ok(sync_result) => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: release completed");
                let status = self
                    .settle_release_outcome(
                        &task_id,
                        &item_id,
                        &dock_id,
                        sync_result,
                        checksum_action.as_ref(),
                        finished_at,
                    )
                    .await;
                let _ = self.progress_tx.send(TaskEvent::TaskCompleted {
                    task_id: task_id.clone(),
                    dock_id: dock_id.clone(),
                    item_id: item_id.clone(),
                    // The event reports the persisted status: an unresolved
                    // checksum conflict settles as `awaiting_confirmation`
                    // instead of a legacy `success`. The `checksum_mismatches`
                    // payload is unchanged and still drives the conflict
                    // dialog (T9); `error`/`category` stay empty for the same
                    // reason.
                    status: status.to_string(),
                    duration_secs: duration,
                    files_added: Some(sync_result.files_added as u64),
                    files_modified: Some(sync_result.files_modified as u64),
                    files_deleted: Some(sync_result.files_deleted as u64),
                    error: None,
                    category: None,
                    preview_id: None,
                    preview: None,
                    checksum_mismatches: if sync_result.checksum_mismatches.is_empty() {
                        None
                    } else {
                        Some(sync_result.checksum_mismatches.clone())
                    },
                });
            }
            Err(_) if is_cancelled => {
                tracing::info!(task_id = %task_id, item_id = %item_id, duration_secs = duration, "task_manager: release cancelled");
                self.handle_cancelled_result(&task_id, &item_id, &dock_id, duration)
                    .await;
            }
            Err(e) => {
                tracing::error!(task_id = %task_id, item_id = %item_id, duration_secs = duration, error = %e, "task_manager: release failed");
                self.handle_failed_result(&task_id, &item_id, &dock_id, e, duration, None)
                    .await;
            }
        }
        self.running.lock().await.remove(&task_id);
    }

    #[tracing::instrument(skip(self, cancel_token, checksum_action), fields(task_id = %task_id, item_id = %item_id))]
    async fn execute_release_phases(
        &self,
        task_id: &str,
        item_id: &str,
        cancel_token: &CancellationToken,
        checksum_action: Option<ChecksumAction>,
    ) -> Result<SyncResult, crate::error::SyncError> {
        let item_db: &dyn SyncItemRepository = &*self.item_repo;
        let item = item_db
            .get(item_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching item");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("item not found")))?;

        let repo_db: &dyn GitRepoRepository = &*self.git_repo;
        let repo = repo_db
            .get(&item.repo_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching repo");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("repo not found")))?;

        let dock_db: &dyn DockRepository = &*self.dock_repo;
        let dock = dock_db
            .get(&item.dock_id)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: db operation failed fetching dock");
                crate::error::SyncError::Other(anyhow::anyhow!("db: {}", e))
            })?
            .ok_or_else(|| crate::error::SyncError::Other(anyhow::anyhow!("dock not found")))?;

        let default_proxy = read_settings_poison_aware(&self.settings)
            .default_proxy
            .clone()
            .map(|p| {
                if p.contains("***@") {
                    if let Ok(Some(cred)) = crate::keyring::get_credential("proxy_credential") {
                        return crate::utils::reinject_credential(&p, &cred);
                    }
                }
                p
            });
        let proxy = item.proxy.as_deref().or(default_proxy.as_deref());

        let effective_action = {
            let settings_guard = read_settings_poison_aware(&self.settings);
            let scheduled = settings_guard.scheduled_checksum_action.as_deref();
            resolve_checksum_action(checksum_action, scheduled)
        };

        tracing::debug!(task_id = %task_id, item_id = %item_id, phase = "download", "task_manager: entering download phase");
        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "download".to_string(),
            current: 0,
            total: 1,
        });

        if cancel_token.is_cancelled() {
            return Err(crate::error::SyncError::Other(anyhow::anyhow!("cancelled")));
        }

        let dest_dir = crate::paths::resolve_dest_path(&dock, &repo, &item);
        let filter = item.release_filter.unwrap_or_default();
        let token = self
            .platform_token_repo
            .get_token(&repo.platform)
            .await
            .map_err(|e| {
                tracing::warn!(task_id = %task_id, item_id = %item_id, error = %e, "task_manager: token fetch failed");
                crate::error::SyncError::Other(anyhow::anyhow!("token fetch: {}", e))
            })?;
        let base_url = crate::platform::detection::extract_base_url(&repo.url);
        let progress_tx = self.progress_tx.clone();
        let task_id_clone = task_id.to_string();
        let dock_id_clone = item.dock_id.clone();
        let item_id_clone = item_id.to_string();
        let download_progress_cb: crate::sync::ProgressCallback =
            Box::new(move |current, total| {
                let _ = progress_tx.send(TaskEvent::PhaseChange {
                    task_id: task_id_clone.clone(),
                    dock_id: dock_id_clone.clone(),
                    item_id: item_id_clone.clone(),
                    phase: "download".to_string(),
                    current,
                    total,
                });
            });
        let result = crate::releases::sync_releases(
            &repo.owner,
            &repo.repo,
            &filter,
            &dest_dir,
            proxy,
            effective_action,
            self.quota_tracker.clone(),
            &repo.platform,
            base_url.as_deref(),
            token.as_deref(),
            item.sync_timeout_seconds,
            Some(&download_progress_cb),
        )
        .await?;

        let release_date = result.latest_release_date;

        let _ = self.progress_tx.send(TaskEvent::PhaseChange {
            task_id: task_id.to_string(),
            dock_id: item.dock_id.clone(),
            item_id: item_id.to_string(),
            phase: "download".to_string(),
            current: (result.sync_result.files_added
                + result.sync_result.files_modified
                + result.sync_result.files_deleted) as u64,
            total: (result.sync_result.files_added
                + result.sync_result.files_modified
                + result.sync_result.files_deleted) as u64,
        });

        let release_size = match measure_dir_size(dest_dir.clone()).await {
            Ok(size) => Some(size as i64),
            Err(e) => {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to measure release dir size");
                None
            }
        };
        if let Err(e) = item_db
            .update_status(item_id, "success", None, release_size)
            .await
        {
            tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to update item status to success after release");
        }
        if let Some(date) = &release_date {
            let date_str = date.to_rfc3339();
            if let Err(e) = item_db.update_release_date(item_id, &date_str).await {
                tracing::warn!(error = %e, item_id = %item_id, "task_manager: failed to update release_date");
            }
        }
        Ok(result.sync_result)
    }
}

fn parse_checksum_action(s: &str) -> Option<ChecksumAction> {
    match s {
        "overwrite" => Some(ChecksumAction::Overwrite),
        "keep_existing" => Some(ChecksumAction::KeepExisting),
        "skip_mismatched" => Some(ChecksumAction::SkipMismatched),
        _ => Some(ChecksumAction::SkipMismatched),
    }
}

fn resolve_checksum_action(
    checksum_action: Option<ChecksumAction>,
    scheduled: Option<&str>,
) -> Option<ChecksumAction> {
    checksum_action.or_else(|| scheduled.and_then(parse_checksum_action))
}

/// Action to take for dirty cleanup before sync Phase 1.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum DirtyCleanupAction {
    /// Item is not dirty — no cleanup needed.
    Skip,
    /// Dirty + mirror mode — delete dest path, then clear dirty flag.
    DeletePath,
    /// Dirty + non-mirror mode — warn and keep dirty flag.
    KeepDirtyWarn,
}

/// Decides what cleanup action to take based on dirty and mirror flags.
fn decide_dirty_cleanup(dirty: bool, mirror: bool) -> DirtyCleanupAction {
    if !dirty {
        return DirtyCleanupAction::Skip;
    }
    if mirror {
        DirtyCleanupAction::DeletePath
    } else {
        DirtyCleanupAction::KeepDirtyWarn
    }
}

fn perform_dirty_path_cleanup(
    old_path: Option<String>,
    base_dir: &std::path::Path,
) -> std::io::Result<()> {
    match old_path {
        Some(path) => {
            let p = std::path::Path::new(&path);
            if p.exists() {
                let normalized = crate::paths::normalize_path(p);
                let normalized_base = crate::paths::normalize_path(base_dir);
                if !crate::paths::is_path_descendant(&normalized, &normalized_base) {
                    tracing::warn!(
                        path = %p.display(),
                        base = %base_dir.display(),
                        "task_manager: refusing to remove dirty path outside base directory"
                    );
                    return Ok(());
                }
                std::fs::remove_dir_all(p)
            } else {
                Ok(())
            }
        }
        None => Ok(()),
    }
}

/// Calculates the backoff duration for rate-limit retries.
///
/// When `reset_at` is provided, waits until `reset_at + 1s` from `now`.
/// When `reset_at` is None, uses exponential backoff via `backoff_duration()`
/// (2s, 4s, 8s, ...).
pub(crate) fn calculate_backoff_duration(
    reset_at: Option<DateTime<Utc>>,
    retry_count: u32,
    now: DateTime<Utc>,
) -> std::time::Duration {
    match reset_at {
        Some(reset) if reset > now => {
            let delta = reset - now + chrono::Duration::seconds(1);
            delta.to_std().unwrap_or(backoff_duration(retry_count + 1))
        }
        _ => backoff_duration(retry_count + 1),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_checksum_action_overwrite() {
        assert_eq!(
            parse_checksum_action("overwrite"),
            Some(ChecksumAction::Overwrite)
        );
    }

    #[test]
    fn test_parse_checksum_action_keep_existing() {
        assert_eq!(
            parse_checksum_action("keep_existing"),
            Some(ChecksumAction::KeepExisting)
        );
    }

    #[test]
    fn test_parse_checksum_action_skip_mismatched() {
        assert_eq!(
            parse_checksum_action("skip_mismatched"),
            Some(ChecksumAction::SkipMismatched)
        );
    }

    #[test]
    fn test_parse_checksum_action_invalid_falls_back_to_skip_mismatched() {
        assert_eq!(
            parse_checksum_action("foo"),
            Some(ChecksumAction::SkipMismatched)
        );
    }

    #[test]
    fn test_resolve_checksum_action_uses_passed_action_first() {
        let result =
            resolve_checksum_action(Some(ChecksumAction::Overwrite), Some("skip_mismatched"));
        assert_eq!(result, Some(ChecksumAction::Overwrite));
    }

    #[test]
    fn test_resolve_checksum_action_falls_back_to_scheduled() {
        let result = resolve_checksum_action(None, Some("keep_existing"));
        assert_eq!(result, Some(ChecksumAction::KeepExisting));
    }

    #[test]
    fn test_resolve_checksum_action_none_when_no_scheduled() {
        let result = resolve_checksum_action(None, None);
        assert_eq!(result, None);
    }

    #[test]
    fn test_resolve_checksum_action_invalid_scheduled_falls_back_to_skip() {
        let result = resolve_checksum_action(None, Some("invalid_value"));
        assert_eq!(result, Some(ChecksumAction::SkipMismatched));
    }

    #[test]
    fn test_decide_dirty_cleanup_skip_when_not_dirty() {
        let action = decide_dirty_cleanup(false, true);
        assert_eq!(action, DirtyCleanupAction::Skip);
    }

    #[test]
    fn test_decide_dirty_cleanup_skip_when_not_dirty_non_mirror() {
        let action = decide_dirty_cleanup(false, false);
        assert_eq!(action, DirtyCleanupAction::Skip);
    }

    #[test]
    fn test_decide_dirty_cleanup_delete_when_dirty_and_mirror() {
        let action = decide_dirty_cleanup(true, true);
        assert_eq!(action, DirtyCleanupAction::DeletePath);
    }

    #[test]
    fn test_decide_dirty_cleanup_keep_when_dirty_and_non_mirror() {
        let action = decide_dirty_cleanup(true, false);
        assert_eq!(action, DirtyCleanupAction::KeepDirtyWarn);
    }

    #[test]
    fn test_perform_dirty_path_cleanup_deletes_existing_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let test_dir = tmp.path().join("cleanup_target");
        std::fs::create_dir(&test_dir).unwrap();
        std::fs::write(test_dir.join("file.txt"), "content").unwrap();

        perform_dirty_path_cleanup(Some(test_dir.to_string_lossy().to_string()), tmp.path())
            .unwrap();
        assert!(!test_dir.exists());
    }

    #[test]
    fn test_perform_dirty_path_cleanup_succeeds_when_dir_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let non_existent = tmp.path().join("does_not_exist");

        perform_dirty_path_cleanup(Some(non_existent.to_string_lossy().to_string()), tmp.path())
            .unwrap();
    }

    #[test]
    fn test_perform_dirty_path_cleanup_fails_on_non_dir() {
        let tmp = tempfile::tempdir().unwrap();
        let file_path = tmp.path().join("not_a_dir.txt");
        std::fs::write(&file_path, "hello").unwrap();

        let result =
            perform_dirty_path_cleanup(Some(file_path.to_string_lossy().to_string()), tmp.path());
        assert!(result.is_err());
    }

    #[test]
    fn test_perform_dirty_path_cleanup_none_skips() {
        let tmp = tempfile::tempdir().unwrap();
        let result = perform_dirty_path_cleanup(None, tmp.path());
        assert!(result.is_ok());
    }

    #[test]
    fn test_perform_dirty_path_cleanup_refuses_outside_base() {
        let tmp = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let test_dir = outside.path().join("cleanup_target");
        std::fs::create_dir(&test_dir).unwrap();
        std::fs::write(test_dir.join("file.txt"), "content").unwrap();

        perform_dirty_path_cleanup(Some(test_dir.to_string_lossy().to_string()), tmp.path())
            .unwrap();
        assert!(test_dir.exists());
        std::fs::remove_dir_all(outside.path()).ok();
    }

    #[test]
    fn test_task_phase_executing_equals_itself() {
        assert_eq!(TaskPhase::Executing, TaskPhase::Executing);
    }

    #[test]
    fn test_task_phase_backoff_equals_itself() {
        assert_eq!(TaskPhase::Backoff, TaskPhase::Backoff);
    }

    #[test]
    fn test_task_phase_executing_not_equal_backoff() {
        assert_ne!(TaskPhase::Executing, TaskPhase::Backoff);
    }

    #[test]
    fn test_calculate_backoff_with_reset_at_future() {
        let now = Utc::now();
        let reset_at = now + chrono::Duration::seconds(60);
        let duration = calculate_backoff_duration(Some(reset_at), 0, now);
        assert_eq!(duration, std::time::Duration::from_secs(61));
    }

    #[test]
    fn test_calculate_backoff_with_reset_at_past_uses_exponential() {
        let now = Utc::now();
        let reset_at = now - chrono::Duration::seconds(10);
        let duration = calculate_backoff_duration(Some(reset_at), 0, now);
        assert_eq!(duration, std::time::Duration::from_secs(2));
    }

    #[test]
    fn test_calculate_backoff_without_reset_at_exponential() {
        let now = Utc::now();
        let duration = calculate_backoff_duration(None, 0, now);
        assert_eq!(duration, std::time::Duration::from_secs(2));

        let duration = calculate_backoff_duration(None, 1, now);
        assert_eq!(duration, std::time::Duration::from_secs(4));

        let duration = calculate_backoff_duration(None, 2, now);
        assert_eq!(duration, std::time::Duration::from_secs(8));

        let duration = calculate_backoff_duration(None, 3, now);
        assert_eq!(duration, std::time::Duration::from_secs(16));
    }

    #[test]
    fn test_calculate_backoff_reset_at_just_one_second_ahead() {
        let now = Utc::now();
        let reset_at = now + chrono::Duration::seconds(1);
        let duration = calculate_backoff_duration(Some(reset_at), 0, now);
        assert_eq!(duration, std::time::Duration::from_secs(2));
    }

    #[test]
    fn test_calculate_backoff_reset_at_far_future_ignores_retry_count() {
        let now = Utc::now();
        let reset_at = now + chrono::Duration::seconds(300);
        let duration = calculate_backoff_duration(Some(reset_at), 5, now);
        assert_eq!(duration, std::time::Duration::from_secs(301));
    }

    #[test]
    fn test_resolve_max_retries_none_falls_back_3() {
        let settings = Settings::from_map(&HashMap::new()).unwrap();
        assert_eq!(resolve_max_retries(&settings), 3);
    }

    #[test]
    fn test_resolve_max_retries_zero_falls_back_3() {
        let mut map = HashMap::new();
        map.insert("max_retry_attempts".to_string(), "0".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_max_retries(&settings), 3);
    }

    #[test]
    fn test_resolve_max_retries_5_returns_5() {
        let mut map = HashMap::new();
        map.insert("max_retry_attempts".to_string(), "5".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_max_retries(&settings), 5);
    }

    #[test]
    fn test_resolve_disk_threshold_zero_falls_back_1() {
        let mut map = HashMap::new();
        map.insert("disk_space_threshold_gb".to_string(), "0".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_disk_threshold_gb(&settings), 1);
    }

    #[test]
    fn test_resolve_disk_threshold_5_returns_5() {
        let mut map = HashMap::new();
        map.insert("disk_space_threshold_gb".to_string(), "5".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_disk_threshold_gb(&settings), 5);
    }

    #[test]
    fn test_resolve_mass_deletion_threshold_out_of_range_falls_back_50() {
        let mut map = HashMap::new();
        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "0".to_string(),
        );
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_mass_deletion_threshold_percent(&settings), 50);

        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "101".to_string(),
        );
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_mass_deletion_threshold_percent(&settings), 50);
    }

    #[test]
    fn test_resolve_mass_deletion_threshold_1_and_100_pass_through() {
        let mut map = HashMap::new();
        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "1".to_string(),
        );
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_mass_deletion_threshold_percent(&settings), 1);

        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "100".to_string(),
        );
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_mass_deletion_threshold_percent(&settings), 100);
    }

    #[test]
    fn test_resolve_mass_deletion_threshold_80_returns_80() {
        let mut map = HashMap::new();
        map.insert(
            "mass_deletion_threshold_percent".to_string(),
            "80".to_string(),
        );
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_mass_deletion_threshold_percent(&settings), 80);
    }

    #[test]
    fn test_is_cache_expired_within_ttl() {
        let now = Utc::now();
        let paused_at = now - chrono::Duration::days(3);
        assert!(!is_cache_expired(paused_at, 7, now));
    }

    #[test]
    fn test_is_cache_expired_at_ttl() {
        let now = Utc::now();
        let paused_at = now - chrono::Duration::days(7);
        assert!(is_cache_expired(paused_at, 7, now));
    }

    #[test]
    fn test_is_cache_expired_past_ttl() {
        let now = Utc::now();
        let paused_at = now - chrono::Duration::days(10);
        assert!(is_cache_expired(paused_at, 7, now));
    }

    #[test]
    fn test_is_cache_expired_zero_ttl_never_expires() {
        let now = Utc::now();
        let paused_at = now - chrono::Duration::days(365);
        assert!(!is_cache_expired(paused_at, 0, now));
    }

    #[test]
    fn test_resolve_sync_timeout_none_returns_none() {
        let settings = Settings::from_map(&HashMap::new()).unwrap();
        assert_eq!(resolve_sync_timeout(&settings), None);
    }

    #[test]
    fn test_resolve_sync_timeout_zero_returns_none() {
        let mut map = HashMap::new();
        map.insert("sync_timeout_minutes".to_string(), "0".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(resolve_sync_timeout(&settings), None);
    }

    #[test]
    fn test_resolve_sync_timeout_30_returns_30_minutes() {
        let mut map = HashMap::new();
        map.insert("sync_timeout_minutes".to_string(), "30".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(
            resolve_sync_timeout(&settings),
            Some(std::time::Duration::from_secs(30 * 60))
        );
    }

    #[test]
    fn test_resolve_sync_timeout_120_returns_2_hours() {
        let mut map = HashMap::new();
        map.insert("sync_timeout_minutes".to_string(), "120".to_string());
        let settings = Settings::from_map(&map).unwrap();
        assert_eq!(
            resolve_sync_timeout(&settings),
            Some(std::time::Duration::from_secs(120 * 60))
        );
    }

    #[test]
    fn test_is_retryable_error_network_is_retryable() {
        let e = crate::error::SyncError::Network("connection refused".to_string());
        assert!(is_retryable_error(&e));
    }

    #[test]
    fn test_is_retryable_error_api_rate_limit_is_retryable() {
        let e = crate::error::SyncError::ApiRateLimit { reset_at: None };
        assert!(is_retryable_error(&e));
    }

    #[test]
    fn test_is_retryable_error_auth_is_not_retryable() {
        let e = crate::error::SyncError::Auth("invalid token".to_string());
        assert!(!is_retryable_error(&e));
    }

    #[test]
    fn test_is_retryable_error_not_found_is_not_retryable() {
        let e = crate::error::SyncError::NotFound("repo missing".to_string());
        assert!(!is_retryable_error(&e));
    }

    #[test]
    fn test_is_retryable_error_git_error_is_not_retryable() {
        let e = crate::error::SyncError::GitError("merge conflict".to_string());
        assert!(!is_retryable_error(&e));
    }

    #[test]
    fn test_is_retryable_error_timeout_is_retryable() {
        let e = crate::error::SyncError::Timeout { minutes: 30 };
        assert!(is_retryable_error(&e));
    }

    #[test]
    fn test_backoff_duration_zero_returns_zero() {
        assert_eq!(backoff_duration(0), std::time::Duration::ZERO);
    }

    #[test]
    fn test_backoff_duration_one_returns_2s() {
        assert_eq!(backoff_duration(1), std::time::Duration::from_secs(2));
    }

    #[test]
    fn test_backoff_duration_two_returns_4s() {
        assert_eq!(backoff_duration(2), std::time::Duration::from_secs(4));
    }

    #[test]
    fn test_backoff_duration_three_returns_8s() {
        assert_eq!(backoff_duration(3), std::time::Duration::from_secs(8));
    }

    #[test]
    fn test_backoff_duration_four_returns_16s() {
        assert_eq!(backoff_duration(4), std::time::Duration::from_secs(16));
    }

    #[test]
    fn test_backoff_duration_large_attempt_no_overflow() {
        let dur = backoff_duration(64);
        assert!(dur.as_secs() > 0);
    }

    #[test]
    fn test_should_retry_retryable_within_max() {
        let e = crate::error::SyncError::Network("timeout".to_string());
        assert!(should_retry(&e, 0, 3));
        assert!(should_retry(&e, 1, 3));
        assert!(should_retry(&e, 2, 3));
    }

    #[test]
    fn test_should_retry_retryable_at_max_returns_false() {
        let e = crate::error::SyncError::Network("timeout".to_string());
        assert!(!should_retry(&e, 3, 3));
    }

    #[test]
    fn test_should_retry_non_retryable_returns_false() {
        let e = crate::error::SyncError::Auth("bad token".to_string());
        assert!(!should_retry(&e, 0, 3));
    }

    #[test]
    fn test_path_dedup_different_items_same_repo_not_blocked() {
        let cancel_token = CancellationToken::new();
        let now = Utc::now();

        let make_task = |item_id: &str, task_id: &str| RunningTask {
            item_id: item_id.to_string(),
            dock_id: String::from("test-dock"),
            cancel_token: cancel_token.clone(),
            started_at: now,
            task_id: task_id.to_string(),
            task_source: TaskSource::Manual,
            phase: TaskPhase::Executing,
            backoff_retry_count: 0,
            semaphore_kind: SemaphoreKind::Git,
        };

        let task_a = make_task("item-a", "task-1");
        let task_b = make_task("item-b", "task-2");

        let mut running: HashMap<String, RunningTask> = HashMap::new();
        running.insert("task-1".to_string(), task_a);
        running.insert("task-2".to_string(), task_b);

        assert!(running.values().any(|t| t.item_id == "item-a"));
        assert!(running.values().any(|t| t.item_id == "item-b"));
        assert_eq!(running.len(), 2);

        let dedup_check = |id: &str| running.values().any(|t| t.item_id == id);
        assert!(dedup_check("item-a"), "item-a should be running");
        assert!(dedup_check("item-b"), "item-b should be running");
        assert!(
            !dedup_check("item-c"),
            "item-c should not be running — dedup check must reject unknown items"
        );

        let dup_for_a = make_task("item-a", "task-3");
        assert!(
            running.values().any(|t| t.item_id == dup_for_a.item_id),
            "duplicate item-a must be detected as already running (would be blocked)"
        );
        let dup_for_b = make_task("item-b", "task-4");
        assert!(
            running.values().any(|t| t.item_id == dup_for_b.item_id),
            "duplicate item-b must be detected as already running (would be blocked)"
        );
    }

    #[test]
    fn test_effective_max_concurrency_normal() {
        let now = 1000u64;
        let result = compute_effective_max_concurrency(4, false, 0, now);
        assert_eq!(result, 4);
    }

    #[test]
    fn test_effective_max_concurrency_high_load_only() {
        let now = 1000u64;
        let result = compute_effective_max_concurrency(4, true, 0, now);
        assert_eq!(result, 2);
    }

    #[test]
    fn test_effective_max_concurrency_frontend_active_only() {
        let now = 1000u64;
        let last_activity = now - 10;
        let result = compute_effective_max_concurrency(4, false, last_activity, now);
        assert_eq!(result, 2);
    }

    #[test]
    fn test_effective_max_concurrency_both_high_load_and_frontend_active() {
        let now = 1000u64;
        let last_activity = now - 10;
        let result = compute_effective_max_concurrency(4, true, last_activity, now);
        assert_eq!(result, 2, "both conditions should use min(), not product");
    }

    #[test]
    fn test_exception_summary_license_removed_uses_removed_wording() {
        let exception = crate::error::SyncException::LicenseTypeChange {
            old_type: "MIT".to_string(),
            new_type: crate::license::LICENSE_TYPE_REMOVED_MARK.to_string(),
            file: "LICENSE".to_string(),
            severity: crate::error::ExceptionSeverity::Critical,
        };
        assert_eq!(
            exception_summary(&exception),
            "license file removed (previously MIT) (LICENSE)"
        );
    }

    #[test]
    fn test_exception_summary_license_type_change_wording_unchanged() {
        let exception = crate::error::SyncException::LicenseTypeChange {
            old_type: "MIT".to_string(),
            new_type: "Apache-2.0".to_string(),
            file: "LICENSE".to_string(),
            severity: crate::error::ExceptionSeverity::Critical,
        };
        assert_eq!(
            exception_summary(&exception),
            "license type changed from MIT to Apache-2.0 (LICENSE)"
        );
    }
}
