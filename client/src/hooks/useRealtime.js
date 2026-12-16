import { useContext, useEffect, useRef } from 'react';
import { RealtimeContext } from '../context/RealtimeContext';

export function useRealtimeStatus() {
  return useContext(RealtimeContext)?.status || 'off';
}

/**
 * Run handler(event) for every live event. The handler can change on every render;
 * the subscription stays the same, so no events are lost between renders.
 */
export function useLiveEvents(handler) {
  const ctx = useContext(RealtimeContext);
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => ctx?.subscribe((e) => ref.current(e)), [ctx]);
}
