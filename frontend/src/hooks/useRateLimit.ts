import { useState, useCallback, useRef, useEffect } from 'react';

export function useRateLimit() {
  const [rateLimitedPlatforms, setRateLimitedPlatforms] = useState<Map<string, number>>(new Map());
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const setRateLimit = useCallback((platform: string, retryAfterSeconds: number) => {
    const existing = timersRef.current.get(platform);
    if (existing) clearTimeout(existing);

    setRateLimitedPlatforms(prev => {
      const m = new Map(prev);
      m.set(platform, Date.now() + retryAfterSeconds * 1000);
      return m;
    });

    const timer = setTimeout(() => {
      setRateLimitedPlatforms(prev => {
        const m = new Map(prev);
        m.delete(platform);
        return m;
      });
      timersRef.current.delete(platform);
    }, retryAfterSeconds * 1000);
    timersRef.current.set(platform, timer);
  }, []);

  const isRateLimited = useCallback((platform: string) => {
    const expiry = rateLimitedPlatforms.get(platform);
    if (!expiry) return false;
    if (Date.now() > expiry) {
      setRateLimitedPlatforms(prev => {
        const m = new Map(prev);
        m.delete(platform);
        return m;
      });
      return false;
    }
    return true;
  }, [rateLimitedPlatforms]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach(t => clearTimeout(t));
    };
  }, []);

  return { rateLimitedPlatforms, setRateLimit, isRateLimited };
}
