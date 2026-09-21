import { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import { logger } from '../utils/logger';

export type PathStatus = 'idle' | 'validating' | 'valid' | 'invalid' | 'drive_not_exist' | 'non_empty';

export function usePathValidation(path: string): { status: PathStatus; validating: boolean } {
  const [status, setStatus] = useState<PathStatus>('idle');
  const [validating, setValidating] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;

    if (!path || path.length < 2) {
      setStatus('idle');
      setValidating(false);
      return;
    }

    if (timerRef.current) clearTimeout(timerRef.current);

    timerRef.current = setTimeout(async () => {
      if (cancelledRef.current) return;
      setStatus('validating');
      setValidating(true);
      try {
        const result = await api.systemValidate(path);
        if (cancelledRef.current) return;
        if (!result.exists) {
          const driveMatch = path.match(/^([A-Za-z]:)[\\/]/);
          if (driveMatch) {
            try {
              await api.systemBrowse(driveMatch[1] + '\\');
              if (cancelledRef.current) return;
              setStatus('idle');
            } catch {
              if (cancelledRef.current) return;
              setStatus('drive_not_exist');
            }
          } else {
            setStatus('idle');
          }
          setValidating(false);
          return;
        }
        if (!result.is_dir) {
          setStatus('invalid');
          setValidating(false);
          return;
        }
        const entries = await api.systemBrowse(path);
        if (cancelledRef.current) return;
        setStatus(entries.length > 0 ? 'non_empty' : 'valid');
      } catch (e) {
        if (cancelledRef.current) return;
        logger.warn('usePathValidation: validation failed:', e);
        setStatus(/^[A-Za-z]:[\\/]/.test(path) ? 'drive_not_exist' : 'invalid');
      }
      if (!cancelledRef.current) setValidating(false);
    }, 500);

    return () => {
      cancelledRef.current = true;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [path]);

  return { status, validating };
}
