import { ApiRequestError } from '../api';
import type {
  AccountListKind,
  AccountRepoCounts,
  AccountRepoState,
  PlatformAccount,
  PlatformAccountListStatus,
  PlatformAccountRepo,
  PlatformAccountRepoQuery,
} from '../domain';
import type { TranslationKey } from '../i18n';
import { getAccountErrorMessageKey, getAccountErrorRetrySeconds } from './accountErrors';

/**
 * Rules of the "import from account" dialog that need no React and no
 * network: which listed repositories can be added to a dock, which of them
 * are selected by default, how the list is paged, and how a failure is
 * turned into copy.
 *
 * The server computes the state of every row (`state`) and the counts of the
 * whole list (`counts`); nothing here recomputes either. A row is said to be
 * actionable when it is a candidate of "Add all to dock", and selectable when
 * the user may tick it for "Add selected to dock".
 */

/** Rows requested from the server at once. */
export const ACCOUNT_REPO_PAGE_SIZE = 100;
/** Rows rendered at once; the pager moves through the rows already loaded. */
export const ACCOUNT_REPO_VIEW_PAGE_SIZE = 50;
/** Waiting time before a changed search term is sent to the server. */
export const ACCOUNT_REPO_SEARCH_DEBOUNCE_MS = 300;

type Translate = (key: TranslationKey) => string;

/** Stable identity of a listed repository, used as the key of rows, selections and results. */
export function accountRepoKey(repo: PlatformAccountRepo): string {
  return `${repo.remote_id}:${repo.full_name || `${repo.owner}/${repo.repo}`}`;
}

/**
 * True for the rows "Add all to dock" takes: repositories missing from the
 * library and repositories that are in no dock. A repository that sits in
 * another dock is left out on purpose, so the import never moves one.
 */
export function isActionable(state: AccountRepoState): boolean {
  return state === 'new' || state === 'not_in_dock';
}

/**
 * True for the rows the user may tick. A repository already in the dock is
 * never tickable: adding it again with default sync items is rejected with a
 * conflict, so no request is made for it at all.
 */
export function isSelectable(state: AccountRepoState): boolean {
  return state === 'in_other_dock' || isActionable(state);
}

/** Rows that are ticked when a list is first shown: new repositories and those in no dock. */
export function defaultSelection(repos: readonly PlatformAccountRepo[]): Set<string> {
  return new Set(repos.filter((repo) => isActionable(repo.state)).map(accountRepoKey));
}

/** How many repositories "Add all to dock" would add, read from the counts of the whole list. */
export function actionableTotal(counts: AccountRepoCounts | null | undefined): number {
  return counts ? counts.new + counts.not_in_dock : 0;
}

/** Parameters of one list request; an empty search term and a false flag are left out. */
export function repoListQuery(options: {
  dockId: string;
  q?: string;
  onlyActionable?: boolean;
  offset?: number;
  limit?: number;
}): PlatformAccountRepoQuery {
  return {
    dock_id: options.dockId,
    ...(options.q ? { q: options.q } : {}),
    ...(options.onlyActionable ? { only_actionable: true } : {}),
    offset: options.offset ?? 0,
    limit: options.limit ?? ACCOUNT_REPO_PAGE_SIZE,
  };
}

/** Number of pages of `pageSize` items needed for `itemCount` items; at least one. */
export function pageCount(itemCount: number, pageSize: number): number {
  return Math.max(1, Math.ceil(itemCount / pageSize));
}

/** The items of page `page` (counted from zero) when a list is cut into pages of `pageSize`. */
export function pageSlice<T>(items: readonly T[], page: number, pageSize: number): T[] {
  return items.slice(page * pageSize, (page + 1) * pageSize);
}

/** The sync state of the `kind` list of an account, when the list was fetched at least once. */
export function listStatusOf(
  account: PlatformAccount | null | undefined,
  kind: AccountListKind,
): PlatformAccountListStatus | undefined {
  return account?.lists.find((status) => status.list_kind === kind);
}

