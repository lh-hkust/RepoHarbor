import type {
  RootDirectory, SyncItem, Destination, Settings,
  PreviewResponse, ExecuteResponse, DirEntry, ValidateResponse,
  GitHubRelease, SyncResult,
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
  getConfig: () => req<any>('/config'),
  importConfig: (json: string) => req('/config/import', { method: 'POST', body: JSON.stringify({ json }) }),
  exportConfig: () => req<any>('/config/export'),

  listRoots: () => req<RootDirectory[]>('/roots'),
  createRoot: (path: string) => req<RootDirectory>('/roots', { method: 'POST', body: JSON.stringify({ path }) }),
  deleteRoot: (id: string) => req(`/roots/${id}`, { method: 'DELETE' }),

  createGroup: (root_id: string, path: string) => req('/groups', { method: 'POST', body: JSON.stringify({ root_id, path }) }),
  deleteGroup: (root_id: string, path: string) => req('/groups', { method: 'DELETE', body: JSON.stringify({ root_id, path }) }),

  createItems: (urls: string[], root_id: string, folder_group: string, item_type?: string) =>
    req<SyncItem[]>('/items', { method: 'POST', body: JSON.stringify({ urls, root_id, folder_group, item_type }) }),
  listItems: (params?: { root_id?: string; folder_group?: string; status?: string }) => {
    const qs = new URLSearchParams();
    if (params?.root_id) qs.set('root_id', params.root_id);
    if (params?.folder_group) qs.set('folder_group', params.folder_group);
    if (params?.status) qs.set('status', params.status);
    return req<SyncItem[]>(`/items?${qs}`);
  },
  getItem: (id: string) => req<SyncItem>(`/items/${id}`),
  updateItem: (id: string, patch: any) => req<SyncItem>(`/items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteItem: (id: string) => req(`/items/${id}`, { method: 'DELETE' }),
  moveItem: (id: string, root_id: string, folder_group: string, move_files: boolean) =>
    req<{ status: string; warning?: string }>(`/items/${id}/move`, { method: 'POST', body: JSON.stringify({ root_id, folder_group, move_files }) }),

  listDestinations: (itemId: string) => req<Destination[]>(`/items/${itemId}/destinations`),
  createDestination: (itemId: string, dest: any) =>
    req<Destination>(`/items/${itemId}/destinations`, { method: 'POST', body: JSON.stringify(dest) }),
  updateDestination: (itemId: string, destId: string, patch: any) =>
    req<Destination>(`/items/${itemId}/destinations/${destId}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteDestination: (itemId: string, destId: string) =>
    req(`/items/${itemId}/destinations/${destId}`, { method: 'DELETE' }),

  preview: (itemIds: string[]) =>
    req<PreviewResponse[]>('/sync/preview', { method: 'POST', body: JSON.stringify({ item_ids: itemIds }) }),
  execute: (previewId: string, force?: boolean) =>
    req<ExecuteResponse>('/sync/execute', { method: 'POST', body: JSON.stringify({ preview_id: previewId, force }) }),
  cancel: (previewId: string) =>
    req('/sync/cancel', { method: 'POST', body: JSON.stringify({ preview_id: previewId }) }),

  getSettings: () => req<Settings>('/settings'),
  updateSettings: (settings: any) => req('/settings', { method: 'PUT', body: JSON.stringify(settings) }),

  browse: (path: string) => req<DirEntry[]>(`/fs/browse?path=${encodeURIComponent(path)}`),
  validate: (path: string) => req<ValidateResponse>(`/fs/validate?path=${encodeURIComponent(path)}`, { method: 'POST' }),
  mkdir: (path: string) => req<{ status: string }>('/fs/mkdir', { method: 'POST', body: JSON.stringify({ path }) }),
  canonicalize: (path: string) => req<{ path: string }>(`/fs/canonical?path=${encodeURIComponent(path)}`),

  listReleases: (owner: string, repo: string) =>
    req<GitHubRelease[]>(`/releases/list?owner=${encodeURIComponent(owner)}&repo=${encodeURIComponent(repo)}`),
  syncReleases: (itemId: string) =>
    req<{ status: string; result: SyncResult }>('/releases/sync', { method: 'POST', body: JSON.stringify({ item_id: itemId }) }),
};
