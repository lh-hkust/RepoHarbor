import { describe, expect, it } from 'vitest';
import { getTranslator, translations } from '../i18n';

describe('getTranslator', () => {
  it('translates with the known languages', () => {
    expect(getTranslator('en')('errorBoundaryTitle')).toBe(translations.en.errorBoundaryTitle);
    expect(getTranslator('zh')('errorBoundaryTitle')).toBe(translations.zh.errorBoundaryTitle);
  });

  it('falls back to english for an unknown language instead of throwing', () => {
    for (const lang of ['zh-CN', 'en-US', 'fr', '', 'toString']) {
      const t = getTranslator(lang);

      expect(t('errorBoundaryTitle')).toBe(translations.en.errorBoundaryTitle);
    }
  });
});
