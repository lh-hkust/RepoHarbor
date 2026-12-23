import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, isNotFoundError } from '../api';
import type {
  AccountListKind,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepoPage,
} from '../domain';
import { logger } from '../utils/logger';
import type { TranslateFn } from '../utils/errorMapping';

/**
 * The account filter of the repository page (contract §8 T5).
 *
 * The filter is a platform account and one of its lists — the starred or
 * the watched repositories — and it lives in the URL, so the page keeps it
 * over a refresh and a shared link carries it. Selecting it reads that list
 * through the api, page by page, and keeps the ids of the repositories on
 * it: whether a repository is on a list is what the server answers, never
 * something this hook concludes from a name. Reading the list asks RepoHarbor
 * alone; only `syncSelectedList` asks the platform, and only when the page
 * calls it.
 *
 * A failure never replaces what the page shows with a guess. A read of the
 * list that fails leaves the result of the last read in place and reports
 * the error, so the page can offer a retry. Until a read has succeeded the
 * ids are unknown (`null`) and the filter narrows nothing.
 */

/** The account and the list of it that narrow the repositories. */
export interface AccountRepoFilterSelection {
  accountId: string;
  listKind: AccountListKind;
}

/**
 * The query parameters of the filter. They share the query string with the
 * status filter (`filter`) and the search (`search`); the names are exported
 * for the one place that clears every filter at once.
 */
export const ACCOUNT_FILTER_PARAMS = {
  account: 'account',
  list: 'accountList',
} as const;

/** Pages are asked for with the largest size the server hands out, so a list needs as few requests as possible. */
const PAGE_LIMIT = 500;

/** Guards against an answer that never ends the list: the server keeps at most 100 pages of 100 entries. */
const MAX_PAGES = 1000;

export type RepoIdsStatus = 'idle' | 'loading' | 'ready' | 'failed';

export interface UseAccountRepoFilterOptions {
  t: TranslateFn;
  /** Receives the notice that goes with clearing a filter whose account does not exist. */
  onToast: (toast: { message: string; type: 'warning' }) => void;
}

export interface UseAccountRepoFilterResult {
  /** The platform accounts in the order the server lists them; empty until the first read settled. */
  accounts: PlatformAccount[];
  /** True from the first render until the first read settled, and while a reload runs. */
  accountsLoading: boolean;
  /** The error of the last failed read of the accounts; null once a read has succeeded. */
  accountsLoadFailure: { error: unknown } | null;
  /** Reads the accounts again. */
  reloadAccounts: () => Promise<void>;
  /** The account and list the URL names, or null when the page lists the repositories of every account. */
  selection: AccountRepoFilterSelection | null;
  /**
   * Chooses an account and a list, or clears the filter with null. Either
   * way the change replaces the current URL entry instead of adding one, so
   * Back leaves the page rather than stepping through every choice.
   */
  setSelection: (selection: AccountRepoFilterSelection | null) => void;
  /** The selected account once the accounts were read; null without a selection, or for an account the server does not list. */
  selectedAccount: PlatformAccount | null;
  /** What the server saved about the selected list; null when that list was never fetched. */
  selectedList: PlatformAccountListStatus | null;
  /**
   * The ids of the repositories on the selected list. Null until a read of
   * that list has succeeded: the filter cannot be applied then.
   */
  repoIds: ReadonlySet<string> | null;
  /** How the repositories of the selected list stand: being read, read, or a read failed. `idle` without a selection. */
  repoIdsStatus: RepoIdsStatus;
  /**
   * The error of the last failed read of the selected list. The result of
   * the read before it, if there was one, stays in `repoIds`.
   */
  repoIdsFailure: { error: unknown } | null;
  /** Reads the repositories of the selected list again. */
  retryRepoIds: () => void;
  /** True when the selected list is longer than the part of it the server keeps, so the filter can only use that part. */
  listTruncated: boolean;
  /** True while the selected list is being fetched from the platform. */
  syncing: boolean;
  /** The error of the last failed fetch of the selected list. */
  syncFailure: { error: unknown } | null;
  /** Fetches the selected list from the platform now, then reads its repositories again. */
  syncSelectedList: () => Promise<void>;
}

