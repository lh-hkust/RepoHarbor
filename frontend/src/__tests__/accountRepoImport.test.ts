import { describe, it, expect } from 'vitest';
import { ApiRequestError } from '../api';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import type { AccountRepoCounts, PlatformAccount, PlatformAccountListStatus, PlatformAccountRepo } from '../domain';
import { selectDueTour, stepsWithExistingTargets, tourList } from '../tours/tourRegistry';
import { getAccountErrorMessageKey } from '../utils/accountErrors';
import {
  ACCOUNT_REPO_PAGE_SIZE,
  ACCOUNT_REPO_VIEW_PAGE_SIZE,
  DEFAULT_RATE_LIMIT_RETRY_SECONDS,
  MAX_RATE_LIMIT_RETRY_SECONDS,
  MIN_RATE_LIMIT_RETRY_SECONDS,
  accountRepoKey,
  actionableTotal,
  defaultSelection,
  formatAccountError,
  formatRepoAddError,
  isActionable,
  isSelectable,
  isServiceRateLimit,
  listStatusOf,
  pageCount,
  pageSlice,
  parseServiceRateLimitRetry,
  repoListQuery,
  withListStatus,
} from '../utils/accountRepoImport';

/** The English copy, as the application shows it in its default language. */
const t = (key: TranslationKey): string => translations.en[key] ?? key;

function listed(name: string, state: PlatformAccountRepo['state'], overrides: Partial<PlatformAccountRepo> = {}): PlatformAccountRepo {
  const [owner, repo] = name.split('/');
  return {
    remote_id: name.length,
    owner,
    repo,
    full_name: name,
    html_url: `https://github.com/${name}`,
    description: null,
    is_private: false,
    is_archived: false,
    is_fork: false,
    default_branch: null,
    listed_at: null,
    repo_id: state === 'new' ? null : `local-${repo}`,
    in_dock: state === 'in_dock',
    state,
    ...overrides,
  };
}

describe('accountRepoImport - which rows can be added', () => {
  it('takes the rows in no library and in no dock for "Add all to dock", and leaves out the ones in another dock', () => {
    expect(isActionable('new')).toBe(true);
    expect(isActionable('not_in_dock')).toBe(true);
    expect(isActionable('in_other_dock')).toBe(false);
    expect(isActionable('in_dock')).toBe(false);
    expect(isActionable('in_library')).toBe(false);
  });

  it('lets the user tick every row except the ones already in the dock', () => {
    expect(isSelectable('new')).toBe(true);
    expect(isSelectable('not_in_dock')).toBe(true);
    // A repository in another dock can be added on purpose; it is only not ticked by default.
    expect(isSelectable('in_other_dock')).toBe(true);
    expect(isSelectable('in_dock')).toBe(false);
    expect(isSelectable('in_library')).toBe(false);
  });

  it('ticks new repositories and those in no dock by default, and nothing else', () => {
    const rows = [
      listed('a/new', 'new'),
      listed('a/no-dock', 'not_in_dock'),
      listed('a/other-dock', 'in_other_dock'),
      listed('a/in-dock', 'in_dock'),
    ];

    expect([...defaultSelection(rows)]).toEqual([accountRepoKey(rows[0]), accountRepoKey(rows[1])]);
    expect(defaultSelection([]).size).toBe(0);
  });

  it('reads the number of rows "Add all to dock" takes from the counts of the whole list', () => {
    const counts: AccountRepoCounts = { new: 12, in_dock: 30, in_other_dock: 4, not_in_dock: 7 };

    expect(actionableTotal(counts)).toBe(19);
    expect(actionableTotal(null)).toBe(0);
    expect(actionableTotal(undefined)).toBe(0);
  });

  it('gives every row a key that stays the same for the same repository', () => {
    const row = listed('octocat/hello-world', 'new', { remote_id: 42 });

    expect(accountRepoKey(row)).toBe(accountRepoKey({ ...row, state: 'in_dock' }));
    expect(accountRepoKey(row)).not.toBe(accountRepoKey({ ...row, remote_id: 43 }));
    // A row without a full name is still told apart by owner and repository.
    expect(accountRepoKey({ ...row, full_name: '' })).toBe('42:octocat/hello-world');
  });
});

