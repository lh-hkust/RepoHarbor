import { describe, expect, expectTypeOf, it } from 'vitest';
import { ApiRequestError } from '../api';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { mapApiError } from '../utils/errorMapping';
import { getAccountErrorRetrySeconds, getAccountErrorMessageKey } from '../utils/accountErrors';

const en = (key: TranslationKey) => translations.en[key] ?? key;
const zh = (key: TranslationKey) => translations.zh[key] ?? key;

/** Every `errorCodeAccount*` key, i.e. the whole account-specific vocabulary. */
const ACCOUNT_ERROR_KEYS = [
  'errorCodeAccountInvalidToken',
  'errorCodeAccountPermissions',
  'errorCodeAccountRateLimit',
  'errorCodeAccountUpstream',
  'errorCodeAccountNoServer',
  'errorCodeAccountUnsupported',
  'errorCodeAccountInvalidList',
] as const satisfies readonly TranslationKey[];

const RATE_LIMITED_MESSAGE = 'API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)';
/** The message the server sends when the platform's rate limit has no known reset time. */
const UNKNOWN_WAIT_MESSAGE = 'API rate limit exceeded, reset time unknown';

/** A response the server sends for an account endpoint, shaped like the error table of the data contract. */
function accountResponse(code: string, category: string, status: number, message: string): ApiRequestError {
  return new ApiRequestError(message, category, status, code);
}

/** The eight account codes, each with the status, category and message the server pairs it with. */
const CODE_CASES = [
  {
    code: 'account_invalid_token',
    category: 'auth',
    status: 401,
    message: 'The platform rejected the access token',
    key: 'errorCodeAccountInvalidToken',
  },
  {
    code: 'account_insufficient_permissions',
    category: 'auth',
    status: 403,
    message: 'The access token is missing required permissions',
    key: 'errorCodeAccountPermissions',
  },
  {
    code: 'account_rate_limited',
    category: 'rate_limit',
    status: 429,
    message: RATE_LIMITED_MESSAGE,
    key: 'errorCodeAccountRateLimit',
  },
  {
    code: 'account_upstream_unavailable',
    category: 'network',
    status: 502,
    message: 'Could not reach the platform',
    key: 'errorCodeAccountUpstream',
  },
  {
    code: 'account_timeout',
    category: 'timeout',
    status: 504,
    message: 'The platform did not respond in time',
    key: 'errorCodeAccountUpstream',
  },
  {
    code: 'account_unexpected_response',
    category: 'server',
    status: 502,
    message: 'Unexpected response from the platform (HTTP 599)',
    key: 'errorCodeAccountUpstream',
  },
  {
    code: 'account_platform_unsupported',
    category: 'validation',
    status: 400,
    message: "Account support is not available for platform 'gitlab'",
    key: 'errorCodeAccountUnsupported',
  },
  {
    code: 'account_invalid_list_kind',
    category: 'validation',
    status: 400,
    message: "Invalid list kind 'liked'",
    key: 'errorCodeAccountInvalidList',
  },
] as const;

/**
 * Independent oracle for "handed to mapApiError": the key whose English copy
 * equals the message `mapApiError` produces for the error. It only applies to
 * errors without a `{seconds}` substitution, where that message is the copy of
 * one key.
 */
function genericKey(error: unknown): TranslationKey {
  const message = mapApiError(en, error).message;
  const key = (Object.keys(translations.en) as TranslationKey[]).find((candidate) => translations.en[candidate] === message);
  return key ?? 'errorCategoryUnknown';
}

/** The `{name}` placeholders of a piece of copy, sorted so their order does not matter. */
function placeholders(copy: string): string[] {
  return [...copy.matchAll(/\{[a-zA-Z]+\}/g)].map((match) => match[0]).sort();
}

