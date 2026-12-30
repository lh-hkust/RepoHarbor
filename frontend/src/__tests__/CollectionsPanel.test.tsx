import { describe, it, expect, expectTypeOf, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api, ApiRequestError } from '../api';
import type { Collection } from '../domain';
import { renderWithTheme } from '../test-utils';
import {
  CollectionTree, CollectionsPanel, COLLECTIONS_PANEL_COLLAPSED_KEY,
  type CollectionTreeProps,
} from '../components/CollectionsPanel';
import type { TranslateFn } from '../utils/errorMapping';

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api')>();
  return {
    ...actual,
    api: {
      listCollections: vi.fn(),
      createCollection: vi.fn(),
      updateCollection: vi.fn(),
      deleteCollection: vi.fn(),
    },
  };
});

/** The real English dictionary: assertions check the copy users see. */
const t: TranslateFn = (key) => translations.en[key as TranslationKey] ?? key;

function fixture(id: string, overrides: Partial<Collection> = {}): Collection {
  return {
    id,
    parent_id: null,
    name: id,
    position: 0,
    created_at: '2026-01-01T00:00:00Z',
    updated_at: '2026-01-01T00:00:00Z',
    repo_count: 0,
    repo_count_recursive: 0,
    ...overrides,
  };
}

const firmware = fixture('a', { name: 'Firmware', position: 0, repo_count: 2, repo_count_recursive: 7 });
const tools = fixture('b', { name: 'Tools', parent_id: 'a', position: 0, repo_count: 1, repo_count_recursive: 5 });
const docs = fixture('c', { name: 'Docs', position: 1, repo_count: 0, repo_count_recursive: 0 });

/** The list the fake server currently holds. */
let serverList: Collection[];

const onToast = vi.fn();

function renderPanel() {
  renderWithTheme(<CollectionsPanel t={t} onToast={onToast} />);
}

const zeroRect = () =>
  ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;

/**
 * Drags one tree row onto another through real dnd-kit pointer events:
 * jsdom reports 0x0 rects, so every treeitem gets a synthetic 260x40 row
 * rect (stacked in DOM order) before the pointer sequence runs. This
 * exercises the same DndContext → sensor → collision → onDragEnd path a
 * real drag takes (C3-A6).
 */
