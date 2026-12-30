import type { ToastType } from '../components/Toast';
import type { TranslationKey } from '../i18n';

/**
 * Maps backend/transport errors to localized, category-driven toast payloads.
 *
 * Category vocabulary (three sources, all accepted here):
 * - HTTP `error_category` from `ErrorResponse` (crates/server/src/routes/error.rs):
 *   validation | conflict | not_found | auth | server | network | rate_limit | quota | timeout
 * - SSE task events / core classifier (crates/core/src/error.rs `SyncError::category()`):
 *   network | auth | not_found | git_error | api_rate_limit | disk_space | timeout | unknown
 * - SSE task event park vocabulary (parked previews, crates/core/src/task_manager.rs
 *   `preview_exception_category` + `ERROR_CATEGORY_CHECKSUM_MISMATCH`):
 *   license_type_change | mass_deletion | checksum_mismatch | source_unavailable | settings_parse
 *
 * Conflict 409s additionally carry a machine-readable `error_code`
 * (docs/reference/errors.md); a code in the known vocabulary wins over the
 * category classification and maps to its own friendly copy.
 *
 * The raw (usually English) error text is always preserved as `detail` so the
 * original technical information stays reachable as secondary info (UF-19).
 */

export type TranslateFn = (key: TranslationKey) => string;

export type ErrorCategory =
  | 'auth'
  | 'network'
  | 'not_found'
  | 'timeout'
  | 'quota'
  | 'validation'
  | 'conflict'
  | 'server'
  | 'rate_limit'
  | 'license_type_change'
  | 'mass_deletion'
  | 'checksum_mismatch'
  | 'source_unavailable'
  | 'settings_parse'
  | 'unknown';

export interface ErrorMapping {
  category: ErrorCategory;
  /**
   * Machine-readable conflict `error_code` (e.g. `sync_running`) when the
   * backend supplied one and it is part of the known vocabulary.
   */
  errorCode?: string;
  /** Localized user-facing message (no operation prefix, no raw detail). */
  message: string;
  /** Original raw error text, kept as secondary detail. */
  detail?: string;
  type: ToastType;
  action?: { label: string; route?: string };
  /** Rate-limit reset wait in seconds, parsed from the error text when present. */
  retryAfter?: number;
}

export interface ErrorToastPayload {
  message: string;
  type: 'error' | 'warning';
  action?: { label: string; route?: string };
  /** Rate-limit reset wait in seconds; toast renderers show it as a live countdown. */
  retryAfter?: number;
}

/** Settings tab that hosts platform token configuration. */
const AUTH_ACTION_ROUTE = '/settings/sync';

const CATEGORY_ALIASES: Record<string, ErrorCategory> = {
  auth: 'auth',
  network: 'network',
  not_found: 'not_found',
  timeout: 'timeout',
  quota: 'quota',
  validation: 'validation',
  conflict: 'conflict',
  server: 'server',
  rate_limit: 'rate_limit',
  // SSE task event / core classifier vocabulary.
  api_rate_limit: 'rate_limit',
  disk_space: 'quota',
  git_error: 'server',
  // SSE task event park vocabulary (parked previews decide, they do not
  // fail): crates/core/src/task_manager.rs `preview_exception_category`
  // plus `ERROR_CATEGORY_CHECKSUM_MISMATCH`. Identity mappings — the park
  // categories keep their own dedicated message keys (F3).
  license_type_change: 'license_type_change',
  mass_deletion: 'mass_deletion',
  checksum_mismatch: 'checksum_mismatch',
  source_unavailable: 'source_unavailable',
  settings_parse: 'settings_parse',
};

const CATEGORY_MESSAGE_KEYS: Record<ErrorCategory, TranslationKey> = {
  auth: 'errorCategoryAuth',
  network: 'errorCategoryNetwork',
  not_found: 'errorCategoryNotFound',
  timeout: 'errorCategoryTimeout',
  quota: 'errorCategoryQuota',
  validation: 'errorCategoryValidation',
  conflict: 'errorCategoryConflict',
  server: 'errorCategoryServer',
  rate_limit: 'errorCategoryRateLimit',
  license_type_change: 'errorCategoryLicenseTypeChange',
  mass_deletion: 'errorCategoryMassDeletion',
  checksum_mismatch: 'errorCategoryChecksumMismatch',
  source_unavailable: 'errorCategorySourceUnavailable',
  settings_parse: 'errorCategorySettingsParse',
  unknown: 'errorCategoryUnknown',
};

