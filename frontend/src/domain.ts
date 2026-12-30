export interface GitRepository {
  id: string; url: string; protocol: string; platform: string;
  owner: string; repo: string;
  repo_created_at: string | null; repo_updated_at: string | null;
  created_at: string;
}

/**
 * The fleet (collection) membership of a repository, as the repository
 * detail endpoint reports it: the direct collections only, flattened
 * (design §4.2). Mirrors the payload shape exactly.
 */
export interface CollectionRef {
  id: string;
  name: string;
}

export interface RepositoryDetail extends GitRepository {
  license: string | null;
  description: string | null;
  default_branch: string | null;
  /** Direct fleets (collections) of this repository, flattened. */
  collections: CollectionRef[];
}

export type AggregatedStatus = 'synced' | 'partial' | 'failed' | 'not_synced';

export interface RepositoryListItem extends GitRepository {
  total_size: number;
  sync_item_count: number;
  dock_names: string[];
  aggregated_status: AggregatedStatus;
  has_dirty_items: boolean;
  all_paused: boolean;
  has_active_tasks: boolean;
}

export interface ItemPatch {
  paused?: boolean;
  priority?: number;
  branch?: string;
  source_path?: string;
  sync_frequency?: string | null;
  sync_timeout_seconds?: number | null;
  proxy?: string | null;
  exclude_patterns?: string[];
  release_filter?: ReleaseFilter | null;
  mirror?: boolean;
  local_path_override?: string | null;
  item_type?: 'source' | 'release';
}

export interface Dock {
  id: string; name: string; root_path: string; naming_strategy: string;
  default_proxy: string | null; default_sync_frequency: string | null;
  scheduler_enabled: boolean;
  group_name?: string | null;
  created_at: string;
}

export interface DockListItem {
  id: string; name: string; root_path: string; naming_strategy: string;
  default_proxy: string | null; default_sync_frequency: string | null;
  scheduler_enabled: boolean; created_at: string;
  total_size: number;
  group_name?: string | null;
  sort_order?: number;
  /** Dock migration lifecycle; 'migration_failed' locks editing (ER-20). */
  migration_state?: string | null;
}

export interface DockPatch {
  name?: string; root_path?: string; naming_strategy?: string;
  default_proxy?: string | null; default_sync_frequency?: string | null;
  scheduler_enabled?: boolean;
  move_files?: boolean;
  group_name?: string | null;
}

export interface SyncTask {
  id: string; sync_item_id: string; dock_id: string | null;
  status: SyncStatus; commit: string | null;
  files_added: number; files_modified: number; files_deleted: number;
  error_message: string | null; error_category: string | null;
  started_at: string; finished_at: string | null; created_at: string;
  source: string;
  repo_name: string | null;
  runtime_config_snapshot: string | null;
}

export interface RuntimeConfigSnapshot {
  root_path: string;
  naming_strategy: string;
  default_proxy?: string;
  default_sync_frequency?: string;
  item_type?: string;
  branch?: string;
  source_path?: string;
  mirror?: boolean;
  proxy?: string;
  exclude_patterns?: string[];
  local_path_override?: string;
  sync_frequency?: string;
}

export interface DockSchedulerState {
  dock_id: string;
  dock_name: string;
  scheduler_enabled: boolean;
}

export interface SchedulerStatus {
  enabled: boolean;
  check_interval_secs: number;
  items_with_schedule: number;
  docks: DockSchedulerState[];
}

export interface TaskListResponse {
  tasks: SyncTask[];
  total: number;
  limit: number;
  offset: number;
}

export interface LogsStats {
  total: number;
  by_status: { success: number; failed: number; running: number };
}

export type SyncStatus = 'running' | 'success' | 'failed' | 'cancelled' | 'interrupted' | 'awaiting_confirmation' | 'partial';

export type SyncItemState = SyncStatus | 'idle' | 'pending' | 'queued' | 'syncing' | 'error' | 'paused';

export type SyncItemType = 'source' | 'release';

/**
 * Normalize a raw item_type value from the backend to the canonical
 * frontend vocabulary. Databases that have not yet run the
 * m20261209_sync_item_type_source migration still return the legacy
 * 'repo' value for source items; unknown values stay null so callers
 * can exclude them from syncable-item filters.
 */
