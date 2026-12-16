//! Integration tests for the per-repository storage snapshot
//! (`repo_storage_snapshots`): what `collect_repo_snapshot` records, when the
//! stats cache task and the disk snapshot call it, and how a failed write is
//! reported.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use repoharbor_core::db::repository::RepoStorageSnapshotRepo;
use repoharbor_core::error::DbError;
use repoharbor_core::models::{NewSyncItem, RepoStorageSnapshot, StorageSnapshot};
use repoharbor_core::repository::RepoStorageSnapshotRepository;
use repoharbor_server::routes;
use repoharbor_server::snapshot::{
    collect_repo_snapshot, collect_snapshot_at_startup, collect_stats_cache,
};
use repoharbor_server::state::AppState;
use std::collections::BTreeMap;
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tower::ServiceExt;
use tracing_subscriber::prelude::*;

/// Two docks and two repositories forming three combinations: `(repo-1,
/// dock-a)` holds a source item of 1000 bytes and a release item of 2000
/// bytes, `(repo-1, dock-b)` and `(repo-2, dock-b)` hold one source item of
/// 700 and 500 bytes.
struct SampleData {
    dock_a: String,
    dock_b: String,
    repo_1: String,
    repo_2: String,
    source_1a: String,
    release_1a: String,
    source_1b: String,
    source_2b: String,
    /// Keeps the dock directories alive while a disk snapshot walks them.
    _dock_dirs: [tempfile::TempDir; 2],
}

impl SampleData {
    async fn create(state: &AppState) -> Self {
        let dock_dirs = [tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap()];
        let [dir_a, dir_b] = &dock_dirs;
        let dock_a = state
            .dock_repo
            .create("dock-a", dir_a.path().to_str().unwrap(), "{owner}/{repo}")
            .await
            .unwrap()
            .id;
        let dock_b = state
            .dock_repo
            .create("dock-b", dir_b.path().to_str().unwrap(), "{owner}/{repo}")
            .await
            .unwrap()
            .id;
        let repo_1 = state
            .git_repo
            .create("https://github.com/owner-1/repo-1", &[])
            .await
            .unwrap()
            .id;
        let repo_2 = state
            .git_repo
            .create("https://github.com/owner-2/repo-2", &[])
            .await
            .unwrap()
            .id;

        Self {
            source_1a: create_sized_item(state, &repo_1, &dock_a, "source", 1000).await,
            release_1a: create_sized_item(state, &repo_1, &dock_a, "release", 2000).await,
            source_1b: create_sized_item(state, &repo_1, &dock_b, "source", 700).await,
            source_2b: create_sized_item(state, &repo_2, &dock_b, "source", 500).await,
            dock_a,
            dock_b,
            repo_1,
            repo_2,
            _dock_dirs: dock_dirs,
        }
    }

    fn combo(&self, repo: &str, dock: &str) -> (String, String) {
        (repo.to_string(), dock.to_string())
    }

    /// `storage_size` of every combination before any change.
    fn sizes(&self) -> BTreeMap<(String, String), i64> {
        [
            (self.combo(&self.repo_1, &self.dock_a), 3000),
            (self.combo(&self.repo_1, &self.dock_b), 700),
            (self.combo(&self.repo_2, &self.dock_b), 500),
        ]
        .into_iter()
        .collect()
    }
}

/// Creates a sync item of `item_type` whose last sync measured `size` bytes.
async fn create_sized_item(
    state: &AppState,
    repo_id: &str,
    dock_id: &str,
    item_type: &str,
    size: i64,
) -> String {
    let item = state
        .sync_item_repo
        .create(NewSyncItem {
            repo_id: repo_id.to_string(),
            dock_id: dock_id.to_string(),
            item_type: item_type.to_string(),
            branch: "main".to_string(),
            source_path: "/".to_string(),
            mirror: true,
            proxy: None,
            exclude_patterns: vec![],
            release_filter: None,
            local_path_override: None,
            sync_frequency: None,
            dirty: false,
            dirty_old_path: None,
            sync_timeout_seconds: None,
        })
        .await
        .unwrap();
    state
        .sync_item_repo
        .update_status(&item.id, "success", None, Some(size))
        .await
        .unwrap();
    item.id
}

fn utc_today() -> String {
    chrono::Utc::now()
        .date_naive()
        .format("%Y-%m-%d")
        .to_string()
}