describe('accountRepoImport - list requests and pages', () => {
  it('asks for the first page of 100 rows of the dock, without an empty search term or a false flag', () => {
    expect(repoListQuery({ dockId: 'dock-1' })).toEqual({
      dock_id: 'dock-1',
      offset: 0,
      limit: ACCOUNT_REPO_PAGE_SIZE,
    });
    expect(ACCOUNT_REPO_PAGE_SIZE).toBe(100);
  });

  it('passes a search term and the view on to the server', () => {
    expect(repoListQuery({ dockId: 'dock-1', q: 'hello', onlyActionable: true })).toEqual({
      dock_id: 'dock-1',
      q: 'hello',
      only_actionable: true,
      offset: 0,
      limit: 100,
    });
  });

  it('reads on from a given offset', () => {
    expect(repoListQuery({ dockId: 'dock-1', offset: 200 })).toMatchObject({ offset: 200, limit: 100 });
    expect(repoListQuery({ dockId: 'dock-1', offset: 300, limit: 50 })).toMatchObject({ offset: 300, limit: 50 });
  });

  it('counts the pages a list needs, with at least one for an empty list', () => {
    expect(pageCount(0, 50)).toBe(1);
    expect(pageCount(50, 50)).toBe(1);
    expect(pageCount(51, 50)).toBe(2);
    expect(pageCount(250, 50)).toBe(5);
  });

  it('cuts the loaded rows into the pages the dialog shows', () => {
    const rows = Array.from({ length: 120 }, (_, index) => index);

    expect(pageSlice(rows, 0, ACCOUNT_REPO_VIEW_PAGE_SIZE)).toHaveLength(50);
    expect(pageSlice(rows, 1, ACCOUNT_REPO_VIEW_PAGE_SIZE)[0]).toBe(50);
    expect(pageSlice(rows, 2, ACCOUNT_REPO_VIEW_PAGE_SIZE)).toEqual([100, 101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112, 113, 114, 115, 116, 117, 118, 119]);
    expect(pageSlice(rows, 3, ACCOUNT_REPO_VIEW_PAGE_SIZE)).toEqual([]);
  });
});

describe('accountRepoImport - sync state of a list', () => {
  const starred: PlatformAccountListStatus = { list_kind: 'starred', synced_at: '2026-12-23T08:00:00Z', item_count: 3, truncated: false };
  const account: PlatformAccount = {
    id: 'account-1',
    platform: 'github',
    login: 'octocat',
    display_name: null,
    avatar_url: null,
    profile_url: null,
    account_type: 'user',
    created_at: '',
    updated_at: '',
    last_verified_at: null,
    lists: [starred],
  };

  it('finds the state of a list that was fetched, and none for one that was not', () => {
    expect(listStatusOf(account, 'starred')).toBe(starred);
    expect(listStatusOf(account, 'watched')).toBeUndefined();
    expect(listStatusOf(null, 'starred')).toBeUndefined();
  });

  it('replaces the state of the list a sync reported and keeps the other lists', () => {
    const watched: PlatformAccountListStatus = { list_kind: 'watched', synced_at: '2026-12-24T09:30:00Z', item_count: 5, truncated: true };
    const added = withListStatus(account, watched);
    expect(added.lists).toEqual([starred, watched]);
    expect(account.lists).toEqual([starred]);

    const again: PlatformAccountListStatus = { ...starred, synced_at: '2026-12-25T10:00:00Z', item_count: 9 };
    expect(withListStatus(added, again).lists).toEqual([watched, again]);
  });
});

