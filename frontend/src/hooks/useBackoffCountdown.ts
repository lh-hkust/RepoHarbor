import { useState, useEffect, useRef } from 'react';
import type { TaskEvent } from '../domain';

export function useBackoffCountdown(taskProgress?: TaskEvent) {
  const isBackoff = taskProgress?.phase === 'backoff';
  const [backoffRemaining, setBackoffRemaining] = useState(0);
  const totalRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!isBackoff || !taskProgress?.total) {
      setBackoffRemaining(0);
      totalRef.current = taskProgress?.total;
      return;
    }
    if (totalRef.current !== taskProgress.total) {
      totalRef.current = taskProgress.total;
      const initial = taskProgress.total;
      setBackoffRemaining(initial);
      const interval = setInterval(() => {
        setBackoffRemaining(prev => {
          if (prev <= 1) {
            clearInterval(interval);
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [isBackoff, taskProgress?.total, taskProgress?.phase]);

  return { isBackoff, backoffRemaining };
}