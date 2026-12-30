import { describe, it, expect, expectTypeOf, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndContext, pointerWithin, useDraggable } from '@dnd-kit/core';
import type { DragCancelEvent, DragEndEvent, DragStartEvent } from '@dnd-kit/core';
import { Box } from '@mui/material';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { api, ApiRequestError } from '../api';
import type { Collection } from '../domain';
import { renderWithTheme } from '../test-utils';
import { useDragSensors } from '../hooks/useDragSensors';
import {
  collectionDragCancel, collectionDragEnd, collectionDragStart,
} from '../hooks/useCollectionMembership';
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
      addReposToCollection: vi.fn(),
      removeReposFromCollection: vi.fn(),
      // INV-RC-1 front-end assertion (C4-A3): a repository dropped on a
      // fleet node must never migrate a sync item.
      moveSyncItem: vi.fn().mockResolvedValue({}),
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

/* The App-level drag harness: the same wiring App.tsx uses — the session
   stubs stand in for useDragSession's handlers, and the collection
   dispatch helpers decide what a drop means. */

interface SessionStubs {
  start: ReturnType<typeof vi.fn<(event: DragStartEvent) => void>>;
  end: ReturnType<typeof vi.fn<(event: DragEndEvent) => void>>;
  cancel: ReturnType<typeof vi.fn<() => void>>;
}

function createSessionStubs(): SessionStubs {
  return { start: vi.fn(), end: vi.fn(), cancel: vi.fn() };
}

function DndHost({ session, children }: { session: SessionStubs; children: ReactNode }) {
  const sensors = useDragSensors();
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragStart={(event: DragStartEvent) => collectionDragStart(event, session.start)}
      onDragEnd={(event: DragEndEvent) => collectionDragEnd(event, session.end, session.cancel)}
      onDragCancel={(event: DragCancelEvent) => collectionDragCancel(event, session.cancel)}
    >
      {children}
    </DndContext>
  );
}

/** A repository row-shaped drag source, the payload RepoRow carries. */
function FakeRepoRow({ repoId, repoIds, label }: { repoId: string; repoIds?: string[]; label: string }) {
  const { attributes, listeners, setNodeRef } = useDraggable({
    id: `repo-${repoId}`,
    data: {
      type: 'repo' as const,
      repoId,
      repoName: label,
      platform: 'github',
      ...(repoIds ? { repoIds } : {}),
    },
  });
  return (
    <Box ref={setNodeRef} {...attributes} {...listeners} data-testid={`repo-${repoId}`} sx={{ p: 1, m: 1, border: '1px solid grey' }}>
      {label}
    </Box>
  );
}

function renderPanel() {
  renderWithTheme(<CollectionsPanel t={t} onToast={onToast} />);
}

function renderPanelInHost(session: SessionStubs = createSessionStubs()) {
  renderWithTheme(
    <DndHost session={session}>
      <CollectionsPanel t={t} onToast={onToast} />
    </DndHost>,
  );
  return session;
}

/** The panel plus one repository drag source, under the App-level host. */
function renderPanelWithRepoRow(repoRow: ReactNode): SessionStubs {
  const session = createSessionStubs();
  renderWithTheme(
    <DndHost session={session}>
      {repoRow}
      <CollectionsPanel t={t} onToast={onToast} />
    </DndHost>,
  );
  return session;
}

const zeroRect = () =>
  ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as DOMRect;

/**
 * Drags one element onto a tree row through real dnd-kit pointer events:
 * jsdom reports 0x0 rects, so the dragged element and every treeitem get a
 * synthetic 260x40 row rect (stacked in DOM order) before the pointer
 * sequence runs. This exercises the same App-level DndContext → sensor →
 * collision → dispatch path a real drag takes (C3-A6 after the R6b
 * topology lift).
 */
