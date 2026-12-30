import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogContentText,
  DialogTitle, IconButton, ListItemIcon, Menu, MenuItem, TextField, Tooltip,
  Typography, CircularProgress,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import ChevronLeftOutlined from '@mui/icons-material/ChevronLeftOutlined';
import ChevronRightOutlined from '@mui/icons-material/ChevronRightOutlined';
import DeleteOutlined from '@mui/icons-material/DeleteOutlined';
import EditOutlined from '@mui/icons-material/EditOutlined';
import ExpandMoreOutlined from '@mui/icons-material/ExpandMoreOutlined';
import MoreHorizOutlined from '@mui/icons-material/MoreHorizOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import SailingOutlined from '@mui/icons-material/SailingOutlined';
import type { Collection } from '../domain';
import {
  buildCollectionTree, planCollectionDrop, useCollections,
  type CollectionToast, type CollectionTreeNode,
} from '../hooks/useCollections';
import {
  COLLECTION_REPO_DROP_EVENT, COLLECTION_TREE_DROP_EVENT,
  useCollectionMembership,
  type CollectionRepoDropDetail, type CollectionTreeDropDetail,
} from '../hooks/useCollectionMembership';
import type { TranslateFn } from '../utils/errorMapping';

/** localStorage key of the panel's collapsed state (Sidebar precedent). */
export const COLLECTIONS_PANEL_COLLAPSED_KEY = 'repoharbor:collection-panel-collapsed';

/** Width of the expanded fleet panel (design §5.1: ~260px). */
const PANEL_WIDTH = 260;
/** Width of the collapsed rail — just the expand button remains. */
const COLLAPSED_WIDTH = 40;

/** Drag payload every tree node carries (design §5.2: type-keyed drop zones). */
interface CollectionDragData {
  type: 'collection';
  collectionId: string;
}

/**
 * The shared fleet tree (design §5.1): a fully controlled component so the
 * collections center page (CT5) reuses it — data, selection and every
 * callback live with the host. Only node expansion/collapse and the inline
 * rename editor stay internal to the tree.
 *
 * Drag topology (R6b): every node is a draggable/droppable of the
 * surrounding **App-level** DndContext — the tree owns no DndContext of
 * its own. The App-level dispatch routes a repository drop onto a node to
 * the membership add and a node-on-node drop to the tree owner's nest/sort
 * logic, both through the window events of useCollectionMembership; a host
 * that mounts the tree outside App wraps it in a DndContext wired the same
 * way.
 *
 * a11y (§5.8): `role="tree"`/`"treeitem"` with `aria-level`, `aria-expanded`
 * on parent items; the rename editor commits on Enter and cancels on Esc.
 */
export interface CollectionTreeProps {
  /** The flat collection list in API order; the tree derives the forest. */
  collections: Collection[];
  /** The selected collection id, or null — owned by the host. */
  selectedId: string | null;
  /** Node click (single). */
  onSelect: (id: string) => void;
  /** Inline rename committed (Enter/blur): a trimmed, non-empty name. */
  onRename: (id: string, name: string) => void;
  /** `⋯` menu → new sub-fleet under the given parent; the host owns the dialog. */
  onCreateChild: (parentId: string) => void;
  /** `⋯` menu → delete; the host owns the confirm dialog. */
  onDelete: (id: string) => void;
  /**
   * The optional「全部仓库」root row (§5.7): clicking it clears the fleet
   * filter, returning the host's table to every repository. Rendered only
   * when the host drives the selection through the filter.
   */
  allItem?: { label: string; selected: boolean; onSelect: () => void };
  t: TranslateFn;
}

interface TreeNodeProps {
  node: CollectionTreeNode;
  level: number;
  selectedId: string | null;
  renamingId: string | null;
  onStartRename: (id: string) => void;
  onEndRename: () => void;
  collapsedIds: ReadonlySet<string>;
  onToggleExpand: (id: string) => void;
  treeProps: CollectionTreeProps;
}

