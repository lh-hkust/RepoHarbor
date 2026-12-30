import { describe, it, expect } from 'vitest';
import { translations } from '../i18n';
import type { TranslationKey } from '../i18n';
import { mapApiError, toastError, toastErrorItem, dispatchErrorToast, parseRetrySeconds } from '../utils/errorMapping';
import { ApiRequestError } from '../api';

const en = (key: TranslationKey) => translations.en[key] ?? key;
const zh = (key: TranslationKey) => translations.zh[key] ?? key;

describe('mapApiError', () => {
  it('maps auth category to a localized message with a token-settings action', () => {
    const mapping = mapApiError(en, new ApiRequestError('authentication failed: bad token', 'auth', 401));
    expect(mapping.category).toBe('auth');
    expect(mapping.type).toBe('error');
    expect(mapping.message).toBe('Authentication failed. Check the platform token in Settings.');
    expect(mapping.detail).toBe('authentication failed: bad token');
    expect(mapping.action).toEqual({ label: 'Check token', route: '/settings/sync' });
  });

  it('maps rate_limit with reset seconds parsed from the HTTP-layer message', () => {
    const err = new ApiRequestError(
      'API rate limit exceeded, resets at 2027-01-01T00:00:00+00:00 (in 45 seconds)',
      'rate_limit',
      429,
    );
    const mapping = mapApiError(en, err);
    expect(mapping.category).toBe('rate_limit');
    expect(mapping.type).toBe('warning');
    expect(mapping.retryAfter).toBe(45);
    expect(mapping.message).toBe('Rate limited by the platform. Retry in about 45 seconds.');
    expect(mapping.detail).toContain('resets at');
  });

  it('normalizes SSE/core category vocabulary (api_rate_limit, disk_space, git_error)', () => {
    expect(mapApiError(en, { message: 'API rate limit exceeded, resets at 2099-01-01T00:00:00Z', category: 'api_rate_limit' }).category)
      .toBe('rate_limit');
    expect(mapApiError(en, { message: 'disk space insufficient: 2 GB required, 0 available', category: 'disk_space' }).category)
      .toBe('quota');
    expect(mapApiError(en, { message: 'git error: fatal: bad object', category: 'git_error' }).category)
      .toBe('server');
  });

  it('computes rate-limit seconds from an RFC3339 reset timestamp', () => {
    const resetAt = new Date(Date.now() + 90_000).toISOString();
    const mapping = mapApiError(zh, { message: `API rate limit exceeded, resets at ${resetAt}`, category: 'api_rate_limit' });
    expect(mapping.retryAfter).toBeGreaterThan(0);
    expect(mapping.retryAfter).toBeLessThanOrEqual(90);
    expect(mapping.message).toContain('秒后重置');
  });

  it('maps validation to warning and keeps the English technical string as detail (UF-19)', () => {
    const mapping = mapApiError(zh, new ApiRequestError(
      "Invalid value for field 'item_type': must be one of: repo, release, wiki, gist",
      'validation',
      400,
    ));
    expect(mapping.category).toBe('validation');
    expect(mapping.type).toBe('warning');
    expect(mapping.message).toBe('请求无效，请检查输入内容。');
    expect(mapping.detail).toContain('item_type');
  });

  it('falls back to the unknown category when nothing matches', () => {
    const mapping = mapApiError(en, new Error('a very novel failure'));
    expect(mapping.category).toBe('unknown');
    expect(mapping.type).toBe('error');
    expect(mapping.message).toBe('Request failed.');
    expect(mapping.detail).toBe('a very novel failure');
    expect(mapping.action).toBeUndefined();
  });

  it('classifies plain text without a category: network, rate limit, not found', () => {
    expect(mapApiError(en, new TypeError('Failed to fetch')).category).toBe('network');
    expect(mapApiError(en, 'repository not found: rpamis/comet').category).toBe('not_found');
    expect(mapApiError(en, 'HTTP 429 Too Many Requests').category).toBe('rate_limit');
    expect(mapApiError(en, 'git error: the lock timeout').category).toBe('server');
  });

  it('classifies aborted requests as timeout', () => {
    const abortErr = new DOMException('The operation was aborted', 'AbortError');
    expect(mapApiError(en, abortErr).category).toBe('timeout');
  });

  it('falls back to the HTTP status code when text does not match', () => {
    expect(mapApiError(en, { message: 'mysterious payload', status: 503 }).category).toBe('server');
    expect(mapApiError(en, { message: 'Conflict', status: 409 }).category).toBe('conflict');
    expect(mapApiError(en, { message: 'insufficient storage', status: 507 }).category).toBe('quota');
  });

  it('rate-limit messages without reset info fall back to the generic copy', () => {
    const mapping = mapApiError(en, new ApiRequestError('API rate limit exceeded, reset time unknown', 'rate_limit', 429));
    expect(mapping.retryAfter).toBeUndefined();
    expect(mapping.message).toBe('Rate limited by the platform. Please wait before retrying.');
  });
});

