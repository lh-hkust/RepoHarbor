import { describe, expect, it } from 'vitest';
import { translations } from '../i18n';

// D-防回归：确保 en 与 zh 的 i18n key 集合完全一致，新增词条必须成对。
// 失败时输出缺失 key 列表，方便定位漏加哪一种语言。
describe('i18n key pairs (en/zh)', () => {
  const enKeys = Object.keys(translations.en).sort();
  const zhKeys = Object.keys(translations.zh).sort();

  it('en and zh have identical key sets', () => {
    const missingInZh = enKeys.filter(k => !zhKeys.includes(k));
    const missingInEn = zhKeys.filter(k => !enKeys.includes(k));
    if (missingInZh.length > 0 || missingInEn.length > 0) {
      throw new Error(
        `i18n key mismatch:\n` +
        `  missing in zh: ${missingInZh.join(', ') || '(none)'}\n` +
        `  missing in en: ${missingInEn.join(', ') || '(none)'}`,
      );
    }
    expect(enKeys).toEqual(zhKeys);
  });

  it('en and zh key arrays have the same length', () => {
    expect(enKeys.length).toBe(zhKeys.length);
  });
});