fn utc_days_ago(days: i64) -> String {
    (chrono::Utc::now().date_naive() - chrono::Duration::days(days))
        .format("%Y-%m-%d")
        .to_string()
}

/// Every row recorded on `date`.
async fn rows_on(state: &AppState, date: &str) -> Vec<RepoStorageSnapshot> {
    state
        .repo_storage_snapshot_repo
        .query_range(date, date)
        .await
        .unwrap()
}

/// `storage_size` by `(repo_id, dock_id)`, after checking that `rows` hold
/// exactly one row per combination.
fn one_size_per_combination(rows: &[RepoStorageSnapshot]) -> BTreeMap<(String, String), i64> {
    let sizes: BTreeMap<(String, String), i64> = rows
        .iter()
        .map(|row| ((row.repo_id.clone(), row.dock_id.clone()), row.storage_size))
        .collect();
    assert_eq!(
        rows.len(),
        sizes.len(),
        "each combination has exactly one row: {rows:?}"
    );
    sizes
}

/// `storage_size` by `(repo_id, dock_id)` as the ranking endpoint reports it.
async fn fetch_top_repo_sizes(
    state: &Arc<AppState>,
) -> (StatusCode, BTreeMap<(String, String), i64>) {
    let response = routes::create_router(state.clone())
        .oneshot(
            Request::builder()
                .uri("/api/stats/storage-top-repos?limit=1000")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    let status = response.status();
    let body = axum::body::to_bytes(response.into_body(), usize::MAX)
        .await
        .unwrap();
    let sizes = serde_json::from_slice::<Vec<serde_json::Value>>(&body)
        .unwrap()
        .into_iter()
        .map(|row| {
            (
                (
                    row["repo_id"].as_str().unwrap().to_string(),
                    row["dock_id"].as_str().unwrap().to_string(),
                ),
                row["storage_size"].as_i64().unwrap(),
            )
        })
        .collect();
    (status, sizes)
}

/// GR-04: the stats cache task, whose first round runs five seconds after
/// startup, records today's rows — one per combination, sized like the ranking.
#[tokio::test]
async fn gr04_stats_cache_round_records_one_row_per_combination_for_today() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;

    collect_stats_cache(&state).await;

    let today = utc_today();
    let rows = rows_on(&state, &today).await;
    let sizes = one_size_per_combination(&rows);
    assert_eq!(sizes, data.sizes(), "every combination is recorded once");

    let row = &rows[0];
    assert!(
        row.created_at.starts_with(&today),
        "created_at is a UTC timestamp of the snapshot day: {}",
        row.created_at
    );
    let repo1_dock_a = rows
        .iter()
        .find(|row| row.repo_id == data.repo_1 && row.dock_id == data.dock_a)
        .unwrap();
    assert_eq!(
        (repo1_dock_a.source_size, repo1_dock_a.release_size),
        (1000, 2000),
        "the item types are recorded as their own columns"
    );

    // The snapshot measures the same figure as the ranking, so a growth
    // computed from it starts where the ranking stands.
    let (status, ranking_sizes) = fetch_top_repo_sizes(&state).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(ranking_sizes, sizes);
}

/// GR-05: collecting again on the same day updates the rows whose sizes
/// changed and still leaves exactly one row per combination.
#[tokio::test]
async fn gr05_recollecting_on_the_same_day_updates_rows_without_duplicates() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    collect_repo_snapshot(&state).await;

    state
        .sync_item_repo
        .update_storage_size(&data.source_2b, 900)
        .await
        .unwrap();
    state
        .sync_item_repo
        .update_storage_size(&data.release_1a, 1500)
        .await
        .unwrap();

    collect_repo_snapshot(&state).await;

    let mut expected = data.sizes();
    expected.insert(data.combo(&data.repo_2, &data.dock_b), 900);
    expected.insert(data.combo(&data.repo_1, &data.dock_a), 2500);
    let rows = rows_on(&state, &utc_today()).await;
    assert_eq!(one_size_per_combination(&rows), expected);
}