describe('park category mapping (F3)', () => {
  // Parked preview task events carry the core park vocabulary as
  // `error_category` (crates/core/src/task_manager.rs
  // `preview_exception_category` + `ERROR_CATEGORY_CHECKSUM_MISMATCH`).
  // Each keeps the identity mapping, its dedicated localized copy and the
  // raw English detail (two-tier presentation), and parks are decision
  // points rather than failures — so every park category toasts as warning.
  const parkCases: Array<{ category: string; raw: string; enMessage: string; zhMessage: string }> = [
    {
      category: 'license_type_change',
      raw: 'license type changed: MIT → Apache-2.0 (LICENSE)',
      enMessage: 'License type changed — confirmation required',
      zhMessage: '许可证类型变更——需要确认',
    },
    {
      category: 'mass_deletion',
      raw: 'mass deletion detected: 82/100 files would be deleted',
      enMessage: 'Mass deletion detected — confirmation required',
      zhMessage: '检测到大量删除——需要确认',
    },
    {
      category: 'checksum_mismatch',
      raw: 'checksum mismatch on 3 files',
      enMessage: 'Checksum conflict — confirmation required',
      zhMessage: '校验和冲突——需要确认',
    },
    {
      category: 'source_unavailable',
      raw: 'source unavailable: git remote unreachable',
      enMessage: 'Source unavailable',
      zhMessage: '源不可用',
    },
    {
      category: 'settings_parse',
      raw: 'settings parse error on mass_deletion_threshold_percent',
      enMessage: 'Settings parse error',
      zhMessage: '设置解析错误',
    },
  ];

  it.each(parkCases)('maps $category to its localized park message with the raw text as detail', ({ category, raw, enMessage, zhMessage }) => {
    const mapping = mapApiError(zh, { message: raw, errorCategory: category });
    expect(mapping.category).toBe(category);
    expect(mapping.message).toBe(zhMessage);
    expect(mapping.detail).toBe(raw);
    expect(mapping.type).toBe('warning');
    expect(mapApiError(en, { message: raw, errorCategory: category }).message).toBe(enMessage);
  });

  it('renders park warnings as warning-level toasts with the localized category copy', () => {
    const payload = toastError(zh, {
      message: 'license type changed: MIT → Unknown (LICENSE)',
      errorCategory: 'license_type_change',
    }, 'syncFailed');
    expect(payload.type).toBe('warning');
    expect(payload.message).toBe('同步失败: 许可证类型变更——需要确认（license type changed: MIT → Unknown (LICENSE)）');
  });
});

