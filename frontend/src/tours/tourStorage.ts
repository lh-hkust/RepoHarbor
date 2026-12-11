/**
 * Persistence for versioned feature tours.
 *
 * Every record lives under the `repoharbor:` namespace: one entry per tour
 * holding the highest version the user has seen, plus one switch that turns
 * all automatic tours off. Storage is best effort: browsers may deny it
 * (privacy mode, blocked site data, exhausted quota), so reading falls back
 * to "never seen / tours enabled" and writing fails silently instead of
 * breaking the page.
 */

const TOUR_SEEN_KEY_PREFIX = 'repoharbor:tour:';

/** Key of the switch that turns all automatic tours off. */
export const TOURS_ENABLED_KEY = 'repoharbor:toursEnabled';

/** Key holding the highest version of tour `id` the user has seen. */
export function tourSeenVersionKey(id: string): string {
  return TOUR_SEEN_KEY_PREFIX + id;
}

/** A version is usable only as a non-negative integer; anything else counts as never seen. */
function parseVersion(raw: string | null): number {
  if (raw === null) return 0;
  const version = Number(raw);
  return Number.isSafeInteger(version) && version >= 0 ? version : 0;
}

/**
 * Returns the highest version of tour `id` the user has seen, or 0 when the
 * tour was never seen, the stored value is corrupted or storage is unavailable.
 */
export function getSeenTourVersion(id: string): number {
  try {
    return parseVersion(localStorage.getItem(tourSeenVersionKey(id)));
  } catch {
    return 0;
  }
}

/** Records that the user has seen `version` of tour `id`; fails silently. */
export function markTourSeen(id: string, version: number): void {
  // Store only what parseVersion accepts, so a bad version never replaces a
  // valid record with one that reads back as "never seen".
  if (!Number.isSafeInteger(version) || version < 0) return;
  try {
    localStorage.setItem(tourSeenVersionKey(id), String(version));
  } catch {
    // Without storage the tour simply stays due.
  }
}

/** Returns true unless the user turned all automatic tours off. */
export function areToursEnabled(): boolean {
  try {
    return localStorage.getItem(TOURS_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

/** Turns all automatic tours on or off; fails silently. */
export function setToursEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(TOURS_ENABLED_KEY, String(enabled));
  } catch {
    // Nothing else can be done when the choice cannot be persisted.
  }
}

/** Forgets every tour the user has seen and turns automatic tours back on. */
export function resetTours(): void {
  try {
    const store = localStorage;
    const seenKeys: string[] = [];
    // Collect first: removing entries while walking them by index skips keys.
    for (let i = 0; i < store.length; i += 1) {
      const key = store.key(i);
      if (key !== null && key.startsWith(TOUR_SEEN_KEY_PREFIX)) seenKeys.push(key);
    }
    for (const key of seenKeys) store.removeItem(key);
  } catch {
    // Without storage there is nothing to forget.
  }
  setToursEnabled(true);
}