/** The repositories of one selection, as far as they were read. */
interface RepoIdsState {
  /** The selection the state belongs to. */
  key: string | null;
  ids: ReadonlySet<string> | null;
  status: RepoIdsStatus;
  failure: { error: unknown } | null;
  truncated: boolean;
}

const NO_REPO_IDS: RepoIdsState = { key: null, ids: null, status: 'idle', failure: null, truncated: false };

/** The fetch of one selection; `key` tells which selection a running fetch or a failure belongs to. */
interface SyncState {
  key: string | null;
  syncing: boolean;
  failure: { key: string; error: unknown } | null;
}

/** Tells selections apart. The server's account ids are opaque, so no separator of a plain join would be safe. */
function selectionKey(selection: AccountRepoFilterSelection): string {
  return JSON.stringify([selection.accountId, selection.listKind]);
}

/**
 * The selection the query string names. A list it does not name, or names
 * with a value that is no list kind, reads as the starred list; the starring
 * and the watching list are the only ones.
 */
function readSelection(accountId: string | null, listKind: string | null): AccountRepoFilterSelection | null {
  if (accountId === null || accountId === '') return null;
  return { accountId, listKind: listKind === 'watched' ? 'watched' : 'starred' };
}

function isAccount(value: unknown): value is PlatformAccount {
  if (value === null || typeof value !== 'object') return false;
  const { id, login, lists } = value as { id?: unknown; login?: unknown; lists?: unknown };
  return typeof id === 'string' && typeof login === 'string' && Array.isArray(lists);
}

/** The accounts of a list answer. Entries that are not accounts, and an answer that is no list, are left out. */
function readAccounts(value: unknown): PlatformAccount[] {
  if (!Array.isArray(value)) {
    logger.warn('account filter: the account list answer is not a list');
    return [];
  }
  const accounts = value.filter(isAccount);
  if (accounts.length !== value.length) {
    logger.warn('account filter: ignored entries of the account list that are not accounts');
  }
  return accounts;
}

/** Puts a list status into an account in place of the one of the same list kind, or at the end when there is none. */
function withListStatus(account: PlatformAccount, status: PlatformAccountListStatus): PlatformAccount {
  const others = account.lists.filter((list) => list.list_kind !== status.list_kind);
  return { ...account, lists: [...others, status] };
}

/**
 * Reads a list page by page and collects the ids of the repositories on it
 * that are in the library: a listed repository the library does not hold has
 * no id, and nothing on the page could match it.
 */
async function readRepoIds(
  accountId: string,
  listKind: AccountListKind,
  signal: AbortSignal,
): Promise<{ ids: Set<string>; truncated: boolean }> {
  const ids = new Set<string>();
  let offset = 0;
  let truncated = false;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const answer: PlatformAccountRepoPage = await api.listPlatformAccountRepos(
      accountId,
      listKind,
      { offset, limit: PAGE_LIMIT },
      signal,
    );
    if (answer === null || typeof answer !== 'object') {
      throw new TypeError('account filter: the account list answer is not a page');
    }
    const items: unknown = answer.items;
    if (Array.isArray(items)) {
      for (const entry of items as { repo_id?: unknown }[]) {
        if (entry !== null && typeof entry === 'object' && typeof entry.repo_id === 'string' && entry.repo_id !== '') {
          ids.add(entry.repo_id);
        }
      }
    }
    truncated = truncated || answer.truncated === true;
    const count = Array.isArray(items) ? items.length : 0;
    offset += count;
    // An empty page cannot move the offset, so it ends the list whatever the total says.
    if (count === 0 || (typeof answer.total === 'number' ? offset >= answer.total : count < PAGE_LIMIT)) {
      return { ids, truncated };
    }
  }
  // The guard was reached: more of the list exists than was read.
  return { ids, truncated: true };
}

