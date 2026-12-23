import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  LinearProgress,
  MenuItem,
  Select,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from '@mui/material';
import CloudDownloadOutlined from '@mui/icons-material/CloudDownloadOutlined';
import LockOutlined from '@mui/icons-material/LockOutlined';
import { api, isNotFoundError } from '../api';
import { useConfig } from '../context/ConfigContext';
import { useRepoAddQueue } from '../hooks/useRepoAddQueue';
import type { RepoAddQueueEntry, RepoAddRunSummary } from '../hooks/useRepoAddQueue';
import type {
  AccountListKind,
  AccountRepoCounts,
  AccountRepoState,
  DockListItem,
  GitRepository,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoPage,
} from '../domain';
import type { TranslationKey } from '../i18n';
import {
  ACCOUNT_REPO_PAGE_SIZE,
  ACCOUNT_REPO_SEARCH_DEBOUNCE_MS,
  ACCOUNT_REPO_VIEW_PAGE_SIZE,
  accountRepoKey,
  actionableTotal,
  defaultSelection,
  formatAccountError,
  formatRepoAddError,
  isActionable,
  isSelectable,
  listStatusOf,
  pageCount,
  pageSlice,
  repoListQuery,
  withListStatus,
} from '../utils/accountRepoImport';

/** The settings page tab that holds the platform accounts. */
const SETTINGS_SYNC_ROUTE = '/settings/sync';

const TITLE_ID = 'account-import-title';
const CONFIRM_TITLE_ID = 'account-import-confirm-title';
const ACCOUNT_LABEL_ID = 'account-import-account-label';
const DOCK_LABEL_ID = 'account-import-dock-label';

/** The four states of a row that have a count of their own, in the order the dialog shows them. */
const COUNTED_STATES = ['new', 'not_in_dock', 'in_other_dock', 'in_dock'] as const;

export interface AccountRepoImportModalProps {
  open: boolean;
  onClose: () => void;
  /** The docks a repository can be added to; the list is requested for the chosen one. */
  docks: DockListItem[];
  /** The dock the entry was started from. It is selected when the dialog opens and can be changed. */
  defaultDockId?: string | null;
  /** Called after a run added at least one repository. */
  onAdded: () => void | Promise<void>;
  onToast: (toast: { message: string; type: 'success' | 'info' | 'warning' | 'error' }) => void;
}

/** What belongs to the whole list, not to one page of it. */
interface ListFacts {
  /** Row count after the search term and the view were applied. */
  total: number;
  /** Counts of the whole list by state; absent when no dock was requested. */
  counts: AccountRepoCounts | null;
  truncated: boolean;
}

const NO_FACTS: ListFacts = { total: 0, counts: null, truncated: false };

/** What "Add all to dock" is doing, from its confirmation on. */
type AddAllState =
  | { phase: 'reading'; loaded: number; total: number }
  | { phase: 'read-failed'; error: unknown };

/**
 * Dialog that adds the starred or watched repositories of a platform account
 * to a dock.
 *
 * Nothing is requested while the dialog is closed, because it is not
 * rendered then. Once open it reads the accounts, and the repositories of
 * one account only after an account and a dock are chosen: the state of
 * every row is relative to that dock. The rows are read a page at a time,
 * the pager moves through the rows that were read, and the next page is read
 * only once the user gets to it. Reading the list from the platform, and
 * adding repositories, are two separate things: the list is fetched on
 * request and shown from what was fetched, never refreshed on its own.
 */
export function AccountRepoImportModal(props: AccountRepoImportModalProps) {
  if (!props.open) return null;
  return <AccountRepoImportDialog {...props} />;
}

