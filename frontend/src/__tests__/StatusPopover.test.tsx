import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test-utils';
import type { SyncItem } from '../domain';

vi.mock('../api', () => ({
  api: {
    listSyncItems: vi.fn().mockResolvedValue([]),
  },
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  useLocation: () => ({ pathname: '/' }),
  useParams: () => ({}),
}));

import { StatusPopover } from '../components/StatusPopover';
import { api } from '../api';

function createItems(count: number, branchPrefix = 'branch'): SyncItem[] {
  return Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    repo_id: 'repo1',
    dock_id: 'dock1',
    item_type: 'source' as const,
    branch: `${branchPrefix}-${i}`,
    source_path: '',
    mirror: false,
    proxy: null,
    exclude_patterns: [],
    release_filter: null,
    local_path_override: null,
    sync_frequency: null,
    last_status: 'success' as const,
    last_synced_at: null,
    last_commit: null,
    current_state: 'idle' as const,
    dirty: false,
    storage_size: 0,
    paused: false,
    priority: 0,
    created_at: '',
    updated_at: '',
  }));
}

let anchorDiv: HTMLDivElement;

beforeEach(() => {
  anchorDiv = document.createElement('div');
  document.body.appendChild(anchorDiv);
});

afterEach(() => {
  vi.clearAllMocks();
  if (anchorDiv.parentNode) {
    anchorDiv.parentNode.removeChild(anchorDiv);
  }
});

function renderPopover(initialItems?: SyncItem[] | null) {
  const anchorRef = { current: anchorDiv } as React.RefObject<HTMLElement>;
  return renderWithProviders(
    <StatusPopover
      repoId="repo1"
      anchorRef={anchorRef}
      onClose={vi.fn()}
      initialItems={initialItems}
      onItemsLoaded={vi.fn()}
    />
  );
}

describe('StatusPopover search visibility', () => {
  it('search_box_not_shown_when_fewer_than_100_items', async () => {
    const items = createItems(10, 'branch');
    vi.mocked(api.listSyncItems).mockResolvedValue(items);

    renderPopover(items);

    await waitFor(() => {
      expect(screen.getByText('syncHistory')).toBeInTheDocument();
    });

    expect(screen.queryByPlaceholderText('searchItems')).not.toBeInTheDocument();
  });

  it('search_box_shown_when_100_or_more_items', async () => {
    const items = createItems(100, 'branch');
    vi.mocked(api.listSyncItems).mockResolvedValue(items);

    renderPopover(items);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('searchItems')).toBeInTheDocument();
    });
  });
});

describe('StatusPopover search filtering', () => {
  it('search_filters_items_by_branch', async () => {
    const items: SyncItem[] = [];
    for (let i = 0; i < 100; i++) {
      items.push({
        ...createItems(1, 'x')[0],
        id: `item-${i}`,
        branch: i < 5 ? `feature-${i}` : 'main',
      });
    }
    vi.mocked(api.listSyncItems).mockResolvedValue(items);

    const user = userEvent.setup();
    renderPopover(items);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('searchItems')).toBeInTheDocument();
    });

    await user.type(screen.getByPlaceholderText('searchItems'), 'feature');

    await waitFor(() => {
      expect(screen.getByText('feature-0')).toBeInTheDocument();
    });
    expect(screen.getByText('feature-1')).toBeInTheDocument();
    expect(screen.getByText('feature-4')).toBeInTheDocument();
    expect(screen.queryByText('main')).not.toBeInTheDocument();
  });

  it('search_shows_no_matches_when_no_results', async () => {
    const items = createItems(100, 'branch');
    vi.mocked(api.listSyncItems).mockResolvedValue(items);

    const user = userEvent.setup();
    renderPopover(items);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('searchItems')).toBeInTheDocument();
    });

    await user.type(screen.getByPlaceholderText('searchItems'), 'xyznomatch');

    await waitFor(() => {
      expect(screen.getByText('noMatches')).toBeInTheDocument();
    });
  });

  it('search_cleared_shows_all_items_again', async () => {
    const items: SyncItem[] = [];
    for (let i = 0; i < 100; i++) {
      items.push({
        ...createItems(1, 'x')[0],
        id: `item-${i}`,
        branch: i < 5 ? `feature-${i}` : 'main',
      });
    }
    vi.mocked(api.listSyncItems).mockResolvedValue(items);

    const user = userEvent.setup();
    renderPopover(items);

    await waitFor(() => {
      expect(screen.getByPlaceholderText('searchItems')).toBeInTheDocument();
    });

    await user.type(screen.getByPlaceholderText('searchItems'), 'feature');
    await waitFor(() => {
      expect(screen.queryByText('main')).not.toBeInTheDocument();
    });

    await user.clear(screen.getByPlaceholderText('searchItems'));
    await waitFor(() => {
      expect(screen.getAllByText('main').length).toBeGreaterThan(0);
    });
  });
});
