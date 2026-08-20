import type {
  Dock, GitRepository, SyncItem, SyncTask, Settings,
  PreviewResponse, ExecuteResponse, DirEntry, ValidateResponse,
  GitHubRelease, SyncResult, SchedulerStatus, TaskListResponse, LogsStats,
} from './domain';

const BASE = '/api';

async function req<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    headers: { 'Content-Type': 'application/json', ...options?.headers },
    ...options,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText, category: 'unknown' }));
    throw new Error(err.error || res.statusText);
  }
  return res.json();
}

export const api = {
  // Docks
  listDocks: () => req<Dock[]>('/docks'),
  createDock: (name: string, root_path: string, naming_strategy?: string) =>
    req<Dock>('/docks', { method: 'POST', body: JSON.stringify({ name, root_path, naming_strategy }) }),
  getDock: (id: string) => req<Dock>(`/docks/${id}`),
  updateDock: (id: string, patch: any) => req<Dock>(`/docks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteDock: (id: string) => req(`/docks/${id}`, { method: 'DELETE' }),

  // Repositories
  listRepositories: (dockId?: string) => {
    const qs = dockId ? `?dock_id=${encodeURIComponent(dockId)}` : '';
    return req<GitRepository[]>(`/repositories${qs}`);
  },
  createRepository: (url: string) =>
    req<GitRepository>('/repositories', { method: 'POST', body: JSON.stringify({ url }) }),
  getRepository: (id: string) => req<GitRepository>(`/repositories/${id}`),
  deleteRepository: (id: string) => req(`/repositories/${id}`, { method: 'DELETE' }),

  // Dock-Repository association
  addRepoToDock: (dockId: string, repoId: string, createDefaultSyncItems?: boolean) =>
    req(`/docks/${dockId}/repositories`, { method: 'POST', body: JSON.stringify({ repo_id: repoId, create_default_sync_items: createDefaultSyncItems }) }),
  removeRepoFromDock: (dockId: string, repoId: string) =>
    req(`/docks/${dockId}/repositories/${repoId}`, { method: 'DELETE' }),

  // Sync Items
  listSyncItems: (params?: { dock_id?: string; repo_id?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.dock_id) qs.set('dock_id', params.dock_id);
    if (params?.repo_id) qs.set('repo_id', params.repo_id);
    if (params?.status) qs.set('status', params.status);
    const query = qs.toString();
    return req<SyncItem[]>(query ? `/sync-items?${query}` : '/sync-items');
  },
  createSyncItem: (repo_id: string, dock_id: string, item_type: string, branch?: string, source_path?: string) =>
    req<SyncItem>('/sync-items', { method: 'POST', body: JSON.stringify({ repo_id, dock_id, item_type, branch, source_path }) }),
  getSyncItem: (id: string) => req<SyncItem>(`/sync-items/${id}`),
  updateSyncItem: (id: string, patch: any) => req<SyncItem>(`/sync-items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteSyncItem: (id: string) => req(`/sync-items/${id}`, { method: 'DELETE' }),
  moveSyncItem: (id: string, target_dock_id: string, move_files: boolean) =>
    req(`/sync-items/${id}/move`, { method: 'POST', body: JSON.stringify({ target_dock_id, move_files }) }),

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
  cleanupLogs: () => req<{ deleted: number }>('/logs/cleanup', { method: 'POST' }),
  getLogsStats: () => req<LogsStats>('/logs/stats'),

  // Sync operations (unchanged)
  preview: (itemIds: string[]) =>
    req<PreviewResponse[]>('/sync/preview', { method: 'POST', body: JSON.stringify({ item_ids: itemIds }) }),
  execute: (previewId: string, force?: boolean) =>
    req<ExecuteResponse>('/sync/execute', { method: 'POST', body: JSON.stringify({ preview_id: previewId, force }) }),
  cancel: (previewId: string) =>
    req('/sync/cancel', { method: 'POST', body: JSON.stringify({ preview_id: previewId }) }),

  // Releases (unchanged)
  listReleases: (owner: string, repo: string) =>
    req<GitHubRelease[]>(`/releases/list?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`),
  syncReleases: (itemId: string) =>
    req<{ status: string; result: SyncResult }>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId }) }),

  // Settings (unchanged)
  getSettings: () => req<Settings>('/settings'),
  updateSettings: (settings: any) => req('/settings', { method: 'PUT', body: JSON.stringify(settings) }),

  // Filesystem (unchanged)
  browse: (path: string) => req<DirEntry[]>(`/fs/browse?path=${encodeURIComponent(path)}`),
  validate: (path: string) => req<ValidateResponse>(`/fs/validate?path=${encodeURIComponent(path)}`, { method: 'POST' }),
  mkdir: (path: string) => req<{ status: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ path }) }),
  canonicalize: (path: string) => req<{ path: string }>(`/fs/canonical?path=${encodeURIComponent(path)}`),

  // Config (unchanged)
  getConfig: () => req<any>('/config'),
  importConfig: (json: string) => req('/config/import', { method: 'POST', body: JSON.stringify({ json }) }),
  exportConfig: () => req<any>('/config/export'),
};