function AccountRepoImportDialog({ onClose, docks, defaultDockId = null, onAdded, onToast }: AccountRepoImportModalProps) {
  const { t } = useConfig();
  const navigate = useNavigate();
  const {
    run: runQueue,
    cancel: cancelQueue,
    reset: resetQueue,
    statuses,
    errors,
    running: queueRunning,
    waitSeconds,
    summary,
  } = useRepoAddQueue();

  const [dockId, setDockId] = useState(defaultDockId ?? '');
  const [accounts, setAccounts] = useState<PlatformAccount[] | null>(null);
  const [accountsError, setAccountsError] = useState<unknown>(null);
  const [accountsRevision, rereadAccounts] = useReducer((revision: number) => revision + 1, 0);
  const [accountId, setAccountId] = useState('');
  const [accountRemoved, setAccountRemoved] = useState(false);
  const [kind, setKind] = useState<AccountListKind>('starred');

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [onlyActionable, setOnlyActionable] = useState(false);
  const [rows, setRows] = useState<PlatformAccountRepo[]>([]);
  const [facts, setFacts] = useState<ListFacts>(NO_FACTS);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<unknown>(null);
  /** A list that could not be read again after a run; the rows and results on screen stay. */
  const [refreshError, setRefreshError] = useState<unknown>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<unknown>(null);
  const [exhausted, setExhausted] = useState(false);
  const [uiPage, setUiPage] = useState(0);
  const [listRevision, reloadList] = useReducer((revision: number) => revision + 1, 0);

  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [createSyncItems, setCreateSyncItems] = useState(true);

  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<unknown>(null);

  const [addAll, setAddAll] = useState<AddAllState | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [notice, setNotice] = useState<TranslationKey | null>(null);
  /** Keys of the rows of the run in progress, or of the last one; the progress line counts them. */
  const [runKeys, setRunKeys] = useState<readonly string[]>([]);

  /** The latest rows, for callbacks that must not work on a list they outlived. */
  const rowsRef = useRef<PlatformAccountRepo[]>([]);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);

  /** Number of the newest list request; the result of an older one is dropped. */
  const listRequest = useRef(0);
  const listController = useRef<AbortController | null>(null);
  /** Pages of the list that were read. After a run they are all read again. */
  const loadedPages = useRef(1);
  /**
   * How the list is read next: how many pages, and whether the page on
   * screen is kept (after a run) or the first one is shown (for another
   * account, list, dock, search term or view).
   */
  const nextRead = useRef<{ pages: number; keepPage: boolean }>({ pages: 1, keepPage: false });
  /**
   * What is ticked once the list has been read: the rows selected by the
   * default rule, or nothing. Nothing is the rule after a run and after the
   * account, the list or the dock was changed: every earlier tick referred
   * to rows that have changed since.
   */
  const selectionOnRead = useRef<'default' | 'none'>('default');
  /** The account, list and dock that were last asked for; null before the first request. */
  const context = useRef<string | null>(null);
  /** True once a list was on screen; a later change of account, list or dock clears the ticks. */
  const listShown = useRef(false);
  /** Number of the newest request that fetches the list; the result of an older one is dropped. */
  const fetchRequest = useRef(0);
  /** The request that reads the whole list for "Add all to dock", while it runs. */
  const reading = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      fetchRequest.current += 1;
      listController.current?.abort();
      reading.current?.abort();
    };
  }, []);

  const account = accounts?.find((item) => item.id === accountId) ?? null;
  const listStatus = listStatusOf(account, kind);
  const fetched = listStatus !== undefined;
  const readingAll = addAll?.phase === 'reading' ? addAll : null;
  const busy = queueRunning || readingAll !== null;

  const stopReading = useCallback(() => {
    reading.current?.abort();
    reading.current = null;
    setAddAll(null);
  }, []);

  /** The account is gone: back to the placeholder, and the accounts are read again. */
  const handleAccountRemoved = useCallback(() => {
    setAccountId('');
    setAccountRemoved(true);
    setSelected(new Set());
    resetQueue();
    rereadAccounts();
  }, [resetQueue]);

  // The search term reaches the server once typing paused, not on every keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setQuery(search.trim()), ACCOUNT_REPO_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [search]);

  // The accounts: once when the dialog opens, and again after one of them turned out to be gone.
  useEffect(() => {
    const controller = new AbortController();
    setAccountsError(null);
    api.listPlatformAccounts(controller.signal).then(
      (fresh) => {
        if (controller.signal.aborted) return;
        setAccounts(fresh);
        setAccountId((current) => (current && !fresh.some((item) => item.id === current) ? '' : current));
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setAccountsError(error);
      },
    );
    return () => controller.abort();
  }, [accountsRevision]);

  // Reads the list. It runs for every change of the request — account, list,
  // dock, search term, view — and whenever the list is reloaded.
  useEffect(() => {
    const request = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;

    const { pages, keepPage } = nextRead.current;
    nextRead.current = { pages: 1, keepPage: false };
    const contextKey = `${accountId}|${kind}|${dockId}`;
    const contextChanged = context.current !== null && context.current !== contextKey;
    context.current = contextKey;

    if (contextChanged) {
      // Another account, list or dock: every earlier tick and result
      // described rows of another list. The first choice is not a change of
      // that kind — no list was on screen yet — so the default rule holds.
      stopReading();
      resetQueue();
      fetchRequest.current += 1;
      setSyncing(false);
      setSyncError(null);
      setSelected(new Set());
      setConfirmOpen(false);
      setNotice(null);
      if (listShown.current) selectionOnRead.current = 'none';
    }

    setLoadingMore(false);
    setLoadMoreError(null);
    setRefreshError(null);
    if (!keepPage) setUiPage(0);

    if (!accountId || !dockId || !fetched) {
      loadedPages.current = 1;
      rowsRef.current = [];
      setRows([]);
      setFacts(NO_FACTS);
      setExhausted(false);
      setLoading(false);
      setRefreshing(false);
      setLoadError(null);
      return () => controller.abort();
    }

    setLoading(!keepPage);
    setRefreshing(keepPage);
    setLoadError(null);

    (async () => {
      const collected: PlatformAccountRepo[] = [];
      let lastPage: PlatformAccountRepoPage | null = null;
      try {
        for (let index = 0; index < pages; index += 1) {
          const page = await api.listPlatformAccountRepos(accountId, kind, repoListQuery({
            dockId,
            q: query,
            onlyActionable,
            offset: index * ACCOUNT_REPO_PAGE_SIZE,
          }), controller.signal);
          if (request !== listRequest.current) return;
          collected.push(...page.items);
          lastPage = page;
          if (page.items.length < ACCOUNT_REPO_PAGE_SIZE) break;
        }
      } catch (error) {
        if (request !== listRequest.current) return;
        setLoading(false);
        setRefreshing(false);
        if (isNotFoundError(error)) handleAccountRemoved();
        // After a run the rows and their results stay on screen; only the
        // refresh is reported as failed.
        else if (keepPage) setRefreshError(error);
        else setLoadError(error);
        return;
      }
      if (!lastPage) return;
      const merged = mergeRows(collected);
      const tickByDefault = selectionOnRead.current === 'default';
      selectionOnRead.current = 'default';
      listShown.current = true;
      loadedPages.current = Math.max(1, Math.ceil(merged.length / ACCOUNT_REPO_PAGE_SIZE));
      rowsRef.current = merged;
      setRows(merged);
      setFacts({ total: lastPage.total, counts: lastPage.counts, truncated: lastPage.truncated });
      setExhausted(merged.length >= lastPage.total || lastPage.items.length < ACCOUNT_REPO_PAGE_SIZE);
      // After a run, or another account, list or dock: nothing is ticked.
      setSelected(tickByDefault ? defaultSelection(merged) : new Set());
      setLoading(false);
      setRefreshing(false);
    })();

    return () => controller.abort();
  }, [accountId, kind, dockId, query, onlyActionable, fetched, listRevision, handleAccountRemoved, resetQueue, stopReading]);

  // A list that got shorter must not leave the dialog on a page that no longer exists.
  const viewPages = pageCount(rows.length, ACCOUNT_REPO_VIEW_PAGE_SIZE);
  useEffect(() => {
    if (uiPage > viewPages - 1) setUiPage(viewPages - 1);
  }, [uiPage, viewPages]);

  /** Reads the page after the ones on screen and appends it; its rows are ticked by the default rule. */
  const loadNextPage = useCallback(async () => {
    if (!accountId || !dockId) return;
    const request = ++listRequest.current;
    listController.current?.abort();
    const controller = new AbortController();
    listController.current = controller;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const page = await api.listPlatformAccountRepos(accountId, kind, repoListQuery({
        dockId,
        q: query,
        onlyActionable,
        offset: loadedPages.current * ACCOUNT_REPO_PAGE_SIZE,
      }), controller.signal);
      if (request !== listRequest.current) return;
      const merged = mergeRows([...rowsRef.current, ...page.items]);
      loadedPages.current += 1;
      rowsRef.current = merged;
      setRows(merged);
      setFacts({ total: page.total, counts: page.counts, truncated: page.truncated });
      setExhausted(page.items.length === 0 || merged.length >= page.total);
      setSelected((current) => new Set([...current, ...defaultSelection(page.items)]));
    } catch (error) {
      if (request !== listRequest.current) return;
      if (isNotFoundError(error)) handleAccountRemoved();
      else setLoadMoreError(error);
    } finally {
      if (request === listRequest.current) setLoadingMore(false);
    }
  }, [accountId, kind, dockId, query, onlyActionable, handleAccountRemoved]);

  const showNextPage = useCallback(async () => {
    const next = uiPage + 1;
    if (next * ACCOUNT_REPO_VIEW_PAGE_SIZE < rowsRef.current.length) {
      setUiPage(next);
      return;
    }
    // The page is past the rows read so far: read on, then turn to it.
    await loadNextPage();
    if (next * ACCOUNT_REPO_VIEW_PAGE_SIZE < rowsRef.current.length) setUiPage(next);
  }, [uiPage, loadNextPage]);

  /** Shows the list as it is on the server now, with the default ticks. */
  const showSyncedList = useCallback(() => {
    selectionOnRead.current = 'default';
    nextRead.current = { pages: 1, keepPage: false };
    reloadList();
  }, []);

  /**
   * Fetches the list from the platform. A request that failed or timed out
   * may still have replaced the list, so the sync state of the account is
   * read again before the failure is shown: a list that was updated in the
   * meantime counts as fetched.
   */
  const fetchList = useCallback(async () => {
    if (!accountId) return;
    const request = ++fetchRequest.current;
    const before = listStatusOf(accounts?.find((item) => item.id === accountId), kind)?.synced_at ?? null;
    setSyncing(true);
    setSyncError(null);
    try {
      const status = await api.syncPlatformAccountList(accountId, kind);
      if (!mounted.current || request !== fetchRequest.current) return;
      setAccounts((current) => current?.map((item) => (item.id === accountId ? withListStatus(item, status) : item)) ?? current);
      showSyncedList();
    } catch (error) {
      if (!mounted.current || request !== fetchRequest.current) return;
      let since: PlatformAccountListStatus | undefined;
      try {
        const fresh = await api.listPlatformAccounts();
        if (!mounted.current || request !== fetchRequest.current) return;
        setAccounts(fresh);
        since = listStatusOf(fresh.find((item) => item.id === accountId), kind);
      } catch {
        // The accounts could not be read: the failed sync stays what is shown.
      }
      if (since && since.synced_at !== before) {
        showSyncedList();
      } else {
        setSyncError(error);
      }
    } finally {
      if (mounted.current && request === fetchRequest.current) setSyncing(false);
    }
  }, [accountId, kind, accounts, showSyncedList]);

  /** The requests of one row. A repository that is missing from the library is created first. */
  const buildEntry = useCallback((repo: PlatformAccountRepo): RepoAddQueueEntry => ({
    id: accountRepoKey(repo),
    run: async (signal: AbortSignal) => {
      let repoId = repo.repo_id;
      if (repo.state === 'new' || !repoId) {
        const created: GitRepository = await api.createRepository(repo.html_url, signal);
        repoId = created.id;
      }
      const defaultBranch = repo.default_branch?.trim();
      await api.addRepoToDock(dockId, repoId, createSyncItems, signal, defaultBranch || undefined);
    },
  }), [dockId, createSyncItems]);

  /** Reads the pages that were read once more, as they are now: the page on screen stays, nothing is ticked. */
  const reloadAfterRun = useCallback(() => {
    selectionOnRead.current = 'none';
    nextRead.current = { pages: loadedPages.current, keepPage: true };
    reloadList();
  }, []);

  /**
   * Adds rows through the queue. Once the run has ended, the list is read
   * again because its rows changed, and the ticks are cleared. The page
   * behind the dialog is told as well whenever a row was added, so that it
   * shows the repositories that made it, also when others failed.
   */
  const addRows = useCallback(async (repos: readonly PlatformAccountRepo[]) => {
    if (repos.length === 0) return;
    setNotice(null);
    setRunKeys(repos.map(accountRepoKey));
    const result: RepoAddRunSummary | null = await runQueue(repos.map(buildEntry));
    if (!result) return;
    if (result.succeeded > 0) void onAdded();
    if (result.outcome === 'succeeded') {
      onToast({ message: t('accountImportAllAddedToast').replace('{count}', () => String(result.succeeded)), type: 'success' });
      onClose();
      return;
    }
    setSelected(new Set());
    reloadAfterRun();
  }, [buildEntry, onClose, onAdded, onToast, reloadAfterRun, runQueue, t]);

  const addSelected = useCallback(async () => {
    await addRows(rowsRef.current.filter((repo) => isSelectable(repo.state) && selected.has(accountRepoKey(repo))));
  }, [addRows, selected]);

  /** Sends the rows that failed again, with what is known about them now. */
  const retryFailed = useCallback(async () => {
    await addRows(rowsRef.current.filter((repo) => isSelectable(repo.state) && statuses.get(accountRepoKey(repo)) === 'failed'));
  }, [addRows, statuses]);

  /**
   * "Add all to dock". It reads every row the button takes from the whole
   * list, which neither the search term nor the view narrows, before the
   * first request is sent. The reading has a progress line of its own, and
   * a reading that failed starts nothing.
   */
  const addEverything = useCallback(async () => {
    if (!accountId || !dockId) return;
    setConfirmOpen(false);
    reading.current?.abort();
    const controller = new AbortController();
    reading.current = controller;
    setAddAll({ phase: 'reading', loaded: 0, total: actionableTotal(facts.counts) });
    setNotice(null);
    try {
      const collected: PlatformAccountRepo[] = [];
      let offset = 0;
      for (;;) {
        const page = await api.listPlatformAccountRepos(accountId, kind, repoListQuery({ dockId, onlyActionable: true, offset }), controller.signal);
        if (reading.current !== controller) return;
        collected.push(...page.items.filter((repo) => isActionable(repo.state)));
        setAddAll({ phase: 'reading', loaded: collected.length, total: page.total });
        offset += ACCOUNT_REPO_PAGE_SIZE;
        if (page.items.length === 0 || offset >= page.total) break;
      }
      reading.current = null;
      setAddAll(null);
      if (collected.length === 0) {
        setNotice('accountImportNothingToAdd');
        return;
      }
      await addRows(collected);
    } catch (error) {
      if (reading.current !== controller) return;
      reading.current = null;
      setAddAll({ phase: 'read-failed', error });
    }
  }, [accountId, kind, dockId, facts.counts, addRows]);

  /** Stops what is in progress: the reading of the whole list, or the queue. */
  const stop = useCallback(() => {
    stopReading();
    cancelQueue();
  }, [cancelQueue, stopReading]);

  const openSettings = () => {
    onClose();
    navigate(SETTINGS_SYNC_ROUTE);
  };

  const handleDialogClose = () => {
    // A run must not be lost to a stray click; Stop ends it on purpose.
    if (busy) return;
    onClose();
  };

  const selectableRows = rows.filter((repo) => isSelectable(repo.state));
  const allSelectableTicked = selectableRows.length > 0 && selectableRows.every((repo) => selected.has(accountRepoKey(repo)));
  const someSelectableTicked = selectableRows.some((repo) => selected.has(accountRepoKey(repo)));

  const toggleAllLoaded = () => {
    setSelected((current) => {
      const next = new Set(current);
      for (const repo of rowsRef.current) {
        if (!isSelectable(repo.state)) continue;
        const key = accountRepoKey(repo);
        if (allSelectableTicked) next.delete(key);
        else next.add(key);
      }
      return next;
    });
  };

  const toggleRow = (repo: PlatformAccountRepo) => {
    const key = accountRepoKey(repo);
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const selectedCount = selectableRows.filter((repo) => selected.has(accountRepoKey(repo))).length;
  const failedRows = selectableRows.filter((repo) => statuses.get(accountRepoKey(repo)) === 'failed');
  const viewRows = pageSlice(rows, uiPage, ACCOUNT_REPO_VIEW_PAGE_SIZE);

  /** Rows of the run that are done, added or failed. */
  const doneCount = runKeys.filter((key) => {
    const status = statuses.get(key);
    return status === 'success' || status === 'failed';
  }).length;
  /** The result of the run, once it has ended. */
  const result = queueRunning ? null : summary;
  const addable = actionableTotal(facts.counts);
  const dockName = docks.find((dock) => dock.id === dockId)?.name ?? dockId;
  const nextPageIsRead = (uiPage + 1) * ACCOUNT_REPO_VIEW_PAGE_SIZE < rows.length;
  const nextPageAvailable = nextPageIsRead || (!exhausted && rows.length < facts.total);
  const hints = [
    dockId === '' ? t('accountImportNeedDock') : null,
    dockId !== '' && addable === 0 ? t('accountImportNothingToAdd') : null,
    dockId !== '' && selectedCount === 0 && addable > 0 ? t('accountImportNeedSelection') : null,
  ].filter((hint): hint is string => hint !== null);

  return (
    <Dialog
      open
      onClose={handleDialogClose}
      maxWidth="md"
      fullWidth
      disableEscapeKeyDown={busy}
      aria-labelledby={TITLE_ID}
    >
      <DialogTitle id={TITLE_ID}>{t('accountImportTitle')}</DialogTitle>
      <DialogContent dividers>
        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <Typography variant="body2" color="text.secondary">{t('accountImportIntro')}</Typography>
          <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1.5, alignItems: 'center' }}>
            <FormControl size="small" sx={{ minWidth: 180 }}>
              <InputLabel id={ACCOUNT_LABEL_ID}>{t('accountImportAccountLabel')}</InputLabel>
              <Select
                labelId={ACCOUNT_LABEL_ID}
                label={t('accountImportAccountLabel')}
                value={accountId}
                displayEmpty
                disabled={busy || accounts === null}
                renderValue={(value) => accountTitle(accounts, value) || (
                  <Box component="span" sx={{ color: 'text.disabled' }}>{t('accountImportAccountPlaceholder')}</Box>
                )}
                onChange={(event) => {
                  setAccountId(event.target.value);
                  setAccountRemoved(false);
                }}
              >
                {(accounts ?? []).map((item) => (
                  <MenuItem key={item.id} value={item.id}>{accountTitle(accounts, item.id)}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <ToggleButtonGroup
              size="small"
              exclusive
              value={kind}
              disabled={busy}
              onChange={(_, value: string | null) => {
                if (value === 'starred' || value === 'watched') setKind(value);
              }}
            >
              <ToggleButton value="starred">{t('accountImportListStarred')}</ToggleButton>
              <ToggleButton value="watched">{t('accountImportListWatched')}</ToggleButton>
            </ToggleButtonGroup>
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel id={DOCK_LABEL_ID}>{t('accountImportDockLabel')}</InputLabel>
              <Select
                labelId={DOCK_LABEL_ID}
                label={t('accountImportDockLabel')}
                value={dockId}
                displayEmpty
                disabled={busy}
                renderValue={(value) => (docks.some((dock) => dock.id === value) ? dockLabel(docks, value) : (
                  <Box component="span" sx={{ color: 'text.disabled' }}>{t('accountImportDockPlaceholder')}</Box>
                ))}
                onChange={(event) => setDockId(event.target.value)}
              >
                {docks.map((dock) => (
                  <MenuItem key={dock.id} value={dock.id}>{dock.name}</MenuItem>
                ))}
              </Select>
            </FormControl>
            <TextField
              size="small"
              placeholder={t('accountImportSearchPlaceholder')}
              slotProps={{ htmlInput: { 'aria-label': t('accountImportSearchPlaceholder') } }}
              value={search}
              disabled={busy || !fetched}
              onChange={(event) => setSearch(event.target.value)}
              sx={{ flex: 1, minWidth: 180 }}
            />
          </Box>

          {accountsError !== null && (
            <Alert
              severity="error"
              action={<Button color="inherit" size="small" onClick={() => rereadAccounts()}>{t('retry')}</Button>}
            >
              {formatAccountError(t, accountsError)}
            </Alert>
          )}

          {accounts !== null && accounts.length === 0 && accountRemoved === false && (
            <Alert
              severity="info"
              action={<Button color="inherit" size="small" onClick={openSettings}>{t('accountImportOpenSettings')}</Button>}
            >
              {t('accountImportNoAccounts')}
            </Alert>
          )}

          {accountRemoved && (
            <Alert severity="warning">{t('accountImportAccountRemoved')}</Alert>
          )}

          {account !== null && dockId !== '' && !fetched && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'flex-start' }}>
              <Typography variant="subtitle1">{t('accountImportNotFetched')}</Typography>
              <Typography variant="body2" color="text.secondary">{t('accountImportNotFetchedHint')}</Typography>
              <Button
                variant="contained"
                onClick={() => void fetchList()}
                disabled={syncing}
                startIcon={syncing ? <CircularProgress size={16} /> : <CloudDownloadOutlined />}
              >
                {syncing ? t('accountImportSyncing') : t('accountImportFetchNow')}
              </Button>
            </Box>
          )}

          {listStatus !== undefined && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              <Typography variant="body2" color="text.secondary">
                {t('accountImportLastFetched').replace('{time}', () => formatSyncTime(listStatus.synced_at))}
              </Typography>
              <Button
                size="small"
                variant="outlined"
                onClick={() => void fetchList()}
                disabled={syncing || busy}
                startIcon={syncing ? <CircularProgress size={16} /> : <CloudDownloadOutlined />}
              >
                {syncing ? t('accountImportSyncing') : t('accountImportRefreshList')}
              </Button>
            </Box>
          )}

          {listStatus?.truncated === true && <Alert severity="warning">{t('accountImportTruncated')}</Alert>}

          {syncError !== null && <Alert severity="error">{formatAccountError(t, syncError)}</Alert>}

          {fetched && facts.counts !== null && (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
              {COUNTED_STATES.map((state) => (
                <Chip key={state} size="small" variant="outlined" label={`${t(stateLabel(state))} ${facts.counts?.[state] ?? 0}`} />
              ))}
              <ToggleButtonGroup
                size="small"
                exclusive
                value={onlyActionable ? 'actionable' : 'all'}
                disabled={busy}
                onChange={(_, value: string | null) => {
                  if (value !== null) setOnlyActionable(value === 'actionable');
                }}
                sx={{ ml: 'auto' }}
              >
                <ToggleButton value="all">{t('accountImportViewAll')}</ToggleButton>
                <ToggleButton value="actionable">{t('accountImportViewActionable')}</ToggleButton>
              </ToggleButtonGroup>
            </Box>
          )}

          {readingAll && (
            <Box role="status" sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <LinearProgress variant="determinate" value={percent(readingAll.loaded, readingAll.total)} />
              <Typography variant="body2" color="text.secondary">
                {t('accountImportReadingList')
                  .replace('{loaded}', () => String(readingAll.loaded))
                  .replace('{total}', () => String(readingAll.total))}
              </Typography>
            </Box>
          )}

          {addAll?.phase === 'read-failed' && (
            <Alert
              severity="error"
              action={<Button color="inherit" size="small" onClick={() => void addEverything()}>{t('retry')}</Button>}
            >
              {t('accountImportReadListFailed')} {formatAccountError(t, addAll.error)}
            </Alert>
          )}

          {queueRunning && (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <LinearProgress variant="determinate" value={percent(doneCount, runKeys.length)} />
              <Typography variant="body2" color="text.secondary" role="status">
                {t('accountImportQueueProgress')
                  .replace('{done}', () => String(doneCount))
                  .replace('{total}', () => String(runKeys.length))}
              </Typography>
              {waitSeconds > 0 && (
                <Typography variant="body2" color="warning.main" role="status">
                  {t('accountImportRateLimitWait').replace('{seconds}', () => String(waitSeconds))}
                </Typography>
              )}
            </Box>
          )}

          {result?.outcome === 'failed' && (
            <Alert severity="warning" role="status">
              {t('accountImportPartialResult')
                .replace('{succeeded}', () => String(result.succeeded))
                .replace('{failed}', () => String(result.failed))}
            </Alert>
          )}
          {result?.outcome === 'cancelled' && (
            <Typography variant="body2" color="text.secondary" role="status">{t('accountImportStopped')}</Typography>
          )}
          {notice !== null && (
            <Typography variant="body2" color="text.secondary" role="status">{t(notice)}</Typography>
          )}

          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            {!accountId || dockId === '' ? (
              <Box sx={{ py: 4, textAlign: 'center' }}>
                <Typography color="text.secondary">{t('accountImportPickPrompt')}</Typography>
              </Box>
            ) : !fetched ? null : loading ? (
              <StateMessage><CircularProgress size={24} /> {t('accountImportLoading')}</StateMessage>
            ) : loadError !== null ? (
              <StateMessage
                action={<Button size="small" onClick={() => reloadList()}>{t('retry')}</Button>}
              >
                {t('accountImportLoadFailed')} {formatAccountError(t, loadError)}
              </StateMessage>
            ) : rows.length === 0 ? (
              <StateMessage>
                {query !== ''
                  ? t('accountImportNoSearchMatch').replace('{query}', () => query)
                  : `${t('accountImportEmptyList')} ${t('accountImportEmptyListHint')}`}
              </StateMessage>
            ) : (
              <>
                {refreshing && <LinearProgress aria-label={t('accountImportLoading')} />}
                <TableContainer sx={{ maxHeight: 400, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 1 }}>
                  <Table size="small" stickyHeader aria-label={t('accountImportTitle')}>
                    <TableHead>
                      <TableRow>
                        <TableCell padding="checkbox">
                          <Checkbox
                            color="primary"
                            indeterminate={!allSelectableTicked && someSelectableTicked}
                            checked={allSelectableTicked}
                            disabled={busy || selectableRows.length === 0}
                            onChange={toggleAllLoaded}
                            slotProps={{ input: { 'aria-label': t('accountImportSelectAllLoaded') } }}
                          />
                        </TableCell>
                        <TableCell>{t('accountImportColRepository')}</TableCell>
                        <TableCell>{t('accountImportColState')}</TableCell>
                        <TableCell>{t('accountImportColResult')}</TableCell>
                      </TableRow>
                    </TableHead>
                  <TableBody>
                      {viewRows.map((repo) => {
                        const key = accountRepoKey(repo);
                        const tickable = isSelectable(repo.state);
                        const status = statuses.get(key);
                        const failure = status === 'failed' ? formatRepoAddError(t, errors.get(key)) : '';
                        return (
                          <TableRow key={key} hover>
                            <TableCell padding="checkbox">
                              <Checkbox
                                color="primary"
                                checked={tickable && selected.has(key)}
                                disabled={!tickable || busy}
                                onChange={() => toggleRow(repo)}
                                slotProps={{ input: { 'aria-label': t('accountImportSelectRepository').replace('{name}', () => repo.full_name) } }}
                              />
                            </TableCell>
                            <TableCell sx={{ maxWidth: 360 }}>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                                <Typography component="span" noWrap title={repo.description ?? undefined}>{repo.full_name}</Typography>
                                {repo.is_private && <Chip size="small" icon={<LockOutlined />} label={t('accountImportPrivate')} />}
                              </Box>
                            </TableCell>
                            <TableCell>
                              <Chip size="small" variant="outlined" color={stateColor(repo.state)} label={t(stateLabel(repo.state))} />
                            </TableCell>
                            <TableCell sx={{ minWidth: 160 }}>
                              {status === 'queued' && <Chip size="small" variant="outlined" label={t('accountImportStatusQueued')} />}
                              {status === 'running' && (
                                <Chip size="small" color="primary" icon={<CircularProgress size={14} />} label={t('accountImportStatusRunning')} />
                              )}
                              {status === 'success' && <Chip size="small" color="success" label={t('accountImportStatusSuccess')} />}
                              {status === 'failed' && <Chip size="small" color="error" label={`${t('accountImportStatusFailed')}: ${failure}`} />}
                            </TableCell>
                          </TableRow>
                        );
                      })}
                      </TableBody>
                  </Table>
                </TableContainer>
              <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, alignItems: 'center' }}>
                <Button
                  size="small"
                  onClick={() => setUiPage((page) => Math.max(0, page - 1))}
                  disabled={busy || uiPage === 0}
                >
                  {t('accountImportPagePrevious')}
                </Button>
                <Typography variant="body2">
                  {t('accountImportPageLabel')
                    .replace('{page}', () => String(uiPage + 1))
                    .replace('{pages}', () => String(Math.max(viewPages, pageCount(facts.total, ACCOUNT_REPO_VIEW_PAGE_SIZE))))}
                </Typography>
                <Button
                  size="small"
                  onClick={() => void showNextPage()}
                  disabled={busy || loadingMore || !nextPageAvailable}
                >
                  {t('accountImportPageNext')}
                </Button>
                {loadingMore && <CircularProgress size={16} aria-label={t('accountImportLoading')} />}
                <Typography variant="caption" color="text.secondary" sx={{ ml: 'auto' }}>
                  {t('accountImportLoadedLabel')
                    .replace('{loaded}', () => String(rows.length))
                    .replace('{total}', () => String(facts.total))}
                </Typography>
              </Box>
              {loadMoreError !== null && (
                <Alert
                  severity="error"
                  action={<Button color="inherit" size="small" onClick={() => void loadNextPage()}>{t('retry')}</Button>}
                >
                  {t('accountImportLoadFailed')} {formatAccountError(t, loadMoreError)}
                </Alert>
              )}
              {refreshError !== null && (
                <Alert
                  severity="warning"
                  action={<Button color="inherit" size="small" onClick={reloadAfterRun}>{t('retry')}</Button>}
                >
                  {t('accountImportLoadFailed')} {formatAccountError(t, refreshError)}
                </Alert>
              )}
            </>
            )}
          </Box>

          <Box>
            <FormControlLabel
              control={(
                <Switch
                  checked={createSyncItems}
                  onChange={(event) => setCreateSyncItems(event.target.checked)}
                  disabled={busy}
                  slotProps={{ input: { role: 'switch' } }}
                />
              )}
              label={t('accountImportCreateSyncItems')}
              slotProps={{ typography: { variant: 'body2' } }}
            />
            <Typography variant="caption" color="text.secondary" display="block">{t('accountImportCreateSyncItemsHelp')}</Typography>
          </Box>
        </Box>
      </DialogContent>

      {hints.length > 0 && (
        <DialogContent sx={{ py: 1 }}>
          <Typography variant="caption" color="text.secondary" role="status">{hints.join(' ')}</Typography>
        </DialogContent>
      )}

      <DialogActions>
        {busy && <Button color="error" variant="outlined" onClick={stop}>{t('accountImportStop')}</Button>}
        {!busy && failedRows.length > 0 && (
          <Button color="primary" variant="outlined" onClick={() => void retryFailed()}>{t('accountImportRetryFailed')}</Button>
        )}
        <Button onClick={handleDialogClose} disabled={busy}>{summary ? t('close') : t('cancel')}</Button>
        <Button
          variant="outlined"
          onClick={() => setConfirmOpen(true)}
          disabled={busy || dockId === '' || facts.counts === null || addable === 0}
        >
          {t('accountImportAddAll')}
        </Button>
        <Button
          variant="contained"
          onClick={() => void addSelected()}
          disabled={busy || dockId === '' || selectedCount === 0}
        >
          {t('accountImportAddSelected')}
        </Button>
      </DialogActions>

      {confirmOpen && (
        <Dialog open onClose={() => setConfirmOpen(false)} maxWidth="sm" fullWidth aria-labelledby={CONFIRM_TITLE_ID}>
          <DialogTitle id={CONFIRM_TITLE_ID}>{t('accountImportConfirmTitle')}</DialogTitle>
          <DialogContent>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              <Typography>
                {t('accountImportConfirmBody')
                  .replace('{newCount}', () => String(facts.counts?.new ?? 0))
                  .replace('{notInDockCount}', () => String(facts.counts?.not_in_dock ?? 0))
                  .replace('{dock}', () => dockName)}
              </Typography>
              {(facts.counts?.in_other_dock ?? 0) > 0 && (
                <Typography>
                  {t('accountImportConfirmExcluded').replace('{count}', () => String(facts.counts?.in_other_dock ?? 0))}
                </Typography>
              )}
              {facts.truncated && <Alert severity="warning">{t('accountImportConfirmTruncated')}</Alert>}
            </Box>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setConfirmOpen(false)}>{t('cancel')}</Button>
            <Button variant="contained" onClick={() => void addEverything()}>{t('confirm')}</Button>
          </DialogActions>
        </Dialog>
      )}
    </Dialog>
  );
}