function dragRowOnto(dragged: HTMLElement, target: HTMLElement) {
  const rows = Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const rectFor = (el: HTMLElement): DOMRect => {
    const top = rows.indexOf(el) * 40;
    return { x: 0, y: top, top, left: 0, right: 260, bottom: top + 40, width: 260, height: 40, toJSON: () => ({}) } as DOMRect;
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('aria-level') ? rectFor(this) : zeroRect();
  });
  const from = rectFor(dragged);
  const to = rectFor(target);
  fireEvent.pointerDown(dragged, { pointerId: 1, isPrimary: true, button: 0, clientX: from.x + 10, clientY: from.y + 20 });
  // First move passes the 8px activation distance, the second lands on the target row.
  fireEvent.pointerMove(document, { pointerId: 1, clientX: from.x + 60, clientY: from.y + 20 });
  fireEvent.pointerMove(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
  fireEvent.pointerUp(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
}

beforeEach(() => {
  onToast.mockClear();
  serverList = [firmware, tools, docs];
  vi.mocked(api.listCollections).mockImplementation(async () => serverList);
  // Fake server: every mutation updates serverList so the hook's post-success
  // resync reads back the authoritative tree.
  vi.mocked(api.createCollection).mockImplementation(async ({ name, parent_id }) => {
    const created = fixture(`new-${name}`, { name, parent_id: parent_id ?? null });
    serverList = [...serverList, created];
    return created;
  });
  vi.mocked(api.updateCollection).mockImplementation(async (id, patch) => {
    serverList = serverList.map(c => (c.id === id
      ? {
          ...c,
          ...(patch.name !== undefined ? { name: patch.name } : {}),
          ...(patch.parent_id !== undefined ? { parent_id: patch.parent_id } : {}),
        }
      : c));
    return serverList.find(c => c.id === id)!;
  });
  vi.mocked(api.deleteCollection).mockImplementation(async (id) => {
    serverList = serverList.filter(c => c.id !== id);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.clearAllMocks();
  window.localStorage.clear();
});

describe('CollectionsPanel rendering (C3-A1)', () => {
  it('renders the tree hierarchically with aria-level and node counts', async () => {
    renderPanel();
    await screen.findByText('Firmware');

    const tree = screen.getByRole('tree', { name: 'Fleets' });
    expect(tree).toBeInTheDocument();
    const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
    expect(firmwareItem).toHaveAttribute('aria-level', '1');
    const toolsItem = screen.getByRole('treeitem', { name: /Tools/ });
    expect(toolsItem).toHaveAttribute('aria-level', '2');
    // Direct member counts are visible on the rows.
    expect(within(firmwareItem).getByText('2')).toBeInTheDocument();
    expect(within(toolsItem).getByText('1')).toBeInTheDocument();
  });

  it('shows the recursive count tooltip on hover', async () => {
    const user = userEvent.setup();
    renderPanel();
    const firmwareItem = await screen.findByRole('treeitem', { name: /Firmware/ });
    await user.hover(within(firmwareItem).getByText('2'));
    await waitFor(() => {
      expect(screen.getByText('Direct members: 2 · with sub-fleets: 7')).toBeInTheDocument();
    });
  });

  it('selects a clicked node and marks it aria-selected', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Firmware');
    const toolsItem = screen.getByRole('treeitem', { name: /Tools/ });
    expect(toolsItem).toHaveAttribute('aria-selected', 'false');
    await user.click(within(toolsItem).getByText('Tools'));
    expect(toolsItem).toHaveAttribute('aria-selected', 'true');
  });

  it('collapses and expands node groups', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Firmware');
    const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
    expect(firmwareItem).toHaveAttribute('aria-expanded', 'true');
    await user.click(within(firmwareItem).getByRole('button', { name: 'Collapse' }));
    expect(screen.getByRole('treeitem', { name: /Firmware/ })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('treeitem', { name: /Tools/ })).not.toBeInTheDocument();
    await user.click(within(firmwareItem).getByRole('button', { name: 'Expand' }));
    expect(screen.getByRole('treeitem', { name: /Tools/ })).toBeInTheDocument();
  });
});

describe('CollectionsPanel collapse persistence (C3-A1)', () => {
  it('collapses to the expand-only rail and persists across remounts', async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithTheme(<CollectionsPanel t={t} onToast={onToast} />);
    await screen.findByText('Firmware');

    const collapseButton = screen.getByRole('button', { name: 'Collapse fleet panel' });
    expect(collapseButton).toHaveAttribute('aria-expanded', 'true');
    await user.click(collapseButton);

    // Collapsed: only the expand button remains (C3-A1).
    expect(screen.getByRole('button', { name: 'Expand fleet panel' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Expand fleet panel' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
    expect(window.localStorage.getItem(COLLECTIONS_PANEL_COLLAPSED_KEY)).toBe('true');

    // A fresh mount restores the collapsed state (localStorage, Sidebar precedent).
    unmount();
    renderPanel();
    expect(screen.getByRole('button', { name: 'Expand fleet panel' })).toBeInTheDocument();
    expect(screen.queryByRole('tree')).not.toBeInTheDocument();
  });
});

describe('CollectionsPanel empty state (C3-A2)', () => {
  it('shows the create guidance and the permanent clarification copy', async () => {
    serverList = [];
    renderPanel();
    await screen.findByText('No fleets yet');
    expect(screen.getByText('Create a fleet to group repositories by topic.')).toBeInTheDocument();
    // The permanent clarification: fleets are pure metadata (bilingual pair).
    expect(screen.getByText('Fleets only tag repositories; no files are ever moved.')).toBeInTheDocument();
    expect(screen.getByText('New fleet')).toBeInTheDocument();
  });
});

describe('CollectionsPanel create (C3-A3)', () => {
  it('creates a root fleet from the panel header and updates the tree at once', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Firmware');

    await user.click(screen.getByRole('button', { name: 'New fleet' }));
    await user.type(screen.getByPlaceholderText('Fleet name'), 'Emulators');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith({ name: 'Emulators', parent_id: undefined }));
    await screen.findByText('Emulators');
    expect(onToast).toHaveBeenCalledWith({ message: 'Fleet created', type: 'success' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('creates a sub-fleet through the node menu', async () => {
    const user = userEvent.setup();
    renderPanel();
    const firmwareItem = await screen.findByRole('treeitem', { name: /Firmware/ });

    await user.click(within(firmwareItem).getByRole('button', { name: 'Fleet actions' }));
    await user.click(screen.getByText('New sub-fleet'));
    await user.type(screen.getByPlaceholderText('Fleet name'), 'CLI');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(api.createCollection).toHaveBeenCalledWith({ name: 'CLI', parent_id: 'a' }));
    await screen.findByText('CLI');
  });

  it('shows the backend conflict copy through errorMapping on a 409 sibling name clash', async () => {
    const user = userEvent.setup();
    vi.mocked(api.createCollection).mockRejectedValueOnce(
      new ApiRequestError('Collection "Firmware" already exists at this level', 'conflict', 409, 'collection_name_conflict'),
    );
    renderPanel();
    await screen.findByText('Firmware');

    await user.click(screen.getByRole('button', { name: 'New fleet' }));
    await user.type(screen.getByPlaceholderText('Fleet name'), 'Firmware');
    await user.click(screen.getByRole('button', { name: 'Confirm' }));

    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('warning');
    // The friendly mapped copy (errorCodeCollectionNameConflict) with the
    // raw backend detail behind it.
    expect(toast.message).toContain('A fleet with this name already exists at this level. Choose another name.');
    expect(toast.message).toContain('Failed to create fleet');
    // The dialog stays open for a retry with a different name.
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByText('Emulators')).not.toBeInTheDocument();
  });
});

describe('CollectionsPanel rename (C3-A4)', () => {
  it('double-click starts an inline edit; Enter commits the rename', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Tools');

    await user.dblClick(screen.getByText('Tools'));
    const input = screen.getByDisplayValue('Tools');
    await user.clear(input);
    await user.type(input, 'Scripts');
    await user.type(input, '{Enter}');

    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('b', { name: 'Scripts' }));
    await screen.findByText('Scripts');
    expect(onToast).not.toHaveBeenCalled(); // success toasts come from the hook's resync path only when configured
  });

  it('Escape cancels the edit without any request', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Tools');

    await user.dblClick(screen.getByText('Tools'));
    const input = screen.getByDisplayValue('Tools');
    await user.clear(input);
    await user.type(input, 'Scripts');
    await user.type(input, '{Escape}');

    // C3-A4: cancelling sends nothing.
    expect(vi.mocked(api.updateCollection)).not.toHaveBeenCalled();
    expect(screen.getByText('Tools')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('Scripts')).not.toBeInTheDocument();
  });
});

