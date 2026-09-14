import { CacheProvider } from '@emotion/react';
import createCache from '@emotion/cache';
import type { ReactNode } from 'react';

const emotionCache = createCache({
  key: 'mui',
  insertionPoint: document.getElementById('emotion-insertion-point') ?? undefined,
});

export function EmotionCacheProvider({ children }: { children: ReactNode }) {
  return <CacheProvider value={emotionCache}>{children}</CacheProvider>;
}
