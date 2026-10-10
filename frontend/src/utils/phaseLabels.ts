import type { TranslationKey } from '../i18n';

export function getPhaseLabel(phase: string | undefined, t: (key: TranslationKey) => string): string {
  switch (phase) {
    case 'clone':
      return t('cloning');
    case 'compare':
      return t('syncPhasePreviewing');
    case 'apply':
    case 'download':
      return t('syncPhaseSyncing');
    case 'backoff':
      return t('retrying');
    default:
      return t('syncPhaseSyncing');
  }
}