/** Rows joined by identity, so a list that changed in between shows none of them twice. */
function mergeRows(parts: readonly PlatformAccountRepo[]): PlatformAccountRepo[] {
  const byKey = new Map<string, PlatformAccountRepo>();
  for (const repo of parts) {
    byKey.set(accountRepoKey(repo), repo);
  }
  return [...byKey.values()];
}

function percent(part: number, whole: number): number {
  return whole > 0 ? (part / whole) * 100 : 0;
}

/** Name of an account in the list of accounts, or an empty string for none. */
function accountTitle(accounts: PlatformAccount[] | null, id: string): string {
  const account = accounts?.find((item) => item.id === id);
  if (!account) return '';
  return account.display_name ? `${account.display_name} (${account.login})` : account.login;
}

function dockLabel(docks: readonly DockListItem[], id: string): string {
  return docks.find((dock) => dock.id === id)?.name ?? '';
}

function formatSyncTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

function stateLabel(state: AccountRepoState): TranslationKey {
  switch (state) {
    case 'new': return 'accountImportStateNew';
    case 'in_dock': return 'accountImportStateInDock';
    case 'in_other_dock': return 'accountImportStateInOtherDock';
    default: return 'accountImportStateNotInDock';
  }
}

function stateColor(state: AccountRepoState): 'default' | 'success' | 'warning' {
  if (state === 'in_dock') return 'success';
  if (state === 'in_other_dock') return 'warning';
  return 'default';
}

/** Text of a state of the list area, with an optional action such as a retry. */
function StateMessage({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, alignItems: 'center', py: 4, textAlign: 'center' }}>
      <Typography variant="body2" color="text.secondary" sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        {children}
      </Typography>
      {action}
    </Box>
  );
}
