import type { SyncException, SyncItem } from '../domain';
import type { TranslationKey } from '../i18n';

type Translate = (key: TranslationKey) => string;

/**
 * F2/F3 cross-language contract: matches crates/core/src/license.rs
 * `LICENSE_TYPE_REMOVED_MARK` — the Rust side owns the value.
 */
export const LICENSE_REMOVED_MARK = 'Removed';

/**
 * F3: renders a license type value in the active language. The backend
 * reports unknown detection results as the literal "Unknown" and removed
 * licenses as the F2 contract mark "Removed"; SPDX ids (MIT, Apache-2.0, …)
 * are proper nouns and stay as-is.
 */
function localizeLicenseType(value: string, t: Translate): string {
  if (value === 'Unknown') return t('licenseTypeUnknown');
  if (value === LICENSE_REMOVED_MARK) return t('licenseTypeRemoved');
  return value;
}

/**
 * U4a: the single formatting point for preview-detected sync exceptions,
 * shared by the single-row confirm dialog, the batch failure reasons and
 * their toasts. The MassDeletion variant renders its counts so the warning
 * is actionable (how much is about to be deleted) instead of a bare type
 * label the user cannot act on. The LicenseTypeChange variant renders the
 * type transition and the affected file for the same reason: a bare
 * "License Type Change" label gives the user nothing to inspect.
 */
export function formatSyncException(exception: SyncException, t: Translate): string {
  const desc = (typeof exception.description === 'string' ? exception.description : '') || (typeof exception.message === 'string' ? exception.message : '') || '';
  let typeLabel: string;
  switch (exception.kind) {
    case 'MassDeletion':
      typeLabel = t('exceptionMassDeletion');
      break;
    case 'LicenseTypeChange':
      typeLabel = t('exceptionLicenseTypeChange');
      break;
    case 'SourceUnavailable':
      typeLabel = t('exceptionSourceUnavailable');
      break;
    case 'SettingsParse':
      typeLabel = t('exceptionSettingsParse');
      break;
    default:
      typeLabel = exception.kind;
  }
  if (exception.kind === 'MassDeletion') {
    const deleted = typeof exception.deleted_count === 'number' ? exception.deleted_count : null;
    const total = typeof exception.total_count === 'number' ? exception.total_count : null;
    const ratio = typeof exception.ratio === 'number' ? exception.ratio : null;
    if (deleted !== null && total !== null) {
      const percent = ratio !== null ? `${Math.round(ratio * 100)}%` : '';
      const detail = t('exceptionMassDeletionDetail')
        .replace('{deleted}', String(deleted))
        .replace('{total}', String(total))
        .replace('{percent}', percent);
      return `${typeLabel}: ${detail}`;
    }
  }
  if (exception.kind === 'LicenseTypeChange') {
    const oldType = typeof exception.old_type === 'string' ? exception.old_type : null;
    const newType = typeof exception.new_type === 'string' ? exception.new_type : null;
    const file = typeof exception.file === 'string' ? exception.file : null;
    if (oldType !== null && newType !== null) {
      // F3: Unknown/Removed render localized; SPDX ids stay as-is.
      const filePart = file !== null ? ` (${file})` : '';
      return `${typeLabel}: ${localizeLicenseType(oldType, t)} → ${localizeLicenseType(newType, t)}${filePart}`;
    }
  }
  return desc ? `${typeLabel}: ${desc}` : typeLabel;
}

/**
 * U4a: attribution label for exception reasons and the source confirm
 * dialog when no repository lookup is in scope (this hook only holds the
 * item). Mirrors the per-view getSyncItemName shape: source items keep
 * their branch context, everything falls back to the item id so a failure
 * is never anonymous.
 */
export function getSyncItemFallbackName(item: SyncItem): string {
  const branch = item.item_type === 'source' ? item.branch : '';
  const tail = item.source_path ? item.source_path.split(/[\\/]/).filter(Boolean).pop() ?? '' : '';
  if (branch && tail) return `${tail} (${branch})`;
  return branch || tail || item.id;
}
