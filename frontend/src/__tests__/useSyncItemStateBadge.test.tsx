import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import { renderWithProviders } from '../test-utils';
import { declaredValue } from '../test-style';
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
function BadgeHost({ item, taskProgress, syncPhase, isBackoff = false, backoffRemaining = 0 }: { item: SyncItem; taskProgress?: TaskEvent; syncPhase?: 'preview' | 'execute'; isBackoff?: boolean; backoffRemaining?: number }) {
  const badge = useSyncItemStateBadgeRender({ item, taskProgress, isBackoff, backoffRemaining, syncPhase });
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

  it('labels the optimistic preview window as previewing when no task progress arrived', () => {
    // T1 (裁决 E): the row is optimistically "syncing" with a live preview
    // phase but no SSE phase event yet — the badge must say "previewing"
    // instead of the generic "syncing".
    renderWithProviders(
      <BadgeHost
        item={makeItem({ id: 'i5', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' })}
        syncPhase="preview"
      />,
    );
    expect(screen.getByText('syncPhasePreviewing')).toBeInTheDocument();
  });

  it('keeps the generic syncing label when the live phase is execute, not preview', () => {
    // The execute phase (release confirm / source confirm) is the apply run —
    // the badge stays on the generic "syncing" label.
    renderWithProviders(
      <BadgeHost
        item={makeItem({ id: 'i6', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' })}
        syncPhase="execute"
      />,
    );
    expect(screen.getByText('syncPhaseSyncing')).toBeInTheDocument();
  });

  it('keeps the generic syncing label when no preview phase is passed at all', () => {
    renderWithProviders(
      <BadgeHost item={makeItem({ id: 'i7', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' })} />,
    );
    expect(screen.getByText('syncPhaseSyncing')).toBeInTheDocument();
  });

  it('ignores the preview phase once a task progress phase event arrived', () => {
    // With a live SSE phase signal (compare = previewing on the backend
    // mapping), the taskProgress label wins unchanged — the row phase is
    // only consulted in the no-signal window.
    renderWithProviders(
      <BadgeHost
        item={makeItem({ id: 'i8', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' })}
        taskProgress={{ type: 'phase_change', task_id: 't1', dock_id: 'd1', item_id: 'i8', phase: 'apply', current: 1, total: 10 }}
        syncPhase="preview"
      />,
    );
    expect(screen.getByText(/syncPhaseSyncing/)).toBeInTheDocument();
  });
});

describe('useSyncItemStateBadge progress-column stability', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  const syncingItem = (id: string) =>
    makeItem({ id, repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' });

  it('pins the backoff countdown to tabular digits, a reserved width and right alignment', () => {
    // The countdown ticks every second and crosses digit-count boundaries
    // (100 -> 99, 10 -> 9); the badge sits inline next to sibling chips, so
    // any width change used to shift them and re-size the status column.
    // The mock translator returns the key, so the text renders as 'retryIn'.
    renderWithProviders(
      <BadgeHost
        item={syncingItem('b1')}
        taskProgress={{ type: 'phase_change', task_id: 't1', dock_id: 'd1', item_id: 'b1', phase: 'backoff', current: 0, total: 30 }}
        isBackoff
        backoffRemaining={9}
      />,
    );
    const countdown = screen.getByText('retryIn');
    expect(window.getComputedStyle(countdown).fontVariantNumeric).toBe('tabular-nums');
    expect(declaredValue(countdown, 'min-width')).toBe('14ch');
    expect(declaredValue(countdown, 'text-align')).toBe('right');
  });

  it('keeps the retrying label inside the same reserved block as the countdown', () => {
    // The 0-remaining edge swaps the countdown for 'retrying' — the block
    // must keep the same reservation so the swap does not reflow siblings.
    renderWithProviders(
      <BadgeHost
        item={syncingItem('b2')}
        taskProgress={{ type: 'phase_change', task_id: 't1', dock_id: 'd1', item_id: 'b2', phase: 'backoff', current: 0, total: 30 }}
        isBackoff
        backoffRemaining={0}
      />,
    );
    const countdown = screen.getByText('retrying');
    expect(declaredValue(countdown, 'min-width')).toBe('14ch');
    expect(declaredValue(countdown, 'text-align')).toBe('right');
  });

  it('reserves a stable width for the phase label so phase swaps do not reflow siblings', () => {
    // Labels differ in width (Previewing vs Syncing); the badge is an inline
    // flex item next to the status text and chips, so the min-width keeps
    // the badge — and the status column's preferred table width — constant
    // across phase changes.
    renderWithProviders(
      <BadgeHost item={syncingItem('b3')} syncPhase="preview" />,
    );
    const label = screen.getByText('syncPhasePreviewing');
    expect(declaredValue(label, 'min-width')).toBe('10ch');
  });
});
