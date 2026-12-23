import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { renderWithTheme } from '../test-utils';
import type { DockListItem } from '../domain';
import { DockListView } from '../components/DockListView';
import { DockCenterView } from '../components/DockCenterView';

function mockMatchMedia() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

const { recoverDockMock, refreshMock, refreshRepositoriesMock, updateSyncItemStateMock, onToastMock, docksRef } = vi.hoisted(() => ({
  recoverDockMock: vi.fn(),
  refreshMock: vi.fn().mockResolvedValue(undefined),
  refreshRepositoriesMock: vi.fn().mockResolvedValue(undefined),
  updateSyncItemStateMock: vi.fn(),
  onToastMock: vi.fn(),
  docksRef: { current: [] as DockListItem[] },
}));

vi.mock('../api', () => ({
  api: {
    recoverDock: recoverDockMock,
    listSyncItems: vi.fn().mockResolvedValue([]),
    getStorageStats: vi.fn().mockResolvedValue({ docks: [] }),
    reorderDocks: vi.fn().mockResolvedValue({}),
    listTasksFiltered: vi.fn().mockResolvedValue({ total: 0 }),
    updateDock: vi.fn().mockResolvedValue({}),
    deleteDock: vi.fn().mockResolvedValue({}),
    // Account import dialog (mounted by DockCenterView, opened by none of these tests)
    listPlatformAccounts: vi.fn().mockResolvedValue([]),
    listPlatformAccountRepos: vi.fn().mockResolvedValue({ items: [], total: 0, offset: 0, limit: 100, counts: null, synced_at: null, truncated: false }),
    syncPlatformAccountList: vi.fn(),
    createRepository: vi.fn(),
    addRepoToDock: vi.fn(),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
    docks: docksRef.current,
    repositories: [],
    syncItems: [],
    schedulerStatus: { enabled: true },
    refresh: refreshMock,
    refreshRepositories: refreshRepositoriesMock,
    updateSyncItemState: updateSyncItemStateMock,
    colorMode: 'dark',
    fontSize: 'base',
  }),
}));

const failedDock: DockListItem = {
  id: 'dock-failed',
  name: 'Broken Harbor',
  root_path: '/d/broken',
  naming_strategy: '{owner}/{repo}/{type}',
  default_proxy: null,
  default_sync_frequency: null,
  scheduler_enabled: true,
  created_at: '',
  total_size: 0,
  migration_state: 'migration_failed',
};

const normalDock: DockListItem = {
  id: 'dock-ok',
  name: 'Quiet Harbor',
  root_path: '/d/quiet',
  naming_strategy: '{owner}/{repo}/{type}',
  default_proxy: null,
  default_sync_frequency: null,
  scheduler_enabled: true,
  created_at: '',
  total_size: 0,
  migration_state: 'idle',
};

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    registerActiveTask: vi.fn(),
    unregisterActiveTask: vi.fn(),
    acquirePollSlot: vi.fn().mockReturnValue(true),
    releasePollSlot: vi.fn(),
    onOperationProgress: vi.fn().mockReturnValue(() => () => {}),
    onOperationCompleted: vi.fn().mockReturnValue(() => () => {}),
  }),
}));

vi.mock('../hooks/useSyncItemOperations', () => ({
  useSyncItemOperations: () => ({
    activeTaskIds: new Map(),
    operationProgress: null,
    taskProgress: new Map(),
    showMoveMenu: null,
    targetDockId: '',
    moveMode: 'item-only',
    moveMenuRef: { current: null },
    editSyncItem: null,
    deleteItemId: null,
    releasePreview: null,
    releasePreviewId: null,
    sourceConfirm: null,
    handleSync: vi.fn(),
    handleCancel: vi.fn(),
    handleTogglePause: vi.fn(),
    handleEditSyncItem: vi.fn(),
    handleDeleteSyncItem: vi.fn(),
    handleDeleteSyncItemClick: vi.fn(),
    handleMoveItem: vi.fn(),
    handleStopAll: vi.fn(),
    handleToggleMoveMenu: vi.fn(),
    updateMoveMode: vi.fn(),
    updateTargetDockId: vi.fn(),
    clearEditSyncItem: vi.fn(),
    clearDeleteItem: vi.fn(),
    handleReleasePreviewConfirm: vi.fn(),
    handleReleasePreviewCancel: vi.fn(),
    handleSourceConfirmExecute: vi.fn(),
    handleSourceConfirmCancel: vi.fn(),
  }),
}));

