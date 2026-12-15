import { describe, it, expect, vi } from 'vitest';
import { screen, within, fireEvent } from '@testing-library/react';
import { renderWithTheme } from '../../test-utils';
import { translations } from '../../i18n';
import type { TranslationKey } from '../../i18n';
import { formatSize } from '../../utils/format';
import { StorageDockList, toDockRows } from '../../components/storage/StorageDockList';
import type { DockStorageStats } from '../../domain';

const t = (key: TranslationKey): string => translations.en[key];

const big: DockStorageStats = {
  dock_id: 'dock-1',
  dock_name: 'RepoHarbor',
  sync_items_count: 2,
  dock_path_size: { files_count: 54_487, total_size: 9_218_448_318 },
  sync_items_size: { total: 8_300_000_000, source_size: 8_300_000_000, release_size: 0, source_count: 2, release_count: 0 },
  last_synced_at: null,
};
const small: DockStorageStats = {
  dock_id: 'dock-2',
  dock_name: 'Alpha',
  sync_items_count: 1,
  dock_path_size: { files_count: 100, total_size: 1_000_000_000 },
  sync_items_size: { total: 900_000_000, source_size: 900_000_000, release_size: 0, source_count: 1, release_count: 0 },
  last_synced_at: null,
};

function renderList(props: Partial<Parameters<typeof StorageDockList>[0]> = {}) {
  return renderWithTheme(<StorageDockList t={t} docks={[small, big]} {...props} />);
}

describe('toDockRows', () => {
  it('orders the docks by scanned usage, largest first', () => {
    expect(toDockRows([small, big]).map((dock) => dock.dock_id)).toEqual(['dock-1', 'dock-2']);
    expect(toDockRows([])).toEqual([]);
  });
});

describe('StorageDockList', () => {
  it('renders one line per dock with its name, usage and file count', () => {
    renderList();
    expect(screen.getByText(translations.en.docks)).toBeTruthy();
    const rows = Array.from(screen.getByTestId('dock-rows').children) as HTMLElement[];
    expect(rows.map((row) => row.getAttribute('data-dock-id'))).toEqual(['dock-1', 'dock-2']);
    expect(within(rows[0]).getByText('RepoHarbor')).toBeTruthy();
    expect(within(rows[0]).getByText(formatSize(9_218_448_318))).toBeTruthy();
    expect(within(rows[0]).getByText(`54,487 ${translations.en.storageFiles}`)).toBeTruthy();
    expect(within(rows[1]).getByText('Alpha')).toBeTruthy();
    expect(within(rows[1]).getByText(`100 ${translations.en.storageFiles}`)).toBeTruthy();
  });

  it('calls onViewDockRepos with the dock id of the clicked line and hides the entry without a handler', () => {
    const onViewDockRepos = vi.fn();
    const utils = renderList({ onViewDockRepos });
    const buttons = screen.getAllByRole('button', { name: translations.en.storageDockViewRepos });
    expect(buttons).toHaveLength(2);
    fireEvent.click(within(screen.getByText('Alpha').closest('[data-dock-id]') as HTMLElement).getByRole('button'));
    expect(onViewDockRepos).toHaveBeenCalledWith('dock-2');
    utils.unmount();

    expect(renderList().queryByRole('button')).toBeNull();
  });

  it('explains the empty state when there is no dock', () => {
    renderList({ docks: [] });
    expect(screen.getByText(translations.en.storageNoDocks)).toBeTruthy();
    expect(screen.getByText(translations.en.storageNoDocksHint)).toBeTruthy();
    expect(screen.queryByTestId('dock-rows')).toBeNull();
  });
});
