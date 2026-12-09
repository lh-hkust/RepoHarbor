export const FREQUENCY_PRESETS: {
  value: string;
  labelKey: 'frequencyEveryHour' | 'frequencyEvery6Hours' | 'frequencyDaily' | 'frequencyWeekly';
}[] = [
  { value: 'hourly', labelKey: 'frequencyEveryHour' },
  { value: '6h', labelKey: 'frequencyEvery6Hours' },
  { value: 'daily', labelKey: 'frequencyDaily' },
  { value: 'weekly', labelKey: 'frequencyWeekly' },
];

/** Sentinel select value for a user-typed custom schedule. */
export const CUSTOM_FREQUENCY_VALUE = '__custom__';

/** Sentinel select value for "manual only" (submits sync_frequency: null). */
export const MANUAL_FREQUENCY_VALUE = '__manual__';

export const PRIORITY_OPTIONS = [
  { value: 0, labelKey: 'priorityNormal' as const },
  { value: 1, labelKey: 'priorityHigh' as const },
  { value: 2, labelKey: 'priorityMedium' as const },
  { value: 3, labelKey: 'priorityLow' as const },
];

const FREQUENCY_PATTERN =
  /^(hourly|daily(?::\d{1,2}:\d{2})?|weekly(?::\d:\d{1,2}:\d{2})?|([1-9]\d*[dhm])+)$/i;

export function isValidFrequency(value: string): boolean {
  return FREQUENCY_PATTERN.test(value.trim());
}

/** Wizard step order shared by both item types. */
export const STEP_COUNT = 4;
export const STEP_BASIC = 0;
export const STEP_CONTENT = 1;
export const STEP_EXECUTION = 2;
export const STEP_STORAGE = 3;