describe('conflict error_code mapping (Wave O)', () => {
  // The ten transient guard codes keep the conflict baseline: warning-level
  // copy, no action. `migration_failed` (the terminal exception) has its own
  // dedicated test below.
  const codeCases: Array<{ code: string; raw: string; enMessage: string; zhMessage: string }> = [
    {
      code: 'migrating',
      raw: 'dock is migrating; retry once it settles',
      enMessage: 'The dock is migrating. Wait for the migration to finish, then retry.',
      zhMessage: '渡口迁移进行中，请等待迁移完成后再重试。',
    },
    {
      code: 'migration_in_progress',
      raw: 'another dock migration already holds the migration lock',
      enMessage: 'Another dock migration is already in progress. Try again shortly.',
      zhMessage: '已有渡口迁移正在进行，请稍后再试。',
    },
    {
      code: 'migration_state',
      raw: 'dock migration state blocks deletion',
      enMessage: 'The dock is migrating or failed to migrate, so this operation is blocked.',
      zhMessage: '渡口迁移中或迁移失败时，无法执行此操作。',
    },
    {
      code: 'not_migration_failed',
      raw: 'dock is not in the migration_failed state; recovery refused',
      enMessage: 'The dock is not in a failed migration state — there is nothing to recover.',
      zhMessage: '该渡口当前没有待恢复的迁移失败状态。',
    },
    {
      code: 'sync_running',
      raw: 'sync task 42 is still running',
      enMessage: 'A sync is already running — try again shortly.',
      zhMessage: '同步进行中，请稍后再试。',
    },
    {
      code: 'path_conflict',
      raw: 'resolved path conflict across docks',
      enMessage: 'The path conflicts with an existing repository path. Choose a different one.',
      zhMessage: '路径与现有仓库路径冲突，请更换路径。',
    },
    {
      code: 'path_exists',
      raw: 'target path already exists; overwrite not consented',
      enMessage: 'The target path already exists. Enable overwrite or choose another path.',
      zhMessage: '目标路径已存在，请选择覆盖或更换路径。',
    },
    {
      code: 'cross_dock',
      raw: 'resolved path overlaps an item in another dock',
      enMessage: 'The path overlaps a sync item in another dock. Choose a different path.',
      zhMessage: '路径与其他渡口下的同步项重叠，请更换路径。',
    },
    {
      code: 'snapshot_in_progress',
      raw: 'a storage snapshot collection is already in flight',
      enMessage: 'A storage snapshot is being collected. Try again shortly.',
      zhMessage: '存储快照采集中，请稍后再试。',
    },
    {
      code: 'server_shutting_down',
      raw: 'Server is shutting down',
      enMessage: 'The server is shutting down — try again shortly.',
      zhMessage: '服务正在关闭，请稍后再试。',
    },
  ];

  it.each(codeCases)('maps $code to friendly copy with the raw text as detail', ({ code, raw, enMessage, zhMessage }) => {
    const mapping = mapApiError(en, new ApiRequestError(raw, 'conflict', 409, code));
    expect(mapping.category).toBe('conflict');
    expect(mapping.errorCode).toBe(code);
    expect(mapping.message).toBe(enMessage);
    expect(mapping.detail).toBe(raw);
    expect(mapping.type).toBe('warning');
    expect(mapping.action).toBeUndefined();
    expect(mapApiError(zh, new ApiRequestError(raw, 'conflict', 409, code)).message).toBe(zhMessage);
  });

  it('maps migration_failed to error-level copy with a docks-center action (move-flow parity, Wave P)', () => {
    const raw = 'dock is in the migration_failed state; edit is blocked';
    const mapping = mapApiError(en, new ApiRequestError(raw, 'conflict', 409, 'migration_failed'));
    expect(mapping.category).toBe('conflict');
    expect(mapping.errorCode).toBe('migration_failed');
    expect(mapping.message).toBe('The dock failed to migrate. Recover it from the dock page first, then retry.');
    expect(mapping.detail).toBe(raw);
    expect(mapping.type).toBe('error');
    // The generic path has no dock id, so the action routes to the docks
    // center list page rather than the move flow's per-dock deep link.
    expect(mapping.action).toEqual({ label: 'Open docks', route: '/docks' });
    const zhMapping = mapApiError(zh, new ApiRequestError(raw, 'conflict', 409, 'migration_failed'));
    expect(zhMapping.message).toBe('渡口迁移失败，请先在渡口页面恢复后再重试。');
    expect(zhMapping.type).toBe('error');
    expect(zhMapping.action).toEqual({ label: '查看渡口', route: '/docks' });
  });

  it('keeps the migration_failed action on the toast payload', () => {
    const payload = toastError(en, new ApiRequestError(
      'dock is in the migration_failed state; edit is blocked',
      'conflict',
      409,
      'migration_failed',
    ));
    expect(payload.type).toBe('error');
    expect(payload.action).toEqual({ label: 'Open docks', route: '/docks' });
  });

  it('extracts error_code from a plain response-shaped object', () => {
    const mapping = mapApiError(en, {
      message: 'Sync in progress',
      error_category: 'conflict',
      status: 409,
      error_code: 'sync_running',
    });
    expect(mapping.errorCode).toBe('sync_running');
    expect(mapping.category).toBe('conflict');
    expect(mapping.message).toBe('A sync is already running — try again shortly.');
    expect(mapping.detail).toBe('Sync in progress');
    expect(mapping.type).toBe('warning');
  });

  it('keeps the category-driven path for a legacy 409 without a code (zero change)', () => {
    const mapping = mapApiError(en, new ApiRequestError('Sync in progress', 'conflict', 409));
    expect(mapping.category).toBe('conflict');
    expect(mapping.errorCode).toBeUndefined();
    expect(mapping.message).toBe('The operation conflicts with the current state.');
    expect(mapping.type).toBe('warning');
    expect(mapping.detail).toBe('Sync in progress');
  });

  it('falls back to the category path for an error_code outside the vocabulary', () => {
    const mapping = mapApiError(en, new ApiRequestError('a novel conflict', 'conflict', 409, 'brand_new_code'));
    expect(mapping.category).toBe('conflict');
    expect(mapping.errorCode).toBeUndefined();
    expect(mapping.message).toBe('The operation conflicts with the current state.');
    expect(mapping.detail).toBe('a novel conflict');
    expect(mapping.type).toBe('warning');
  });
});

