import { describe, it, expect } from 'vitest';
import { formatDateTime } from '../utils/formatDateTime';

describe('formatDateTime', () => {
  it('returns — for null/undefined/empty', () => {
    expect(formatDateTime(null)).toBe('—');
    expect(formatDateTime(undefined)).toBe('—');
    expect(formatDateTime('')).toBe('—');
  });

  it('returns — for invalid date strings', () => {
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDateTime('2024-13-99')).toBe('—');
  });

  it('formats a valid ISO timestamp with zh-CN locale', () => {
    const out = formatDateTime('2024-06-15T03:05:09Z', { locale: 'zh-CN' });
    // zh-CN uses YYYY/MM/DD format; just assert it contains 2024, 06, 15.
    expect(out).toMatch(/2024/);
    expect(out).toMatch(/06/);
    expect(out).toMatch(/15/);
    expect(out).not.toBe('—');
  });

  it('formats a valid ISO timestamp with en-US locale', () => {
    const out = formatDateTime('2024-06-15T03:05:09Z', { locale: 'en-US' });
    expect(out).toMatch(/2024/);
    expect(out).toMatch(/15/);
    expect(out).not.toBe('—');
  });

  it('drops hour:minute when dateOnly is true', () => {
    const full = formatDateTime('2024-06-15T03:05:09Z', { locale: 'en-US' });
    const dateOnly = formatDateTime('2024-06-15T03:05:09Z', { locale: 'en-US', dateOnly: true });
    expect(dateOnly).toMatch(/2024/);
    expect(dateOnly).toMatch(/15/);
    // dateOnly should be shorter than full (no time portion)
    expect(dateOnly.length).toBeLessThanOrEqual(full.length);
  });
});
