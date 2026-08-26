export interface GitRepository {
  id: string; url: string; protocol: string; platform: string;
  owner: string; repo: string;
  repo_created_at: string | null; repo_updated_at: string | null;
  created_at: string;
}

export interface Dock {
  id: string; name: string; root_path: string; naming_strategy: string;
  default_proxy: string | null; default_sync_frequency: string | null;
  created_at: string;
}

export interface DockPatch {
  name?: string; root_path?: string; naming_strategy?: string;
  default_proxy?: string | null; default_sync_frequency?: string | null;
  apply_to?: 'new_only' | 'all';
}

export interface SyncTask {
  id: string; sync_item_id: string; dock_id: string | null;
  status: string; commit: string | null;
  files_added: number; files_modified: number; files_deleted: number;
  error_message: string | null; error_category: string | null;
  started_at: string; finished_at: string | null; created_at: string;
}

export interface SchedulerStatus {
  enabled: boolean;
  check_interval_secs: number;
  items_with_schedule: number;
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

export interface SyncItem {
  id: string; repo_id: string; dock_id: string; item_type: string;
  branch: string; source_path: string; mirror: boolean;
  proxy: string | null; exclude_patterns: string[];
  release_filter: ReleaseFilter | null;
  local_path_override: string | null; sync_frequency: string | null;
  last_status: string | null; last_synced_at: string | null;
  last_commit: string | null;
  current_state: string;
  created_at: string; updated_at: string;
}

// Keep RootDirectory and FolderGroup for backward compatibility
export interface RootDirectory { id: string; path: string }
export interface FolderGroup { root_id: string; path: string }
export interface Destination {
  id: string; item_id: string; root_id: string;
  folder_group: string; destination_name: string; mode: string;
}
export interface ReleaseFilter {
  platforms: string[]; formats: string[]; keep_versions: number;
  include_patterns: string[]; exclude_patterns: string[]; checksum_protection: boolean;
}
export interface Settings {
  default_proxy: string | null; cache_ttl_days: number;
  db_path: string | null; pause_timeout_hours: number;
  git_path: string | null; theme: string | null;
  llm_api_key: string; llm_model: string | null;
  llm_endpoint: string | null; llm_api_format: string | null;
  language: string | null; font_size: string | null;
  log_retention_days: number; log_retention_count: number;
  wizard_completed: string | null;
  scheduled_checksum_action: string | null;
}
export type ChangeKind = 'Add' | 'Modify' | 'Delete'
export interface PreviewChange { path: string; kind: ChangeKind }
export interface SyncException {
  kind: 'MassDeletion' | 'LicenseTypeChange' | 'SourceUnavailable';
  [key: string]: any;
}
export interface TaskSubmitResponse {
  task_id: string;
  status: string;
}
export type TaskPhase = 'clone' | 'compare' | 'download' | 'apply';
export interface TaskEvent {
  type: 'phase_change' | 'task_completed';
  task_id: string;
  phase?: TaskPhase;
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
  preview?: any;
  checksum_mismatches?: ChecksumMismatch[];
}
export interface DirEntry { name: string; is_dir: boolean }
export interface ValidateResponse { exists: boolean; is_dir: boolean; is_readable: boolean }
export interface GitHubAsset { name: string; browser_download_url: string; size: number }
export interface GitHubRelease { tag_name: string; name: string | null; assets: GitHubAsset[] }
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