const CATEGORY_TOAST_TYPE: Record<ErrorCategory, ToastType> = {
  auth: 'error',
  network: 'error',
  not_found: 'error',
  timeout: 'error',
  quota: 'error',
  server: 'error',
  unknown: 'error',
  validation: 'warning',
  conflict: 'warning',
  rate_limit: 'warning',
  // Park categories are decision points (confirmation required), not
  // failures — the user is asked to review and confirm (F3).
  license_type_change: 'warning',
  mass_deletion: 'warning',
  checksum_mismatch: 'warning',
  source_unavailable: 'warning',
  settings_parse: 'warning',
};

/**
 * Machine-readable `error_code` vocabulary carried by coded responses
 * (docs/reference/errors.md, Wave N). A known code names the semantic cause
 * precisely, so its dedicated copy replaces the generic category message;
 * the raw backend text stays reachable as `detail`. Unknown codes — and
 * legacy conflicts without one — keep the category-driven path unchanged.
 * This is the generic `toastError` fallback for non-move flows; the drag
 * flow keeps its own `dockDrop*` triage copy (useDockDrop, ER-24).
 *
 * The first ten codes are transient guard codes on 409 responses. The
 * seven collection codes (collections design §4.4, R3 wiring) are not all
 * conflicts: three read 404 not_found and three read 400 validation, which
 * `ERROR_CODE_CATEGORIES` below carries.
 */
const ERROR_CODE_MESSAGE_KEYS: Record<string, TranslationKey> = {
  migration_failed: 'errorCodeMigrationFailed',
  migrating: 'errorCodeMigrating',
  migration_in_progress: 'errorCodeMigrationInProgress',
  migration_state: 'errorCodeMigrationState',
  not_migration_failed: 'errorCodeNotMigrationFailed',
  sync_running: 'errorCodeSyncRunning',
  path_conflict: 'errorCodePathConflict',
  path_exists: 'errorCodePathExists',
  cross_dock: 'errorCodeCrossDock',
  snapshot_in_progress: 'errorCodeSnapshotInProgress',
  server_shutting_down: 'errorCodeServerShuttingDown',
  // Collections (fleets): the seven coded errors of the collections
  // endpoints (collections design §4.4).
  collection_not_found: 'errorCodeCollectionNotFound',
  collection_parent_not_found: 'errorCodeCollectionParentNotFound',
  repo_not_found: 'errorCodeCollectionRepoNotFound',
  collection_name_conflict: 'errorCodeCollectionNameConflict',
  collection_cycle: 'errorCodeCollectionCycle',
  collection_depth_exceeded: 'errorCodeCollectionDepthExceeded',
  collection_batch_limit: 'errorCodeCollectionBatchLimit',
};

/**
 * The category a known `error_code` maps to on the code-driven path.
 * Everything absent from this table keeps the historical `conflict`
 * baseline (the transient guard codes are all 409s). The collection codes
 * deviate (design §4.4): the three 404s read as `not_found` and toast as
 * errors, the three 400s read as `validation` and toast as warnings, and
 * the sibling name clash keeps the 409 conflict warning.
 */
const ERROR_CODE_CATEGORIES: Record<string, ErrorCategory> = {
  collection_not_found: 'not_found',
  collection_parent_not_found: 'not_found',
  repo_not_found: 'not_found',
  collection_cycle: 'validation',
  collection_depth_exceeded: 'validation',
  collection_batch_limit: 'validation',
};

/**
 * Per-code deviations from the conflict baseline the ten transient guard
 * codes keep. `migration_failed` is the one exception: it names a terminal
 * state the user must actively recover from, not a transient wait-it-out
 * guard, so its generic-path copy aligns with the drag-move flow's triage
 * (useDockDrop, ER-24) — an error-level toast with a recovery action. The
 * move flow deep-links the known dock (`/docks/:id`); this generic path has
 * no dock id, so the action settles for the docks center list page instead.
 */
interface ErrorCodeOverride {
  type: ToastType;
  action: { labelKey: TranslationKey; route: string };
}

const ERROR_CODE_OVERRIDES: Record<string, ErrorCodeOverride> = {
  migration_failed: {
    type: 'error',
    action: { labelKey: 'errorCodeGoToDocks', route: '/docks' },
  },
};

