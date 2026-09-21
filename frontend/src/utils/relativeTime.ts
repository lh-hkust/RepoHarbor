import type { TranslationKey } from '../i18n';

export function formatRelativeTime(
  date: string | null | undefined,
  t: (key: TranslationKey) => string,
): string | null {
  if (!date) return null;

  const now = Date.now();
  const then = new Date(date).getTime();

  if (isNaN(then)) return null;

  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);
  const diffWeek = Math.floor(diffDay / 7);

  if (diffSec < 60) return t('justNow');
  if (diffMin < 60) return t('minutesAgo').replace('{n}', String(diffMin));
  if (diffHour < 24) return t('hoursAgo').replace('{n}', String(diffHour));
  if (diffDay < 7) return t('daysAgo').replace('{n}', String(diffDay));
  if (diffWeek < 4) return t('weeksAgo').replace('{n}', String(diffWeek));
  return new Date(date).toLocaleDateString();
}
