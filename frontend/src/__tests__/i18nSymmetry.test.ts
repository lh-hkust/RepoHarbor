import { describe, expect, it } from 'vitest';
import { translations } from '../i18n';

describe('i18n symmetry', () => {
  it('keeps english and chinese keys identical', () => {
    expect(Object.keys(translations.zh).sort()).toEqual(Object.keys(translations.en).sort());
  });
});