describe('collections error_code mapping (R3, design §4.4)', () => {
  // The seven fleet codes are not all conflicts: three read 404 not_found
  // (error-level toasts), three read 400 validation (warnings), and the
  // sibling name clash keeps the 409 conflict warning. The transport layer
  // extracts error_code for every status; this table is all that changed.
  const collectionCases: Array<{
    code: string;
    status: number;
    category: string;
    expectedCategory: 'not_found' | 'conflict' | 'validation';
    type: 'error' | 'warning';
    raw: string;
    enMessage: string;
    zhMessage: string;
  }> = [
    {
      code: 'collection_not_found',
      status: 404,
      category: 'not_found',
      expectedCategory: 'not_found',
      type: 'error',
      raw: 'Collection c-1 not found',
      enMessage: 'This fleet no longer exists. Refresh the list and try again.',
      zhMessage: '该船队已不存在，请刷新列表后重试。',
    },
    {
      code: 'collection_parent_not_found',
      status: 404,
      category: 'not_found',
      expectedCategory: 'not_found',
      type: 'error',
      raw: 'Parent collection c-2 not found',
      enMessage: 'The parent fleet no longer exists. Refresh the list and try again.',
      zhMessage: '父级船队已不存在，请刷新列表后重试。',
    },
    {
      code: 'repo_not_found',
      status: 404,
      category: 'not_found',
      expectedCategory: 'not_found',
      type: 'error',
      raw: 'Repository repo-1 not found',
      enMessage: 'One of the repositories no longer exists. Refresh the list and try again.',
      zhMessage: '部分仓库已不存在，请刷新列表后重试。',
    },
    {
      code: 'collection_name_conflict',
      status: 409,
      category: 'conflict',
      expectedCategory: 'conflict',
      type: 'warning',
      raw: 'Collection "Firmware" already exists at this level',
      enMessage: 'A fleet with this name already exists at this level. Choose another name.',
      zhMessage: '同级已存在同名船队，请更换名称。',
    },
    {
      code: 'collection_cycle',
      status: 400,
      category: 'validation',
      expectedCategory: 'validation',
      type: 'warning',
      raw: 'The new parent would create a cycle in the collection tree',
      enMessage: 'A fleet cannot be moved under itself or one of its descendants.',
      zhMessage: '船队不能移动到自身或其子级之下。',
    },
    {
      code: 'collection_depth_exceeded',
      status: 400,
      category: 'validation',
      expectedCategory: 'validation',
      type: 'warning',
      raw: 'Collection depth would exceed the maximum of 10 levels',
      enMessage: 'Fleets cannot be nested more than 10 levels deep.',
      zhMessage: '船队嵌套不能超过 10 层。',
    },
    {
      code: 'collection_batch_limit',
      status: 400,
      category: 'validation',
      expectedCategory: 'validation',
      type: 'warning',
      raw: 'A batch membership change accepts at most 100 repository ids',
      enMessage: 'Up to 100 repositories can be added or removed at once. Split the selection and retry.',
      zhMessage: '单次最多编入或移出 100 个仓库，请分批后重试。',
    },
  ];

  it.each(collectionCases)('maps $code ($status $category) to its dedicated fleet copy', ({
    code, status, category, expectedCategory, type, raw, enMessage, zhMessage,
  }) => {
    const mapping = mapApiError(en, new ApiRequestError(raw, category, status, code));
    expect(mapping.category).toBe(expectedCategory);
    expect(mapping.errorCode).toBe(code);
    expect(mapping.message).toBe(enMessage);
    expect(mapping.detail).toBe(raw);
    expect(mapping.type).toBe(type);
    expect(mapping.action).toBeUndefined();
    expect(mapApiError(zh, new ApiRequestError(raw, category, status, code)).message).toBe(zhMessage);
  });

  it('covers every errorCodeCollection* i18n key of the vocabulary', () => {
    // All seven codes resolve to a dedicated key, so no fleet code can fall
    // through to the generic category copy.
    for (const { code } of collectionCases) {
      expect(mapApiError(en, new ApiRequestError('raw', 'conflict', 409, code)).errorCode).toBe(code);
    }
    const fleetKeys = Object.keys(translations.en).filter(k => k.startsWith('errorCodeCollection'));
    expect(fleetKeys).toHaveLength(collectionCases.length);
  });

  it('toasts a 404-level fleet code as an error with its context prefix', () => {
    const payload = toastError(en, new ApiRequestError('Collection c-1 not found', 'not_found', 404, 'collection_not_found'), 'collectionDeleteFailed');
    expect(payload.type).toBe('error');
    expect(payload.message).toContain('Failed to delete fleet');
    expect(payload.message).toContain('This fleet no longer exists. Refresh the list and try again.');
  });
});

