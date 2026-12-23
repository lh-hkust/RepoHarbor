import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import type { PlatformAccount } from '../domain';
import { logger } from '../utils/logger';

/**
 * The outcome of a request that changes the accounts: either what the server
 * answered, or the error the request failed with. Nothing here throws, so the
 * caller decides which copy to show for a failure.
 */
export type AccountRequestResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: unknown };

export interface UsePlatformAccountsResult {
  /** The accounts in the order the server lists them. */
  accounts: PlatformAccount[];
  /** The platform ids that accept accounts, in the order the server lists them. */
  providers: string[];
  /** True from the first render until the first load settles, and while a reload runs. */
  loading: boolean;
  /** The error of the last failed load; null once a load has succeeded. */
  loadFailure: { error: unknown } | null;
  /** Loads the providers and the accounts again. */
  reload: () => Promise<void>;
  /** True while an add request is running. */
  adding: boolean;
  /** The ids of the accounts whose verify request is running. */
  verifyingIds: ReadonlySet<string>;
  /** The ids of the accounts whose removal is running. */
  removingIds: ReadonlySet<string>;
  /**
   * Adds an account and puts it into the list. The token goes into the
   * request body only: it is never kept here and never reaches an error
   * result, which carries the server's answer alone.
   */
  addAccount: (platform: string, token: string) => Promise<AccountRequestResult<PlatformAccount>>;
  /**
   * Verifies an account and replaces it with what the server answered. An
   * account that was removed while the request was running is not listed again.
   */
  verifyAccount: (id: string) => Promise<AccountRequestResult<PlatformAccount>>;
  /** Removes an account from the server and from the list. */
  removeAccount: (id: string) => Promise<AccountRequestResult<string>>;
}

/** The strings of a list answer. An answer of any other shape reads as an empty list. */
function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function isAccount(value: unknown): value is PlatformAccount {
  if (value === null || typeof value !== 'object') return false;
  const { id, login } = value as { id?: unknown; login?: unknown };
  return typeof id === 'string' && typeof login === 'string';
}

/** The accounts of a list answer. Entries that are not accounts, and an answer that is no list at all, are left out. */
function readAccounts(value: unknown): PlatformAccount[] {
  if (!Array.isArray(value)) {
    logger.warn('accounts: the account list answer is not a list');
    return [];
  }
  const accounts = value.filter(isAccount);
  if (accounts.length !== value.length) {
    logger.warn('accounts: ignored entries of the account list that are not accounts');
  }
  return accounts;
}

/** Puts an account into a list in place of the one with the same id, or at the end when there is none. */
function withAccount(list: PlatformAccount[], account: PlatformAccount): PlatformAccount[] {
  return list.some((item) => item.id === account.id)
    ? list.map((item) => (item.id === account.id ? account : item))
    : [...list, account];
}

/**
 * The platform accounts of the settings page and the requests that change
 * them (contract §4.2). It stays outside `ConfigContext` on purpose: the
 * lists are read when the settings page opens, not at startup, and
 * verifying an account needs the platform to be reachable, which must not
 * hold up the application.
 *
 * A load that is still running when the next one starts, or when the page
 * closes, is abandoned: its request is aborted and its answer is dropped.
 *
 * Answers can arrive out of order when a removal overtakes a load or a
 * verification of the same account that was already running. Such a late
 * answer must not list the removed account again, which is what the
 * removal count below tells every answer.
 */