describe('accountRepoImport - rate limit of RepoHarbor', () => {
  it('recognises the plain 429 of the service and nothing else', () => {
    expect(isServiceRateLimit(new ApiRequestError('Rate limit exceeded', undefined, 429))).toBe(true);

    // A 429 with an error code reports a limit of the platform.
    expect(isServiceRateLimit(new ApiRequestError('API rate limit exceeded', 'rate_limit', 429, 'account_rate_limited'))).toBe(false);
    expect(isServiceRateLimit(new ApiRequestError('Server error', 'server', 500))).toBe(false);
    expect(isServiceRateLimit(new ApiRequestError('Rate limit exceeded', undefined, 428))).toBe(false);
    expect(isServiceRateLimit(new Error('Rate limit exceeded'))).toBe(false);
    expect(isServiceRateLimit({ status: 429 })).toBe(false);
    expect(isServiceRateLimit(undefined)).toBe(false);
  });
});

describe('accountRepoImport - Retry-After of a service rate limit', () => {
  it('returns null for an error that is not a service rate limit', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Server error', 'server', 500))).toBeNull();
    expect(parseServiceRateLimitRetry(new ApiRequestError('API rate limit exceeded', 'rate_limit', 429, 'account_rate_limited'))).toBeNull();
    expect(parseServiceRateLimitRetry(new Error('Rate limit exceeded'))).toBeNull();
    expect(parseServiceRateLimitRetry(undefined)).toBeNull();
  });

  it('falls back to the default wait when the 429 carries no retry hint', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Rate limit exceeded. Retry later', undefined, 429))).toBe(DEFAULT_RATE_LIMIT_RETRY_SECONDS);
  });

  it('falls back to the given fallback when the 429 carries no retry hint', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Rate limit exceeded', undefined, 429), 90)).toBe(90);
  });

  it.each([
    ['Retry-After: 30', 30],
    ['Retry-After:30', 30],
    ['retry after 30 seconds', 30],
    ['retry-after 30', 30],
    ['Rate limit exceeded. Retry-After: 45', 45],
    ['Too many requests. retry after 12 seconds. Try again later.', 12],
  ])('reads the seconds from %s', (message, seconds) => {
    expect(parseServiceRateLimitRetry(new ApiRequestError(message, undefined, 429))).toBe(seconds);
  });

  it('clamps the wait to the minimum of 1 second', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Retry-After: 0', undefined, 429))).toBe(MIN_RATE_LIMIT_RETRY_SECONDS);
  });

  it('clamps the wait to the maximum of 300 seconds', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Retry-After: 600', undefined, 429))).toBe(MAX_RATE_LIMIT_RETRY_SECONDS);
  });

  it('ignores a retry hint inside a non-429 error', () => {
    expect(parseServiceRateLimitRetry(new ApiRequestError('Retry-After: 30', 'server', 500))).toBeNull();
  });
});

describe('accountRepoImport - copy of a failure', () => {
  it('shows the copy that getAccountErrorMessageKey picks for a failed account request', () => {
    const denied = new ApiRequestError('The access token is missing required permissions', 'auth', 403, 'account_insufficient_permissions');
    expect(getAccountErrorMessageKey(denied)).toBe('errorCodeAccountPermissions');

    const text = formatAccountError(t, denied);
    expect(text).toBe(translations.en.errorCodeAccountPermissions);
    // The copy names the two permissions and points to the settings.
    expect(text).toContain('Starring and Watching');
    expect(text).toContain('Settings');
  });

  it('fills the wait of a rate limit into the copy', () => {
    const limited = new ApiRequestError('API rate limit exceeded, resets at 2026-12-23T08:00:00Z (in 30 seconds)', 'rate_limit', 429, 'account_rate_limited');

    expect(formatAccountError(t, limited)).toBe(translations.en.errorCodeAccountRateLimit.replace('{seconds}', '30'));
  });

  it('leaves a copy without a placeholder alone', () => {
    const unreachable = new TypeError('Failed to fetch');

    expect(getAccountErrorMessageKey(unreachable)).toBe('errorCodeAccountNoServer');
    expect(formatAccountError(t, unreachable)).toBe(translations.en.errorCodeAccountNoServer);
    expect(formatAccountError(t, new DOMException('Aborted', 'AbortError'))).toBe(translations.en.errorCategoryTimeout);
  });

  it('describes a conflict without a code of its own by the generic copy, with its original text as the detail', () => {
    const busy = new ApiRequestError('Another account operation is still running, please retry shortly', 'conflict', 409, 'account_busy');

    expect(formatRepoAddError(t, busy)).toBe(
      `${translations.en.errorCategoryConflict}${translations.en.errorDetailSuffix.replace('{detail}', busy.message)}`,
    );
  });

  it('uses the dedicated copy for a path conflict', () => {
    const conflict = new ApiRequestError('Repo path conflicts with an existing sync item', 'conflict', 409, 'path_conflict');
    const text = formatRepoAddError(t, conflict);

    expect(text).toContain(translations.en.errorCodePathConflict);
    expect(text).not.toContain(translations.en.errorCategoryConflict);
  });

  it('adds no detail to a request that was aborted or timed out', () => {
    const aborted = new DOMException('signal is aborted without reason', 'AbortError');

    expect(formatRepoAddError(t, aborted)).toBe(translations.en.errorCategoryTimeout);
    expect(formatRepoAddError(t, 'plain text')).toBe(`${translations.en.errorCategoryUnknown} (plain text)`);
  });
});

