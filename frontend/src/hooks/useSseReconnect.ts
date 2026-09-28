import { useEffect, useRef, useState } from 'react';
import { ReconnectingEventSource } from '../utils/reconnectingEventSource';

export type ConnectionState = 'connected' | 'reconnecting' | 'lost' | 'paused';

export interface UseSseReconnectResult {
  connectionState: ConnectionState;
  __internal?: { es: unknown };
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
    const hasReceivedMessage = { current: false };

    const attachListeners = (r: ReconnectingEventSource) => {
      r.on('open', () => {
        hasReceivedMessage.current = true;
        setConnectionState('connected');
      });
      r.on('reconnecting', () => {
        hasReceivedMessage.current = false;
        setConnectionState('reconnecting');
      });
      r.on('lost', () => setConnectionState('lost'));
      r.on('paused', () => setConnectionState('paused'));
      r.on('message', (data) => {
        if (!hasReceivedMessage.current) {
          hasReceivedMessage.current = true;
          setConnectionState('connected');
        }
        onMessageRef.current(data);
      });
    };

    const rts = new ReconnectingEventSource(url, { eventTypes });
    rtsRef.current = rts;
    attachListeners(rts);

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && connectionStateRef.current === 'reconnecting') {
        rtsRef.current?.reconnectNow();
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
      get es(): unknown {
        return (rtsRef.current as unknown as { es?: unknown })?.es;
      }
    },
  };
}