/// GR-06: a combination whose sync items were all deleted or moved away
/// loses its row for the day; the other combinations keep theirs.
#[tokio::test]
async fn gr06_vanished_combinations_disappear_from_todays_rows() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    collect_repo_snapshot(&state).await;
    assert_eq!(
        one_size_per_combination(&rows_on(&state, &utc_today()).await),
        data.sizes()
    );

    state.sync_item_repo.delete(&data.source_2b).await.unwrap();
    state
        .sync_item_repo
        .move_item(&data.source_1b, &data.dock_a, false)
        .await
        .unwrap();

    collect_repo_snapshot(&state).await;

    // `(repo-2, dock-b)` is gone and `(repo-1, dock-b)` moved into
    // `(repo-1, dock-a)`, which now holds all three of its items.
    let expected = [(data.combo(&data.repo_1, &data.dock_a), 1000 + 2000 + 700)]
        .into_iter()
        .collect();
    let rows = rows_on(&state, &utc_today()).await;
    assert_eq!(one_size_per_combination(&rows), expected);
}

/// GR-07: a collection deletes the rows older than 90 days and keeps the rest.
#[tokio::test]
async fn gr07_collection_deletes_rows_older_than_90_days() {
    let state = common::setup_test_state().await;
    let (day_91, day_90, day_89) = (utc_days_ago(91), utc_days_ago(90), utc_days_ago(89));
    for date in [&day_91, &day_90, &day_89] {
        state
            .repo_storage_snapshot_repo
            .replace_date(date, vec![history_row(date, "repo-history", 1)])
            .await
            .unwrap();
    }

    collect_repo_snapshot(&state).await;

    let dates: Vec<String> = state
        .repo_storage_snapshot_repo
        .query_range("2000-01-01", &utc_days_ago(1))
        .await
        .unwrap()
        .into_iter()
        .map(|row| row.snapshot_date)
        .collect();
    assert!(
        !dates.contains(&day_91),
        "the row from 91 days ago is deleted: {dates:?}"
    );
    assert!(
        dates.contains(&day_90),
        "the cutoff day itself is kept: {dates:?}"
    );
    assert!(
        dates.contains(&day_89),
        "the row from 89 days ago is kept: {dates:?}"
    );
}

/// A row written by hand for a repository that no longer exists.
fn history_row(date: &str, repo_id: &str, size: i64) -> RepoStorageSnapshot {
    RepoStorageSnapshot {
        id: 0,
        snapshot_date: date.to_string(),
        repo_id: repo_id.to_string(),
        dock_id: "dock-history".to_string(),
        storage_size: size,
        source_size: size,
        release_size: 0,
        created_at: format!("{date} 00:00:00"),
    }
}

/// GR-08: when the write fails, one `snapshot:` warning with an `error`
/// field is logged, the day keeps its previous rows and the ranking still
/// answers.
#[tokio::test]
async fn gr08_write_failure_is_logged_and_keeps_the_previous_rows() {
    let mut state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    collect_repo_snapshot(&state).await;
    state
        .sync_item_repo
        .update_storage_size(&data.source_1a, 5000)
        .await
        .unwrap();
    // The failing repository replaces the state's own, so the rows are read
    // through a separate reader on the same database.
    let reader = RepoStorageSnapshotRepo::new(state.db.clone());
    Arc::get_mut(&mut state)
        .expect("the test state is not shared yet")
        .repo_storage_snapshot_repo = Arc::new(WriteFailingRepo);

    let logs = LogCapture::default();
    let _log_guard = logs.install();
    collect_repo_snapshot(&state).await;
    drop(_log_guard);

    let warnings: Vec<CapturedLog> = logs
        .take()
        .into_iter()
        .filter(|log| {
            log.level == tracing::Level::WARN && log.target == "repoharbor_server::snapshot"
        })
        .collect();
    assert_eq!(warnings.len(), 1, "exactly one warning: {warnings:?}");
    let warning = &warnings[0];
    assert_eq!(
        warning.message,
        "snapshot: failed to write per-repository snapshot"
    );
    assert!(
        warning.fields["error"].contains("injected write failure"),
        "the error is a structured field: {:?}",
        warning.fields
    );
    assert_eq!(warning.fields["snapshot_date"], utc_today());
    assert_eq!(warning.fields["row_count"], "3");

    let rows = reader
        .query_range(&utc_today(), &utc_today())
        .await
        .unwrap();
    assert_eq!(
        one_size_per_combination(&rows),
        data.sizes(),
        "the day keeps the rows of the last successful collection"
    );
    let (status, _) = fetch_top_repo_sizes(&state).await;
    assert_eq!(status, StatusCode::OK);
}