export function normalizeItemType(raw: string | null | undefined): SyncItemType | null {
  if (raw === 'release') return 'release';
  if (raw === 'source' || raw === 'repo') return 'source';
  return null;
}

export interface SyncItem {
  id: string; repo_id: string; dock_id: string; item_type: 'source' | 'release';
  branch: string; source_path: string; mirror: boolean;
  proxy: string | null; exclude_patterns: string[];
  release_filter: ReleaseFilter | null;
  local_path_override: string | null; sync_frequency: string | null;
  sync_timeout_seconds?: number | null;
  last_status: 'success' | 'failed' | 'pending' | null; last_synced_at: string | null;
  last_commit: string | null;
  current_state: SyncItemState;
  dirty: boolean;
  storage_size: number;
  paused: boolean;
  priority: number;
  created_at: string; updated_at: string;
  last_commit_date?: string | null;
  latest_release_date?: string | null;
}

export interface BranchInfo {
  branches: string[];
  default_branch: string | null;
  truncated: boolean;
  error: boolean;
  error_category?: string;
  error_message?: string;
  page: number;
  has_more: boolean;
}

// Keep RootDirectory and FolderGroup for backward compatibility
export interface RootDirectory { id: string; path: string }
export interface FolderGroup { root_id: string; path: string }
export interface Destination {
  id: string; item_id: string; root_id: string;
  folder_group: string; destination_name: string; mode: string;
}
export type NewDestination = Omit<Destination, 'id' | 'item_id'>;
export interface ReleaseFilter {
  platforms: string[]; architectures?: string[]; formats: string[]; keep_versions: number;
  include_patterns: string[]; exclude_patterns: string[]; checksum_protection: boolean;
}
export interface LogCleanupFilter {
  dock_id?: string;
  start_date?: string;
  end_date?: string;
  status?: string[];
  source?: string;
  dry_run?: boolean;
}

export interface Settings {
  default_proxy: string | null; cache_ttl_days: number;
  db_path: string | null; pause_timeout_hours: number;
  git_path: string | null; theme: string | null;
  llm_api_key: string | null; llm_model: string | null;
  llm_endpoint: string | null; llm_api_format: string | null;
  language: string | null; font_size: string | null;
  log_retention_days: number; log_retention_count: number;
  log_auto_cleanup_interval: number;
  wizard_completed: string | null;
  scheduled_checksum_action: string | null;
  listen_port: number | null;
  auto_start: boolean;
  api_quota_threshold: number;
  disk_space_threshold_gb: number;
  default_landing_page?: string;
  scheduler_interval_secs?: number;
  custom_primary_color?: string;
  custom_secondary_color?: string;
  custom_background_color?: string;
  max_concurrent_syncs?: number;
  sync_timeout_minutes?: number;
  max_retry_attempts?: number;
  notif_sync_events?: boolean;
  notif_disk_warnings?: boolean;
  notif_auth_events?: boolean;
  log_level?: string;
  log_file_path?: string | null;
  log_rotation_size_mb?: number;
  log_rotation_count?: number;
  webhook_configured?: boolean;
  webhook_url?: string | null;
  webhook_payload_template?: string | null;
  default_dock_naming_strategy?: string | null;
  default_dock_proxy?: string | null;
  default_dock_sync_frequency?: string | null;
  cache_dir_path?: string | null;
  cache_cleanup_interval?: number;
  last_cache_cleanup?: string | null;
  gitlab_instances?: string[];
  llm_api_key_set?: boolean;
  max_concurrent_release_syncs?: number;
  mass_deletion_threshold_percent?: number;
  /** Global default sync frequency (manual when null/empty). */
  default_sync_frequency?: string | null;
  /** Preferred sync-item editor surface: 'stepper' | 'single-page'. */
  sync_item_editor_mode?: 'stepper' | 'single-page' | null;
  /** Fleet removal default behavior (D8): 'remove_only' (default) | 'ask'. */
  collection_removal_behavior?: 'remove_only' | 'ask';
  /** Whether the repositories page shows the fleet panel (default true). */
  collection_panel_visible?: boolean;
  /** Whether a fleet click filters recursively, sub-fleets included (default true). */
  collection_filter_recursive?: boolean;
}
export type ChangeKind = 'Add' | 'Modify' | 'Delete'
export interface PreviewChange { path: string; kind: ChangeKind }
export interface SyncException {
  kind: 'MassDeletion' | 'LicenseTypeChange' | 'SourceUnavailable' | 'SettingsParse';
  [key: string]: unknown;
}
export interface TaskSubmitResponse {
  task_id: string;
  status: string;
}
export type TaskPhase = 'clone' | 'compare' | 'download' | 'apply';

