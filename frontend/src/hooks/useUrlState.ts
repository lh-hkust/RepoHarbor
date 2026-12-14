import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';

export function useUrlState<T extends Record<string, string | null>>(
  defaults: T,
  options?: { prefix?: string }
): [T, (updates: Partial<T>, navOptions?: { replace?: boolean }) => void] {
  const [searchParams, setSearchParams] = useSearchParams();
  const prefix = options?.prefix ?? '';

  const state = useMemo(() => {
    const result = {} as T;
    for (const key of Object.keys(defaults)) {
      const paramKey = prefix ? `${prefix}.${key}` : key;
      result[key as keyof T] = (searchParams.get(paramKey) ?? defaults[key as keyof T]) as T[keyof T];
    }
    return result;
  }, [searchParams, defaults, prefix]);

  const update = useCallback((updates: Partial<T>, navOptions?: { replace?: boolean }) => {
    setSearchParams(prev => {
      const next = new URLSearchParams(prev);
      for (const [key, value] of Object.entries(updates)) {
        const paramKey = prefix ? `${prefix}.${key}` : key;
        if (value === null || value === undefined || value === '') {
          next.delete(paramKey);
        } else {
          next.set(paramKey, String(value));
        }
      }
      return next;
    }, navOptions?.replace ? { replace: true } : undefined);
  }, [setSearchParams, prefix]);

  return [state, update];
}
