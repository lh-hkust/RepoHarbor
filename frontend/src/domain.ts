export interface RootDirectory { id: string; path: string }
export interface FolderGroup { root_id: string; path: string }
export interface Destination {
  id: string; item_id: string; root_id: string;
  folder_group: string; destination_name: string; mode: string;
}
export interface ReleaseFilter {
  platforms: string[];
  formats: string[];
  keep_versions: number;
}
export interface SyncItem {
  id: string; source_url: string; repo_url: string;
  branch: string; source_path: string; item_type: string;
  mirror: boolean; proxy: string | null; exclude_patterns: string[];
  release_filter: ReleaseFilter | null;
  last_status: string | null; last_synced_at: string | null;
  last_commit: string | null; created_at: string;
}
export interface Settings {
  default_proxy: string | null; cache_ttl_days: number;
  db_path: string | null; pause_timeout_hours: number;
  git_path: string | null; theme: string | null;
  llm_api_key: string; llm_model: string | null;
}
export type ChangeKind = 'Add' | 'Modify' | 'Delete'
export interface PreviewChange { path: string; kind: ChangeKind }
export interface SyncException {
  kind: 'MassDeletion' | 'LicenseTypeChange' | 'SourceUnavailable';
  [key: string]: any;
}
export interface PreviewResponse {
  preview_id: string; commit: string;
  changes: PreviewChange[]; exceptions: SyncException[];
}
export interface SyncResult {
  files_added: number; files_modified: number; files_deleted: number;
}
export interface ExecuteResponse { result: SyncResult; status: string }
export interface DirEntry { name: string; is_dir: boolean }
export interface ValidateResponse { exists: boolean; is_dir: boolean; is_readable: boolean }
export interface GitHubAsset { name: string; browser_download_url: string; size: number }
export interface GitHubRelease { tag_name: string; name: string | null; assets: GitHubAsset[] }
