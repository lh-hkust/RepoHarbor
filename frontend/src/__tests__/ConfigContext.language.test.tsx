import { describe, it, expect, vi, beforeEach } from 'vitest';
import { cleanup, render, act } from '@testing-library/react';
import { ConfigProvider, normalizeAppLang, useConfig } from '../context/ConfigContext';
import { translations } from '../i18n';
import { api } from '../api';
import type { Settings } from '../domain';

/**
 * A settings `language` outside `en` / `zh` / `auto` (for example `zh-CN`)
 * used to reach getTranslator as-is, and reading `translations[lang]` threw
 * on the first rendered label — which took the whole page down.
 */

vi.mock('../api', () => ({
  api: {
    listDocks: vi.fn().mockResolvedValue([]),
    getSettings: vi.fn().mockResolvedValue({}),
    listRepositories: vi.fn().mockResolvedValue([]),
    getSchedulerStatus: vi.fn().mockResolvedValue(null),
    updateSettings: vi.fn().mockResolvedValue(undefined),
  },
}));

const observed: { lang?: string; resolvedLang?: string; text?: string } = {};

function LangProbe() {
  const { lang, resolvedLang, t } = useConfig();
  observed.lang = lang;
  observed.resolvedLang = resolvedLang;
  observed.text = t('errorBoundaryTitle');
  return null;
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await new Promise(r => setTimeout(r, 0));
  });
}

/**
 * Mounts the provider with the given settings `language` and system
 * language, then lets the startup refresh land.
 */
async function startupWith(language: string | null, systemLanguage: string) {
  vi.stubGlobal('navigator', { language: systemLanguage, languages: [systemLanguage] });
  vi.mocked(api.getSettings).mockResolvedValueOnce({ language } as unknown as Settings);
  render(
    <ConfigProvider>
      <LangProbe />
    </ConfigProvider>,
  );
  await flush();
}

/** This environment's built-in localStorage is non-functional; use an in-memory store. */
function stubLocalStorage() {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => (store.has(key) ? store.get(key)! : null),
    setItem: (key: string, value: string) => { store.set(key, String(value)); },
    removeItem: (key: string) => { store.delete(key); },
  });
}

beforeEach(() => {
  stubLocalStorage();
  observed.lang = undefined;
  observed.resolvedLang = undefined;
  observed.text = undefined;
});

describe('normalizeAppLang', () => {
  it('maps raw language values onto the three app languages', () => {
    expect(normalizeAppLang('en')).toBe('en');
    expect(normalizeAppLang('zh')).toBe('zh');
    expect(normalizeAppLang('auto')).toBe('auto');
    expect(normalizeAppLang('zh-CN')).toBe('zh');
    expect(normalizeAppLang('en-US')).toBe('en');
    expect(normalizeAppLang('fr')).toBe('auto');
    expect(normalizeAppLang('')).toBe('auto');
    expect(normalizeAppLang(null)).toBe('auto');
    expect(normalizeAppLang(undefined)).toBe('auto');
  });
});

describe('ConfigContext language setting', () => {
  it('resolves a region-qualified chinese setting to zh', async () => {
    await startupWith('zh-CN', 'en-US');

    expect(observed.lang).toBe('zh');
    expect(observed.resolvedLang).toBe('zh');
    expect(observed.text).toBe(translations.zh.errorBoundaryTitle);
    expect(localStorage.getItem('repoharbor:lang')).toBe('zh');
  });

  it('treats an unknown setting as auto and follows a chinese system language', async () => {
    await startupWith('fr', 'zh-CN');

    expect(observed.lang).toBe('auto');
    expect(observed.resolvedLang).toBe('zh');
    expect(observed.text).toBe(translations.zh.errorBoundaryTitle);
  });

  it('treats an unknown setting as auto and follows an english system language', async () => {
    await startupWith('fr', 'en-US');

    expect(observed.lang).toBe('auto');
    expect(observed.resolvedLang).toBe('en');
    expect(observed.text).toBe(translations.en.errorBoundaryTitle);
  });

  it('keeps the legal settings unchanged', async () => {
    await startupWith('en', 'zh-CN');
    expect([observed.lang, observed.resolvedLang]).toEqual(['en', 'en']);

    cleanup();
    await startupWith('zh', 'en-US');
    expect([observed.lang, observed.resolvedLang]).toEqual(['zh', 'zh']);

    cleanup();
    await startupWith('auto', 'zh-CN');
    expect([observed.lang, observed.resolvedLang]).toEqual(['auto', 'zh']);
    expect(localStorage.getItem('repoharbor:lang')).toBe('auto');
  });

  it('tolerates a region-qualified value persisted by an older version', async () => {
    localStorage.setItem('repoharbor:lang', 'zh-CN');

    await startupWith(null, 'en-US');

    expect(observed.lang).toBe('zh');
    expect(observed.resolvedLang).toBe('zh');
    expect(observed.text).toBe(translations.zh.errorBoundaryTitle);
  });
});