export interface TaskPreview {
  changes?: PreviewChange[];
  total_changes?: number;
  exceptions?: SyncException[];
}

export interface TaskEvent {
  type: 'phase_change' | 'task_completed' | 'clone_progress' | 'task_started';
  task_id: string;
  dock_id: string;
  item_id: string;
  phase?: TaskPhase | 'backoff' | 'executing';
  current?: number;
  total?: number;
  status?: string;
  duration_secs?: number;
  files_added?: number;
  files_modified?: number;
  files_deleted?: number;
  error?: string;
  category?: string;
  preview_id?: string;
  preview?: TaskPreview;
  checksum_mismatches?: ChecksumMismatch[];
  percent?: number;
}
export interface DirEntry { name: string; is_dir: boolean }
export interface ValidateResponse { exists: boolean; is_dir: boolean; is_readable: boolean }
export interface ReleaseAsset { name: string; download_url: string; size: number }
export interface Release { tag_name: string; name: string | null; assets: ReleaseAsset[] }
export interface ChecksumMismatch {
  path: string;
  old_checksum: string;
  new_checksum: string;
}
export type ChecksumAction = 'overwrite' | 'keep_existing' | 'skip_mismatched';

export type ReleaseFileStatus = 'ToDownload' | 'ToDelete' | 'Unchanged';

export interface ReleaseSyncFileEntry {
  path: string;
  size: number;
  status: ReleaseFileStatus;
}

export interface ReleaseSyncPreview {
  to_download: ReleaseSyncFileEntry[];
  to_delete: ReleaseSyncFileEntry[];
  unchanged: ReleaseSyncFileEntry[];
  total_download_count: number;
  total_delete_count: number;
  total_unchanged_count: number;
  total_download_size: number;
  total_delete_size: number;
  requires_secondary_confirmation: boolean;
  checksum_protection_enabled: boolean;
}

export interface DockEditPreviewItem {
  item_id: string;
  repo_full_name: string;
  item_type: string;
  old_path: string;
  new_path: string;
  path_changed: boolean;
  has_local_files: boolean;
  file_count: number;
  total_size: number;
  is_custom_path: boolean;
  truncated: boolean;
}

export interface DockEditPreview {
  dock_id: string;
  dock_name: string;
  old_root_path: string;
  new_root_path: string;
  old_naming_strategy: string;
  new_naming_strategy: string;
  root_path_changed: boolean;
  naming_strategy_changed: boolean;
  affected_items: DockEditPreviewItem[];
  items_needing_migration: number;
  total_files_to_move: number;
  total_size_to_move: number;
  has_running_tasks: boolean;
  running_item_ids: string[];
}

export interface MigrationError {
  item_id: string;
  repo_full_name: string;
  old_path: string;
  new_path: string;
  error: string;
}

export interface MigrationSummary {
  items_moved: number;
  items_skipped: number;
  items_failed: number;
  errors: MigrationError[];
}

export interface DockUpdateResponse {
  dock: Dock;
  migration_summary: MigrationSummary | null;
}

export interface AsyncOperationAccepted {
  status: string;
  task_id: string;
}

export interface OperationProgressData {
  task_id: string;
  dock_id: string;
  phase: string;
  current: number;
  total: number;
  message?: string | null;
}

export interface OperationCompletedData {
  task_id: string;
  dock_id: string;
  success: boolean;
  summary?: Record<string, unknown> | null;
}

/**
 * Progress sample of a disk scan: the nested `scan` object of its
 * `operation_progress` events. Every counter is cumulative for the whole scan;
 * `current_path` is relative to the current dock root and already truncated by
 * the server.
 */
