import { ApiRequestError } from '../api';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { mapApiError } from './errorMapping';
import type { TranslateFn } from './errorMapping';

/**
 * Message keys for failures of the platform-account endpoints.
 *
 * The settings page (account management), the import dialog and the
 * repository filter all take their copy from here, so none of them inspects
 * error codes on its own. `mapApiError` stays the single source for
 * everything that is not an account-specific failure: this module recognises
 * only the account `error_code` vocabulary and the categories that mean
 * "RepoHarbor could not reach the platform", and hands every other error
 * over to it. For the same reason the account codes are deliberately absent
 * from the generic `error_code` table in `errorMapping.ts`.
 */

/** The `error_code` and `error_category` an error carries, when it carries either. */
interface ErrorEnvelope {
  code?: string;
  /**
   * The category exactly as the backend declared it. It is never inferred
   * from the error text or the HTTP status: those heuristics belong to
   * `mapApiError`, which decides about every error that reaches it.
   */
  category?: string;
}

/**
 * Reads the envelope fields the same way `mapApiError` does: camelCase
 * properties on an `ApiRequestError`, snake_case keys on a plain
 * response-shaped object.
 */
function readEnvelope(error: unknown): ErrorEnvelope {
  if (error === null || typeof error !== 'object') return {};
  const source = error as Record<string, unknown>;
  const firstString = (...names: string[]): string | undefined => {
    for (const name of names) {
      const value = source[name];
      if (typeof value === 'string') return value;
    }
    return undefined;
  };
  return {
    code: firstString('error_code', 'errorCode'),
    category: firstString('error_category', 'errorCategory', 'category'),
  };
}

/** Translator that hands back the key itself, used to ask `mapApiError` which key it picks. */
const passThrough: TranslateFn = (key) => key;

/**
 * The message key `mapApiError` uses for this error. `mapApiError` always
 * builds `message` as `t(<key>)` — it only substitutes `{seconds}` into the
 * translated text, which no key contains — so translating with a pass-through
 * yields that key. A result that is not a key degrades to the generic
 * unknown-error copy instead of reaching the UI as raw text.
 */
function genericMessageKey(error: unknown): TranslationKey {
  const { message } = mapApiError(passThrough, error);
  return Object.prototype.hasOwnProperty.call(translations.en, message)
    ? (message as TranslationKey)
    : 'errorCategoryUnknown';
}

/**
 * True when the request itself failed before RepoHarbor answered, which means
 * the browser could not connect to RepoHarbor. `fetch` rejects with a
 * `TypeError` in that case ("Failed to fetch" in Chrome, "NetworkError when
 * attempting to fetch resource." in Firefox, "Load failed" in Safari). An
 * error response is the opposite case — the request did arrive — whatever its
 * text says, so it is recognised by the `ApiRequestError` type or by carrying
 * an HTTP status.
 */
function isConnectionToRepoHarborLost(error: unknown): boolean {
  if (error instanceof ApiRequestError) return false;
  if (error instanceof TypeError) return true;
  if (error !== null && typeof error === 'object' && typeof (error as { status?: unknown }).status === 'number') {
    return false;
  }
  return mapApiError(passThrough, error).category === 'network';
}

/**
 * Copy for a rate-limited account request. The account copy carries a wait
 * countdown, so it is used only when that wait is known. A rate limit whose
 * message carries no reset time gets the generic rate-limit copy instead,
 * which has no placeholder: a caller can always translate the key as it is
 * and substitute `{seconds}` only where the copy contains it.
 */
function rateLimitMessageKey(error: unknown): TranslationKey {
  return getAccountErrorRetrySeconds(error) !== undefined ? 'errorCodeAccountRateLimit' : 'errorCategoryRateLimit';
}

/**
 * Maps a failed platform-account request to the key of its user-facing copy.
 *
 * | Condition | Key |
 * |---|---|
 * | `error_code` `account_invalid_token` | `errorCodeAccountInvalidToken` |
 * | `account_insufficient_permissions` | `errorCodeAccountPermissions` |
 * | `account_rate_limited`, or category `rate_limit` | `errorCodeAccountRateLimit` when the wait is known, otherwise the generic `errorCategoryRateLimit` |
 * | `account_upstream_unavailable`, `account_timeout`, `account_unexpected_response`, or category `network` / `timeout` / `server` | `errorCodeAccountUpstream` |
 * | the request itself failed with a network error (the browser cannot reach RepoHarbor) | `errorCodeAccountNoServer` |
 * | `account_platform_unsupported` | `errorCodeAccountUnsupported` |
 * | `account_invalid_list_kind` | `errorCodeAccountInvalidList` |
 * | anything else | whatever `mapApiError` picks |
 *
 * `errorCodeAccountRateLimit` is the one key that carries a `{seconds}`
 * placeholder; fill it with `getAccountErrorRetrySeconds`. When that wait is
 * unknown the function returns `errorCategoryRateLimit` instead, the generic
 * copy without a placeholder, so no caller has to inspect the error itself.
 */
export function getAccountErrorMessageKey(error: unknown): TranslationKey {
  const { code, category } = readEnvelope(error);
  switch (code) {
    case 'account_invalid_token':
      return 'errorCodeAccountInvalidToken';
    case 'account_insufficient_permissions':
      return 'errorCodeAccountPermissions';
    case 'account_rate_limited':
      return rateLimitMessageKey(error);
    case 'account_upstream_unavailable':
    case 'account_timeout':
    case 'account_unexpected_response':
      return 'errorCodeAccountUpstream';
    case 'account_platform_unsupported':
      return 'errorCodeAccountUnsupported';
    case 'account_invalid_list_kind':
      return 'errorCodeAccountInvalidList';
    default:
      break;
  }
  switch (category) {
    case 'rate_limit':
      return rateLimitMessageKey(error);
    case 'network':
    case 'timeout':
    case 'server':
      return 'errorCodeAccountUpstream';
    default:
      break;
  }
  if (isConnectionToRepoHarborLost(error)) return 'errorCodeAccountNoServer';
  return genericMessageKey(error);
}

/**
 * How long to wait before retrying a rate-limited account request, in
 * seconds. It is the value `mapApiError` derives for the same error
 * (`retryAfter`), so the `{seconds}` placeholder of
 * `errorCodeAccountRateLimit` and the generic rate-limit toast always agree.
 * It is `undefined` when the error text carries no reset time.
 */
export function getAccountErrorRetrySeconds(error: unknown): number | undefined {
  return mapApiError(passThrough, error).retryAfter;
}