/** A copy of `account` whose `kind` list carries `status`, as the sync endpoint reported it. */
export function withListStatus(account: PlatformAccount, status: PlatformAccountListStatus): PlatformAccount {
  const others = account.lists.filter((entry) => entry.list_kind !== status.list_kind);
  return { ...account, lists: [...others, status] };
}

/**
 * True when a failed request tells that RepoHarbor itself limited the rate of
 * the requests. Its rate limiter answers with a plain-text 429 that carries
 * no `error_code`; an error-coded 429 reports a limit of the platform
 * instead and is shown as the failure of that request.
 */
export function isServiceRateLimit(error: unknown): boolean {
  return error instanceof ApiRequestError && error.status === 429 && !error.errorCode;
}

/** Default wait in seconds when a service rate limit carries no retry hint. */
export const DEFAULT_RATE_LIMIT_RETRY_SECONDS = 60;
/** Shortest wait in seconds after a service rate limit. */
export const MIN_RATE_LIMIT_RETRY_SECONDS = 1;
/** Longest wait in seconds after a service rate limit. */
export const MAX_RATE_LIMIT_RETRY_SECONDS = 300;

/**
 * Parses the Retry-After wait of a service rate limit error, in seconds.
 * Returns null when the error is not a service rate limit.
 *
 * The `req` wrapper answers a plain-text 429 without its response headers,
 * so the seconds are read from the message text instead — for example
 * "Retry-After: 30" or "retry after 30 seconds". When the error is a
 * service rate limit but carries no parseable hint, `fallbackSeconds` is
 * returned (defaults to 60). The wait is clamped to 1–300 seconds.
 */
export function parseServiceRateLimitRetry(
  error: unknown,
  fallbackSeconds: number = DEFAULT_RATE_LIMIT_RETRY_SECONDS,
): number | null {
  if (!isServiceRateLimit(error)) return null;
  const seconds = readRetryAfterSeconds(error);
  if (seconds === null) return fallbackSeconds;
  return Math.max(MIN_RATE_LIMIT_RETRY_SECONDS, Math.min(MAX_RATE_LIMIT_RETRY_SECONDS, seconds));
}

/** Reads a Retry-After seconds value from the message text of an error, if any. */
function readRetryAfterSeconds(error: unknown): number | null {
  if (error === null || typeof error !== 'object') return null;
  const { message } = error as { message?: unknown };
  if (typeof message !== 'string') return null;
  const match = message.match(/retry[ -]?after[ :\s]+(\d+)/i);
  return match ? Number(match[1]) : null;
}

/**
 * Copy of a failed account request. The key comes from
 * `getAccountErrorMessageKey`, and a text with a `{seconds}` placeholder gets
 * the wait of that same error — the decision is made on the text, as the
 * generic path through `mapApiError` can also return a text with it.
 */
export function formatAccountError(t: Translate, error: unknown): string {
  const text = t(getAccountErrorMessageKey(error));
  if (!text.includes('{seconds}')) return text;
  const seconds = getAccountErrorRetrySeconds(error) ?? 0;
  return text.replace('{seconds}', () => String(seconds));
}

/**
 * Copy of a failed row of the import queue: the friendly reason, followed by
 * the original error text as a detail. A conflict without a code of its own,
 * such as `account_busy`, is described by the generic conflict copy, so its
 * original text is what tells the two apart. The message of a request that
 * was aborted or timed out is left out: it names no cause.
 */
export function formatRepoAddError(t: Translate, error: unknown): string {
  const message = formatAccountError(t, error);
  const detail = rawErrorDetail(error);
  return detail ? message + t('errorDetailSuffix').replace('{detail}', () => detail) : message;
}

function rawErrorDetail(error: unknown): string | undefined {
  if (typeof error === 'string') return error.trim() || undefined;
  if (error === null || typeof error !== 'object') return undefined;
  const { name, message } = error as { name?: unknown; message?: unknown };
  // A DOMException is not an Error subclass in every runtime.
  if (typeof message !== 'string') return undefined;
  if (name === 'AbortError' || name === 'TimeoutError') return undefined;
  return message.trim() || undefined;
}