export interface DiskScanProgressData {
  dock_name: string | null;
  /** 1-based index of the dock being walked; null while no dock is active. */
  dock_index: number | null;
  files_scanned: number;
  bytes_scanned: number;
  /** Sum of the previous snapshot's dock sizes; null when it cannot be estimated. */
  total_bytes_expected: number | null;
  current_path: string | null;
  errors: number;
  last_error: string | null;
  /** Seconds since the walk started, excluding the waiting phase. */
  elapsed_secs: number;
}

/** The `operation_progress` event of a disk scan: the shared operation fields plus `scan`. */
export interface DiskScanProgressEvent extends OperationProgressData {
  scan: DiskScanProgressData;
}

/** Why a disk scan failed. */
export type DiskScanErrorCode = 'list_docks_failed' | 'walk_failed' | 'panicked' | 'aborted';

/**
 * Final summary of a disk scan: the `summary` of its `operation_completed`
 * event and the `outcome` of the status endpoint. The completion emitted after
 * a background panic carries only `error`; read events through the disk scan
 * state machine, which fills in the remaining fields.
 */
export interface DiskScanOutcome {
  success: boolean;
  docks_total: number;
  docks_done: number;
  /** Ids of the docks that could not be walked. */
  docks_failed: string[];
  files_count: number;
  total_size: number;
  errors: number;
  last_error: string | null;
  duration_secs: number;
  error_code: DiskScanErrorCode | null;
  error: string | null;
}

/** Phases of a disk scan that is still running. */
export type DiskScanRunningState = 'waiting' | 'scanning' | 'finalizing';

/** The status endpoint's answer when no scan is running and none has ended yet. */
export interface DiskScanStatusIdle {
  state: 'idle';
}

/** The status endpoint's copy of the in-memory scan record (running or finished). */
export interface DiskScanStatusRecord {
  state: DiskScanRunningState | 'completed' | 'failed';
  task_id: string;
  started_at: string;
  docks_total: number;
  docks_done: number;
  current_dock_id: string | null;
  current_dock_name: string | null;
  files_scanned: number;
  bytes_scanned: number;
  total_bytes_expected: number | null;
  current_path: string | null;
  errors: number;
  last_error: string | null;
  elapsed_secs: number;
  /** Null while the scan runs; set once it has ended. */
  outcome: DiskScanOutcome | null;
}

/** Response of `GET /api/stats/storage-snapshot`: the in-memory scan record, read without touching the disk. */
export type DiskScanStatus = DiskScanStatusIdle | DiskScanStatusRecord;

export interface ClassifiedAsset {
  name: string;
  os: string | null;
  arch: string | null;
}

export interface ClassifySummary {
  platforms: string[];
  architectures: string[];
}

export interface ConfigPreviewResult {
  has_impact: boolean;
  old_path: string | null;
  new_path: string | null;
  path_changed: boolean;
  orphan_path: string | null;
  orphan_path_exists: boolean;
  new_path_exists: boolean;
  dangerous_fields_changed: string[];
  change_type: string;
}

export interface ClassifyResponse {
  assets: ClassifiedAsset[];
  summary: ClassifySummary;
}

export interface PlatformQuota {
  remaining: number | null;
  limit: number | null;
  reset_at: string | null;
  reset_in_secs: number | null;
}

export interface Platform {
  platform: string;
  enabled: boolean;
}

export interface DockPathSize {
  files_count: number;
  total_size: number;
}

