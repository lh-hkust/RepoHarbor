import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, IconButton, InputAdornment, List, ListItemButton,
  ListItemIcon, ListItemText, TextField, Typography,
} from '@mui/material';
import AddOutlined from '@mui/icons-material/AddOutlined';
import RefreshOutlined from '@mui/icons-material/RefreshOutlined';
import SailingOutlined from '@mui/icons-material/SailingOutlined';
import SearchOutlined from '@mui/icons-material/SearchOutlined';
import type { Collection, RepositoryListItem } from '../domain';
import { api } from '../api';
import { logger } from '../utils/logger';
import { toastError, type TranslateFn } from '../utils/errorMapping';
import { useCollectionMembership } from '../hooks/useCollectionMembership';

export interface AddToCollectionModalProps {
  open: boolean;
  onClose: () => void;
  /**
   * The repositories a chosen fleet takes in — the whole selection of the
   * batch toolbar, the drawer's repository, or the fleet-center grid's rows
   * (CT5). Pure metadata: joining a fleet never moves a file.
   */
  repos: RepositoryListItem[];
  t: TranslateFn;
  /** The host's toast sink; every outcome is reported. */
  onToast: (toast: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
  /** Called after a fleet took the repositories; the host refreshes what it shows. */
  onAdded?: () => void;
}

/**
 * The fleet picker of every non-drag entry point (design §5.3): search the
 * existing fleets and click one to take the repositories in, or create a
 * new fleet and take them in on the spot. Exported for the collections
 * center page (CT5) to reuse.
 *
 * The membership itself runs through `useCollectionMembership` — the add
 * request is pure metadata (INV-RC-1), the outcome is toasted, and the
 * `repoharbor-collections-changed` announcement refreshes the fleet tree's
 * counts wherever it is mounted.
 */
export function AddToCollectionModal({
  open, onClose, repos, t, onToast, onAdded,
}: AddToCollectionModalProps) {
  const membership = useCollectionMembership({ t, onToast });

  const [collections, setCollections] = useState<Collection[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadFailure, setLoadFailure] = useState<{ error: unknown } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [search, setSearch] = useState('');
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [createName, setCreateName] = useState('');
  const [creating, setCreating] = useState(false);
  // A request that settles after the dialog closed must not touch the state.
  const loadSeq = useRef(0);

  const reload = useCallback((): void => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadFailure(null);
    api.listCollections()
      .then((list) => {
        if (seq !== loadSeq.current) return;
        setCollections(list);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (seq !== loadSeq.current) return;
        logger.error('collections: failed to list collections for the picker:', error);
        setLoadFailure({ error });
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    if (!open) return;
    reload();
    return () => { loadSeq.current++; };
  }, [open, retryTick, reload]);

  // Each opening starts a clean picker: no stale search, no stale name.
  useEffect(() => {
    if (!open) {
      setSearch('');
      setCreateName('');
      setPendingId(null);
    }
  }, [open]);

  const repoIds = repos.map((repo) => repo.id);
  const query = search.trim().toLowerCase();
  const filtered = (collections ?? []).filter(
    (collection) => !query || collection.name.toLowerCase().includes(query),
  );

  const add = async (collectionId: string, collectionName: string) => {
    if (pendingId !== null || creating || repoIds.length === 0) return;
    setPendingId(collectionId);
    try {
      const ok = await membership.addRepos(collectionId, collectionName, repoIds);
      if (ok) {
        onAdded?.();
        onClose();
      }
    } finally {
      setPendingId(null);
    }
  };

  const createAndAdd = async () => {
    if (pendingId !== null || creating) return;
    const name = createName.trim();
    if (!name || repoIds.length === 0) return;
    setCreating(true);
    try {
      const created = await api.createCollection({ name });
      // The picker's own copy of the list gains the fleet, so a retry after
      // a failed add finds it as a clickable row.
      setCollections((prev) => (prev === null ? [created] : [...prev, created]));
      setCreateName('');
      const ok = await membership.addRepos(created.id, created.name, repoIds);
      if (ok) {
        onAdded?.();
        onClose();
      }
    } catch (error) {
      // A 409 collection_name_conflict keeps its dedicated copy through
      // errorMapping; the dialog stays open for another name.
      logger.error('collections: failed to create collection from the picker:', error);
      onToast(toastError(t, error, 'collectionCreateFailed'));
    } finally {
      setCreating(false);
    }
  };

  return (
    <Dialog open={open} onClose={creating || pendingId !== null ? undefined : onClose} maxWidth="xs" fullWidth>
      <DialogTitle>
        {t('collectionModalTitle')}
        {repos.length > 0 && (
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {t('collectionModalReposCount').replace('{count}', String(repos.length))}
          </Typography>
        )}
      </DialogTitle>
      <DialogContent sx={{ px: 0 }}>
        <Box sx={{ px: 3, pb: 1, display: 'flex', flexDirection: 'column', gap: 1 }}>
          <TextField
            size="small"
            fullWidth
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('collectionModalSearch')}
            inputProps={{ 'aria-label': t('collectionModalSearch') }}
            InputProps={{
              startAdornment: (
                <InputAdornment position="start">
                  <SearchOutlined fontSize="small" />
                </InputAdornment>
              ),
            }}
          />
          {loading ? (
            <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
              <CircularProgress size={24} />
            </Box>
          ) : loadFailure ? (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', py: 1 }}>
              <Alert severity="error" sx={{ width: '100%' }}>{t('collectionLoadFailed')}</Alert>
              <Button
                size="small"
                variant="outlined"
                startIcon={<RefreshOutlined />}
                onClick={() => { setRetryTick((tick) => tick + 1); }}
              >
                {t('retry')}
              </Button>
            </Box>
          ) : collections !== null && collections.length === 0 ? (
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, py: 1 }}>
              <SailingOutlined color="disabled" />
              <Typography variant="body2" color="text.secondary">{t('collectionModalNoFleets')}</Typography>
            </Box>
          ) : null}
        </Box>
        {collections !== null && collections.length > 0 && !loading && !loadFailure && (
          <List dense disablePadding aria-label={t('collectionModalTitle')} sx={{ maxHeight: 320, overflowY: 'auto' }}>
            {filtered.length === 0 ? (
              <Typography variant="body2" color="text.secondary" sx={{ px: 3, py: 1 }}>
                {t('collectionModalNoMatch')}
              </Typography>
            ) : filtered.map((collection) => (
              <ListItemButton
                key={collection.id}
                role="option"
                aria-selected={false}
                disabled={pendingId !== null || creating}
                onClick={() => { void add(collection.id, collection.name); }}
              >
                <ListItemIcon sx={{ minWidth: 36 }}>
                  {pendingId === collection.id
                    ? <CircularProgress size={18} />
                    : <SailingOutlined fontSize="small" />}
                </ListItemIcon>
                <ListItemText primary={collection.name} />
                <Typography variant="caption" color="text.secondary" sx={{ flexShrink: 0 }}>
                  {collection.repo_count}
                </Typography>
              </ListItemButton>
            ))}
          </List>
        )}
        <Divider sx={{ my: 1 }} />
        <Box sx={{ px: 3, pb: 1, display: 'flex', gap: 1, alignItems: 'center' }}>
          <TextField
            size="small"
            fullWidth
            value={createName}
            onChange={(e) => setCreateName(e.target.value)}
            placeholder={t('collectionNamePlaceholder')}
            inputProps={{ 'aria-label': t('collectionNamePlaceholder') }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void createAndAdd(); }
            }}
            error={createName.trim() === '' && createName.length > 0}
            helperText={createName.trim() === '' && createName.length > 0
              ? t('collectionNameRequired')
              : undefined}
          />
          <IconButton
            color="primary"
            aria-label={t('collectionModalCreate')}
            title={t('collectionModalCreate')}
            disabled={createName.trim() === '' || creating || pendingId !== null || repoIds.length === 0}
            onClick={() => { void createAndAdd(); }}
          >
            {creating ? <CircularProgress size={20} /> : <AddOutlined />}
          </IconButton>
        </Box>
      </DialogContent>
      <DialogActions>
        <Button disabled={creating || pendingId !== null} onClick={onClose}>{t('cancel')}</Button>
      </DialogActions>
    </Dialog>
  );
}