describe('getAccountErrorMessageKey (contract §4.3)', () => {
  describe('rows 1, 2, 4 and 6: the response carries an account error code', () => {
    it.each(CODE_CASES)('maps $code to $key', ({ code, category, status, message, key }) => {
      expect(getAccountErrorMessageKey(accountResponse(code, category, status, message))).toBe(key);
    });

    it('reaches every account key except the lost-connection one from server responses alone', () => {
      const keys = CODE_CASES.map(({ code, category, status, message }) =>
        getAccountErrorMessageKey(accountResponse(code, category, status, message)),
      );
      const expected = ACCOUNT_ERROR_KEYS.filter((key) => key !== 'errorCodeAccountNoServer');
      expect([...new Set(keys)].sort()).toEqual([...expected].sort());
    });

    it('maps by code when the response carries no category', () => {
      const rateLimited = new ApiRequestError(RATE_LIMITED_MESSAGE, undefined, 429, 'account_rate_limited');
      expect(getAccountErrorMessageKey(rateLimited)).toBe('errorCodeAccountRateLimit');
      const upstream = new ApiRequestError('Could not reach the platform', undefined, 502, 'account_upstream_unavailable');
      expect(getAccountErrorMessageKey(upstream)).toBe('errorCodeAccountUpstream');
    });

    it('maps account_rate_limited to the generic copy when the wait is unknown', () => {
      const error = accountResponse('account_rate_limited', 'rate_limit', 429, UNKNOWN_WAIT_MESSAGE);
      expect(getAccountErrorRetrySeconds(error)).toBeUndefined();
      expect(getAccountErrorMessageKey(error)).toBe('errorCategoryRateLimit');
      // The generic copy has no countdown, so translating the key as it is needs no substitution.
      expect(placeholders(translations.en.errorCategoryRateLimit)).toEqual([]);
      expect(placeholders(translations.zh.errorCategoryRateLimit)).toEqual([]);
      expect(translations.en.errorCategoryRateLimit).toBe(mapApiError(en, error).message);
    });

    it('reads a plain response-shaped object the same way as an ApiRequestError', () => {
      const error = {
        error: 'The platform rejected the access token',
        error_category: 'auth',
        status: 401,
        error_code: 'account_invalid_token',
      };
      expect(getAccountErrorMessageKey(error)).toBe('errorCodeAccountInvalidToken');
    });
  });

  describe('row 3: the response declares the rate_limit category without an account code', () => {
    it('maps to the account rate limit copy when the wait is known', () => {
      const error = new ApiRequestError(RATE_LIMITED_MESSAGE, 'rate_limit', 429);
      expect(getAccountErrorRetrySeconds(error)).toBe(45);
      expect(getAccountErrorMessageKey(error)).toBe('errorCodeAccountRateLimit');
    });

    it('maps to the generic copy when the wait is unknown', () => {
      const error = new ApiRequestError(UNKNOWN_WAIT_MESSAGE, 'rate_limit', 429);
      expect(getAccountErrorRetrySeconds(error)).toBeUndefined();
      expect(getAccountErrorMessageKey(error)).toBe('errorCategoryRateLimit');
      expect(placeholders(translations.en.errorCategoryRateLimit)).toEqual([]);
      expect(placeholders(translations.zh.errorCategoryRateLimit)).toEqual([]);
      expect(translations.en.errorCategoryRateLimit).toBe(mapApiError(en, error).message);
    });
  });

  describe('row 4: the response declares a network, timeout or server category without an account code', () => {
    it.each([
      ['network', 'errorCodeAccountUpstream'],
      ['timeout', 'errorCodeAccountUpstream'],
      ['server', 'errorCodeAccountUpstream'],
    ])('maps category %s to %s', (category, key) => {
      expect(getAccountErrorMessageKey(new ApiRequestError('request to the platform failed', category, 502))).toBe(key);
    });
  });

  describe('row 5: the request itself failed, so the browser cannot reach RepoHarbor', () => {
    it.each([
      ['Chrome', 'Failed to fetch'],
      ['Firefox', 'NetworkError when attempting to fetch resource.'],
      ['Safari', 'Load failed'],
    ])('reports a lost connection for the %s fetch failure', (_browser, message) => {
      expect(getAccountErrorMessageKey(new TypeError(message))).toBe('errorCodeAccountNoServer');
    });

    it('reports a lost connection that arrives without an Error instance too', () => {
      expect(getAccountErrorMessageKey('Failed to fetch')).toBe('errorCodeAccountNoServer');
      expect(getAccountErrorMessageKey({ message: 'Failed to fetch' })).toBe('errorCodeAccountNoServer');
    });

    it('never reports an error response as a lost connection, whatever its text says', () => {
      // RepoHarbor answered this request, so only the generic classification applies to it.
      const error = new ApiRequestError('Failed to fetch', undefined, 502);
      expect(getAccountErrorMessageKey(error)).toBe('errorCategoryNetwork');
    });
  });

  describe('rate limit countdown', () => {
    it.each([
      'API rate limit exceeded, resets at 2027-03-04T05:06:07+00:00 (in 45 seconds)',
      'API rate limit exceeded, reset time unknown',
      'Retry-After: 120',
    ])('derives the wait for "%s" exactly like mapApiError does', (message) => {
      const error = accountResponse('account_rate_limited', 'rate_limit', 429, message);
      expect(getAccountErrorRetrySeconds(error)).toBe(mapApiError(en, error).retryAfter);
    });

    it('agrees with mapApiError on a reset timestamp too', () => {
      const message = `API rate limit exceeded, resets at ${new Date(Date.now() + 90_000).toISOString()}`;
      const error = accountResponse('account_rate_limited', 'rate_limit', 429, message);
      const expected = mapApiError(en, error).retryAfter;
      expect(expected).toBeGreaterThan(0);
      expect(getAccountErrorRetrySeconds(error)).toBe(expected);
    });

    it.each([
      ['English', en],
      ['Chinese', zh],
    ])('fills the {seconds} placeholder of the %s copy with that wait', (_language, t) => {
      const error = accountResponse('account_rate_limited', 'rate_limit', 429, RATE_LIMITED_MESSAGE);
      const key = getAccountErrorMessageKey(error);
      expect(placeholders(translations.en[key])).toEqual(['{seconds}']);
      const seconds = getAccountErrorRetrySeconds(error);
      expect(seconds).toBe(45);
      const copy = t(key).replace('{seconds}', () => String(seconds));
      expect(copy).not.toContain('{seconds}');
      expect(copy).toContain('45');
    });
  });

  describe('row 7: everything else is handed to mapApiError', () => {
    const GENERIC_CASES: Array<[unknown, TranslationKey]> = [
      [new Error('a very novel failure'), 'errorCategoryUnknown'],
      [undefined, 'errorCategoryUnknown'],
      [new ApiRequestError("Invalid value for field 'limit': must be between 1 and 500", 'validation', 400), 'errorCategoryValidation'],
      [new ApiRequestError('Account not found', 'not_found', 404), 'errorCategoryNotFound'],
      [new ApiRequestError('Sync in progress', 'conflict', 409), 'errorCategoryConflict'],
      [new ApiRequestError('Sync in progress', 'conflict', 409, 'sync_running'), 'errorCodeSyncRunning'],
      [
        new ApiRequestError('dock is in the migration_failed state; edit is blocked', 'conflict', 409, 'migration_failed'),
        'errorCodeMigrationFailed',
      ],
      // RepoHarbor's own per-IP limiter answers 429 with plain text: no category and no account code.
      [new ApiRequestError('Too many requests', undefined, 429), 'errorCategoryRateLimit'],
      // A request aborted on the client side (a timeout or a navigation) never got a response.
      [new DOMException('The operation was aborted', 'AbortError'), 'errorCategoryTimeout'],
    ];

    it.each(GENERIC_CASES)('maps %s to %s', (error, key) => {
      expect(getAccountErrorMessageKey(error)).toBe(key);
      expect(getAccountErrorMessageKey(error)).toBe(genericKey(error));
      // The generic classification stays reachable unchanged: the key names the copy mapApiError shows.
      expect(translations.en[key]).toBe(mapApiError(en, error).message);
      expect(getAccountErrorRetrySeconds(error)).toBeUndefined();
    });

    it.each(['auth', 'validation', 'not_found', 'conflict', 'quota'])(
      'leaves a response that only declares the %s category to mapApiError',
      (category) => {
        const error = new ApiRequestError('request failed', category, 400);
        expect(getAccountErrorMessageKey(error)).toBe(genericKey(error));
        expect(getAccountErrorMessageKey(error)).not.toMatch(/^errorCodeAccount/);
      },
    );

    it('keeps the account codes out of the generic error table', () => {
      const error = accountResponse('account_invalid_token', 'auth', 401, 'The platform rejected the access token');
      const mapping = mapApiError(en, error);
      expect(mapping.message).toBe(en('errorCategoryAuth'));
      expect(mapping.errorCode).toBeUndefined();
      expect(getAccountErrorMessageKey(error)).toBe('errorCodeAccountInvalidToken');
    });
  });

  it('has the signature the contract names', () => {
    expectTypeOf(getAccountErrorMessageKey).parameter(0).toEqualTypeOf<unknown>();
    expectTypeOf(getAccountErrorMessageKey).returns.toEqualTypeOf<TranslationKey>();
  });
});