describe('toastError', () => {
  it('composes context prefix, localized category message and detail suffix', () => {
    const payload = toastError(en, new ApiRequestError('network error: connection refused', 'network', 502), 'syncFailed');
    expect(payload.type).toBe('error');
    expect(payload.message).toBe('Sync failed: Network error. Check the connection or proxy settings. (network error: connection refused)');
  });

  it('uses full-width parentheses for the detail suffix in Chinese', () => {
    const payload = toastError(zh, new ApiRequestError('network error: connection refused', 'network', 502), 'syncFailed');
    expect(payload.message).toBe('同步失败: 网络错误，请检查连接或代理设置。（network error: connection refused）');
  });

  it('omits the detail suffix when the raw message is empty', () => {
    const payload = toastError(en, undefined, 'deleteFailed');
    expect(payload.message).toBe('Delete failed: Request failed.');
  });

  it('keeps the auth action on the toast payload', () => {
    const payload = toastError(en, new ApiRequestError('authentication failed: expired', 'auth', 401));
    expect(payload.action).toEqual({ label: 'Check token', route: '/settings/sync' });
    expect(payload.type).toBe('error');
  });

  it('rate limit toasts carry the retry hint', () => {
    const payload = toastError(en, new ApiRequestError(
      'API rate limit exceeded, resets at 2099-01-01T00:00:00+00:00 (in 30 seconds)',
      'rate_limit',
      429,
    ));
    expect(payload.type).toBe('warning');
    expect(payload.message).toContain('Retry in about 30 seconds');
    expect(payload.retryAfter).toBe(30);
  });

  it('omits retryAfter for non-rate-limit payloads', () => {
    const payload = toastError(en, new ApiRequestError('network error: connection refused', 'network', 502));
    expect(payload.retryAfter).toBeUndefined();
  });

  it('conflict error codes show the friendly title with the raw backend text as detail suffix', () => {
    const payload = toastError(zh, new ApiRequestError(
      'sync_in_progress: task 42 still running',
      'conflict',
      409,
      'sync_running',
    ), 'syncFailed');
    expect(payload.type).toBe('warning');
    expect(payload.message).toBe('同步失败: 同步进行中，请稍后再试。（sync_in_progress: task 42 still running）');
  });
});