function dragElementOntoRow(dragged: HTMLElement, target: HTMLElement) {
  const treeRows = Array.from(document.querySelectorAll<HTMLElement>('[role="treeitem"]'));
  const stack = [dragged, ...treeRows.filter(el => el !== dragged)];
  const rectFor = (el: HTMLElement): DOMRect => {
    const top = stack.indexOf(el) * 40;
    return { x: 0, y: top, top, left: 0, right: 260, bottom: top + 40, width: 260, height: 40, toJSON: () => ({}) } as DOMRect;
  };
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute('aria-level') || this === dragged ? rectFor(this) : zeroRect();
  });
  const from = rectFor(dragged);
  const to = rectFor(target);
  fireEvent.pointerDown(dragged, { pointerId: 1, isPrimary: true, button: 0, clientX: from.x + 10, clientY: from.y + 20 });
  // First move passes the 8px activation distance, the second lands on the target row.
  fireEvent.pointerMove(document, { pointerId: 1, clientX: from.x + 60, clientY: from.y + 20 });
  fireEvent.pointerMove(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
  fireEvent.pointerUp(document, { pointerId: 1, clientX: to.x + 10, clientY: to.y + 20 });
}

/** Tree-row drag kept as the shorthand the node-drag suites use. */
function dragRowOnto(dragged: HTMLElement, target: HTMLElement) {
  dragElementOntoRow(dragged, target);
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
  // CT4 fake server: the membership add grows the target's counts, so the
  // panel's post-add resync reads back the new counts (C4-A1).
  vi.mocked(api.addReposToCollection).mockImplementation(async (id, repoIds) => {
    const added = repoIds.length;
    serverList = serverList.map(c => (c.id === id
      ? { ...c, repo_count: c.repo_count + added, repo_count_recursive: c.repo_count_recursive + added }
      : c));
    return { added, skipped: 0 };
  });
  vi.mocked(api.removeReposFromCollection).mockImplementation(async (id, repoIds) => {
    serverList = serverList.map(c => (c.id === id
      ? { ...c, repo_count: Math.max(0, c.repo_count - repoIds.length) }
      : c));
    return { removed: repoIds.length };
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

describe('CollectionsPanel rename (C3-A4, R6b double-submit guard)', () => {
  it('double-click starts an inline edit; Enter commits the rename once', async () => {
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
    // R6b: the Enter commit ends the editor; the blur that follows in the
    // DOM cannot fire a second request (renameDoneRef guard).
    expect(vi.mocked(api.updateCollection)).toHaveBeenCalledTimes(1);
    expect(onToast).not.toHaveBeenCalled();
  });

  it('commits the rename on blur (the second explicit path)', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Tools');

    await user.dblClick(screen.getByText('Tools'));
    const input = screen.getByDisplayValue('Tools');
    await user.clear(input);
    await user.type(input, 'Scripts');
    fireEvent.blur(input);

    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('b', { name: 'Scripts' }));
    await screen.findByText('Scripts');
    expect(vi.mocked(api.updateCollection)).toHaveBeenCalledTimes(1);
  });

  it('an unchanged name on blur sends nothing', async () => {
    const user = userEvent.setup();
    renderPanel();
    await screen.findByText('Tools');

    await user.dblClick(screen.getByText('Tools'));
    const input = screen.getByDisplayValue('Tools');
    fireEvent.blur(input);

    expect(vi.mocked(api.updateCollection)).not.toHaveBeenCalled();
    expect(screen.getByText('Tools')).toBeInTheDocument();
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

describe('CollectionsPanel node drag after the App-level topology lift (C3-A6, C4-A10)', () => {
  it('nests a cross-level drop under the target and toasts', async () => {
    renderPanelInHost();
    const dragged = await screen.findByRole('treeitem', { name: /Tools/ });
    const target = screen.getByRole('treeitem', { name: /Docs/ });

    dragRowOnto(dragged, target);

    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('b', { parent_id: 'c', position: 0 }));
    expect(onToast).toHaveBeenCalledWith({ message: 'Moved into "Docs"', type: 'success' });
  });

  it('sorts a same-level drop into the target slot', async () => {
    renderPanelInHost();
    const dragged = await screen.findByRole('treeitem', { name: /Firmware/ });
    const target = screen.getByRole('treeitem', { name: /Docs/ });

    dragRowOnto(dragged, target);

    // Siblings without Firmware are [Docs], so Firmware takes slot 0.
    await waitFor(() => expect(api.updateCollection).toHaveBeenCalledWith('a', { parent_id: null, position: 0 }));
    // Sorting is silent: no toast for a same-level reorder.
    expect(onToast).not.toHaveBeenCalled();
  });

  it('refuses a drop onto the node own subtree locally, with no request', async () => {
    renderPanelInHost();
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

  it('a tree drag never starts the dock session and never adds members (C4-A10)', async () => {
    const session = renderPanelInHost();
    const dragged = await screen.findByRole('treeitem', { name: /Tools/ });
    const target = screen.getByRole('treeitem', { name: /Docs/ });

    dragRowOnto(dragged, target);

    await waitFor(() => expect(api.updateCollection).toHaveBeenCalled());
    // The tree drag stays outside the dock drag session: no active item
    // was ever set, so the dock bar never rises for it.
    expect(session.start).not.toHaveBeenCalled();
    expect(session.cancel).not.toHaveBeenCalled();
    // Nesting/sorting a fleet is a tree operation, never a membership one.
    expect(vi.mocked(api.addReposToCollection)).not.toHaveBeenCalled();
    expect(vi.mocked(api.moveSyncItem)).not.toHaveBeenCalled();
  });
});

describe('CollectionsPanel repository drag onto a fleet node (C4-A1/A2/A3)', () => {
  it('adds a single repository to the fleet, toasts, and refreshes the counts (C4-A1)', async () => {
    renderPanelWithRepoRow(<FakeRepoRow repoId="r1" label="hello-world" />);
    const dragged = screen.getByTestId('repo-r1');
    const target = await screen.findByRole('treeitem', { name: /Firmware/ });

    dragElementOntoRow(dragged, target);

    // The membership add is the only request of the drop.
    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('a', ['r1']));
    // §5.2: a drop on the tree only tags the repository — never a moveSyncItem.
    expect(vi.mocked(api.moveSyncItem)).not.toHaveBeenCalled();
    expect(vi.mocked(api.updateCollection)).not.toHaveBeenCalled();
    await waitFor(() => expect(onToast).toHaveBeenCalledWith({ message: 'Added to "Firmware"', type: 'success' }));
    // The panel's counts refresh through the post-add resync: 2 → 3.
    await waitFor(() => {
      const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
      expect(within(firmwareItem).getByText('3')).toBeInTheDocument();
    });
  });

  it('carries every checked repository when the dragged row is checked (C4-A2)', async () => {
    vi.mocked(api.addReposToCollection).mockResolvedValueOnce({ added: 2, skipped: 1 });
    renderPanelWithRepoRow(<FakeRepoRow repoId="r1" repoIds={['r1', 'r2', 'r3']} label="hello-world" />);    const dragged = screen.getByTestId('repo-r1');
    const target = await screen.findByRole('treeitem', { name: /Firmware/ });

    dragElementOntoRow(dragged, target);

    // The payload is the whole checked selection, and the toast reports
    // added/skipped.
    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalledWith('a', ['r1', 'r2', 'r3']));
    await waitFor(() => expect(onToast).toHaveBeenCalledWith({
      message: 'Added 2 repositories (1 already members)',
      type: 'success',
    }));
    expect(vi.mocked(api.moveSyncItem)).not.toHaveBeenCalled();
  });

  it('reports a failed whole-batch add through the mapped copy (C4-A2 failure row)', async () => {
    vi.mocked(api.addReposToCollection).mockRejectedValueOnce(
      new ApiRequestError('Repository nope not found', 'not_found', 404, 'repo_not_found'),
    );
    renderPanelWithRepoRow(<FakeRepoRow repoId="r1" repoIds={['r1', 'nope']} label="hello-world" />);
    const dragged = screen.getByTestId('repo-r1');
    const target = await screen.findByRole('treeitem', { name: /Firmware/ });

    dragElementOntoRow(dragged, target);

    await waitFor(() => expect(onToast).toHaveBeenCalledTimes(1));
    const toast = onToast.mock.calls[0][0];
    expect(toast.type).toBe('error');
    // The mapped friendly copy (errorCodeCollectionRepoNotFound) names the
    // failed batch's cause, with the raw detail behind it.
    expect(toast.message).toContain('One of the repositories no longer exists. Refresh the list and try again.');
    expect(toast.message).toContain('Failed to add repositories to the fleet');
  });

  it('concludes the dock session through its cancel path — the ghost clears (R6b)', async () => {
    const session = renderPanelWithRepoRow(<FakeRepoRow repoId="r1" label="hello-world" />);
    const dragged = screen.getByTestId('repo-r1');
    const target = await screen.findByRole('treeitem', { name: /Firmware/ });

    dragElementOntoRow(dragged, target);

    await waitFor(() => expect(api.addReposToCollection).toHaveBeenCalled());
    // The drag never landed on the dock bar, so it must not enter the
    // dock-drop flow (no missed toast, no migration): it concludes through
    // the session's cancel path, which clears the dragged-item ghost.
    expect(session.end).not.toHaveBeenCalled();
    expect(session.cancel).toHaveBeenCalledTimes(1);
    expect(vi.mocked(api.moveSyncItem)).not.toHaveBeenCalled();
  });
});

describe('CollectionsPanel membership events (C4-A1 count refresh)', () => {
  it('resyncs the list when a membership change is announced', async () => {
    renderPanel();
    await screen.findByText('Firmware');
    const readsBefore = vi.mocked(api.listCollections).mock.calls.length;

    // A membership change performed elsewhere (the add-to-fleet dialog, a
    // drawer chip removal) announces itself; the panel's counts follow.
    const grown = serverList.map(c => (c.id === 'a'
      ? { ...c, repo_count: 9, repo_count_recursive: 12 }
      : c));
    serverList = grown;
    window.dispatchEvent(new CustomEvent('repoharbor-collections-changed'));

    await waitFor(() => expect(vi.mocked(api.listCollections).mock.calls.length).toBeGreaterThan(readsBefore));
    await waitFor(() => {
      const firmwareItem = screen.getByRole('treeitem', { name: /Firmware/ });
      expect(within(firmwareItem).getByText('9')).toBeInTheDocument();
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
    expectTypeOf<CollectionTreeProps['allItem']>().toEqualTypeOf<
      { label: string; selected: boolean; onSelect: () => void } | undefined
    >();
  });

  it('drives selection, rename, child-create and delete through host callbacks', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onRename = vi.fn();
    const onCreateChild = vi.fn();
    const onDelete = vi.fn();
    renderWithTheme(
      <CollectionTree
        collections={[firmware, tools]}
        selectedId="b"
        onSelect={onSelect}
        onRename={onRename}
        onCreateChild={onCreateChild}
        onDelete={onDelete}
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

  it('renders the optional「全部仓库」root row and reports its click (§5.7)', async () => {
    const user = userEvent.setup();
    const onAllSelect = vi.fn();
    renderWithTheme(
      <CollectionTree
        collections={[firmware]}
        selectedId="a"
        onSelect={vi.fn()}
        onRename={vi.fn()}
        onCreateChild={vi.fn()}
        onDelete={vi.fn()}
        allItem={{ label: 'All repositories', selected: false, onSelect: onAllSelect }}
        t={t}
      />,
    );

    const allItem = await screen.findByRole('treeitem', { name: 'All repositories' });
    expect(allItem).toHaveAttribute('aria-level', '1');
    expect(allItem).toHaveAttribute('aria-selected', 'false');
    await user.click(within(allItem).getByText('All repositories'));
    expect(onAllSelect).toHaveBeenCalledTimes(1);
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