describe('account import copy', () => {
  const keysOf = (prefix: string): string[] => Object.keys(translations.en).filter((key) => key.startsWith(prefix));
  const placeholders = (text: string): string[] => [...text.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();

  it.each(['accountImport', 'tourImport'])('ships every "%s" key in English and Chinese with the same placeholders', (prefix) => {
    const keys = keysOf(prefix);
    expect(keys.length).toBeGreaterThan(0);
    for (const key of keys) {
      expect(translations.zh).toHaveProperty(key);
      expect(translations.zh[key as TranslationKey]).not.toBe('');
      expect(placeholders(translations.en[key as TranslationKey])).toEqual(placeholders(translations.zh[key as TranslationKey]));
    }
  });

  it('keeps the two languages in step', () => {
    expect(Object.keys(translations.zh).sort()).toEqual(Object.keys(translations.en).sort());
  });
});

describe('account import tour', () => {
  const importTour = tourList.find((tour) => tour.id === 'tour-account-import');

  it('is offered on the repositories page and points at the import entry', () => {
    expect(importTour).toBeDefined();
    expect(importTour?.version).toBe(1);
    expect(importTour?.route).toBe('/repositories');
    // No precondition: the copy itself tells that an account is needed first.
    expect(importTour?.when).toBeUndefined();
    expect(importTour?.steps).toEqual([
      {
        target: '[data-tour="import-from-account"]',
        titleKey: 'tourImportStep1Title',
        descriptionKey: 'tourImportStep1Description',
      },
    ]);
  });

  it('is the tour that is due on the repositories page, with or without a dock', () => {
    const neverSeen = () => 0;

    expect(selectDueTour(tourList, '/repositories', neverSeen, true, { hasDocks: true })).toBe(importTour);
    expect(selectDueTour(tourList, '/repositories', neverSeen, true, { hasDocks: false })).toBe(importTour);
  });

  it('is not offered again once it was seen, nor on another page', () => {
    const seen = (id: string) => (id === 'tour-account-import' ? 1 : 0);

    expect(selectDueTour(tourList, '/repositories', seen, true, { hasDocks: true })).toBeNull();
    expect(selectDueTour(tourList, '/docks', () => 0, true, { hasDocks: true })?.id).not.toBe('tour-account-import');
  });

  it('starts only once the import entry is on the page', () => {
    document.body.innerHTML = '<button data-tour="other"></button>';
    expect(stepsWithExistingTargets(importTour?.steps ?? [])).toEqual([]);

    document.body.innerHTML = '<button data-tour="import-from-account"></button>';
    expect(stepsWithExistingTargets(importTour?.steps ?? [])).toEqual(importTour?.steps);
  });

  it('says that an account has to be added on the settings page first', () => {
    expect(translations.en.tourImportStep1Description).toContain('Settings page');
    expect(translations.zh.tourImportStep1Description).toContain('设置页');
  });
});
