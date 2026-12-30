import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  TaskSubmitResponse, TaskEvent, DirEntry, ValidateResponse,
  Release, SchedulerStatus, TaskListResponse, LogsStats,
  ChecksumAction, DockEditPreview, DockUpdateResponse, DockPatch,
  ClassifyResponse, ConfigPreviewResult, LogCleanupFilter,
  PlatformQuota, Platform,
  StorageStats, StorageAnalysisResponse,
  StorageOverview, StorageTrendPoint, StorageByPlatformItem, StorageTopRepoItem,
  DockListItem,   RepositoryListItem, ItemPatch,
  DiskUsageResponse, DeletePreview,
  DockDeletionPreview, ItemDeletionPreview,
  DashboardSummary, RepositoryDetail,
  NotificationItem,
  BranchInfo, TaskStatusResponse,
  Destination, NewDestination,
  AsyncOperationAccepted,
  DiskScanStatus,
  PlatformAccount, PlatformAccountListStatus,
  PlatformAccountRepoPage, PlatformAccountRepoQuery, AccountListKind,
  OAuthMethod, OAuthStartAnswer, OAuthPollAnswer,
  Collection, CollectionStats,
} from './domain';
import { logger } from './utils/logger';
import { mergeLanHeaders, handleLan401, isLan401 } from './lan/lanSession';

const BASE = '/api';

export class ApiRequestError extends Error {
  constructor(
    message: string,
    public readonly errorCategory?: string,
    public readonly status?: number,
    public readonly errorCode?: string,
  ) {
    super(message);
    this.name = 'ApiRequestError';
  }
}

/**
 * True when a request failed because its target does not exist. Keyed on the
 * HTTP status code, never on the error text: an upstream "404" quoted inside
 * another error message must not read as a missing resource.
 */
export function isNotFoundError(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 404;
}

const DEFAULT_TIMEOUT_MS = 30_000;

async function req<T>(path: string, options?: RequestInit & { timeoutMs?: number }): Promise<T> {
  const { timeoutMs, signal: externalSignal, ...restOptions } = options ?? {};
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs ?? DEFAULT_TIMEOUT_MS);
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener('abort', () => controller.abort(), { once: true });
  }
  try {
    const res = await fetch(`${BASE}${path}`, {
      ...restOptions,
      headers: mergeLanHeaders(restOptions?.headers),
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (!res.ok) {
      // LAN 401: a 401 carrying `X-RepoHarbor-Lan: 1` means the LAN
      // session expired. Redirect to the pairing page on a LAN origin;
      // on loopback the baseline 401 behavior is preserved.
      if (isLan401(res)) {
        if (handleLan401(res)) {
          throw new ApiRequestError('lan: session expired', undefined, 401);
        }
      }
      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const err = await res.json().catch(() => ({ error: res.statusText, error_category: undefined, error_code: undefined }));
        throw new ApiRequestError(err.error || res.statusText, err.error_category, res.status, err.error_code);
      } else {
        const text = await res.text().catch(() => '');
        throw new ApiRequestError(text || res.statusText, undefined, res.status);
      }
    }
    // A 204 carries no body by definition (the collections delete
    // contract): resolve with undefined instead of parsing an empty
    // payload as JSON.
    if (res.status === 204) return undefined as unknown as T;
    return res.json();
  } finally {
    clearTimeout(timeoutId);
  }
}

