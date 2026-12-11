import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TOURS_ENABLED_KEY,
  areToursEnabled,
  getSeenTourVersion,
  markTourSeen,
  resetTours,
  setToursEnabled,
  tourSeenVersionKey,
} from '../tours/tourStorage';

/** A Storage backed by a Map, so the suite does not depend on the environment's localStorage. */
function createMemoryStorage() {
  const entries = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return entries.size;
    },
    key: (index: number) => [...entries.keys()][index] ?? null,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, String(value));
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
    clear: () => {
      entries.clear();
    },
  };
  return { storage, entries };
}

/** A Storage whose every member throws, as when a browser denies site data. */
function createThrowingStorage() {
  const deny = () => {
    throw new Error('Storage is denied');
  };
  const getItem = vi.fn(deny);
  const setItem = vi.fn(deny);
  const removeItem = vi.fn(deny);
  const storage: Storage = {
    getItem,
    setItem,
    removeItem,
    key: vi.fn(deny),
    clear: vi.fn(deny),
    get length(): number {
      throw new Error('Storage is denied');
    },
  };
  return { storage, getItem, setItem, removeItem };
}

describe('tourStorage', () => {
  let storage: Storage;
  let entries: Map<string, string>;

  beforeEach(() => {
    ({ storage, entries } = createMemoryStorage());
    // test-setup.ts removes the stub again after every test.
    vi.stubGlobal('localStorage', storage);
  });

  describe('keys', () => {
    it('keeps every record under the repoharbor: namespace', () => {
      expect(TOURS_ENABLED_KEY).toBe('repoharbor:toursEnabled');
      expect(tourSeenVersionKey('tour-example')).toBe('repoharbor:tour:tour-example');
    });
  });

  describe('getSeenTourVersion / markTourSeen', () => {
    it('returns 0 for a tour that was never seen', () => {
      expect(getSeenTourVersion('tour-a')).toBe(0);
    });

    it('reads back the version written by markTourSeen', () => {
      markTourSeen('tour-a', 2);

      expect(getSeenTourVersion('tour-a')).toBe(2);
      expect(entries.get('repoharbor:tour:tour-a')).toBe('2');
    });

    it('keeps a separate record per tour', () => {
      markTourSeen('tour-a', 1);

      expect(getSeenTourVersion('tour-b')).toBe(0);
    });

    it('keeps the latest version when a tour is seen again', () => {
      markTourSeen('tour-a', 1);
      markTourSeen('tour-a', 3);

      expect(getSeenTourVersion('tour-a')).toBe(3);
    });

    it.each(['', 'not-a-number', 'NaN', 'Infinity', '-1', '1.5', 'v2'])(
      'treats the corrupted stored value %j as never seen',
      (raw) => {
        entries.set(tourSeenVersionKey('tour-a'), raw);

        expect(getSeenTourVersion('tour-a')).toBe(0);
      },
    );

    it('does not let an unusable version replace a valid record', () => {
      markTourSeen('tour-a', 2);
      markTourSeen('tour-a', Number.NaN);
      markTourSeen('tour-a', -1);
      markTourSeen('tour-a', 1.5);

      expect(getSeenTourVersion('tour-a')).toBe(2);
    });
  });

  describe('areToursEnabled / setToursEnabled', () => {
    it('is enabled by default', () => {
      expect(areToursEnabled()).toBe(true);
    });

    it('stays off after being turned off until it is turned on again', () => {
      setToursEnabled(false);
      expect(areToursEnabled()).toBe(false);
      expect(entries.get(TOURS_ENABLED_KEY)).toBe('false');

      setToursEnabled(true);
      expect(areToursEnabled()).toBe(true);
    });

    it.each(['', 'true', 'TRUE', '0', 'no', 'off'])(
      'is not disabled by the stored value %j',
      (raw) => {
        entries.set(TOURS_ENABLED_KEY, raw);

        expect(areToursEnabled()).toBe(true);
      },
    );
  });

  describe('resetTours', () => {
    it('forgets every seen tour and turns tours back on', () => {
      markTourSeen('tour-a', 1);
      markTourSeen('tour-b', 4);
      setToursEnabled(false);

      resetTours();

      expect(getSeenTourVersion('tour-a')).toBe(0);
      expect(getSeenTourVersion('tour-b')).toBe(0);
      expect(entries.has(tourSeenVersionKey('tour-a'))).toBe(false);
      expect(entries.has(tourSeenVersionKey('tour-b'))).toBe(false);
      expect(areToursEnabled()).toBe(true);
    });

    it('also forgets tours that are no longer registered', () => {
      entries.set('repoharbor:tour:removed-in-an-old-release', '7');

      resetTours();

      expect(entries.has('repoharbor:tour:removed-in-an-old-release')).toBe(false);
    });

    it('leaves every other record untouched', () => {
      const untouched = new Map([
        ['repoharbor:sidebar-collapsed', 'true'],
        ['repoharbor:lang', 'zh'],
        ['repoharbor:checklistDismissed', 'true'],
        ['repoharbor:tours:note', 'keep'],
        ['repoharbor:tour', 'keep'],
        ['lang', 'en'],
      ]);
      for (const [key, value] of untouched) entries.set(key, value);
      markTourSeen('tour-a', 1);

      resetTours();

      // The tours switch is the only record allowed to change: resetTours turns it back on.
      const remaining = new Map([...entries].filter(([key]) => key !== TOURS_ENABLED_KEY));
      expect([...remaining]).toEqual([...untouched]);
    });
  });

  describe('when storage is unavailable', () => {
    it('treats a tour as never seen when reading throws', () => {
      const throwing = createThrowingStorage();
      vi.stubGlobal('localStorage', throwing.storage);

      expect(getSeenTourVersion('tour-a')).toBe(0);
      expect(throwing.getItem).toHaveBeenCalledWith('repoharbor:tour:tour-a');
    });

    it('keeps tours enabled when reading throws', () => {
      const throwing = createThrowingStorage();
      vi.stubGlobal('localStorage', throwing.storage);

      expect(areToursEnabled()).toBe(true);
    });

    it('does not throw when writing fails', () => {
      const throwing = createThrowingStorage();
      vi.stubGlobal('localStorage', throwing.storage);

      expect(() => markTourSeen('tour-a', 1)).not.toThrow();
      expect(() => setToursEnabled(false)).not.toThrow();
      expect(() => resetTours()).not.toThrow();
      expect(throwing.setItem).toHaveBeenCalledWith('repoharbor:tour:tour-a', '1');
    });

    it('falls back to the defaults when there is no storage at all', () => {
      vi.stubGlobal('localStorage', undefined);

      expect(localStorage).toBeUndefined();
      expect(getSeenTourVersion('tour-a')).toBe(0);
      expect(areToursEnabled()).toBe(true);
      expect(() => markTourSeen('tour-a', 1)).not.toThrow();
      expect(() => resetTours()).not.toThrow();
    });
  });
});