export function useAccountRepoFilter({ t, onToast }: UseAccountRepoFilterOptions): UseAccountRepoFilterResult {
  const [searchParams, setSearchParams] = useSearchParams();
  const accountId = searchParams.get(ACCOUNT_FILTER_PARAMS.account);
  const listKind = searchParams.get(ACCOUNT_FILTER_PARAMS.list);
  const selection = useMemo(() => readSelection(accountId, listKind), [accountId, listKind]);
  const currentKey = selection === null ? null : selectionKey(selection);

  // A request that settles after the page closed must not touch the state.
  const mountedRef = useRef(true);
  // The selection of the current render, for a request that started under an earlier one.
  const currentKeyRef = useRef<string | null>(currentKey);
  currentKeyRef.current = currentKey;
  const repoIdsRequestRef = useRef<AbortController | null>(null);

  /* The accounts: read once, and again on request. */

  const [accounts, setAccounts] = useState<PlatformAccount[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsLoadFailure, setAccountsLoadFailure] = useState<{ error: unknown } | null>(null);
  const accountsRequestRef = useRef<AbortController | null>(null);

  const loadAccounts = useCallback(async (): Promise<void> => {
    accountsRequestRef.current?.abort();
    const controller = new AbortController();
    accountsRequestRef.current = controller;
    setAccountsLoading(true);
    try {
      const answer: unknown = await api.listPlatformAccounts(controller.signal);
      if (controller.signal.aborted) return;
      setAccounts(readAccounts(answer));
      setAccountsLoadFailure(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.warn('account filter: failed to load the platform accounts:', error);
      setAccountsLoadFailure({ error });
    } finally {
      if (!controller.signal.aborted) setAccountsLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadAccounts();
    return () => {
      mountedRef.current = false;
      accountsRequestRef.current?.abort();
      repoIdsRequestRef.current?.abort();
    };
  }, [loadAccounts]);

  const setSelection = useCallback((next: AccountRepoFilterSelection | null) => {
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev);
      // Clearing takes both parameters out of the URL, so nothing of the filter survives a refresh.
      if (next === null || next.accountId === '') {
        params.delete(ACCOUNT_FILTER_PARAMS.account);
        params.delete(ACCOUNT_FILTER_PARAMS.list);
      } else {
        params.set(ACCOUNT_FILTER_PARAMS.account, next.accountId);
        params.set(ACCOUNT_FILTER_PARAMS.list, next.listKind);
      }
      return params;
    }, { replace: true });
  }, [setSearchParams]);

  const selectedAccount = useMemo(
    () => (selection === null ? null : accounts.find((account) => account.id === selection.accountId) ?? null),
    [accounts, selection],
  );
  const selectedList = useMemo(
    () => (selection === null || selectedAccount === null
      ? null
      : selectedAccount.lists.find((list) => list.list_kind === selection.listKind) ?? null),
    [selectedAccount, selection],
  );

  // The URL can name an account that was removed since (T5-A5). Once the
  // accounts were read, a selection the server does not list cannot be
  // honoured: it is cleared and the page is told, instead of leaving a list
  // emptied by an account nobody can pick. A read that failed says nothing
  // about the accounts, so it is not judged until one has succeeded, and
  // neither is a read that is still running.
  useEffect(() => {
    if (selection === null || accountsLoading || accountsLoadFailure !== null) return;
    if (accounts.some((account) => account.id === selection.accountId)) return;
    setSelection(null);
    onToast({ message: t('repoAccountFilterAccountRemoved'), type: 'warning' });
  }, [selection, accounts, accountsLoading, accountsLoadFailure, setSelection, onToast, t]);

  /* The repositories of the selected list. */

  const [repoIds, setRepoIds] = useState<RepoIdsState>(NO_REPO_IDS);
  const [repoIdsRetryTick, setRepoIdsRetryTick] = useState(0);

  const loadRepoIds = useCallback(async (): Promise<void> => {
    if (selection === null) return;
    const key = selectionKey(selection);
    // A read that is still running belongs to an earlier retry of this list: its answer is dropped.
    repoIdsRequestRef.current?.abort();
    const controller = new AbortController();
    repoIdsRequestRef.current = controller;
    // Reading the same list again keeps the result of the read before it: it is what the page
    // shows should this read fail. Another list starts without one.
    setRepoIds((prev) => (prev.key === key
      ? { ...prev, status: 'loading', failure: null }
      : { key, ids: null, status: 'loading', failure: null, truncated: false }));
    const { accountId: id, listKind: kind } = selection;
    try {
      const { ids, truncated } = await readRepoIds(id, kind, controller.signal);
      if (controller.signal.aborted) return;
      setRepoIds({ key, ids, status: 'ready', failure: null, truncated });
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.warn('account filter: failed to read the repositories of an account list:', { accountId: id, listKind: kind, error });
      // Only a missing account answers 404. The accounts are read again, and the check above then clears the filter.
      if (isNotFoundError(error)) void loadAccounts();
      setRepoIds((prev) => ({
        key,
        ids: prev.key === key ? prev.ids : null,
        status: 'failed',
        failure: { error },
        truncated: prev.key === key && prev.truncated,
      }));
    }
  }, [selection, loadAccounts]);

  useEffect(() => {
    if (selection === null) {
      setRepoIds((prev) => (prev.key === null ? prev : NO_REPO_IDS));
      return;
    }
    void loadRepoIds();
    return () => {
      repoIdsRequestRef.current?.abort();
    };
  }, [selection, repoIdsRetryTick, loadRepoIds]);

  const retryRepoIds = useCallback(() => {
    setRepoIdsRetryTick((tick) => tick + 1);
  }, []);

  /* Fetching the selected list from the platform, on request only (T5-A4). */

  const [sync, setSync] = useState<SyncState>({ key: null, syncing: false, failure: null });
  const syncingKeyRef = useRef<string | null>(null);

  const syncSelectedList = useCallback(async (): Promise<void> => {
    if (selection === null) return;
    const key = selectionKey(selection);
    // A fetch that is running for this list is joined, not sent a second time.
    if (syncingKeyRef.current === key) return;
    syncingKeyRef.current = key;
    const { accountId: id, listKind: kind } = selection;
    setSync({ key, syncing: true, failure: null });
    try {
      const status: PlatformAccountListStatus = await api.syncPlatformAccountList(id, kind);
      if (!mountedRef.current) return;
      if (currentKeyRef.current === key) {
        // The fetch saved a new copy of the list on the server. Its time is kept with the account,
        // and the repositories are read again so the filter follows the new copy (T5-A4).
        setAccounts((prev) => prev.map((account) => (account.id === id ? withListStatus(account, status) : account)));
        setSync({ key, syncing: false, failure: null });
        setRepoIdsRetryTick((tick) => tick + 1);
      }
    } catch (error) {
      if (!mountedRef.current) return;
      logger.warn('account filter: failed to fetch an account list:', { accountId: id, listKind: kind, error });
      if (isNotFoundError(error)) void loadAccounts();
      if (currentKeyRef.current === key) setSync({ key, syncing: false, failure: { key, error } });
    } finally {
      if (syncingKeyRef.current === key) syncingKeyRef.current = null;
    }
  }, [selection, loadAccounts]);

  /* The state of another selection never stands in for the current one. */

  const repoIdsState = currentKey !== null && repoIds.key === currentKey ? repoIds : NO_REPO_IDS;
  const repoIdsStatus: RepoIdsStatus = currentKey === null
    ? 'idle'
    : repoIds.key === currentKey ? repoIds.status : 'loading';

  return {
    accounts,
    accountsLoading,
    accountsLoadFailure,
    reloadAccounts: loadAccounts,
    selection,
    setSelection,
    selectedAccount,
    selectedList,
    repoIds: repoIdsState.ids,
    repoIdsStatus,
    repoIdsFailure: repoIdsState.failure,
    retryRepoIds,
    listTruncated: repoIdsState.truncated,
    syncing: currentKey !== null && sync.key === currentKey && sync.syncing,
    syncFailure: currentKey !== null && sync.failure !== null && sync.failure.key === currentKey
      ? { error: sync.failure.error }
      : null,
    syncSelectedList,
  };
}