export function usePlatformAccounts(): UsePlatformAccountsResult {
  const [accounts, setAccounts] = useState<PlatformAccount[]>([]);
  const [providers, setProviders] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailure, setLoadFailure] = useState<{ error: unknown } | null>(null);
  const [adding, setAdding] = useState(false);
  const [verifyingIds, setVerifyingIds] = useState<ReadonlySet<string>>(() => new Set());
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(() => new Set());

  // A request that settles after the page closed must not touch the state.
  const mountedRef = useRef(true);
  // Every removal takes the next count, and `removedAtRef` keeps for an
  // account the count of its removal. A request remembers the count it saw
  // when it started: an account whose removal has a higher count was removed
  // while that request was running.
  const removalCountRef = useRef(0);
  const removedAtRef = useRef(new Map<string, number>());
  const loadControllerRef = useRef<AbortController | null>(null);
  const addRequestRef = useRef<Promise<AccountRequestResult<PlatformAccount>> | null>(null);
  const verifyRequestsRef = useRef(new Map<string, Promise<AccountRequestResult<PlatformAccount>>>());
  const removeRequestsRef = useRef(new Map<string, Promise<AccountRequestResult<string>>>());

  const load = useCallback(async (): Promise<void> => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    const removalsSeen = removalCountRef.current;
    setLoading(true);
    try {
      const [providerAnswer, accountAnswer] = await Promise.all([
        api.listAccountProviders(),
        api.listPlatformAccounts(controller.signal),
      ]);
      if (controller.signal.aborted) return;
      const providerList = stringList(providerAnswer?.platforms);
      setProviders(providerList);
      // The list may have been read before a removal that ended in the meantime.
      setAccounts(readAccounts(accountAnswer).filter((item) => (removedAtRef.current.get(item.id) ?? 0) <= removalsSeen));
      setLoadFailure(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      logger.warn('accounts: failed to load platform accounts:', error);
      setLoadFailure({ error });
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
      loadControllerRef.current?.abort();
    };
  }, [load]);

  const addAccount = useCallback(
    async (platform: string, token: string): Promise<AccountRequestResult<PlatformAccount>> => {
      // A second add while one is running joins it instead of sending the token twice.
      const running = addRequestRef.current;
      if (running !== null) return running;
      const request = (async (): Promise<AccountRequestResult<PlatformAccount>> => {
        setAdding(true);
        try {
          const account: unknown = await api.addPlatformAccount(platform, token);
          // Checked here rather than in the state updater, which runs while rendering.
          if (!isAccount(account)) throw new TypeError('accounts: the add answer is not an account');
          if (mountedRef.current) setAccounts((prev) => withAccount(prev, account));
          return { ok: true, value: account };
        } catch (error) {
          // The platform identifies the attempt; the token is never logged.
          logger.warn('accounts: failed to add an account', { platform, error });
          return { ok: false, error };
        } finally {
          if (mountedRef.current) setAdding(false);
        }
      })();
      addRequestRef.current = request;
      const forget = (): void => {
        addRequestRef.current = null;
      };
      void request.then(forget, forget);
      return request;
    },
    [],
  );

  const verifyAccount = useCallback(
    async (id: string): Promise<AccountRequestResult<PlatformAccount>> => {
      const running = verifyRequestsRef.current.get(id);
      if (running !== undefined) return running;
      const request = (async (): Promise<AccountRequestResult<PlatformAccount>> => {
        const removalsSeen = removalCountRef.current;
        setVerifyingIds((prev) => new Set(prev).add(id));
        try {
          const account: unknown = await api.verifyPlatformAccount(id);
          if (!isAccount(account)) throw new TypeError('accounts: the verify answer is not an account');
          // Removed while the request was running: its answer is returned, but
          // an account that is gone is not listed again.
          if (mountedRef.current && (removedAtRef.current.get(id) ?? 0) <= removalsSeen) {
            setAccounts((prev) => withAccount(prev, account));
          }
          return { ok: true, value: account };
        } catch (error) {
          logger.warn('accounts: failed to verify an account', { accountId: id, error });
          return { ok: false, error };
        } finally {
          verifyRequestsRef.current.delete(id);
          if (mountedRef.current) {
            setVerifyingIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        }
      })();
      verifyRequestsRef.current.set(id, request);
      return request;
    },
    [],
  );

  const removeAccount = useCallback(
    async (id: string): Promise<AccountRequestResult<string>> => {
      const running = removeRequestsRef.current.get(id);
      if (running !== undefined) return running;
      const request = (async (): Promise<AccountRequestResult<string>> => {
        setRemovingIds((prev) => new Set(prev).add(id));
        try {
          await api.deletePlatformAccount(id);
          // Counted before the list changes, so an answer that arrives from here on finds the removal.
          removalCountRef.current += 1;
          removedAtRef.current.set(id, removalCountRef.current);
          if (mountedRef.current) setAccounts((prev) => prev.filter((item) => item.id !== id));
          return { ok: true, value: id };
        } catch (error) {
          logger.warn('accounts: failed to remove an account', { accountId: id, error });
          return { ok: false, error };
        } finally {
          removeRequestsRef.current.delete(id);
          if (mountedRef.current) {
            setRemovingIds((prev) => {
              const next = new Set(prev);
              next.delete(id);
              return next;
            });
          }
        }
      })();
      removeRequestsRef.current.set(id, request);
      return request;
    },
    [],
  );

  return {
    accounts,
    providers,
    loading,
    loadFailure,
    reload: load,
    adding,
    verifyingIds,
    removingIds,
    addAccount,
    verifyAccount,
    removeAccount,
  };
}
