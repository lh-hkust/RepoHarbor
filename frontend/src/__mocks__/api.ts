import { vi } from 'vitest';
import type { PlatformAccount, PlatformAccountListStatus, PlatformAccountRepoPage } from '../domain';

/** A freshly built platform account in the shape the API returns. */
function mockPlatformAccount(): PlatformAccount {
  return {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: 'The Octocat',
    avatar_url: null,
    profile_url: 'https://github.com/octocat',
    account_type: 'user',
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    last_verified_at: null,
    lists: [],
  };
}

export function createMockApi() {
  return {
    listDocks: vi.fn().mockResolvedValue([]),
    createDock: vi.fn().mockResolvedValue({}),
    getDock: vi.fn().mockResolvedValue({}),
    updateDock: vi.fn().mockResolvedValue({}),
    dockEditPreview: vi.fn().mockResolvedValue({}),
    deleteDock: vi.fn().mockResolvedValue({}),
    dockDeletionPreview: vi.fn().mockResolvedValue({}),

    listRepositories: vi.fn().mockResolvedValue([]),
    createRepository: vi.fn().mockResolvedValue({}),
    getRepository: vi.fn().mockResolvedValue({}),
    deleteRepository: vi.fn().mockResolvedValue({ status: 'ok' }),
    getDeletePreview: vi.fn().mockResolvedValue({}),

    addRepoToDock: vi.fn().mockResolvedValue({}),
    removeRepoFromDock: vi.fn().mockResolvedValue({}),

    // Collections (fleets): empty-tree / no-op defaults (CT0)
    listCollections: vi.fn().mockResolvedValue([]),
    listCollectionStats: vi.fn().mockResolvedValue([]),
    createCollection: vi.fn().mockResolvedValue({}),
    updateCollection: vi.fn().mockResolvedValue({}),
    deleteCollection: vi.fn().mockResolvedValue(undefined),
    addReposToCollection: vi.fn().mockResolvedValue({ added: 0, skipped: 0 }),
    removeReposFromCollection: vi.fn().mockResolvedValue({ removed: 0 }),

    listSyncItems: vi.fn().mockResolvedValue([]),
    createSyncItem: vi.fn().mockResolvedValue({}),
    getSyncItem: vi.fn().mockResolvedValue({}),
    updateSyncItem: vi.fn().mockResolvedValue({}),
    deleteSyncItem: vi.fn().mockResolvedValue({}),
    itemDeletionPreview: vi.fn().mockResolvedValue({}),
    moveSyncItem: vi.fn().mockResolvedValue({}),
    configPreviewSyncItem: vi.fn().mockResolvedValue({}),

    listSyncTasks: vi.fn().mockResolvedValue([]),
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),

    getSchedulerStatus: vi.fn().mockResolvedValue({ enabled: false, running: false }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: false }),

    cleanupLogs: vi.fn().mockResolvedValue({ deleted: 0 }),
    getLogsStats: vi.fn().mockResolvedValue({}),

    preview: vi.fn().mockResolvedValue([]),
    execute: vi.fn().mockResolvedValue({}),
    cancelTask: vi.fn().mockResolvedValue({ status: 'cancelled' }),
    syncReleases: vi.fn().mockResolvedValue({}),
    previewReleaseSync: vi.fn().mockResolvedValue({}),

    subscribeTaskEvents: vi.fn().mockReturnValue(() => {}),

    listReleases: vi.fn().mockResolvedValue([]),
    classifyReleases: vi.fn().mockResolvedValue({}),

    getSettings: vi.fn().mockResolvedValue({}),
    updateSettings: vi.fn().mockResolvedValue({}),
    restartServer: vi.fn().mockResolvedValue({ status: 'ok' }),

    getPlatforms: vi.fn().mockResolvedValue([]),
    setPlatformEnabled: vi.fn().mockResolvedValue({}),
    getPlatformToken: vi.fn().mockResolvedValue({ configured: false }),
    setPlatformToken: vi.fn().mockResolvedValue({}),
    deletePlatformToken: vi.fn().mockResolvedValue({}),
    getPlatformQuota: vi.fn().mockResolvedValue({}),
    verifyPlatformToken: vi.fn().mockResolvedValue({ valid: true, login: 'mock-user' }),

    // Platform accounts
    listAccountProviders: vi.fn().mockResolvedValue({ platforms: [] }),
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    addPlatformAccount: vi.fn().mockResolvedValue(mockPlatformAccount()),
    verifyPlatformAccount: vi.fn().mockResolvedValue(mockPlatformAccount()),
    deletePlatformAccount: vi.fn().mockResolvedValue({ status: 'ok' }),
    syncPlatformAccountList: vi.fn().mockResolvedValue({
      list_kind: 'starred',
      synced_at: '2026-01-01T00:00:00Z',
      item_count: 0,
      truncated: false,
    } satisfies PlatformAccountListStatus),
    listPlatformAccountRepos: vi.fn().mockResolvedValue({
      items: [],
      total: 0,
      offset: 0,
      limit: 100,
      counts: null,
      synced_at: null,
      truncated: false,
    } satisfies PlatformAccountRepoPage),

    browse: vi.fn().mockResolvedValue([]),
    validate: vi.fn().mockResolvedValue({ valid: true }),
    mkdir: vi.fn().mockResolvedValue({ status: 'ok' }),
    canonicalize: vi.fn().mockResolvedValue({ path: '' }),
    systemBrowse: vi.fn().mockResolvedValue([]),
    listDrives: vi.fn().mockResolvedValue([
      { drive: 'C:\\', label: 'System', available_bytes: 107374182400 },
      { drive: 'D:\\', label: 'Data', available_bytes: 53687091200 },
    ]),
    systemValidate: vi.fn().mockResolvedValue({ valid: true }),
    systemMkdir: vi.fn().mockResolvedValue({ status: 'ok' }),
    systemCanonical: vi.fn().mockResolvedValue({ path: '' }),

    getStorageStats: vi.fn().mockResolvedValue({}),
    getStorageAnalysis: vi.fn().mockResolvedValue({}),
    getStorageOverview: vi.fn().mockResolvedValue({}),
    getStorageTrend: vi.fn().mockResolvedValue([]),
    getStorageByPlatform: vi.fn().mockResolvedValue([]),
    getStorageTopRepos: vi.fn().mockResolvedValue([]),
    triggerStorageSnapshot: vi.fn().mockResolvedValue(undefined),
    getStorageSnapshotStatus: vi.fn().mockResolvedValue({ state: 'idle' }),

    getDiskUsage: vi.fn().mockResolvedValue({}),

    getConfig: vi.fn().mockResolvedValue({}),
    importConfig: vi.fn().mockResolvedValue({}),
    exportConfig: vi.fn().mockResolvedValue({}),

    getDashboardSummary: vi.fn().mockResolvedValue({}),

    getTaskStatus: vi.fn().mockResolvedValue({ state: 'running', phase: 'clone', current: 0, total: 0 }),
  };
}

export type MockApi = ReturnType<typeof createMockApi>;

const mockApi = createMockApi();
export default mockApi;
