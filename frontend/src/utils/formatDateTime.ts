/**
 * Formats an ISO timestamp for display with a stable, locale-aware pattern.
 *
 * Returns `'—'` for null/undefined/empty/invalid input so callers never render
 * a bare `Invalid Date` string. The default pattern is year-month-day plus
 * hour:minute; pass `dateOnly` to drop the time portion.
 *
 * Replaces the bare `new Date(...).toLocaleString()` calls scattered across
 * the list views (D-29) with a single consistent formatter that also handles
 * empty values.
 */
export function formatDateTime(
  iso: string | null | undefined,
  opts?: { locale?: string; dateOnly?: boolean },
): string {
  if (iso === null || iso === undefined || iso === '') return '—';
  const date = new Date(iso);
  const time = date.getTime();
  if (!Number.isFinite(time)) return '—';
  const locale = opts?.locale ?? undefined;
  const options: Intl.DateTimeFormatOptions = opts?.dateOnly
    ? { year: 'numeric', month: '2-digit', day: '2-digit' }
    : { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
  return date.toLocaleString(locale, options);
}
