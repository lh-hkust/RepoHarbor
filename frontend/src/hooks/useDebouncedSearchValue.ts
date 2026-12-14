import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Debounced write-back for a URL-backed search text (call-side companion to
 * `useUrlState`, which stays the single source of truth for filtering).
 * The input is controlled by a local value so typing echoes instantly, while
 * the URL is written only once typing has paused for `delayMs` — the list no
 * longer re-filters on every keystroke. An empty value (clearing the box)
 * flushes immediately: empty is a terminal state, not a transition. External
 * URL changes (back/forward, deep links) sync back into the local value and
 * drop any pending write, so a stale query cannot overwrite them, and
 * unmounting the view drops the pending write entirely.
 */
export function useDebouncedSearchValue(
  urlValue: string,
  writeToUrl: (value: string) => void,
  options?: { delayMs?: number }
): [string, (value: string) => void] {
  const delayMs = options?.delayMs ?? 300;
  const [localValue, setLocalValue] = useState(urlValue);
  // Latest-ref so callers may pass an inline closure over their stable
  // `update` without its identity becoming an effect dependency.
  const writeRef = useRef(writeToUrl);
  writeRef.current = writeToUrl;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  // Unmount drops the pending write: the URL keeps whatever it already had.
  useEffect(() => clearTimer, [clearTimer]);

  // The URL value wins over a pending write: a back/forward or deep-link
  // change re-syncs the local value and cancels the queued keystrokes. After
  // the hook's own write the values already match, so this is a no-op there.
  useEffect(() => {
    clearTimer();
    setLocalValue(urlValue);
  }, [urlValue, clearTimer]);

  const setValue = useCallback((value: string) => {
    setLocalValue(value);
    clearTimer();
    if (value === '') {
      // Clearing is a terminal state: write now instead of waiting out the
      // debounce window.
      writeRef.current('');
      return;
    }
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      writeRef.current(value);
    }, delayMs);
  }, [clearTimer, delayMs]);

  return [localValue, setValue];
}
