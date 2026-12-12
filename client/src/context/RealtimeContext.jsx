import { createContext, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useAuth from '../hooks/useAuth';
import { getStreamTicket, streamUrl } from '../api/realtime';

export const RealtimeContext = createContext(null);

const BACKOFF_MS = [1000, 2000, 4000, 8000, 15000];

/**
 * One live connection per logged-in tab (Server-Sent Events via EventSource).
 * status: off | connecting | live | reconnecting
 * Components call subscribe(fn) through the useLiveEvents hook. After a reconnect every
 * subscriber gets { type: 'resync' }, so pages reload anything they may have missed.
 */
export function RealtimeProvider({ children }) {
  const { status: authStatus } = useAuth();
  const [status, setStatus] = useState('off');
  const listeners = useRef(new Set());

  const emit = useCallback((event) => {
    listeners.current.forEach((fn) => {
      try {
        fn(event);
      } catch {
        /* one broken listener must not stop the others */
      }
    });
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      setStatus('off');
      return undefined;
    }
    let source = null;
    let timer = null;
    let attempt = 0;
    let stopped = false;
    let everConnected = false;

    const retry = () => {
      if (stopped) return;
      setStatus('reconnecting');
      timer = setTimeout(connect, BACKOFF_MS[Math.min(attempt, BACKOFF_MS.length - 1)]);
      attempt += 1;
    };

    async function connect() {
      if (stopped) return;
      if (!everConnected) setStatus('connecting');
      try {
        const res = await getStreamTicket(); // a 401 here logs out through the Axios interceptor
        if (stopped) return;
        source = new EventSource(streamUrl(res.data.ticket));
      } catch {
        retry();
        return;
      }
      source.onmessage = (msg) => {
        let event;
        try {
          event = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (event.type === 'ready') {
          if (everConnected) emit({ type: 'resync' });
          everConnected = true;
          attempt = 0;
          setStatus('live');
          return;
        }
        emit(event);
      };
      // the browser's own retry would reuse the expired ticket, so close and get a fresh one
      source.onerror = () => {
        source.close();
        source = null;
        retry();
      };
    }

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      source?.close();
    };
  }, [authStatus, emit]);

  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  const value = useMemo(() => ({ status, subscribe }), [status, subscribe]);
  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}