/// Stands in for a database that rejects every write of the snapshot table.
struct WriteFailingRepo;

#[async_trait::async_trait]
impl RepoStorageSnapshotRepository for WriteFailingRepo {
    async fn replace_date(
        &self,
        _date: &str,
        _rows: Vec<RepoStorageSnapshot>,
    ) -> Result<(), DbError> {
        Err(DbError::Validation("injected write failure".to_string()))
    }

    async fn query_range(
        &self,
        _from_date: &str,
        _to_date: &str,
    ) -> Result<Vec<RepoStorageSnapshot>, DbError> {
        Ok(Vec::new())
    }

    async fn latest_date(&self) -> Result<Option<String>, DbError> {
        Ok(None)
    }

    async fn delete_before_date(&self, _date: &str) -> Result<u64, DbError> {
        Ok(0)
    }
}

/// GR-09: while scheduling is paused the stats cache task leaves today's
/// rows untouched; a manual disk scan still brings them up to date.
#[tokio::test]
async fn gr09_paused_scheduler_leaves_the_refresh_to_the_manual_scan() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    collect_repo_snapshot(&state).await;
    state
        .sync_item_repo
        .update_storage_size(&data.source_1a, 4000)
        .await
        .unwrap();

    state.is_paused.store(true, Ordering::SeqCst);
    collect_stats_cache(&state).await;
    let today = utc_today();
    assert_eq!(
        one_size_per_combination(&rows_on(&state, &today).await),
        data.sizes(),
        "a paused stats cache round does not refresh today's rows"
    );

    // The "scan disk" button: the endpoint runs `collect_snapshot` in the
    // background, whatever the scheduling state is.
    let response = routes::create_router(state.clone())
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/stats/storage-snapshot")
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::ACCEPTED);
    wait_for_disk_snapshot(&state).await;

    let mut expected = data.sizes();
    expected.insert(data.combo(&data.repo_1, &data.dock_a), 4000 + 2000);
    assert_eq!(
        one_size_per_combination(&rows_on(&state, &today).await),
        expected,
        "the finished manual scan records the new size"
    );
}

/// Waits until the background disk snapshot of `state` has completed a round.
async fn wait_for_disk_snapshot(state: &AppState) {
    let deadline = Instant::now() + Duration::from_secs(10);
    while state.last_snapshot_at.lock().unwrap().is_none() {
        assert!(
            Instant::now() < deadline,
            "the background disk snapshot did not complete"
        );
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// While a manual disk scan holds `snapshot_in_progress`, the stats cache
/// round refreshes the cache but not today's per-repository rows, so two
/// write transactions never collide.
#[tokio::test]
async fn stats_cache_round_skips_the_rows_while_a_disk_scan_is_in_progress() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    collect_repo_snapshot(&state).await;
    state
        .sync_item_repo
        .update_storage_size(&data.source_1a, 4000)
        .await
        .unwrap();

    state.snapshot_in_progress.store(true, Ordering::SeqCst);
    collect_stats_cache(&state).await;

    assert_eq!(
        one_size_per_combination(&rows_on(&state, &utc_today()).await),
        data.sizes(),
        "today's rows are left to the running disk scan"
    );
    let cache = state
        .storage_stats_cache_repo
        .get_latest()
        .await
        .unwrap()
        .unwrap();
    assert_eq!(cache.sync_items_size, 3000 - 1000 + 4000 + 700 + 500);
}

/// A size no real collection writes, to tell a stored row from a collected one.
const SENTINEL_SIZE: i64 = -7;

/// Stores a global row and one row per dock for `date`, the way a completed
/// disk snapshot does, with sentinel sizes.
async fn seed_disk_snapshot(state: &AppState, data: &SampleData, date: &str) {
    for dock_id in [None, Some(data.dock_a.clone()), Some(data.dock_b.clone())] {
        state
            .storage_snapshot_repo
            .upsert(StorageSnapshot {
                id: 0,
                dock_id,
                snapshot_date: date.to_string(),
                dock_path_size: SENTINEL_SIZE,
                sync_items_size: SENTINEL_SIZE,
                source_size: 0,
                release_size: 0,
                files_count: 0,
                sync_items_count: 0,
                created_at: format!("{date} 12:00:00"),
            })
            .await
            .unwrap();
    }
}

/// Asserts that a disk snapshot of today (UTC) was collected: a global row
/// and one row per dock, sized from the sync items rather than seeded.
async fn assert_disk_snapshot_of_today(state: &AppState, data: &SampleData) {
    let today = utc_today();
    let global = state
        .storage_snapshot_repo
        .latest_snapshot(None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(global.snapshot_date, today, "today's global row");
    assert_eq!(global.sync_items_size, 3000 + 700 + 500);
    for dock_id in [&data.dock_a, &data.dock_b] {
        let row = state
            .storage_snapshot_repo
            .latest_snapshot(Some(dock_id))
            .await
            .unwrap()
            .unwrap();
        assert_eq!(row.snapshot_date, today, "today's row of dock {dock_id}");
    }
}

/// L0-01: the newest stored snapshot predates today, so the startup check
/// records today's global row and per-dock rows.
#[tokio::test]
async fn l0_01_startup_check_records_today_when_the_newest_snapshot_is_older() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    for days in [2, 1] {
        seed_disk_snapshot(&state, &data, &utc_days_ago(days)).await;
    }

    collect_snapshot_at_startup(&state).await;

    assert_disk_snapshot_of_today(&state, &data).await;
}

/// L0-02: today's rows already exist, so the startup check collects nothing
/// and leaves them untouched.
#[tokio::test]
async fn l0_02_startup_check_skips_when_today_is_already_recorded() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    seed_disk_snapshot(&state, &data, &utc_today()).await;

    collect_snapshot_at_startup(&state).await;

    let global = state
        .storage_snapshot_repo
        .latest_snapshot(None)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(
        global.sync_items_size, SENTINEL_SIZE,
        "today's stored global row was not rewritten"
    );
    assert!(
        state.last_snapshot_at.lock().unwrap().is_none(),
        "no collection ran"
    );
}

