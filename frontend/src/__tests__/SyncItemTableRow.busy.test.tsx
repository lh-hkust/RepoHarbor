import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen } from '@testing-library/react';
import { Table, TableBody } from '@mui/material';
import { renderWithProviders } from '../test-utils';
import { SyncItemTableRow } from '../components/SyncItemTableRow';
import type { SyncItem } from '../domain';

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

function makeRowProps(item: SyncItem, syncPhase?: 'preview' | 'execute') {
  return {
    item,
    isSelected: false,
    isMoveMenuOpen: false,
    docks: [],
    targetDockId: '',
    moveMode: 'item-only' as const,
    moveMenuRef: { current: null },
    syncPhase,
    onToggleSelect: vi.fn(),
    onSync: vi.fn(),
    onCancel: vi.fn(),
    onTogglePause: vi.fn(),
    onEdit: vi.fn(),
    onToggleMoveMenu: vi.fn(),
    onSetTargetDockId: vi.fn(),
    onSetMoveMode: vi.fn(),
    onMoveItem: vi.fn(),
    onDelete: vi.fn(),
  };
}

/**
 * T1: the management page's table row is isomorphic with the card row — the
 * sync button is disabled, re-labelled and spinner-backed the moment a live
 * phase or a syncing/queued state exists.
 */
describe('SyncItemTableRow busy feedback (T1)', () => {
  beforeEach(() => mockMatchMedia());
  afterEach(() => vi.unstubAllGlobals());

  it('shows the preview phase busy state: disabled button, previewing label, spinner', () => {
    const item = makeItem({ id: 'i1', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'idle' });
    renderWithProviders(
      <Table>
        <TableBody>
          <SyncItemTableRow {...makeRowProps(item, 'preview')} />
        </TableBody>
      </Table>,
    );

    const button = screen.getByText('syncPhasePreviewing').closest('button');
    expect(button).not.toBeNull();
    expect(button).toBeDisabled();
    expect(button!.querySelector('.MuiCircularProgress-root')).not.toBeNull();
  });

  it('shows the syncing state busy with a button spinner', () => {
    const item = makeItem({ id: 'i2', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'syncing' });
    renderWithProviders(
      <Table>
        <TableBody>
          <SyncItemTableRow {...makeRowProps(item)} />
        </TableBody>
      </Table>,
    );

    const button = screen.getByText('syncing').closest('button');
    expect(button).not.toBeNull();
    expect(button).toBeDisabled();
    expect(button!.querySelector('.MuiCircularProgress-root')).not.toBeNull();
  });

  it('keeps an idle row with no phase actionable and spinner-free', () => {
    const item = makeItem({ id: 'i3', repo_id: 'r1', dock_id: 'd1', item_type: 'source', branch: 'main', storage_size: 0, current_state: 'idle' });
    renderWithProviders(
      <Table>
        <TableBody>
          <SyncItemTableRow {...makeRowProps(item)} />
        </TableBody>
      </Table>,
    );

    const button = screen.getByText('syncNow').closest('button');
    expect(button).not.toBeNull();
    expect(button).toBeEnabled();
    expect(button!.querySelector('.MuiCircularProgress-root')).toBeNull();
  });
});