interface NormalizedErrorInput {
  message: string;
  category?: string;
  status?: number;
  aborted?: boolean;
  errorCode?: string;
}

function normalizeErrorInput(error: unknown): NormalizedErrorInput {
  if (error === null || error === undefined) return { message: '' };
  if (typeof error === 'string') return { message: error };
  if (error instanceof Error) {
    // ApiRequestError carries the conflict `error_code` (ER-24 / Wave N).
    const e = error as Error & { errorCategory?: string; status?: number; errorCode?: string };
    return {
      message: e.message || e.name || String(error),
      category: typeof e.errorCategory === 'string' ? e.errorCategory : undefined,
      status: typeof e.status === 'number' ? e.status : undefined,
      errorCode: typeof e.errorCode === 'string' ? e.errorCode : undefined,
      aborted: e.name === 'AbortError' || e.name === 'TimeoutError',
    };
  }
  if (typeof error === 'object') {
    const o = error as {
      message?: unknown;
      error?: unknown;
      name?: unknown;
      error_category?: unknown;
      errorCategory?: unknown;
      category?: unknown;
      status?: unknown;
      error_code?: unknown;
    };
    // DOMException (fetch aborts) is not an Error subclass in every runtime.
    const name = typeof o.name === 'string' ? o.name : undefined;
    const message = typeof o.message === 'string' && o.message
      ? o.message
      : (typeof o.error === 'string' ? o.error : (name ?? ''));
    const category = [o.error_category, o.errorCategory, o.category].find(
      (v): v is string => typeof v === 'string',
    );
    const status = typeof o.status === 'number' ? o.status : undefined;
    const errorCode = typeof o.error_code === 'string' ? o.error_code : undefined;
    return {
      message,
      category,
      status,
      errorCode,
      aborted: name === 'AbortError' || name === 'TimeoutError',
    };
  }
  return { message: String(error) };
}

/** Text-based fallback for errors without a category (task event strings, fetch failures). */
function classifyText(text: string): ErrorCategory | undefined {
  const lower = text.toLowerCase();
  if (/(?:secondary )?rate limit|too many requests|\b429\b/.test(lower)) return 'rate_limit';
  if (/authentication failed|not authorized|invalid username or token|\b401\b|\b403\b/.test(lower)) return 'auth';
  if (/not found|\b404\b/.test(lower)) return 'not_found';
  if (/disk space|no space left|disk full|insufficient storage/.test(lower)) return 'quota';
  if (
    /network error|connection refused|could not resolve host|failed to connect|connect tunnel|failed to fetch|load failed|econnrefused|socket hang up|connection timeout|operation timeout/.test(lower) &&
    !/lock timeout|acquire timeout/.test(lower)
  ) {
    return 'network';
  }
  // SyncError::GitError renders as "git error: <stderr>".
  if (/git error|^fatal:|^error: /.test(lower)) return 'server';
  if (/timeout|timed out|deadline exceeded/.test(lower) && !/lock timeout|acquire timeout/.test(lower)) {
    return 'timeout';
  }
  return undefined;
}

/** Status-code fallback when neither category nor text matched. */
function classifyStatus(status: number | undefined): ErrorCategory | undefined {
  if (status === undefined) return undefined;
  if (status === 400 || status === 422) return 'validation';
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  if (status === 409) return 'conflict';
  if (status === 429) return 'rate_limit';
  if (status === 504) return 'timeout';
  if (status === 507) return 'quota';
  if (status >= 500) return 'server';
  return undefined;
}

/**
 * Rate-limit reset seconds, best-effort from the raw error text.
 * HTTP layer format: "API rate limit exceeded, resets at <rfc3339> (in N seconds)".
 * Core Display format: "API rate limit exceeded, resets at <rfc3339>".
 */
export function parseRetrySeconds(text: string): number | undefined {
  const paren = text.match(/\(\s*(?:in|after)\s+(\d+)\s*(?:s|sec|secs|seconds?)\s*\)/i);
  if (paren) return parseInt(paren[1], 10);
  const retry = text.match(/retry[^0-9]{0,20}?(\d+)(?:\s*(?:s|sec|seconds?))?/i);
  if (retry) return parseInt(retry[1], 10);
  const resetAt = text.match(/resets?\s+at\s+(\S+)/i);
  if (resetAt) {
    const ts = Date.parse(resetAt[1]);
    if (!Number.isNaN(ts)) {
      return Math.max(0, Math.ceil((ts - Date.now()) / 1000));
    }
  }
  return undefined;
}