describe('CollectionsPanel delete (C3-A5)', () => {
  it('states the delete semantics in the confirm dialog, then updates the tree and toasts', async () => {
    const user = userEvent.setup();
    renderPanel();
    const firmwareItem = await screen.findByRole('treeitem', { name: /Firmware/ });

    await user.click(within(firmwareItem).getByRole('button', { name: 'Fleet actions' }));
    await user.click(screen.getByText('Delete'));

    // The confirm dialog names the semantics (INV-RC-2): children move up,
    // memberships are released, repositories and files are not affected.
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('Delete fleet')).toBeInTheDocument();
    expect(within(dialog).getByText('Firmware')).toBeInTheDocument();
    expect(within(dialog).getByText(
      'Sub-fleets will move up one level and their member relations will be removed. Repositories and files are not affected.',
    )).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(api.deleteCollection).toHaveBeenCalledWith('a'));
    // The tree updates: the fleet is gone, its child stays (moved up).
    await waitFor(() => expect(screen.queryByText('Firmware')).not.toBeInTheDocument());
    expect(screen.getByText('Tools')).toBeInTheDocument();
    expect(onToast).toHaveBeenCalledWith({ message: 'Fleet deleted', type: 'success' });
  });
});

describe('CollectionsPanel node drag (C3-A6)', () => {
  it('nests a cross-level drop under the target and toasts', async () => {
    renderPanel();
    const dragged = await screen.findByRole('treeitem', { name: /Tools/ });
    const target = screen.getByRole('treeitem', { name: /Docs/ });

    dragRowOnto(dragged, target);

    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('b', { parent_id: 'c', position: 0 }));
    expect(onToast).toHaveBeenCalledWith({ message: 'Moved into "Docs"', type: 'success' });
  });

  it('sorts a same-level drop into the target slot', async () => {
    renderPanel();
    const dragged = await screen.findByRole('treeitem', { name: /Firmware/ });
    const target = screen.getByRole('treeitem', { name: /Docs/ });

    dragRowOnto(dragged, target);

    // Siblings without Firmware are [Docs], so Firmware takes slot 0.
    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('a', { parent_id: null, position: 0 }));
    // Sorting is silent: no toast for a same-level reorder.
    expect(onToast).not.toHaveBeenCalled();
  });

  it('refuses a drop onto the node own subtree locally, with no request', async () => {
    renderPanel();
    const dragged = await screen.findByRole('treeitem', { name: /Firmware/ });
    const target = screen.getByRole('treeitem', { name: /Tools/ });

    dragRowOnto(dragged, target);

    // Front-end pre-check wins: nothing reaches the API (the backend 400
    // collection_cycle stays the fallback, covered in useCollections.test).
    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    expect(vi.mocked(api.updateCollection)).not.toHaveBeenCalled();
    expect(onToast.mock.calls[0][0]).toEqual({
      message: 'A fleet cannot be dropped into itself or one of its sub-fleets.',
      type: 'warning',
    });
  });
});