export interface SyncItemsSize {
  total: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface DockStorageStats {
  dock_id: string;
  dock_name: string;
  sync_items_count: number;
  dock_path_size: DockPathSize;
  sync_items_size: SyncItemsSize;
  last_synced_at: string | null;
}

export interface StorageStats {
  total_docks: number;
  total_repos: number;
  total_sync_items: number;
  dock_path_size: DockPathSize;
  sync_items_size: SyncItemsSize;
  cache_size: number;
  docks: DockStorageStats[];
  scanned_at: string;
}

export interface StorageOverview {
  total_docks: number;
  total_repos: number;
  total_sync_items: number;
  program_data_size: number;
  cache_size: number;
  disk_total_bytes: number;
  disk_used_bytes: number;
  disk_available_bytes: number;
  data_source: string;
  data_dir_path: string;
  cache_dir_path: string;
  last_snapshot_at: string | null;
  snapshot_taken_at?: string | null;
  snapshot_age_seconds: number | null;
  days_until_full: number | null;
}

export interface StorageTrendPoint {
  date: string;
  total_dock_path_size: number;
  total_sync_items_size: number;
  total_source_size: number;
  total_release_size: number;
  total_files_count: number;
  total_sync_items_count: number;
  growth_rate: number | null;
  anomaly: boolean;
  anomaly_type: string | null;
}

export interface StorageByPlatformItem {
  platform: string;
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
  repo_count: number;
}

/**
 * Growth of one ranking row (a repository x dock pair) over a single window.
 * Field names mirror the API payload exactly, so `rate_pct` keeps snake_case
 * like the other fields of the storage top repositories endpoint.
 */
export interface RepoGrowthWindow {
  /** End size minus start size, in bytes; negative when the row shrank. */
  delta: number;
  /** `delta` divided by the start size, in percent; `null` when the start size is 0. */
  rate_pct: number | null;
  /** Snapshot date of the window start (`YYYY-MM-DD`). */
  from_date: string;
  /** Snapshot date of the window end (`YYYY-MM-DD`). */
  to_date: string;
  /** Inclusive day count from `from_date` to `to_date`. */
  calendar_days: number;
}

/**
 * Growth of a ranking row over the 7-day and 30-day windows.
 * A window is `null` when there is not enough snapshot data to compute it.
 */
export interface RepoGrowth {
  '7d': RepoGrowthWindow | null;
  '30d': RepoGrowthWindow | null;
}

export interface StorageTopRepoItem {
  repo_id: string;
  repo_name: string;
  repo_owner: string;
  dock_id: string;
  dock_name: string;
  platform: string;
  storage_size: number;
  sync_items_count: number;
  source_count: number;
  release_count: number;
  /**
   * Present only when the request asked for `with_growth=true`; absent otherwise.
   * Each window is `null` when there is not enough snapshot data for it.
   */
  growth?: RepoGrowth | null;
}

export interface StorageAnalysisGlobal {
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisDockItem {
  dock_id: string;
  dock_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisRepoItem {
  repo_id: string;
  repo_owner: string;
  repo_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
  source_count: number;
  release_count: number;
}

export interface StorageAnalysisDockRepoItem {
  dock_id: string;
  dock_name: string;
  repo_id: string;
  repo_owner: string;
  repo_name: string;
  total_size: number;
  source_size: number;
  release_size: number;
}

export type StorageAnalysisResponse =
  | StorageAnalysisGlobal
  | StorageAnalysisDockItem[]
  | StorageAnalysisRepoItem[]
  | StorageAnalysisDockRepoItem[];

export interface DiskUsage {
  total_bytes: number;
  used_bytes: number;
  available_bytes: number;
}

export interface DockDiskUsage extends DiskUsage {
  dock_id: string;
  dock_name: string;
  root_path: string;
}

export interface DiskUsageResponse extends DiskUsage {
  docks: DockDiskUsage[];
  cache: DiskUsage;
}

export interface DeletePreview {
  sync_item_count: number;
  task_count: number;
  total_size: number;
  /**
   * The fleets the repository belongs to (C4-A8, R7): deleting it removes
   * these memberships (INV-RC-3). Always present, 0 included.
   */
  collection_count: number;
}

export interface DockDeletionPreview {
  dock_id: string;
  dock_name: string;
  root_path: string;
  sync_items_count: number;
  task_records_count: number;
  has_running_tasks: boolean;
  running_item_ids: string[];
}

export interface ItemDeletionPreview {
  item_id: string;
  item_type: string;
  branch: string;
  task_records_count: number;
  has_running_task: boolean;
  local_path?: string;
  local_path_exists: boolean;
}

export interface DashboardSummary {
  status_counts: { total: number; success: number; failed: number; in_progress: number };
  recent_tasks: { task_id: string; status: string; repo_name: string; dock_id: string | null; executed_at: string }[];
  storage_summary: { total_size: number; per_platform: { platform: string; size: number; percentage: number }[] };
  sync_success_rate: number;
  avg_sync_duration_secs: number | null;
  sync_frequency: number | null;
}

export interface NotificationItem {
  id: string;
  event_type: string;
  severity: string;
  title: string;
  message: string;
  timestamp: string;
  read: boolean;
  action_label: string | null;
  action_route: string | null;
}

export interface TaskStatusResponse {
  state: string;
  phase: string | null;
  current: number | null;
  total: number | null;
  /** Terminal failure/conflict detail from the task row (T9/ER-05). */
  error_message: string | null;
  error_category: string | null;
}

/**
 * T17 (H13/FB-26): terminal-state constants shared by every consumer of
 * task/sync lifecycle events, so the polling recovery table, the task
 * subscription poller and the global refresh bus cannot drift apart again
 * (ER-35).
 */
export const TASK_TERMINAL_STATES: readonly string[] = [
  'success',
  'failed',
  'cancelled',
  'interrupted',
  'awaiting_confirmation',
  'partial',
];

/** F1: statuses whose TaskCompleted is a parked decision point, not a failure. */
export const TASK_PARKED_STATUSES: readonly string[] = ['awaiting_confirmation'];

/**
 * F1 (U4a/U4b contract fix): true only when event.error is a real terminal
 * failure. Parked previews (awaiting_confirmation) carry their reason on
 * `error` (U4b) but must flow into the confirm path, not a failure toast.
 * Real backend events serialize error=None as JSON null (task_manager.rs
 * has no skip_serializing_if), so null/undefined/'' all mean "no failure"
 * here — cancelled and partial-release events (error:null) keep their
 * current success-path behavior (pinned by F1-V9). Events without `status`
 * keep the legacy error-first-check semantics so old mocks/backends
 * behave unchanged.
 */
export function isTaskFailureEvent(event: TaskEvent): boolean {
  if (!event.error) return false; // null/undefined/'' = no failure (None serializes as JSON null, not omitted)
  if (event.status === undefined) return true;
  return event.status !== 'success' && !TASK_PARKED_STATUSES.includes(event.status);
}

/**
 * Sync event types that mark a task as settled for UI-cache purposes. The
 * backend currently emits the first three; `sync_awaiting`/`sync_cancelled`
 * are accepted so the bus needs no frontend change once the terminal-event
 * completion lands (T19).
 */
export const SYNC_TERMINAL_EVENT_TYPES: ReadonlySet<string> = new Set([
  'sync_completed',
  'sync_failed',
  'sync_partial',
  'sync_awaiting',
  'sync_cancelled',
]);

/** Window-event name nudging the sidebar running-task badge to refetch. */
export const RUNNING_BADGE_REFRESH_EVENT = 'repoharbor:refresh-running-badge';

/**
 * Platform accounts (a Git platform account connected to RepoHarbor so its
 * starred and watched lists can be imported). Field names mirror the API
 * payloads exactly, so they keep snake_case like the rest of this file.
 */
export type AccountListKind = 'starred' | 'watched';

/**
 * The kind of identity an account is: a personal login or an organization,
 * as the platform reports it (GitHub's `type` of `GET /user`).
 */
export type AccountType = 'user' | 'organization';

/** Sync state of one list of a platform account. */
export interface PlatformAccountListStatus {
  list_kind: AccountListKind;
  synced_at: string;
  item_count: number;
  truncated: boolean;
}

export interface PlatformAccount {
  id: string;
  platform: string;
  login: string;
  display_name: string | null;
  avatar_url: string | null;
  profile_url: string | null;
  /** Whether the account is a personal login or an organization. */
  account_type: AccountType;
  created_at: string;
  updated_at: string;
  last_verified_at: string | null;
  lists: PlatformAccountListStatus[];
}

/**
 * What the local library already holds for a listed repository. The state is
 * computed by the server and never recomputed on the client:
 * - `new`: no local repository matches it;
 * - `in_dock`: already attached to the requested dock;
 * - `in_other_dock`: attached to another dock;
 * - `not_in_dock`: in the library but attached to no dock;
 * - `in_library`: in the library (the state used when no dock was requested).
 */
export type AccountRepoState = 'new' | 'in_dock' | 'in_other_dock' | 'not_in_dock' | 'in_library';

export interface AccountRepoCounts {
  new: number;
  in_dock: number;
  in_other_dock: number;
  not_in_dock: number;
}

export interface PlatformAccountRepo {
  remote_id: number;
  owner: string;
  repo: string;
  full_name: string;
  html_url: string;
  description: string | null;
  is_private: boolean;
  is_archived: boolean;
  is_fork: boolean;
  default_branch: string | null;
  listed_at: string | null;
  repo_id: string | null;
  in_dock: boolean | null;
  state: AccountRepoState;
}

export interface PlatformAccountRepoPage {
  items: PlatformAccountRepo[];
  /** Result count after `q` and `only_actionable` were applied. */
  total: number;
  offset: number;
  limit: number;
  /**
   * Per-state counts over the whole list (they ignore `q` and
   * `only_actionable`); `null` when the request carried no `dock_id`.
   */
  counts: AccountRepoCounts | null;
  synced_at: string | null;
  truncated: boolean;
}

export interface PlatformAccountRepoQuery {
  dock_id?: string;
  q?: string;
  only_actionable?: boolean;
  offset?: number;
  limit?: number;
}

/**
 * The OAuth flow a login runs: `web` sends the browser to GitHub and waits
 * for the callback, `device` has the user type a code on GitHub's device
 * page.
 */
export type OAuthMethod = 'web' | 'device';

/**
 * The start answer of the web flow: the page GitHub asks the user to sign
 * in on, opened in a new tab, and the session the polls ask about.
 */
export interface OAuthWebStart {
  session_id: string;
  authorize_url: string;
}

/**
 * The start answer when the browser cannot be sent back to this server —
 * it does not serve the callback port — so the login runs the device flow
 * instead.
 */
export interface OAuthDeviceFallback {
  fallback_to_device: true;
}

/**
 * The start answer of the device flow: the code the user types on
 * GitHub's device page (`user_code`, at `verification_uri`), where it
 * works for `expires_in` seconds, and the `interval` the polls of the
 * session keep.
 */
export interface OAuthDeviceStart {
  session_id: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval: number;
}

/** The answer of `POST /api/platform-accounts/oauth/start`, by the flow it started. */
export type OAuthStartAnswer = OAuthWebStart | OAuthDeviceFallback | OAuthDeviceStart;

/**
 * Where an OAuth login session stands, as a poll answers it: `pending`
 * while the user has not finished, `success` once the account is in,
 * `expired` past the session's lifetime, `denied` when the user refused
 * the authorization, `error` when the login itself failed.
 */
export type OAuthLoginStatus = 'pending' | 'success' | 'expired' | 'denied' | 'error';

/** The answer of `POST /api/platform-accounts/oauth/poll`. */
export interface OAuthPollAnswer {
  status: OAuthLoginStatus;
  /**
   * `pending`: the current polling interval, in seconds, the frontend
   * should poll at. The server heeds a `slow_down` by raising it; the
   * client follows by waiting it. Absent or invalid: the client keeps the
   * interval it last had (the fixed five seconds of the browser flow, or
   * the `interval` the device start answered).
   */
  interval?: number;
  /** `success`: the account the login added. */
  account?: PlatformAccount;
  /** `error`: why the login failed. */
  message?: string;
}

/**
 * A collection (displayed as「船队 / Fleet」): a pure-metadata named
 * container that groups repositories in a nested tree. A repository can
 * belong to any number of collections, and collection operations never
 * move files or touch sync items (design INV-RC-1). Field names mirror
 * the API payloads exactly, so they keep snake_case like the rest of
 * this file.
 */
export interface Collection {
  id: string;
  /** Parent collection id; null = root level. */
  parent_id: string | null;
  name: string;
  /** Sibling sort order within the same parent. */
  position: number;
  created_at: string;
  updated_at: string;
  /** Direct member repositories of this collection. */
  repo_count: number;
  /** Member repositories of this collection and its whole subtree. */
  repo_count_recursive: number;
}

/**
 * Aggregated metrics of one collection over its member repositories,
 * computed recursively over the subtree (design §3.3). Mirrors the
 * payload of `GET /api/collections/stats` exactly.
 */
export interface CollectionStats {
  id: string;
  /** Direct member repositories. */
  repo_count: number;
  /** Member repositories of the whole subtree. */
  repo_count_recursive: number;
  /** Sum of the members' total sizes (recursive). */
  total_size: number;
  /** Sum of the members' sync item counts (recursive). */
  item_count: number;
  /** Sync health of the members, bucketed into five counts. */
  status_breakdown: {
    success: number;
    failed: number;
    paused: number;
    in_progress: number;
    other: number;
  };
  /** Latest sync completion time of any member; null when never synced. */
  last_sync_at: string | null;
}