export function mapApiError(t: TranslateFn, error: unknown): ErrorMapping {
  const input = normalizeErrorInput(error);
  const raw = input.message.trim();
  const detail = raw.length > 0 ? raw : undefined;

  // A known `error_code` is more precise than any category
  // classification: it maps straight to its own friendly copy while the raw
  // backend text rides along as `detail` (the same two-tier presentation the
  // category path uses). The category comes from ERROR_CODE_CATEGORIES —
  // `conflict` for every code without an entry (the ten transient
  // recoverable-state guards on 409 responses keep the conflict precedent:
  // a warning toast with no action), and the table's value for the
  // collection codes, whose 404/400 levels toast as errors/warnings through
  // CATEGORY_TOAST_TYPE. `migration_failed` stays the terminal exception
  // and takes its override below (error level + recovery action).
  const codeKey = input.errorCode !== undefined ? ERROR_CODE_MESSAGE_KEYS[input.errorCode] : undefined;
  if (codeKey !== undefined) {
    const override = input.errorCode !== undefined ? ERROR_CODE_OVERRIDES[input.errorCode] : undefined;
    const codeCategory: ErrorCategory = input.errorCode !== undefined
      ? ERROR_CODE_CATEGORIES[input.errorCode] ?? 'conflict'
      : 'conflict';
    return {
      category: codeCategory,
      errorCode: input.errorCode,
      message: t(codeKey),
      detail,
      type: override?.type ?? CATEGORY_TOAST_TYPE[codeCategory],
      action: override ? { label: t(override.action.labelKey), route: override.action.route } : undefined,
    };
  }

  let category: ErrorCategory;
  if (input.aborted) {
    category = 'timeout';
  } else if (input.category !== undefined && CATEGORY_ALIASES[input.category] !== undefined) {
    category = CATEGORY_ALIASES[input.category];
  } else {
    category = classifyText(raw) ?? classifyStatus(input.status) ?? 'unknown';
  }

  let message = t(CATEGORY_MESSAGE_KEYS[category]);
  let retryAfter: number | undefined;
  if (category === 'rate_limit') {
    const seconds = parseRetrySeconds(raw);
    if (seconds !== undefined) {
      retryAfter = seconds;
      message = t('errorCategoryRateLimitRetry').replace('{seconds}', () => String(seconds));
    }
  }

  const action = category === 'auth'
    ? { label: t('errorActionCheckToken'), route: AUTH_ACTION_ROUTE }
    : undefined;

  return {
    category,
    message,
    detail,
    type: CATEGORY_TOAST_TYPE[category],
    action,
    retryAfter,
  };
}

/**
 * Builds the toast payload for a failed operation: localized category message,
 * optional operation-context prefix (`context` i18n key) and the raw error text
 * preserved as a parenthesized detail suffix.
 */
export function toastError(t: TranslateFn, error: unknown, context?: TranslationKey): ErrorToastPayload {
  const mapping = mapApiError(t, error);
  let message = mapping.message;
  if (context) message = `${t(context)}: ${message}`;
  const detail = mapping.detail;
  if (detail) {
    message += t('errorDetailSuffix').replace('{detail}', () => detail);
  }
  return {
    message,
    type: mapping.type === 'warning' ? 'warning' : 'error',
    action: mapping.action,
    retryAfter: mapping.retryAfter,
  };
}

/** dispatchErrorToast emits the payload (retryAfter included) through the global toast event (used outside App's onToast tree). */
export function dispatchErrorToast(t: TranslateFn, error: unknown, context?: TranslationKey): void {
  window.dispatchEvent(new CustomEvent('repoharbor-toast', {
    detail: toastError(t, error, context),
  }));
}

/**
 * F4: attributed failure toast — the T3 success-path parity for failures.
 * The context key must carry a {name} placeholder (syncFailedItem); the
 * name is interpolated into the prefix exactly like syncCompletedItem.
 */
export function toastErrorItem(
  t: TranslateFn, error: unknown, name: string, context: TranslationKey = 'syncFailedItem',
): ErrorToastPayload {
  const payload = toastError(t, error, context);
  return { ...payload, message: payload.message.replace('{name}', name) };
}
