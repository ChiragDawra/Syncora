import { useCallback, useEffect, useState } from 'react';
import { heartbeat, leaveBoard, listViewers } from '../api/presence';
import { useLiveEvents } from './useRealtime';

const BEAT_MS = 20000; // the server counts you as viewing for 45 s after each beat

// "Viewing now" on a board: send heartbeats while the page is open, leave on unmount
export default function usePresence(boardId) {
  const [viewers, setViewers] = useState([]);

  const beat = useCallback(() => {
    if (document.visibilityState === 'hidden') return;
    heartbeat(boardId)
      .then((res) => setViewers(res.data.viewers))
      .catch(() => {});
  }, [boardId]);

  useEffect(() => {
    beat();
    const id = setInterval(beat, BEAT_MS);
    document.addEventListener('visibilitychange', beat);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', beat);
      leaveBoard(boardId).catch(() => {});
    };
  }, [boardId, beat]);

  useLiveEvents((event) => {
    if (event.type === 'presence.changed' && event.board === boardId) {
      listViewers(boardId)
        .then((res) => setViewers(res.data.viewers))
        .catch(() => {});
    }
  });

  return viewers;
}