describe('errorCodeAccount* copy (contract §4.3 and §4.4)', () => {
  const accountKeys = (dictionary: Record<string, string>): string[] =>
    Object.keys(dictionary).filter((key) => key.startsWith('errorCodeAccount')).sort();

  it('pairs every key in English and Chinese', () => {
    expect(accountKeys(translations.en)).toEqual([...ACCOUNT_ERROR_KEYS].sort());
    expect(accountKeys(translations.zh)).toEqual(accountKeys(translations.en));
    for (const key of ACCOUNT_ERROR_KEYS) {
      expect(translations.en[key].length).toBeGreaterThan(0);
      expect(translations.zh[key].length).toBeGreaterThan(0);
    }
  });

  it('uses the same placeholders in English and Chinese for every key', () => {
    for (const key of ACCOUNT_ERROR_KEYS) {
      expect(placeholders(translations.zh[key]), key).toEqual(placeholders(translations.en[key]));
    }
  });

  it('carries a placeholder in the rate limit copy only', () => {
    const withPlaceholders = ACCOUNT_ERROR_KEYS.filter((key) => placeholders(translations.en[key]).length > 0);
    expect(withPlaceholders).toEqual(['errorCodeAccountRateLimit']);
  });

  it.each([
    ['English', translations.en],
    ['Chinese', translations.zh],
  ])('names the Starring and Watching read permissions in the %s copy', (_language, dictionary) => {
    expect(dictionary.errorCodeAccountPermissions).toMatch(/Starring/);
    expect(dictionary.errorCodeAccountPermissions).toMatch(/Watching/);
  });
});