function CollectionTreeNodeRow({
  node, level, selectedId, renamingId, onStartRename, onEndRename,
  collapsedIds, onToggleExpand, treeProps,
}: TreeNodeProps) {
  const { onSelect, onRename, onCreateChild, onDelete, t } = treeProps;
  const collection = node.collection;
  const hasChildren = node.children.length > 0;
  const expanded = !collapsedIds.has(collection.id);
  const renaming = renamingId === collection.id;
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);

  const { attributes, listeners, setNodeRef: setDragRef, isDragging } = useDraggable({
    id: `collection-${collection.id}`,
    data: { type: 'collection', collectionId: collection.id } satisfies CollectionDragData,
    disabled: renaming,
  });
  const { setNodeRef: setDropRef, isOver } = useDroppable({
    id: `collection-${collection.id}`,
    data: { type: 'collection', collectionId: collection.id } satisfies CollectionDragData,
  });

  // One rename outcome per editing session: the flag blocks the blur that
  // can follow an Enter/Escape commit from firing a second (or a cancelled)
  // request (C3-A4: cancelling must not send anything).
  const renameDoneRef = useRef(false);
  useEffect(() => {
    if (renaming) renameDoneRef.current = false;
  }, [renaming]);

  /**
   * Ends the inline edit. `raw` is the input's content (commit on Enter or
   * blur) or null (cancel on Escape); an empty or unchanged name never
   * reaches the host, so no request is sent for it.
   */
  const finishRename = (raw: string | null) => {
    if (renameDoneRef.current) return;
    renameDoneRef.current = true;
    onEndRename();
    const name = raw?.trim();
    if (!name || name === collection.name) return;
    onRename(collection.id, name);
  };

  const countTooltip = t('collectionNodeCountTooltip')
    .replace('{direct}', String(collection.repo_count))
    .replace('{recursive}', String(collection.repo_count_recursive));

  return (
    <Box>
      <Box
        ref={(el: HTMLElement | null) => { setDragRef(el); setDropRef(el); }}
        {...attributes}
        {...listeners}
        role="treeitem"
        aria-level={level}
        aria-expanded={hasChildren ? expanded : undefined}
        aria-selected={selectedId === collection.id}
        onClick={(e) => { e.stopPropagation(); onSelect(collection.id); }}
        onDoubleClick={(e) => { e.stopPropagation(); onStartRename(collection.id); }}
        sx={{
          display: 'flex', alignItems: 'center', gap: 0.5,
          pl: (level - 1) * 2 + 1, pr: 0.5, py: 0.25, minHeight: 32,
          borderRadius: 1, cursor: renaming ? 'text' : 'grab',
          touchAction: 'none',
          bgcolor: selectedId === collection.id ? 'action.selected' : 'transparent',
          opacity: isDragging ? 0.5 : 1,
          ...(isOver && { outline: '2px solid', outlineColor: 'primary.main' }),
          '&:hover': { bgcolor: 'action.hover' },
        }}
      >
        {hasChildren ? (
          <IconButton
            size="small"
            aria-label={expanded ? t('collectionCollapseNode') : t('collectionExpandNode')}
            aria-expanded={expanded}
            onClick={(e) => { e.stopPropagation(); onToggleExpand(collection.id); }}
            sx={{ p: 0.25 }}
          >
            <ExpandMoreOutlined
              fontSize="small"
              sx={{ transform: expanded ? 'none' : 'rotate(-90deg)', transition: 'transform 0.15s ease' }}
            />
          </IconButton>
        ) : (
          <Box sx={{ width: 24, flexShrink: 0 }} aria-hidden />
        )}
        {renaming ? (
          <TextField
            size="small"
            autoFocus
            defaultValue={collection.name}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            inputProps={{ 'aria-label': t('collectionRename') }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                // The handler sits on the TextField root (the event bubbles
                // up from the input), so the value lives on e.target.
                finishRename((e.target as HTMLInputElement).value);
              } else if (e.key === 'Escape') {
                e.preventDefault();
                finishRename(null);
              }
            }}
            onBlur={(e) => finishRename(e.target.value)}
            sx={{ flex: 1, minWidth: 0, '& .MuiInputBase-root': { py: 0 } }}
          />
        ) : (
          <Typography
            variant="body2"
            noWrap
            component="span"
            sx={{ flex: 1, minWidth: 0, fontWeight: selectedId === collection.id ? 600 : 400 }}
          >
            {collection.name}
          </Typography>
        )}
        {!renaming && (
          <Tooltip title={countTooltip} enterDelay={200}>
            <Typography variant="caption" sx={{ color: 'text.secondary', flexShrink: 0 }} component="span">
              {collection.repo_count}
            </Typography>
          </Tooltip>
        )}
        {!renaming && (
          <IconButton
            size="small"
            aria-label={t('collectionNodeMenu')}
            aria-haspopup="menu"
            onClick={(e) => { e.stopPropagation(); setMenuAnchor(e.currentTarget); }}
            sx={{ p: 0.25, flexShrink: 0 }}
          >
            <MoreHorizOutlined fontSize="small" />
          </IconButton>
        )}
      </Box>
      <Menu
        anchorEl={menuAnchor}
        open={Boolean(menuAnchor)}
        onClose={() => setMenuAnchor(null)}
        onClick={(e) => e.stopPropagation()}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'right' }}
        transformOrigin={{ vertical: 'top', horizontal: 'right' }}
      >
        <MenuItem
          onClick={() => { setMenuAnchor(null); onCreateChild(collection.id); }}
          dense
        >
          <ListItemIcon><AddOutlined fontSize="small" /></ListItemIcon>
          {t('collectionCreateChild')}
        </MenuItem>
        <MenuItem
          onClick={() => { setMenuAnchor(null); onStartRename(collection.id); }}
          dense
        >
          <ListItemIcon><EditOutlined fontSize="small" /></ListItemIcon>
          {t('collectionRename')}
        </MenuItem>
        <MenuItem
          onClick={() => { setMenuAnchor(null); onDelete(collection.id); }}
          dense
          sx={{ color: 'error.main' }}
        >
          <ListItemIcon><DeleteOutlined fontSize="small" color="error" /></ListItemIcon>
          {t('delete')}
        </MenuItem>
      </Menu>
      {hasChildren && expanded && (
        <Box role="group">
          {node.children.map(child => (
            <CollectionTreeNodeRow
              key={child.collection.id}
              node={child}
              level={level + 1}
              selectedId={selectedId}
              renamingId={renamingId}
              onStartRename={onStartRename}
              onEndRename={onEndRename}
              collapsedIds={collapsedIds}
              onToggleExpand={onToggleExpand}
              treeProps={treeProps}
            />
          ))}
        </Box>
      )}
    </Box>
  );
}

