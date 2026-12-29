/**
 * Shared validation for the AddSyncItem modal. Both the stepper layout and
 * the single-page layout call into these pure helpers so the rules stay in
 * one place. Behaviour mirrors the inlined checks that previously lived in
 * `index.tsx` (branch required on step 0, custom cron required on step 2).
 */
import { CUSTOM_FREQUENCY_VALUE, MANUAL_FREQUENCY_VALUE } from './constants';

export type EditorMode = 'stepper' | 'single-page';

/** A locally-extended Settings type so this module can read the editor-mode
 *  preference without depending on a Settings type another batch is editing. */
export type SettingsWithEditorMode = {
  sync_item_editor_mode?: EditorMode | null;
};

/** All values the validators need from the live form state. */
export interface ValidationValues {
  selectedRepoId: string | null;
  dockId: string;
  itemType: 'source' | 'release';
  branch: string;
  syncFrequencyMode: string;
  customCron: string;
  customCronError: boolean;
}

/** Resolves the editor mode from a Settings object, defaulting to stepper. */
export function resolveEditorMode(settings: SettingsWithEditorMode | null | undefined): EditorMode {
  if (settings && settings.sync_item_editor_mode === 'single-page') return 'single-page';
  return 'stepper';
}

/** Validates a single field. Returns true when valid. */
export function validateField(
  field: 'repoId' | 'dockId' | 'customCron',
  values: ValidationValues,
): boolean {
  if (field === 'repoId') return !!values.selectedRepoId;
  if (field === 'dockId') return !!values.dockId;
  // customCron: required only when the custom mode is selected and the value
  // is non-empty + the inline error flag is clear.
  if (field === 'customCron') {
    if (values.syncFrequencyMode !== CUSTOM_FREQUENCY_VALUE) return true;
    return !values.customCronError && !!values.customCron.trim();
  }
  return true;
}

/**
 * Validates a wizard step. Mirrors the previous `isStepValid` in index.tsx:
 *   step 0 (basic info): repo + dock required
 *   step 2 (execution): custom cron required when custom mode is selected
 * All other steps always validate.
 */
export function validateStep(step: number, values: ValidationValues): boolean {
  if (step === 0) {
    return validateField('repoId', values) && validateField('dockId', values);
  }
  if (step === 2 && values.syncFrequencyMode === CUSTOM_FREQUENCY_VALUE) {
    return validateField('customCron', values);
  }
  return true;
}

/** Collects all field errors for the current values (for single-page mode). */
export function collectFieldErrors(values: ValidationValues): Record<string, boolean> {
  return {
    repoId: !validateField('repoId', values),
    dockId: !validateField('dockId', values),
    customCron:
      values.syncFrequencyMode === CUSTOM_FREQUENCY_VALUE && !validateField('customCron', values),
  };
}

/** True when the form is submittable (all critical fields valid). */
export function isFormSubmittable(values: ValidationValues): boolean {
  const errors = collectFieldErrors(values);
  return !errors.repoId && !errors.dockId && !errors.customCron;
}

/**
 * Whether the source advanced accordion (mirror / exclude_patterns) should
 * default to expanded. Mirrors the previous implicit rule: non-default values
 * surface the section so the editor sees them.
 */
export function shouldExpandSourceAdvanced(opts: {
  mirror: boolean;
  sourceExcludePatterns: string[];
}): boolean {
  return opts.mirror || opts.sourceExcludePatterns.length > 0;
}

/** Whether the release advanced accordion (include/exclude patterns,
 *  checksum_protection) should default to expanded. */
export function shouldExpandReleaseAdvanced(opts: {
  includePatterns: string;
  excludePatterns: string;
  checksumProtection: boolean;
}): boolean {
  return (
    opts.includePatterns.trim() !== '' ||
    opts.excludePatterns.trim() !== '' ||
    opts.checksumProtection
  );
}

/** Whether the execution advanced accordion (priority/proxy/sync_timeout)
 *  should default to expanded. */
export function shouldExpandExecutionAdvanced(opts: {
  priority: number;
  proxy: string;
  syncTimeoutMinutes: string;
}): boolean {
  return opts.priority !== 0 || opts.proxy.trim() !== '' || opts.syncTimeoutMinutes.trim() !== '';
}

export { CUSTOM_FREQUENCY_VALUE, MANUAL_FREQUENCY_VALUE };
