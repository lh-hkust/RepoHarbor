import { FREQUENCY_PRESETS, CUSTOM_FREQUENCY_VALUE, MANUAL_FREQUENCY_VALUE } from '../components/AddSyncItemModal/constants';

export {
  FREQUENCY_PRESETS,
  CUSTOM_FREQUENCY_VALUE,
  MANUAL_FREQUENCY_VALUE,
};

/**
 * Shared frequency preset options for the settings/sync pages. Re-exported
 * from AddSyncItemModal/constants.ts so the dock-default frequency selector
 * (D-31) and any future caller share one source of truth without modifying
 * the AddSyncItemModal module itself.
 */
export interface FrequencyOption {
  value: string;
  labelKey: 'frequencyEveryHour' | 'frequencyEvery6Hours' | 'frequencyDaily' | 'frequencyWeekly' | 'frequencyManual' | 'frequencyCustom';
}

export const FREQUENCY_OPTIONS: FrequencyOption[] = [
  { value: MANUAL_FREQUENCY_VALUE, labelKey: 'frequencyManual' },
  ...FREQUENCY_PRESETS.map((p) => ({ value: p.value, labelKey: p.labelKey })),
  { value: CUSTOM_FREQUENCY_VALUE, labelKey: 'frequencyCustom' },
];
