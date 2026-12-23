import { describe, it, expect } from 'vitest';
import { formatSyncException, getSyncItemFallbackName } from '../utils/syncExceptions';
import type { SyncException, SyncItem } from '../domain';
import type { TranslationKey } from '../i18n';
import { translations } from '../i18n';

/**
 * U4a: the shared exception formatter is the single point where MassDeletion
 * counts become visible — the confirm dialog, the batch failure reasons and
 * the toasts all render through it. The LicenseTypeChange backfill covers
 * the same surface for the license type transition and its file.
 */
const templates: Record<string, string> = {
  exceptionMassDeletion: 'Mass Deletion Warning',
  exceptionMassDeletionDetail: 'deleted {deleted}/{total} ({percent})',
  exceptionLicenseTypeChange: 'License Type Change',
  exceptionSourceUnavailable: 'Source Unavailable',
  exceptionSettingsParse: 'Settings Parse Error',
  licenseTypeUnknown: 'Unknown',
  licenseTypeRemoved: 'Removed',
};
const t = (key: TranslationKey) => templates[key] ?? key;

function makeItem(overrides: Partial<SyncItem>): SyncItem {
  return {
    id: 'item-1', repo_id: 'repo-1', dock_id: 'dock-1', item_type: 'source',
    branch: 'main', source_path: '', mirror: false,
    proxy: null, exclude_patterns: [], release_filter: null,
    local_path_override: null, sync_frequency: null, sync_timeout_seconds: null,
    last_status: null, last_synced_at: null, last_commit: null,
    current_state: 'idle', dirty: false, paused: false, priority: 0,
    storage_size: 100, created_at: '', updated_at: '',
    last_commit_date: null, latest_release_date: null,
    ...overrides,
  };
}

describe('formatSyncException (U4a)', () => {
  it('renders the MassDeletion counts and ratio percentage', () => {
    const exception: SyncException = { kind: 'MassDeletion', deleted_count: 3, total_count: 4, ratio: 0.75 };
    expect(formatSyncException(exception, t)).toBe('Mass Deletion Warning: deleted 3/4 (75%)');
  });

  it('rounds the ratio to a whole percentage', () => {
    const exception: SyncException = { kind: 'MassDeletion', deleted_count: 2, total_count: 3, ratio: 0.6666 };
    expect(formatSyncException(exception, t)).toBe('Mass Deletion Warning: deleted 2/3 (67%)');
  });

  it('renders 100% for a full deletion', () => {
    const exception: SyncException = { kind: 'MassDeletion', deleted_count: 4, total_count: 4, ratio: 1 };
    expect(formatSyncException(exception, t)).toBe('Mass Deletion Warning: deleted 4/4 (100%)');
  });

  it('falls back to the bare label when the counts are missing', () => {
    const exception: SyncException = { kind: 'MassDeletion' };
    expect(formatSyncException(exception, t)).toBe('Mass Deletion Warning');
  });

  it('keeps the description fallback for other variants', () => {
    const unavailable: SyncException = { kind: 'SourceUnavailable', message: 'git remote unreachable' };
    expect(formatSyncException(unavailable, t)).toBe('Source Unavailable: git remote unreachable');
    const license: SyncException = { kind: 'LicenseTypeChange' };
    expect(formatSyncException(license, t)).toBe('License Type Change');
  });
});

describe('formatSyncException LicenseTypeChange (u4a backfill)', () => {
  it('renders the type transition and the affected file', () => {
    const exception: SyncException = {
      kind: 'LicenseTypeChange',
      old_type: 'MIT',
      new_type: 'Apache-2.0',
      file: 'LICENSE.txt',
    };
    expect(formatSyncException(exception, t)).toBe('License Type Change: MIT → Apache-2.0 (LICENSE.txt)');
  });

  it('omits the file part when the file is missing', () => {
    const exception: SyncException = { kind: 'LicenseTypeChange', old_type: 'MIT', new_type: 'Unknown' };
    expect(formatSyncException(exception, t)).toBe('License Type Change: MIT → Unknown');
  });

  it('falls back to the bare label when the types are missing', () => {
    const exception: SyncException = { kind: 'LicenseTypeChange', file: 'LICENSE.txt' };
    expect(formatSyncException(exception, t)).toBe('License Type Change');
  });

  it('renders the delete-kind transition where both types are unknown', () => {
    const exception: SyncException = {
      kind: 'LicenseTypeChange',
      old_type: 'Unknown',
      new_type: 'Unknown',
      file: 'LICENSE',
    };
    expect(formatSyncException(exception, t)).toBe('License Type Change: Unknown → Unknown (LICENSE)');
  });
});

describe('formatSyncException park localization (F3)', () => {
  // The real zh dictionary proves the licenseTypeUnknown / licenseTypeRemoved
  // / exceptionSettingsParse keys exist and carry the expected copy, the way
  // errorMapping tests consume translations directly.
  const zh = (key: TranslationKey) => translations.zh[key] ?? key;

  it('localizes Unknown license types on both sides of the transition', () => {
    const exception: SyncException = {
      kind: 'LicenseTypeChange',
      old_type: 'Unknown',
      new_type: 'Unknown',
      file: 'LICENSE',
    };
    const rendered = formatSyncException(exception, zh);
    expect(rendered).toBe('许可证类型变更: 未知 → 未知 (LICENSE)');
    expect(rendered).not.toContain('Unknown');
  });

  it('renders the F2 Removed contract mark as 已移除', () => {
    const exception: SyncException = {
      kind: 'LicenseTypeChange',
      old_type: 'MIT',
      new_type: 'Removed',
      file: 'LICENSE',
    };
    expect(formatSyncException(exception, zh)).toBe('许可证类型变更: MIT → 已移除 (LICENSE)');
  });

  it('keeps SPDX license ids as proper nouns', () => {
    const exception: SyncException = {
      kind: 'LicenseTypeChange',
      old_type: 'MIT',
      new_type: 'Apache-2.0',
      file: 'LICENSE',
    };
    expect(formatSyncException(exception, zh)).toBe('许可证类型变更: MIT → Apache-2.0 (LICENSE)');
  });

  it('localizes the SettingsParse label instead of the raw kind', () => {
    const exception: SyncException = {
      kind: 'SettingsParse',
      message: 'invalid digit found in mass_deletion_threshold_percent',
    };
    const rendered = formatSyncException(exception, zh);
    expect(rendered).toBe('设置解析错误: invalid digit found in mass_deletion_threshold_percent');
    expect(rendered).not.toContain('SettingsParse');
  });
});

describe('getSyncItemFallbackName (U4a)', () => {
  it('combines the source path tail with the branch', () => {
    expect(getSyncItemFallbackName(makeItem({ source_path: 'repos/harbor-core', branch: 'main' })))
      .toBe('harbor-core (main)');
  });

  it('handles windows-style source paths', () => {
    expect(getSyncItemFallbackName(makeItem({ source_path: 'D:\\work\\harbor-core', branch: 'dev' })))
      .toBe('harbor-core (dev)');
  });

  it('falls back to the branch when the source path is empty', () => {
    expect(getSyncItemFallbackName(makeItem({ source_path: '', branch: 'main' }))).toBe('main');
  });

  it('falls back to the item id when nothing else identifies the item', () => {
    expect(getSyncItemFallbackName(makeItem({ source_path: '', branch: '' }))).toBe('item-1');
  });
});
