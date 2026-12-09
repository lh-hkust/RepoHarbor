import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../test-utils';
import type { SyncItem, TaskEvent } from '../domain';
import { useSyncItemStateBadgeRender } from '../hooks/useSyncItemStateBadge';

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

function makeItem(partial: Partial<SyncItem> & Pick<SyncItem, 'id' | 'repo_id' | 'dock_id' | 'item_type' | 'branch' | 'storage_size'>): SyncItem {
  return {
    source_path: '',
    mirror: false,
    proxy: null,
    exclude_patterns: [],
    release_filter: null,
    local_path_override: null,
    sync_frequency: null,
    sync_timeout_seconds: null,
    last_status: null,
    last_synced_at: null,
    last_commit: null,
    current_state: 'idle',
    dirty: false,
    paused: false,
    priority: 0,
    created_at: '',
    updated_at: '',
    last_commit_date: null,
    latest_release_date: null,
    ...partial,
  };
}

/** Host component: the badge hook is consumed inside rows, so render it. */
function BadgeHost({ item, taskProgress }: { item: SyncItem; taskProgress?: TaskEvent }) {
  const badge = useSyncItemStateBadgeRender({ item, taskProgress, isBackoff: false, backoffRemaining: 0 });
  return <div data-testid="badge-host">{badge}</div>;
}

describe('useSyncItemStateBadge paused visibility (IN-11)', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('renders a paused chip when current_state is paused', () => {
    renderWithProviders(
      <BadgeHost item={makeItem({ id: 'i1', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'paused', paused: true })} />,
    );
    expect(screen.getByText('paused')).toBeInTheDocument();
  });

  it('renders a paused chip from the paused flag when state fell back to idle after refresh', () => {
    // The backend's current_state is transient; after a refresh a paused
    // item surfaces with idle + paused=true — it must stay visible.
    renderWithProviders(
      <BadgeHost item={makeItem({ id: 'i2', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'idle', paused: true })} />,
    );
    expect(screen.getByText('paused')).toBeInTheDocument();
  });

  it('renders nothing for an idle, non-paused item', () => {
    const { container } = renderWithProviders(
      <BadgeHost item={makeItem({ id: 'i3', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0 })} />,
    );
    expect(container.querySelector('[data-testid="badge-host"]')?.childElementCount).toBe(0);
  });

  it('keeps syncing state visible for a paused item that is actively running', () => {
    renderWithProviders(
      <BadgeHost
        item={makeItem({ id: 'i4', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing', paused: true })}
        taskProgress={{ type: 'phase_change', task_id: 't1', dock_id: 'd1', item_id: 'i4', phase: 'compare', current: 0, total: 10 }}
      />,
    );
    expect(screen.getByText(/syncPhasePreviewing/)).toBeInTheDocument();
    expect(screen.queryByText('paused')).not.toBeInTheDocument();
  });
});
