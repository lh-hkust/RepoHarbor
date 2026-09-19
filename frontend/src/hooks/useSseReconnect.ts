import { useEffect, useRef, useState } from 'react';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';

export type ConnectionState = 'connected' | 'reconnecting' | 'lost';

export interface UseSseReconnectResult {
  connectionState: ConnectionState;
  __internal?: { es: any };
}

export function useSseReconnect(
  url: string,
  onMessage: (data: unknown) => void,
  eventTypes?: string[]
): UseSseReconnectResult {
  const [connectionState, setConnectionState] = useState<ConnectionState>('reconnecting');
  const onMessageRef = useRef(onMessage);
  onMessageRef.current = onMessage;
  const rtsRef = useRef<ReconnectingEventSource | null>(null);
  const connectionStateRef = useRef<ConnectionState>(connectionState);
  connectionStateRef.current = connectionState;

  useEffect(() => {
    const attachListeners = (r: ReconnectingEventSource) => {
      r.on('open', () => setConnectionState('connected'));
      r.on('reconnecting', () => setConnectionState('reconnecting'));
      r.on('lost', () => setConnectionState('lost'));
      r.on('message', (data) => onMessageRef.current(data));
    };

    const rts = new ReconnectingEventSource(url, { eventTypes });
    rtsRef.current = rts;
    attachListeners(rts);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && connectionStateRef.current === 'reconnecting') {
        rtsRef.current?.cleanup();
        const newRts = new ReconnectingEventSource(url, { eventTypes });
        rtsRef.current = newRts;
        attachListeners(newRts);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      rtsRef.current?.cleanup();
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [url, eventTypes]);

  return {
    connectionState,
    __internal: {
      get es(): any {
        return (rtsRef.current as any)?.['es'];
      }
    },
  };
}