describe('toastErrorItem (F4)', () => {
  // F4: the failure-side twin of the success attribution key — the context
  // key carries a {name} placeholder (syncFailedItem) whose shape mirrors
  // syncCompletedItem, and the name lands in the prefix exactly like
  // 'octo/repo (main): Sync completed' does on the success side.
  it('prefixes the failure toast with the item name and keeps the two-tier presentation (F4-V1)', () => {
    const payload = toastErrorItem(zh, { message: 'network error', errorCategory: 'network' }, 'repo-a (main)');
    expect(payload.type).toBe('error');
    expect(payload.message).toBe('repo-a (main)：同步失败: 网络错误，请检查连接或代理设置。（network error）');
  });

  it('keeps the half-width punctuation form in English', () => {
    const payload = toastErrorItem(en, { message: 'network error', errorCategory: 'network' }, 'repo-a (main)');
    expect(payload.type).toBe('error');
    expect(payload.message).toBe('repo-a (main): Sync failed: Network error. Check the connection or proxy settings. (network error)');
  });

  it('passes the warning level through with the attributed prefix', () => {
    const payload = toastErrorItem(zh, new ApiRequestError('invalid value for field item_type', 'validation', 400), 'repo-b (dev)');
    expect(payload.type).toBe('warning');
    expect(payload.message).toBe('repo-b (dev)：同步失败: 请求无效，请检查输入内容。（invalid value for field item_type）');
  });
});

describe('dispatchErrorToast', () => {
  it('propagates retryAfter through the repoharbor-toast event detail', () => {
    const details: Array<Record<string, unknown>> = [];
    const listener = (e: Event) => details.push((e as CustomEvent).detail);
    window.addEventListener('repoharbor-toast', listener);
    try {
      dispatchErrorToast(en, new ApiRequestError(
        'API rate limit exceeded, resets at 2099-01-01T00:00:00+00:00 (in 30 seconds)',
        'rate_limit',
        429,
      ));
    } finally {
      window.removeEventListener('repoharbor-toast', listener);
    }
    expect(details).toHaveLength(1);
    expect(details[0].type).toBe('warning');
    expect(details[0].retryAfter).toBe(30);
    expect(details[0].message).toContain('Retry in about 30 seconds');
  });

  it('leaves retryAfter out of the event detail for non-rate-limit errors', () => {
    const details: Array<Record<string, unknown>> = [];
    const listener = (e: Event) => details.push((e as CustomEvent).detail);
    window.addEventListener('repoharbor-toast', listener);
    try {
      dispatchErrorToast(en, new ApiRequestError('network error: connection refused', 'network', 502));
    } finally {
      window.removeEventListener('repoharbor-toast', listener);
    }
    expect(details).toHaveLength(1);
    expect(details[0].retryAfter).toBeUndefined();
  });
});

describe('parseRetrySeconds', () => {
  it('matches parenthesized seconds, retry-after headers and reset timestamps', () => {
    expect(parseRetrySeconds('API rate limit exceeded, resets at X (in 45 seconds)')).toBe(45);
    expect(parseRetrySeconds('Retry-After: 120')).toBe(120);
    const future = new Date(Date.now() + 30_000).toISOString();
    expect(parseRetrySeconds(`resets at ${future}`)).toBeLessThanOrEqual(30);
  });

  it('returns undefined when no reset information exists', () => {
    expect(parseRetrySeconds('API rate limit exceeded, reset time unknown')).toBeUndefined();
    expect(parseRetrySeconds('')).toBeUndefined();
  });
});