/// L0-03: an empty database behaves as before — the startup check collects
/// the first snapshot.
#[tokio::test]
async fn l0_03_startup_check_records_the_first_snapshot_on_an_empty_database() {
    let state = common::setup_test_state().await;
    let data = SampleData::create(&state).await;
    assert!(!state
        .storage_snapshot_repo
        .has_any_snapshot()
        .await
        .unwrap());

    collect_snapshot_at_startup(&state).await;

    assert_disk_snapshot_of_today(&state, &data).await;
}

/// Every `tracing` event emitted on the thread the capture is installed on.
#[derive(Clone, Default)]
struct LogCapture(Arc<Mutex<Vec<CapturedLog>>>);

#[derive(Debug)]
struct CapturedLog {
    level: tracing::Level,
    target: String,
    message: String,
    fields: BTreeMap<String, String>,
}

impl LogCapture {
    /// Captures the events of the current thread until the guard is dropped.
    fn install(&self) -> tracing::subscriber::DefaultGuard {
        tracing::subscriber::set_default(tracing_subscriber::registry().with(self.clone()))
    }

    fn take(&self) -> Vec<CapturedLog> {
        std::mem::take(&mut self.0.lock().unwrap())
    }
}

impl<S> tracing_subscriber::Layer<S> for LogCapture
where
    S: tracing::Subscriber + for<'a> tracing_subscriber::registry::LookupSpan<'a>,
{
    fn on_event(
        &self,
        event: &tracing::Event<'_>,
        _ctx: tracing_subscriber::layer::Context<'_, S>,
    ) {
        let mut collector = FieldCollector::default();
        event.record(&mut collector);
        self.0.lock().unwrap().push(CapturedLog {
            level: *event.metadata().level(),
            target: event.metadata().target().to_string(),
            message: collector.message,
            fields: collector.fields,
        });
    }
}

#[derive(Default)]
struct FieldCollector {
    message: String,
    fields: BTreeMap<String, String>,
}

impl tracing::field::Visit for FieldCollector {
    fn record_str(&mut self, field: &tracing::field::Field, value: &str) {
        self.store(field.name(), value.to_string());
    }

    fn record_debug(&mut self, field: &tracing::field::Field, value: &dyn std::fmt::Debug) {
        self.store(field.name(), format!("{value:?}"));
    }
}

impl FieldCollector {
    fn store(&mut self, name: &str, value: String) {
        if name == "message" {
            // A message recorded through `Debug` carries surrounding quotes.
            self.message = value.trim_matches('"').to_string();
        } else {
            self.fields.insert(name.to_string(), value);
        }
    }
}