export function CollectionTree(props: CollectionTreeProps) {
  const { collections, allItem, t } = props;
  const forest = useMemo(() => buildCollectionTree(collections), [collections]);
  // Node expansion/collapse is internal tree state (design §5.1); the set
  // holds the *collapsed* ids so fresh nodes render expanded.
  const [collapsedIds, setCollapsedIds] = useState<ReadonlySet<string>>(new Set());
  const [renamingId, setRenamingId] = useState<string | null>(null);

  const handleToggleExpand = useCallback((id: string) => {
    setCollapsedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // R6b: no DndContext here — the nodes are drag sources and drop targets
  // of the surrounding App-level context, and the App-level dispatch
  // decides what a drop means (repo payload → membership add; collection
  // payload → the nest/sort the tree owner performs).

  return (
    <Box role="tree" aria-label={t('collectionPanelTitle')} sx={{ overflowY: 'auto', flex: 1, py: 0.5 }}>
      {allItem && (
        <Box
          role="treeitem"
          aria-level={1}
          aria-selected={allItem.selected}
          onClick={(e) => { e.stopPropagation(); allItem.onSelect(); }}
          sx={{
            display: 'flex', alignItems: 'center', gap: 0.5,
            pl: 1, pr: 0.5, py: 0.25, minHeight: 32,
            borderRadius: 1, cursor: 'pointer',
            bgcolor: allItem.selected ? 'action.selected' : 'transparent',
            '&:hover': { bgcolor: 'action.hover' },
          }}
        >
          <Box sx={{ width: 24, flexShrink: 0 }} aria-hidden />
          <Typography
            variant="body2"
            noWrap
            component="span"
            sx={{ flex: 1, minWidth: 0, fontWeight: allItem.selected ? 600 : 400 }}
          >
            {allItem.label}
          </Typography>
        </Box>
      )}
      {forest.map(node => (
        <CollectionTreeNodeRow
          key={node.collection.id}
          node={node}
          level={1}
          selectedId={props.selectedId}
          renamingId={renamingId}
          onStartRename={setRenamingId}
          onEndRename={() => setRenamingId(null)}
          collapsedIds={collapsedIds}
          onToggleExpand={handleToggleExpand}
          treeProps={props}
        />
      ))}
    </Box>
  );
}

export interface CollectionsPanelProps {
  t: TranslateFn;
  /** The host's toast sink (the repositories page's onToast). */
  onToast: (toast: CollectionToast) => void;
  /**
   * The fleet filter selection, when the host drives it (CT4): the
   * repositories page keeps the selection in its URL, so clicking a node
   * filters the table and「全部仓库」clears it. Without it the panel owns a
   * purely visual selection (the CT3 standalone behavior).
   */
  selection?: {
    selectedId: string | null;
    onSelect: (id: string | null) => void;
  };
}

/**
 * The collapsible fleet panel of the repositories page (design §5.1):
 * a ~260px column left of the repository table. The collapsed state
 * persists in localStorage (Sidebar precedent); the panel owns the fleet
 * list, the create/rename/delete dialogs and the drag decisions, while the
 * tree itself is the shared controlled component exported above.
 *
 * Drag topology (R6b): the tree nodes register with the App-level
 * DndContext, and the App-level dispatch announces its decisions on the
 * window bus — the panel answers a repository drop by adding the members
 * (§5.2: pure metadata, zero moveSyncItem requests) and a node-on-node
 * drop by running the nest/sort plan. The membership hook reports through
 * the host's toast sink and announces COLLECTIONS_CHANGED_EVENT, which the
 * panel's own fleet list re-reads so the node counts refresh at once.
 *
 * A failure of the collections endpoints never blocks the page: it renders
 * an error state with a retry inside the panel only (C3-A7).
 */
export function CollectionsPanel({ t, onToast, selection }: CollectionsPanelProps) {
  const {
    collections, loading, loadFailure, reload,
    createCollection, renameCollection, moveCollection, deleteCollection,
  } = useCollections({ t, onToast });
  const membership = useCollectionMembership({ t, onToast });
  /** The latest list, so the drop listeners resolve names correctly. */
  const collectionsRef = useRef(collections);
  collectionsRef.current = collections;

  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem(COLLECTIONS_PANEL_COLLAPSED_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(null);
  const selectedId = selection ? selection.selectedId : internalSelectedId;
  const handleSelect = useCallback((id: string) => {
    if (selection) selection.onSelect(id);
    else setInternalSelectedId(id);
  }, [selection]);
  const clearSelection = useCallback(() => {
    if (selection) selection.onSelect(null);
    else setInternalSelectedId(null);
  }, [selection]);
  /** The create dialog's target: null = a root fleet, string = the parent id. */
  const [createParent, setCreateParent] = useState<string | null | undefined>(undefined);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Collection | null>(null);
  const [deleting, setDeleting] = useState(false);

  const toggleCollapsed = () => {
    const next = !collapsed;
    setCollapsed(next);
    try {
      localStorage.setItem(COLLECTIONS_PANEL_COLLAPSED_KEY, String(next));
    } catch {
      // ignore localStorage errors
    }
  };

  const openCreate = (parentId: string | null) => {
    setCreateParent(parentId);
    setCreateName('');
  };

  const handleCreate = async () => {
    if (createParent === undefined) return;
    const name = createName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const ok = await createCollection({ name, parent_id: createParent ?? undefined });
      if (ok) setCreateParent(undefined);
    } finally {
      setCreating(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteCollection(deleteTarget.id);
      if (selectedId === deleteTarget.id) clearSelection();
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const handleDrop = useCallback((draggedId: string, targetId: string) => {
    const plan = planCollectionDrop(collections, draggedId, targetId);
    if (plan === null) return;
    if (plan.kind === 'cycle') {
      // Front-end pre-check (design §5.1): refuse locally, no request; the
      // backend's 400 collection_cycle stays the fallback (R3 wiring).
      onToast({ message: t('collectionMoveIntoDescendant'), type: 'warning' });
      return;
    }
    if (plan.kind === 'nest') {
      const target = collections.find(c => c.id === targetId);
      void moveCollection(draggedId, plan.parentId, plan.position).then(ok => {
        if (ok && target) {
          onToast({
            message: t('collectionReparentedToast').replace('{name}', target.name),
            type: 'success',
          });
        }
      });
      return;
    }
    void moveCollection(draggedId, plan.parentId, plan.position);
  }, [collections, moveCollection, onToast, t]);

  // R6b: the App-level dispatch routes a node-on-node drop here through the
  // window bus; the ref always calls the latest plan so the listener never
  // goes stale behind a list change.
  const handleDropRef = useRef(handleDrop);
  handleDropRef.current = handleDrop;
  useEffect(() => {
    const onTreeDrop = (event: Event) => {
      const detail = (event as CustomEvent<CollectionTreeDropDetail>).detail;
      if (!detail?.draggedId || !detail?.targetId) return;
      handleDropRef.current(detail.draggedId, detail.targetId);
    };
    window.addEventListener(COLLECTION_TREE_DROP_EVENT, onTreeDrop);
    return () => window.removeEventListener(COLLECTION_TREE_DROP_EVENT, onTreeDrop);
  }, []);

  // §5.2: a repository (single or a multi-select payload) released on a
  // node becomes a member of that fleet — pure metadata. The membership
  // hook reports through the toast sink, and the node counts follow
  // through COLLECTIONS_CHANGED_EVENT (C4-A1).
  const addReposRef = useRef(membership.addRepos);
  addReposRef.current = membership.addRepos;
  useEffect(() => {
    const onRepoDrop = (event: Event) => {
      const detail = (event as CustomEvent<CollectionRepoDropDetail>).detail;
      if (!detail?.collectionId || !Array.isArray(detail.repoIds) || detail.repoIds.length === 0) return;
      const target = collectionsRef.current.find(c => c.id === detail.collectionId);
      void addReposRef.current(detail.collectionId, target?.name ?? detail.collectionId, detail.repoIds);
    };
    window.addEventListener(COLLECTION_REPO_DROP_EVENT, onRepoDrop);
    return () => window.removeEventListener(COLLECTION_REPO_DROP_EVENT, onRepoDrop);
  }, []);

  if (collapsed) {
    return (
      <Box
        component="aside"
        aria-label={t('collectionPanelTitle')}
        sx={{
          width: COLLAPSED_WIDTH, flexShrink: 0,
          display: 'flex', flexDirection: 'column', alignItems: 'center',
          borderRight: 1, borderColor: 'divider', pt: 1,
        }}
      >
        <Tooltip title={t('collectionPanelExpand')} placement="right">
          <IconButton
            size="small"
            onClick={toggleCollapsed}
            aria-label={t('collectionPanelExpand')}
            aria-expanded={false}
          >
            <ChevronRightOutlined fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
    );
  }

  return (
    <Box
      component="aside"
      aria-label={t('collectionPanelTitle')}
      sx={{
        width: PANEL_WIDTH, flexShrink: 0,
        display: 'flex', flexDirection: 'column',
        borderRight: 1, borderColor: 'divider',
        overflow: 'hidden', minHeight: 0,
      }}
    >
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, px: 1, py: 1 }}>
        <Typography variant="subtitle2" sx={{ flex: 1 }}>{t('collectionPanelTitle')}</Typography>
        <Tooltip title={t('collectionCreateRoot')}>
          <IconButton
            size="small"
            aria-label={t('collectionCreateRoot')}
            onClick={() => openCreate(null)}
          >
            <AddOutlined fontSize="small" />
          </IconButton>
        </Tooltip>
        <Tooltip title={t('collectionPanelCollapse')}>
          <IconButton
            size="small"
            onClick={toggleCollapsed}
            aria-label={t('collectionPanelCollapse')}
            aria-expanded
          >
            <ChevronLeftOutlined fontSize="small" />
          </IconButton>
        </Tooltip>
      </Box>
      {/* §5.2: the permanent drag-disambiguation line of the panel header. */}
      <Typography variant="caption" sx={{ px: 1, pb: 0.5, color: 'text.secondary' }}>
        {t('collectionDragHint')}
      </Typography>

      {loading ? (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
          <CircularProgress size={24} />
        </Box>
      ) : loadFailure ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', p: 1.5 }}>
          <Alert severity="error" sx={{ width: '100%' }}>{t('collectionLoadFailed')}</Alert>
          <Button
            size="small"
            variant="outlined"
            startIcon={<RefreshOutlined />}
            onClick={() => { void reload(); }}
          >
            {t('retry')}
          </Button>
        </Box>
      ) : collections.length === 0 ? (
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', p: 1.5, textAlign: 'center' }}>
          {/* VI-14: empty-state illustrations are 64 across the app. */}
          <SailingOutlined sx={{ fontSize: 64, color: 'text.disabled' }} />
          <Typography variant="subtitle2">{t('collectionEmptyTitle')}</Typography>
          <Typography variant="body2" color="text.secondary">{t('collectionEmptyHint')}</Typography>
          <Button
            variant="contained"
            size="small"
            startIcon={<AddOutlined />}
            onClick={() => openCreate(null)}
          >
            {t('collectionCreateRoot')}
          </Button>
          {/* C3-A2: the permanent clarification — fleets are pure metadata. */}
          <Typography variant="caption" color="text.secondary">{t('collectionClarify')}</Typography>
        </Box>
      ) : (
        <CollectionTree
          collections={collections}
          selectedId={selectedId}
          onSelect={handleSelect}
          onRename={(id, name) => { void renameCollection(id, name); }}
          onCreateChild={(parentId) => openCreate(parentId)}
          onDelete={(id) => setDeleteTarget(collections.find(c => c.id === id) ?? null)}
          allItem={selection ? {
            label: t('collectionAllRepos'),
            selected: selectedId === null,
            onSelect: clearSelection,
          } : undefined}
          t={t}
        />
      )}

      {createParent !== undefined && (
        <Dialog open onClose={() => setCreateParent(undefined)} maxWidth="xs" fullWidth>
          <DialogTitle>
            {createParent === null ? t('collectionCreateRoot') : t('collectionCreateChild')}
          </DialogTitle>
          <DialogContent>
            <TextField
              autoFocus
              size="small"
              fullWidth
              margin="dense"
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder={t('collectionNamePlaceholder')}
              inputProps={{ 'aria-label': t('collectionNamePlaceholder') }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void handleCreate(); }
              }}
              error={createName.trim() === '' && createName.length > 0}
              helperText={createName.trim() === '' && createName.length > 0
                ? t('collectionNameRequired')
                : undefined}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setCreateParent(undefined)}>{t('cancel')}</Button>
            <Button
              variant="contained"
              disabled={createName.trim() === '' || creating}
              onClick={() => { void handleCreate(); }}
            >
              {t('confirm')}
            </Button>
          </DialogActions>
        </Dialog>
      )}

      {deleteTarget && (
        <Dialog open onClose={() => setDeleteTarget(null)} maxWidth="xs" fullWidth>
          <DialogTitle>{t('collectionDeleteTitle')}</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ fontWeight: 600, mb: 1, wordBreak: 'break-word' }}>
              {deleteTarget.name}
            </Typography>
            {/* C3-A5: the delete semantics written out (INV-RC-2). */}
            <DialogContentText>{t('collectionDeleteConfirmText')}</DialogContentText>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setDeleteTarget(null)}>{t('cancel')}</Button>
            {/* VI-11: destructive confirms are error contained app-wide. */}
            <Button color="error" variant="contained" disabled={deleting} onClick={() => { void handleDelete(); }}>
              {t('confirm')}
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </Box>
  );
}