export const api = {
  // Docks
  listDocks: (params?: { sort_by?: string; sort_order?: string; size_min?: number; size_max?: number }) => {
    const qs = new URLSearchParams();
    if (params?.sort_by) qs.set('sort_by', params.sort_by);
    if (params?.sort_order) qs.set('sort_order', params.sort_order);
    if (params?.size_min !== undefined) qs.set('size_min', String(params.size_min));
    if (params?.size_max !== undefined) qs.set('size_max', String(params.size_max));
    const query = qs.toString();
    return req<DockListItem[]>(`/docks${query ? `?${query}` : ''}`);
  },
  createDock: (name: string, root_path: string, naming_strategy?: string, default_proxy?: string, default_sync_frequency?: string) =>
    req<Dock>('/docks', { method: 'POST', body: JSON.stringify({ name, root_path, naming_strategy, default_proxy: default_proxy || null, default_sync_frequency: default_sync_frequency || null }) }),
  getDock: (id: string) => req<Dock>(`/docks/${id}`),
  updateDock: (id: string, patch: DockPatch) => req<DockUpdateResponse | AsyncOperationAccepted>(`/docks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  dockEditPreview: (id: string, root_path?: string, naming_strategy?: string) =>
    req<DockEditPreview>(`/docks/${id}/edit-preview`, { method: 'POST', body: JSON.stringify({ root_path, naming_strategy }) }),
  recoverDock: (id: string) =>
    req<Dock>(`/docks/${id}/recover`, { method: 'POST' }),
  deleteDock: (id: string, deleteFiles?: boolean) =>
    req<AsyncOperationAccepted>(`/docks/${id}${deleteFiles ? '?delete_files=true' : ''}`, {
      method: 'DELETE',
      headers: deleteFiles ? { 'X-Confirm-Delete': 'true' } : undefined,
    }),
  dockDeletionPreview: (id: string) =>
    req<DockDeletionPreview>(`/docks/${id}/deletion-preview`),
  getDockOverlaps: (id: string) =>
    req<{ dock_id: string; dock_name: string; dock_path: string; relation: string }[]>(`/docks/${id}/overlaps`),
  reorderDocks: (dockIds: string[]) =>
    req<{ status: string }>('/docks/reorder', { method: 'PUT', body: JSON.stringify({ dock_ids: dockIds }) }),

  // Repositories
  listRepositories: (
    dockId?: string,
    params?: {
      sort_by?: string;
      sort_order?: string;
      size_min?: number;
      size_max?: number;
      collection_id?: string;
      include_descendants?: boolean;
    },
  ) => {
    const qs = new URLSearchParams();
    if (dockId) qs.set('dock_id', dockId);
    if (params?.sort_by) qs.set('sort_by', params.sort_by);
    if (params?.sort_order) qs.set('sort_order', params.sort_order);
    if (params?.size_min !== undefined) qs.set('size_min', String(params.size_min));
    if (params?.size_max !== undefined) qs.set('size_max', String(params.size_max));
    // Collection filter (design §4.3): `collection_id` is sent only when it
    // has a value. `include_descendants` is tri-state — undefined is not
    // sent (the server defaults to the recursive subtree), while `true`
    // and `false` are both sent explicitly: direct-only filtering is only
    // expressible as an explicit `false`, which carries the
    // collection_filter_recursive setting of the UI.
    if (params?.collection_id) qs.set('collection_id', params.collection_id);
    if (params?.include_descendants !== undefined) {
      qs.set('include_descendants', String(params.include_descendants));
    }
    const query = qs.toString();
    return req<RepositoryListItem[]>(`/repositories${query ? `?${query}` : ''}`);
  },
  createRepository: (url: string, signal?: AbortSignal) =>
    req<GitRepository>('/repositories', { method: 'POST', body: JSON.stringify({ url }), signal }),
  previewRepoIdentity: (url: string, signal?: AbortSignal) =>
    req<{ owner: string; repo: string; short_name: string; platform: string }>('/repositories/preview-identity', { method: 'POST', body: JSON.stringify({ url }), signal }),
  getRepository: (id: string) => req<RepositoryDetail>(`/repositories/${id}`),
  deleteRepository: (id: string, deleteFiles?: boolean, signal?: AbortSignal) =>
    req<AsyncOperationAccepted>(`/repositories/${id}${deleteFiles ? '?delete_files=true' : ''}`, {
      method: 'DELETE',
      headers: deleteFiles ? { 'X-Confirm-Delete': 'true' } : undefined,
      signal,
    }),
  getDeletePreview: (repoId: string) =>
    req<DeletePreview>(`/repositories/${repoId}/delete-preview`),
  listBranches: (repoId: string, params?: { page?: number; search?: string }) => {
    const qs = new URLSearchParams();
    if (params?.page && params.page > 1) qs.set('page', String(params.page));
    if (params?.search) qs.set('search', params.search);
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return req<BranchInfo>(`/repositories/${repoId}/branches${suffix}`);
  },

  // Dock-Repository association
  addRepoToDock: (dockId: string, repoId: string, createDefaultSyncItems?: boolean, signal?: AbortSignal, defaultBranch?: string) =>
    req(`/docks/${dockId}/repositories`, {
      method: 'POST',
      // `default_branch` is sent only when a branch is given, so every
      // existing caller keeps its exact request body.
      body: JSON.stringify({
        repo_id: repoId,
        create_default_sync_items: createDefaultSyncItems,
        ...(defaultBranch ? { default_branch: defaultBranch } : {}),
      }),
      signal,
    }),
  removeRepoFromDock: (dockId: string, repoId: string) =>
    req(`/docks/${dockId}/repositories/${repoId}`, { method: 'DELETE' }),

  // Collections (fleets): pure-metadata grouping of repositories — these
  // operations never move files or touch sync items (design INV-RC-1).
  // Field names and paths mirror the API contract (design §4.1) exactly.
  listCollections: () => req<Collection[]>('/collections'),
  listCollectionStats: () => req<CollectionStats[]>('/collections/stats'),
  createCollection: (data: { name: string; parent_id?: string; position?: number }) =>
    req<Collection>('/collections', { method: 'POST', body: JSON.stringify(data) }),
  // The patch is tri-state on the parent (design §4.2, R5): an omitted
  // `parent_id` key keeps the current parent, an explicit `null` moves the
  // fleet to the root, and a string re-parents it — the double_option
  // three-state the server deserializes. `JSON.stringify` drops `undefined`
  // keys, so each of the three states serializes distinctly.
  updateCollection: (id: string, patch: { name?: string; parent_id?: string | null; position?: number }) =>
    req<Collection>(`/collections/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteCollection: (id: string) =>
    req<void>(`/collections/${id}`, { method: 'DELETE' }),
  addReposToCollection: (id: string, repoIds: string[]) =>
    req<{ added: number; skipped: number }>(`/collections/${id}/repos`, {
      method: 'POST',
      body: JSON.stringify({ repo_ids: repoIds }),
    }),
  removeReposFromCollection: (id: string, repoIds: string[]) =>
    req<{ removed: number }>(`/collections/${id}/repos`, {
      method: 'DELETE',
      body: JSON.stringify({ repo_ids: repoIds }),
    }),

  // Sync Items
  listSyncItems: (params?: { dock_id?: string; repo_id?: string; status?: string; sort_by?: string; sort_order?: string; size_min?: number; size_max?: number }) => {
    const qs = new URLSearchParams();
    if (params?.dock_id) qs.set('dock_id', params.dock_id);
    if (params?.repo_id) qs.set('repo_id', params.repo_id);
    if (params?.status) qs.set('status', params.status);
    if (params?.sort_by) qs.set('sort_by', params.sort_by);
    if (params?.sort_order) qs.set('sort_order', params.sort_order);
    if (params?.size_min !== undefined) qs.set('size_min', String(params.size_min));
    if (params?.size_max !== undefined) qs.set('size_max', String(params.size_max));
    const query = qs.toString();
    return req<SyncItem[]>(query ? `/sync-items?${query}` : '/sync-items');
  },
  createSyncItem: (repo_id: string, dock_id: string, item_type: string, branch?: string, source_path?: string, sync_timeout_seconds?: number | null) =>
    req<SyncItem>('/sync-items', { method: 'POST', body: JSON.stringify({ repo_id, dock_id, item_type, branch, source_path, sync_timeout_seconds }) }),
  getSyncItem: (id: string) => req<SyncItem>(`/sync-items/${id}`),
  updateSyncItem: (id: string, patch: ItemPatch, signal?: AbortSignal) => req<SyncItem>(`/sync-items/${id}`, { method: 'PATCH', body: JSON.stringify(patch), signal }),
  deleteSyncItem: (id: string, deleteFiles?: boolean) =>
    req<AsyncOperationAccepted>(`/sync-items/${id}${deleteFiles ? '?delete_files=true' : ''}`, { method: 'DELETE' }),
  itemDeletionPreview: (id: string) =>
    req<ItemDeletionPreview>(`/sync-items/${id}/deletion-preview`),
  moveSyncItem: (id: string, target_dock_id: string, move_files: boolean, overwrite?: boolean) =>
    req<AsyncOperationAccepted>(`/sync-items/${id}/move`, { method: 'POST', body: JSON.stringify({ target_dock_id, move_files, overwrite }) }),
  configPreviewSyncItem: (id: string, patch: Record<string, unknown>) =>
    req<ConfigPreviewResult>(`/sync-items/${id}/config-preview`, { method: 'POST', body: JSON.stringify(patch) }),

  // Sync Tasks
  listSyncTasks: (item_id: string, limit?: number) => {
    const qs = new URLSearchParams({ item_id });
    if (limit) qs.set('limit', String(limit));
    return req<SyncTask[]>(`/sync-tasks?${qs}`);
  },
  listTasksFiltered: (params: Record<string, string | number | undefined>) => {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '') qs.set(k, String(v));
    }
    const query = qs.toString();
    return req<TaskListResponse>(query ? `/sync-tasks?${query}` : '/sync-tasks');
  },

  // Scheduler
  getSchedulerStatus: () => req<SchedulerStatus>('/scheduler/status'),
  toggleScheduler: (enabled: boolean) => req<{ enabled: boolean }>('/scheduler/toggle', { method: 'POST', body: JSON.stringify({ enabled }) }),

  // Logs
  cleanupLogs: (filter?: LogCleanupFilter) =>
    req<{ deleted?: number; would_delete?: number }>('/logs/cleanup', {
      method: 'POST',
      body: filter ? JSON.stringify(filter) : undefined,
    }),
  getLogsStats: () => req<LogsStats>('/logs/stats'),

  // Sync operations (async �?returns 202 + task_id)
  preview: (itemIds: string[]) =>
    req<TaskSubmitResponse[]>('/sync/preview', { method: 'POST', body: JSON.stringify({ item_ids: itemIds }) }),
  execute: (previewId: string, force?: boolean) =>
    req<TaskSubmitResponse>('/sync/execute', { method: 'POST', body: JSON.stringify({ preview_id: previewId, force }) }),
  cancelTask: (taskId: string) =>
    req<{ status: string }>(`/tasks/${taskId}/cancel`, { method: 'POST' }),
  getTaskStatus: (taskId: string) => req<TaskStatusResponse>(`/tasks/${taskId}/status`),
  syncReleases: (itemId: string, checksumAction?: ChecksumAction, previewId?: string) =>
    req<TaskSubmitResponse>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId, checksum_action: checksumAction || undefined, preview_id: previewId || undefined }) }),
  previewReleaseSync: (itemId: string) =>
    req<TaskSubmitResponse>('/releases/preview', { method: 'POST', body: JSON.stringify({ item_id: itemId }) }),

  // SSE subscription
  subscribeTaskEvents: (taskId: string, onEvent: (event: TaskEvent) => void, onError?: (e: Event) => void) => {
    const es = new EventSource(`/api/tasks/${taskId}/events`);
    es.onmessage = (e) => {
      try {
        const event = JSON.parse(e.data) as TaskEvent;
        onEvent(event);
      } catch (err) {
        logger.error('api: failed to parse task event:', err);
      }
    };
    if (onError) es.onerror = onError;
    return () => {
      es.close();
    };
  },

  // Releases
  listReleases: (owner: string, repo: string) =>
    req<Release[]>(`/releases/list?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`),
  classifyReleases: (owner: string, repo: string, proxy?: string) =>
    req<ClassifyResponse>('/releases/classify', { method: 'POST', body: JSON.stringify({ owner, repo, proxy }) }),

  // Settings (unchanged)
  getSettings: () => req<Settings>('/settings'),
  updateSettings: (settings: Partial<Settings>) => req<Settings>('/settings', { method: 'PUT', body: JSON.stringify(settings) }),
  restartServer: () => req<{ status: string }>('/settings/restart', { method: 'POST' }),
  clearCache: () => req<{ status: string; freed_bytes: number; last_cache_cleanup: string }>('/settings/cache/clear', { method: 'POST' }),

  // Platform management
  getPlatforms: () => req<Platform[]>('/platforms'),
  setPlatformEnabled: (platform: string, enabled: boolean) => req(`/platforms/${platform}/enabled`, { method: 'PUT', body: JSON.stringify({ enabled }) }),
  getPlatformToken: (platform: string) => req<{ configured: boolean }>(`/platforms/${platform}/token`),
  setPlatformToken: (platform: string, token: string) => req(`/platforms/${platform}/token`, { method: 'PUT', body: JSON.stringify({ token }) }),
  deletePlatformToken: (platform: string) => req(`/platforms/${platform}/token`, { method: 'DELETE' }),
  getPlatformQuota: (platform: string) => req<PlatformQuota>(`/platforms/${platform}/quota`),
  // Verify a platform token without storing it first. When `token` is given,
  // that token is sent to the platform for verification; when it is omitted
  // or empty, the already-stored token is verified. The server never stores
  // the token through this route, so an invalid token is not written. Like
  // the account routes, the server may wait on a platform answer, so the
  // request gets the same 90-second timeout the account verify route uses.
  verifyPlatformToken: (platform: string, token?: string) =>
    req<{ valid: boolean; login: string; display_name?: string; avatar_url?: string; profile_url?: string }>(
      `/platforms/${platform}/verify`,
      { method: 'POST', body: JSON.stringify(token ? { token } : {}), timeoutMs: 90_000 },
    ),

  // Platform accounts (starred / watched list import)
  listAccountProviders: () => req<{ platforms: string[] }>('/platform-accounts/providers'),
  listPlatformAccounts: (signal?: AbortSignal) => req<PlatformAccount[]>('/platform-accounts', { signal }),
  // Add, verify, delete and sync all wait for the platform to answer and may
  // wait in the server's queue for account requests first, so none of them
  // fits the default request timeout. Add, verify and delete get 90 seconds,
  // more than the server needs at worst for them, so the browser does not
  // abort a request the server is still working on. A sync reads whole lists
  // and gets 120 seconds.
  addPlatformAccount: (platform: string, token: string) =>
    req<PlatformAccount>('/platform-accounts', { method: 'POST', body: JSON.stringify({ platform, token }), timeoutMs: 90_000 }),
  verifyPlatformAccount: (id: string) =>
    req<PlatformAccount>(`/platform-accounts/${id}/verify`, { method: 'POST', timeoutMs: 90_000 }),
  deletePlatformAccount: (id: string) =>
    req<{ status: string }>(`/platform-accounts/${id}`, { method: 'DELETE', timeoutMs: 90_000 }),
  syncPlatformAccountList: (id: string, kind: AccountListKind) =>
    req<PlatformAccountListStatus>(`/platform-accounts/${id}/lists/${kind}/sync`, { method: 'POST', timeoutMs: 120_000 }),
  // The OAuth login of a platform account: start opens one of the two flows
  // GitHub offers — the browser flow, or the device flow when the server
  // cannot take the browser back — and poll answers where the session
  // stands. The server may wait on GitHub behind both, so both take the
  // long timeout of an account request. `login` is the optional GitHub
  // username the authorize page should ask for — the way to add a second
  // account while the browser is signed in as the first; an empty value
  // sends no hint, the same as none.
  oauthStart: (method: OAuthMethod, login?: string) =>
    req<OAuthStartAnswer>('/platform-accounts/oauth/start', {
      method: 'POST',
      body: JSON.stringify(login ? { method, login } : { method }),
      timeoutMs: 90_000,
    }),
  oauthPoll: (sessionId: string) =>
    req<OAuthPollAnswer>('/platform-accounts/oauth/poll', { method: 'POST', body: JSON.stringify({ session_id: sessionId }), timeoutMs: 90_000 }),
  // The URL of an account's avatar through the server-side proxy: what the
  // avatar image of an account row points at, so the picture loads through
  // the server's network path — the global proxy included — instead of the
  // browser's, which may not reach the platform's image host at all.
  platformAccountAvatarUrl: (id: string) => `${BASE}/platform-accounts/${encodeURIComponent(id)}/avatar`,
  listPlatformAccountRepos: (id: string, kind: AccountListKind, params?: PlatformAccountRepoQuery, signal?: AbortSignal) => {
    const qs = new URLSearchParams({ list: kind });
    if (params?.dock_id) qs.set('dock_id', params.dock_id);
    if (params?.q) qs.set('q', params.q);
    // Sent only when asked for: the server reads a missing flag as `false`.
    if (params?.only_actionable) qs.set('only_actionable', 'true');
    if (params?.offset != null) qs.set('offset', String(params.offset));
    if (params?.limit != null) qs.set('limit', String(params.limit));
    return req<PlatformAccountRepoPage>(`/platform-accounts/${id}/repos?${qs}`, { signal });
  },

  // Filesystem
  browse: (path: string, dockId: string) => req<DirEntry[]>(`/fs/browse?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),
  validate: (path: string, dockId: string) => req<ValidateResponse>('/fs/validate', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),
  mkdir: (path: string, dockId: string) => req<{ status: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ path, dock_id: dockId }) }),
  canonicalize: (path: string, dockId: string) => req<{ path: string }>(`/fs/canonical?path=${encodeURIComponent(path)}&dock_id=${encodeURIComponent(dockId)}`),
  systemBrowse: (path: string) => req<DirEntry[]>(`/fs/system-browse?path=${encodeURIComponent(path)}`),
  systemValidate: (path: string) => req<ValidateResponse>('/fs/system-validate', { method: 'POST', body: JSON.stringify({ path }) }),
  systemMkdir: (path: string) => req<{ status: string }>('/fs/system-mkdir', { method: 'POST', body: JSON.stringify({ path }) }),
  systemCanonical: (path: string) => req<{ path: string }>(`/fs/system-canonical?path=${encodeURIComponent(path)}`),
  listDrives: () => req<{ drive: string; label: string; available_bytes: number }[]>('/fs/drives'),

  // Storage stats
  getStorageStats: (dockId?: string) => {
    const qs = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
    return req<StorageStats>(`/stats/storage${qs}`);
  },

  getStorageAnalysis: (params?: { group_by?: string; dock_id?: string }) => {
    const qs = new URLSearchParams();
    if (params?.group_by) qs.set('group_by', params.group_by);
    if (params?.dock_id) qs.set('dock_id', params.dock_id);
    const query = qs.toString();
    return req<StorageAnalysisResponse>(`/stats/storage-analysis${query ? `?${query}` : ''}`);
  },

  getStorageOverview: () =>
    req<StorageOverview>('/stats/storage-overview'),

  getStorageTrend: (days?: number, dockId?: string) => {
    const qs = new URLSearchParams();
    if (days !== undefined) qs.set('days', String(days));
    if (dockId) qs.set('dock_id', dockId);
    const query = qs.toString();
    return req<StorageTrendPoint[]>(`/stats/storage-trend${query ? `?${query}` : ''}`);
  },

  getStorageByPlatform: (dockId?: string) => {
    const qs = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
    return req<StorageByPlatformItem[]>(`/stats/storage-by-platform${qs}`);
  },

  getStorageTopRepos: (limit?: number, dockId?: string, withGrowth?: boolean) => {
    const qs = new URLSearchParams();
    if (limit) qs.set('limit', String(limit));
    if (dockId) qs.set('dock_id', dockId);
    // Sent only when requested, so existing callers keep their exact request string.
    if (withGrowth) qs.set('with_growth', 'true');
    const query = qs.toString();
    return req<StorageTopRepoItem[]>(`/stats/storage-top-repos${query ? `?${query}` : ''}`);
  },

  triggerStorageSnapshot: () => req<{ status: string; task_id: string }>('/stats/storage-snapshot', { method: 'POST' }),
  getStorageSnapshotStatus: () => req<DiskScanStatus>('/stats/storage-snapshot'),

  // Disk usage
  getDiskUsage: (dockId?: string) => {
    const qs = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
    return req<DiskUsageResponse>(`/disk-usage${qs}`);
  },

  // Config
  getConfig: () => req<Record<string, unknown>>('/config'),
  previewConfig: (json: string) => req<Record<string, unknown>>('/config/preview', { method: 'POST', body: JSON.stringify({ json }) }),
  importConfig: (json: string) => req('/config/import', { method: 'POST', body: JSON.stringify({ json }) }),
  exportConfig: () => req<Record<string, unknown>>('/config/export'),
  factoryReset: () => req<{ status: string; task_id: string }>('/settings/factory-reset', { method: 'POST' }),

  getDashboardSummary: () => req<DashboardSummary>('/dashboard/summary'),

  // Notifications
  listNotifications: (params?: { limit?: number; offset?: number; unread?: boolean }) => {
    const qs = new URLSearchParams();
    if (params?.limit != null) qs.set('limit', String(params.limit));
    if (params?.offset != null) qs.set('offset', String(params.offset));
    if (params?.unread) qs.set('unread', 'true');
    const q = qs.toString();
    return req<NotificationItem[]>(`/notifications${q ? '?' + q : ''}`);
  },
  markNotificationRead: (id: string) => req(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' }),
  markAllNotificationsRead: () => req('/notifications/read-all', { method: 'POST' }),
  deleteNotification: (id: string) => req(`/notifications/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  deleteAllNotifications: (params?: { readOnly?: boolean }) => {
    const qs = new URLSearchParams();
    qs.set('confirm', 'true');
    if (params?.readOnly) qs.set('read_only', 'true');
    return req(`/notifications?${qs.toString()}`, { method: 'DELETE' });
  },

  // Destinations
  listDestinations: (itemId: string) =>
    req<Destination[]>(`/items/${itemId}/destinations`),
  createDestination: (itemId: string, data: NewDestination) =>
    req<Destination>(`/items/${itemId}/destinations`, {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateDestination: (itemId: string, destId: string, data: Partial<Destination>) =>
    req<Destination>(`/items/${itemId}/destinations/${destId}`, {
      method: 'PATCH',
      body: JSON.stringify(data),
    }),
  deleteDestination: (itemId: string, destId: string) =>
    req<void>(`/items/${itemId}/destinations/${destId}`, {
      method: 'DELETE',
    }),

  // Git check
  gitCheck: () =>
    req<{ available: boolean; version: string | null }>('/settings/git-check'),
};
