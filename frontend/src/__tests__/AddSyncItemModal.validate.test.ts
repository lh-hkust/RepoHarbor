import { describe, it, expect } from 'vitest';
import {
  type ValidationValues,
  type SettingsWithEditorMode,
  validateField,
  validateStep,
  collectFieldErrors,
  isFormSubmittable,
  resolveEditorMode,
  shouldExpandSourceAdvanced,
  shouldExpandReleaseAdvanced,
  shouldExpandExecutionAdvanced,
} from '../components/AddSyncItemModal/validate';
import { CUSTOM_FREQUENCY_VALUE, MANUAL_FREQUENCY_VALUE } from '../components/AddSyncItemModal/constants';

function baseValues(overrides: Partial<ValidationValues> = {}): ValidationValues {
  return {
    selectedRepoId: 'repo1',
    dockId: 'dock1',
    itemType: 'source',
    branch: 'main',
    syncFrequencyMode: MANUAL_FREQUENCY_VALUE,
    customCron: '',
    customCronError: false,
    ...overrides,
  };
}

describe('validate.ts', () => {
  it('validateStep(0) requires both repo and dock', () => {
    expect(validateStep(0, baseValues({ selectedRepoId: null }))).toBe(false);
    expect(validateStep(0, baseValues({ dockId: '' }))).toBe(false);
    expect(validateStep(0, baseValues())).toBe(true);
  });

  it('validateStep(0) returns false when repo present but dock empty', () => {
    expect(validateStep(0, baseValues({ selectedRepoId: 'repo1', dockId: '' }))).toBe(false);
  });

  it('validateStep(2) passes for manual frequency mode', () => {
    expect(validateStep(2, baseValues({ syncFrequencyMode: MANUAL_FREQUENCY_VALUE }))).toBe(true);
  });

  it('validateStep(2) requires non-empty custom cron when custom mode selected', () => {
    expect(
      validateStep(2, baseValues({ syncFrequencyMode: CUSTOM_FREQUENCY_VALUE, customCron: '' })),
    ).toBe(false);
    expect(
      validateStep(2, baseValues({ syncFrequencyMode: CUSTOM_FREQUENCY_VALUE, customCron: '  ' })),
    ).toBe(false);
    expect(
      validateStep(2, baseValues({ syncFrequencyMode: CUSTOM_FREQUENCY_VALUE, customCron: 'daily' })),
    ).toBe(true);
  });

  it('validateStep(2) fails when customCronError flag is set even with text', () => {
    expect(
      validateStep(
        2,
        baseValues({
          syncFrequencyMode: CUSTOM_FREQUENCY_VALUE,
          customCron: 'invalid',
          customCronError: true,
        }),
      ),
    ).toBe(false);
  });

  it('validateStep returns true for non-validated steps (1 and 3)', () => {
    expect(validateStep(1, baseValues())).toBe(true);
    expect(validateStep(3, baseValues())).toBe(true);
  });

  it('validateField("repoId") mirrors validateStep(0) repo check', () => {
    expect(validateField('repoId', baseValues({ selectedRepoId: null }))).toBe(false);
    expect(validateField('repoId', baseValues())).toBe(true);
  });

  it('validateField("dockId") mirrors validateStep(0) dock check', () => {
    expect(validateField('dockId', baseValues({ dockId: '' }))).toBe(false);
    expect(validateField('dockId', baseValues())).toBe(true);
  });

  it('validateField("customCron") is always valid for non-custom modes', () => {
    expect(
      validateField('customCron', baseValues({ syncFrequencyMode: MANUAL_FREQUENCY_VALUE })),
    ).toBe(true);
  });

  it('collectFieldErrors aggregates all critical field errors', () => {
    const errors = collectFieldErrors(
      baseValues({
        selectedRepoId: null,
        dockId: '',
        syncFrequencyMode: CUSTOM_FREQUENCY_VALUE,
        customCron: '',
      }),
    );
    expect(errors).toEqual({ repoId: true, dockId: true, customCron: true });
  });

  it('isFormSubmittable is false when any critical field is invalid', () => {
    expect(isFormSubmittable(baseValues({ selectedRepoId: null }))).toBe(false);
    expect(isFormSubmittable(baseValues())).toBe(true);
  });

  it('resolveEditorMode defaults to stepper for undefined/null/stepper', () => {
    expect(resolveEditorMode(null)).toBe('stepper');
    expect(resolveEditorMode(undefined)).toBe('stepper');
    expect(
      resolveEditorMode({ sync_item_editor_mode: undefined } as SettingsWithEditorMode),
    ).toBe('stepper');
    expect(
      resolveEditorMode({ sync_item_editor_mode: null } as SettingsWithEditorMode),
    ).toBe('stepper');
    expect(resolveEditorMode({ sync_item_editor_mode: 'stepper' })).toBe('stepper');
  });

  it('resolveEditorMode returns single-page only for explicit single-page', () => {
    expect(resolveEditorMode({ sync_item_editor_mode: 'single-page' })).toBe('single-page');
  });

  it('shouldExpandSourceAdvanced is true when mirror or exclude patterns present', () => {
    expect(shouldExpandSourceAdvanced({ mirror: false, sourceExcludePatterns: [] })).toBe(false);
    expect(shouldExpandSourceAdvanced({ mirror: true, sourceExcludePatterns: [] })).toBe(true);
    expect(shouldExpandSourceAdvanced({ mirror: false, sourceExcludePatterns: ['*.log'] })).toBe(
      true,
    );
  });

  it('shouldExpandReleaseAdvanced is true when patterns or checksum set', () => {
    expect(
      shouldExpandReleaseAdvanced({
        includePatterns: '',
        excludePatterns: '',
        checksumProtection: false,
      }),
    ).toBe(false);
    expect(
      shouldExpandReleaseAdvanced({
        includePatterns: '.*win.*',
        excludePatterns: '',
        checksumProtection: false,
      }),
    ).toBe(true);
    expect(
      shouldExpandReleaseAdvanced({
        includePatterns: '',
        excludePatterns: '.*-debug.*',
        checksumProtection: false,
      }),
    ).toBe(true);
    expect(
      shouldExpandReleaseAdvanced({
        includePatterns: '',
        excludePatterns: '',
        checksumProtection: true,
      }),
    ).toBe(true);
  });

  it('shouldExpandExecutionAdvanced is true when priority/proxy/timeout non-default', () => {
    expect(
      shouldExpandExecutionAdvanced({ priority: 0, proxy: '', syncTimeoutMinutes: '' }),
    ).toBe(false);
    expect(
      shouldExpandExecutionAdvanced({ priority: 1, proxy: '', syncTimeoutMinutes: '' }),
    ).toBe(true);
    expect(
      shouldExpandExecutionAdvanced({ priority: 0, proxy: 'http://x', syncTimeoutMinutes: '' }),
    ).toBe(true);
    expect(
      shouldExpandExecutionAdvanced({ priority: 0, proxy: '', syncTimeoutMinutes: '10' }),
    ).toBe(true);
  });
});
