/**
 * Tests of the pure functions exposed by the pairing page script.
 *
 * The pairing page is a static IIFE loaded with `<script src>`, so the test
 * loads the file text, evaluates it in a minimal `window` shim, and checks
 * the pure functions the IIFE attaches to `window.__pairing`.
 */
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PAIRING_JS_PATH = join(
  __dirname,
  '..',
  '..',
  '..',
  'crates',
  'server',
  'src',
  'lan',
  'assets',
  'pairing.js',
);

interface PairingExports {
  parseSecChUaBrand: (s: string | null) => { name: string; version: string | null } | null;
  readUserAgentDataBrands: (data: { brands?: { brand: string; version: string }[] } | null) => { name: string; version: string | null } | null;
  parseBrowserFromUserAgent: (ua: string) => { name: string; version: string | null } | null;
  parseMajorVersion: (rest: string) => string | null;
  parseOs: (platform: string | null, ua: string) => string | null;
  buildDefaultDeviceName: (browser: string | null, os: string | null) => string | null;
  DEVICE_NAME_STORAGE_KEY: string;
}

function loadPairingExports(): PairingExports {
  const source = readFileSync(PAIRING_JS_PATH, 'utf-8');
  // A minimal `window` and `document` and `navigator` shim so the IIFE
  // runs without a browser.
  const noop = () => {};
  const shim: Record<string, unknown> = {
    localStorage: {
      getItem: () => null,
      setItem: noop,
    },
    navigator: {
      userAgent: '',
      userAgentData: {},
    },
    location: { origin: 'https://localhost', href: '', search: '' },
  };
  // `eval` in a function scope that has `window`, `document`, `navigator`
  // defined as locals, so the IIFE sees them.
  const fakeElement = {
    value: '',
    disabled: false,
    addEventListener: noop,
  };
  const fn = new Function(
    'window',
    'document',
    'navigator',
    'localStorage',
    'location',
    source + '\nreturn window.__pairing;',
  );
  const result = fn(
    shim,
    {
      getElementById: () => fakeElement,
      addEventListener: noop,
    },
    shim.navigator,
    shim.localStorage,
    shim.location,
  );
  return result as PairingExports;
}

describe('pairing.js pure functions', () => {
  let p: PairingExports;
  beforeAll(() => {
    p = loadPairingExports();
  });

  describe('parseBrowserFromUserAgent', () => {
    it('parses Microsoft Edge from Edg/ token', () => {
      const ua =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 Edg/120.0.0.0';
      expect(p.parseBrowserFromUserAgent(ua)).toEqual({
        name: 'Microsoft Edge',
        version: '120',
      });
    });

    it('parses Google Chrome from Chrome/ token', () => {
      const ua =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
      expect(p.parseBrowserFromUserAgent(ua)).toEqual({
        name: 'Google Chrome',
        version: '120',
      });
    });

    it('parses Firefox before Chrome (compatibility token)', () => {
      const ua = 'Mozilla/5.0 (Windows NT 10.0; rv:121.0) Gecko/20100101 Firefox/121.0';
      expect(p.parseBrowserFromUserAgent(ua)).toEqual({
        name: 'Mozilla Firefox',
        version: '121',
      });
    });

    it('parses Safari from Version/ token', () => {
      const ua =
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15';
      expect(p.parseBrowserFromUserAgent(ua)).toEqual({
        name: 'Safari',
        version: '17',
      });
    });

    it('parses Opera from OPR/ token', () => {
      const ua =
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36 OPR/106.0.0.0';
      expect(p.parseBrowserFromUserAgent(ua)).toEqual({
        name: 'Opera',
        version: '106',
      });
    });

    it('returns null for an unknown UA', () => {
      expect(p.parseBrowserFromUserAgent('curl/8.0')).toBeNull();
    });
  });

  describe('parseOs', () => {
    it('parses Windows from User-Agent', () => {
      expect(p.parseOs(null, 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe('Windows');
    });

    it('parses macOS from User-Agent', () => {
      expect(p.parseOs(null, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)')).toBe('macOS');
    });

    it('parses Android from User-Agent', () => {
      expect(p.parseOs(null, 'Mozilla/5.0 (Linux; Android 14; Pixel 8)')).toBe('Android');
    });

    it('parses iOS from User-Agent', () => {
      expect(p.parseOs(null, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2)')).toBe('iOS');
    });

    it('parses iPadOS before macOS', () => {
      expect(
        p.parseOs(null, 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.2 Safari/605.1.15 iPad'),
      ).toBe('iPadOS');
    });

    it('uses Sec-CH-UA-Platform when present', () => {
      expect(p.parseOs('"Windows"', 'Mozilla/5.0 (X11; Linux)')).toBe('Windows');
    });

    it('returns null for unknown OS', () => {
      expect(p.parseOs(null, 'curl/8.0')).toBeNull();
    });
  });

  describe('buildDefaultDeviceName', () => {
    it('combines browser and OS with a middle dot', () => {
      expect(p.buildDefaultDeviceName('Microsoft Edge', 'Windows')).toBe(
        'Microsoft Edge · Windows',
      );
    });

    it('returns browser only when OS is null', () => {
      expect(p.buildDefaultDeviceName('Google Chrome', null)).toBe('Google Chrome');
    });

    it('returns OS device when browser is null', () => {
      expect(p.buildDefaultDeviceName(null, 'Android')).toBe('Android device');
    });

    it('returns null when both are null', () => {
      expect(p.buildDefaultDeviceName(null, null)).toBeNull();
    });
  });

  describe('parseSecChUaBrand', () => {
    it('skips Not.A/Brand placeholder and returns brand with version', () => {
      const header = '"Not.A/Brand";v="8", "Google Chrome";v="120"';
      expect(p.parseSecChUaBrand(header)).toEqual({ name: 'Google Chrome', version: '120' });
    });

    it('prefers a real brand over Chromium regardless of order', () => {
      // Chrome shuffles the brand order; Chromium first, real brand last.
      const header =
        '"Chromium";v="131", "Not_A Brand";v="8", "Microsoft Edge";v="131"';
      expect(p.parseSecChUaBrand(header)).toEqual({ name: 'Microsoft Edge', version: '131' });
    });

    it('falls back to Chromium when no other real brand exists', () => {
      const header = '"Not_A Brand";v="8", "Chromium";v="120"';
      expect(p.parseSecChUaBrand(header)).toEqual({ name: 'Chromium', version: '120' });
    });

    it('returns null for an empty string', () => {
      expect(p.parseSecChUaBrand('')).toBeNull();
    });
  });

  describe('readUserAgentDataBrands', () => {
    it('reads brands from navigator.userAgentData', () => {
      const data = {
        brands: [
          { brand: 'Not_A Brand', version: '8' },
          { brand: 'Chromium', version: '131' },
          { brand: 'Microsoft Edge', version: '131' },
        ],
      };
      expect(p.readUserAgentDataBrands(data)).toEqual({ name: 'Microsoft Edge', version: '131' });
    });

    it('returns null when brands is missing', () => {
      expect(p.readUserAgentDataBrands({})).toBeNull();
      expect(p.readUserAgentDataBrands(null)).toBeNull();
    });
  });

  it('exposes the storage key', () => {
    expect(p.DEVICE_NAME_STORAGE_KEY).toBe('repoharbor.lan.deviceName');
  });
});