vi.mock('../hooks/useBatchOperations', () => ({
  useBatchOperations: () => ({
    batchProgress: { open: false, title: '', total: 0, completed: 0, failed: [] },
    runBatch: vi.fn(),
    retryBatchFailed: vi.fn(),
    closeBatchProgress: vi.fn(),
  }),
  createSyncBatchEntry: vi.fn(),
}));

vi.mock('react-router-dom', () => ({
  useSearchParams: () => [new URLSearchParams(), vi.fn()],
  useParams: () => ({ dockId: 'dock-failed' }),
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
}));

// Heavy children are out of scope: stub the sync item row so failures inside
// its badge logic cannot surface here.
vi.mock('../components/SyncItemRow', () => ({
  SyncItemRow: () => <div data-testid="sync-item-row-stub" />,
}));

vi.mock('../components/RepoTable', () => ({
  RepoTable: () => <div data-testid="repo-table-stub" />,
  DEFAULT_REPO_PAGE_SIZE: 50,
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  docksRef.current = [];
});

beforeEach(() => {
  mockMatchMedia();
});

describe('DockListView migration_failed recovery (ER-20 / T10)', () => {
  beforeEach(() => {
    docksRef.current = [failedDock, normalDock];
  });

  it('renders the recover entry only for a migration_failed dock', () => {
    renderWithTheme(<DockListView />);

    const recoverButtons = screen.getAllByRole('button', { name: 'dockRecoverButton' });
    expect(recoverButtons).toHaveLength(1);
  });

  it('opens a confirmation dialog explaining the recovery, then calls the API, refreshes and closes', async () => {
    const user = userEvent.setup();
    renderWithTheme(<DockListView />);

    await user.click(screen.getByRole('button', { name: 'dockRecoverButton' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('dockRecoverConfirmTitle')).toBeInTheDocument();
    expect(within(dialog).getByText('dockRecoverConfirmBody')).toBeInTheDocument();

    recoverDockMock.mockResolvedValueOnce({ id: failedDock.id });

    await user.click(within(dialog).getByRole('button', { name: 'dockRecoverButton' }));

    await waitFor(() => {
      expect(recoverDockMock).toHaveBeenCalledWith('dock-failed');
    });
    await waitFor(() => {
      expect(refreshMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('keeps the dialog open and toasts when recovery fails', async () => {
    const user = userEvent.setup();
    renderWithTheme(<DockListView />);

    await user.click(screen.getByRole('button', { name: 'dockRecoverButton' }));
    const dialog = await screen.findByRole('dialog');

    recoverDockMock.mockRejectedValueOnce(new Error('conflict'));
    const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

    await user.click(within(dialog).getByRole('button', { name: 'dockRecoverButton' }));

    await waitFor(() => {
      expect(recoverDockMock).toHaveBeenCalledWith('dock-failed');
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(dispatchSpy).toHaveBeenCalled();
    expect(refreshMock).not.toHaveBeenCalled();
  });
});

describe('DockCenterView migration_failed recovery (ER-20 / T10)', () => {
  beforeEach(() => {
    docksRef.current = [failedDock];
  });

  it('renders the recover entry next to the failure badge and confirms the call', async () => {
    const user = userEvent.setup();
    renderWithTheme(<DockCenterView onToast={onToastMock} />);

    // Failure badge present, and the recover button next to it.
    expect(screen.getByText('dockMigrationFailedBadge')).toBeInTheDocument();
    const recoverButton = screen.getByRole('button', { name: 'dockRecoverButton' });
    await user.click(recoverButton);

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('dockRecoverConfirmTitle')).toBeInTheDocument();
    expect(within(dialog).getByText('dockRecoverConfirmBody')).toBeInTheDocument();

    recoverDockMock.mockResolvedValueOnce({ id: failedDock.id });

    await user.click(within(dialog).getByRole('button', { name: 'dockRecoverButton' }));

    await waitFor(() => {
      expect(recoverDockMock).toHaveBeenCalledWith('dock-failed');
    });
    await waitFor(() => {
      expect(refreshMock).toHaveBeenCalled();
    });
    await waitFor(() => {
      expect(onToastMock).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'dockRecoverSuccessToast', type: 'success' }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('does not render a recover entry for a dock without the failure state', () => {
    docksRef.current = [normalDock];
    renderWithTheme(<DockCenterView onToast={onToastMock} />);

    expect(screen.queryByRole('button', { name: 'dockRecoverButton' })).not.toBeInTheDocument();
    expect(screen.queryByText('dockMigrationFailedBadge')).not.toBeInTheDocument();
  });
});
