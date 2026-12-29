import { useCallback, useState } from 'react';

/**
 * Persisted sort preference for a list view.
 *
 * The hook reads the last sort the user chose for a list (keyed by
 * `storageKey`, e.g. `repoharbor:repoListSort`) from `localStorage` once on
 * mount and writes it back whenever the sort changes. The stored shape is
 * `{"by": T, "order": "asc" | "desc"}`. Any parse failure, storage
 * unavailability, or missing value falls back silently to the supplied
 * defaults — the hook never throws.
 *
 * Returns a tuple matching `useState`: the current sort and a setter that
 * accepts either a `(by, order)` pair (the common toggle/switch case) or a
 * plain function updater receiving the previous sort.
 */
export interface SortPreference<T extends string> {
  by: T;
  order: 'asc' | 'desc';
}

export type SetSortPreference<T extends string> = (
  updater: SortPreference<T> | ((prev: SortPreference<T>) => SortPreference<T>),
) => void;

function readStored<T extends string>(
  storageKey: string,
  defaultBy: T,
  defaultOrder: 'asc' | 'desc',
): SortPreference<T> {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SortPreference<T>>;
      if (
        parsed &&
        typeof parsed.by === 'string' &&
        (parsed.order === 'asc' || parsed.order === 'desc')
      ) {
        return { by: parsed.by as T, order: parsed.order };
      }
    }
  } catch {
    // localStorage unavailable or JSON malformed: fall back silently.
  }
  return { by: defaultBy, order: defaultOrder };
}

function writeStored<T extends string>(storageKey: string, value: SortPreference<T>): void {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(value));
  } catch {
    // Storage full or unavailable: the sort still works in-session.
  }
}

export function useSortPreference<T extends string>(
  storageKey: string,
  defaultBy: T,
  defaultOrder: 'asc' | 'desc',
): [SortPreference<T>, SetSortPreference<T>] {
  const [preference, setPreference] = useState<SortPreference<T>>(() =>
    readStored(storageKey, defaultBy, defaultOrder),
  );

  const setSortPreference = useCallback<SetSortPreference<T>>(
    (updater) => {
      setPreference((prev) => {
        const next =
          typeof updater === 'function'
            ? (updater as (p: SortPreference<T>) => SortPreference<T>)(prev)
            : updater;
        writeStored(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );

  return [preference, setSortPreference];
}