describe('CollectionsPanel load failure (C3-A7)', () => {
  it('renders an error state with retry inside the panel, without blocking the page', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listCollections)
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockImplementation(async () => serverList);
    renderPanel();

    expect(await screen.findByText('Failed to load fleets')).toBeInTheDocument();
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry).toBeInTheDocument();

    // Retry recovers the tree.
    await user.click(retry);
    await screen.findByText('Firmware');
    expect(screen.queryByText('Failed to load fleets')).not.toBeInTheDocument();
  });
});

describe('CollectionTree controlled export surface (C3-A9)', () => {
  it('exposes data/selection/callbacks as controlled props (type-level)', () => {
    expectTypeOf<CollectionTreeProps['collections']>().toEqualTypeOf<Collection[]>();
    expectTypeOf<CollectionTreeProps['selectedId']>().toEqualTypeOf<string | null>();
    expectTypeOf<CollectionTreeProps['onSelect']>().toEqualTypeOf<(id: string) => void>();
    expectTypeOf<CollectionTreeProps['onRename']>().toEqualTypeOf<(id: string, name: string) => void>();
    expectTypeOf<CollectionTreeProps['onDrop']>().toEqualTypeOf<(draggedId: string, targetId: string) => void>();
  });

  it('drives selection, rename, child-create and delete through host callbacks', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onRename = vi.fn();
    const onCreateChild = vi.fn();
    const onDelete = vi.fn();
    const onDrop = vi.fn();
    renderWithTheme(
      <CollectionTree
        collections={[firmware, tools]}
        selectedId="b"
        onSelect={onSelect}
        onRename={onRename}
        onCreateChild={onCreateChild}
        onDelete={onDelete}
        onDrop={onDrop}
        t={t}
      />,
    );
    const toolsItem = await screen.findByRole('treeitem', { name: /Tools/ });
    expect(toolsItem).toHaveAttribute('aria-selected', 'true');

    await user.click(within(toolsItem).getByText('Tools'));
    expect(onSelect).toHaveBeenCalledWith('b');

    await user.dblClick(screen.getByText('Tools'));
    const input = screen.getByDisplayValue('Tools');
    await user.clear(input);
    await user.type(input, 'Scripts');
    await user.type(input, '{Enter}');
    expect(onRename).toHaveBeenCalledWith('b', 'Scripts');

    const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
    await user.click(within(firmwareItem).getByRole('button', { name: 'Fleet actions' }));
    await user.click(screen.getByText('New sub-fleet'));
    expect(onCreateChild).toHaveBeenCalledWith('a');

    // The menu closed with the previous action; open it again for delete.
    await user.click(within(firmwareItem).getByRole('button', { name: 'Fleet actions' }));
    await user.click(screen.getByText('Delete'));
    expect(onDelete).toHaveBeenCalledWith('a');
  });
});

describe('collection i18n placeholder symmetry', () => {
  const placeholders = (value: string) => Array.from(value.matchAll(/\{(\w+)\}/g), m => m[1]).sort();

  it('keeps every collection* key placeholder-symmetric between en and zh', () => {
    const zhDictionary = translations.zh as Record<string, string>;
    for (const [key, en] of Object.entries(translations.en)) {
      if (!key.startsWith('collection')) continue;
      expect(zhDictionary[key], key).toBeDefined();
      expect(placeholders(String(en)), key).toEqual(placeholders(zhDictionary[key]));
    }
  });
});

describe('CollectionsPanel a11y attributes (C3-A8)', () => {
  it('exposes tree/treeitem roles, aria-level and the collapse button aria-expanded', async () => {
    renderPanel();
    await screen.findByText('Firmware');
    expect(screen.getByRole('tree')).toBeInTheDocument();
    expect(screen.getByRole('treeitem', { name: /Firmware/ })).toHaveAttribute('aria-level', '1');
    expect(screen.getByRole('treeitem', { name: /Tools/ })).toHaveAttribute('aria-level', '2');
    expect(screen.getByRole('button', { name: 'Collapse fleet panel' })).toHaveAttribute('aria-expanded', 'true');
  });
});
