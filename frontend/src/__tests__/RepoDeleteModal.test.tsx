import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { translations } from '../i18n';
import { api } from '../api';
import type { DeletePreview, RepositoryListItem } from '../domain';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { renderWithTheme } from '../test-utils';
import { RepoDeleteModal } from '../components/RepoDeleteModal';

/**
 * C4-A8 (R7): the repository delete dialog's cascade preview also names
 * the fleet memberships the deletion releases — the line exists only when
 * there is one to name.
 */
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getDeletePreview: vi.fn(),
      deleteRepository: vi.fn(),
    },
  };
});

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({
    onOperationProgress: vi.fn().mockReturnValue(() => () => {}),
    onOperationCompleted: vi.fn().mockReturnValue(() => () => {}),
  }),
}));

const repo: RepositoryListItem = {
  id: 'r1',
  url: 'https://github.com/octocat/hello-world',
  protocol: 'https',
  platform: 'github',
  owner: 'octocat',
  repo: 'hello-world',
  repo_created_at: null,
  repo_updated_at: null,
  created_at: '',
  total_size: 1024,
  sync_item_count: 2,
  dock_names: ['Default'],
  aggregated_status: 'synced',
  has_dirty_items: false,
  all_paused: false,
  has_active_tasks: false,
};

/** The real English dictionary: assertions check the copy users see. */
function configValue(): ConfigState {
  return {
    repositories: [],
    syncItems: [],
    docks: [],
    settings: null,
    selectedRepo: null,
    selectedSyncItem: null,
    setSelectedRepo: vi.fn(),
    setSelectedSyncItem: vi.fn(),
    refreshRepositories: vi.fn().mockResolvedValue(undefined),
    refreshSyncItems: vi.fn().mockResolvedValue(undefined),
    refreshAllSyncItems: vi.fn().mockResolvedValue(undefined),
    updateSyncItemState: vi.fn(),
    t: (key: keyof typeof translations.en) => translations.en[key],
  } as unknown as ConfigState;
}

function renderModal() {
  return renderWithTheme(
    <ConfigContext.Provider value={configValue()}>
      <RepoDeleteModal repo={repo} onClose={vi.fn()} onDeleted={vi.fn()} />
    </ConfigContext.Provider>,
  );
}

function preview(overrides: Partial<DeletePreview> = {}): DeletePreview {
  return {
    sync_item_count: 2,
    task_count: 3,
    total_size: 4096,
    collection_count: 0,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(api.getDeletePreview).mockResolvedValue(preview());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RepoDeleteModal cascade preview fleet count (C4-A8, R7)', () => {
  it('names the fleet memberships the deletion releases, with the count', async () => {
    vi.mocked(api.getDeletePreview).mockResolvedValueOnce(preview({ collection_count: 2 }));
    renderModal();

    // The preview loads and the fleet line reports the two memberships —
    // interpolated, not the raw placeholder (the bullet prefixes each
    // cascade line, so the matchers are partial).
    expect(await screen.findByText(/Removed from 2 fleets/)).toBeInTheDocument();
    // The legacy cascade lines stay as they were.
    expect(screen.getByText(/2 sync items \(local files\)/)).toBeInTheDocument();
    expect(screen.getByText(/3 task records/)).toBeInTheDocument();
  });

  it('omits the fleet line entirely for a repository in no fleet', async () => {
    renderModal();

    await waitFor(() => expect(api.getDeletePreview).toHaveBeenCalled());
    await screen.findByText('This will delete:');
    // No membership to release: the line is gone, the rest of the preview
    // stays.
    expect(screen.queryByText(/Removed from \d+ fleets/)).not.toBeInTheDocument();
    expect(screen.getByText(/2 sync items \(local files\)/)).toBeInTheDocument();
  });

  it('defines the fleet line copy in both languages, placeholder-symmetric', () => {
    const placeholders = (value: string) => Array.from(value.matchAll(/\{(\w+)\}/g), m => m[1]).sort();
    expect(translations.en.collectionDeletePreviewLine).toBe('Removed from {count} fleets');
    expect(translations.zh.collectionDeletePreviewLine).toBe('将从 {count} 个船队移出');
    expect(placeholders(translations.en.collectionDeletePreviewLine))
      .toEqual(placeholders(translations.zh.collectionDeletePreviewLine));
  });
});
