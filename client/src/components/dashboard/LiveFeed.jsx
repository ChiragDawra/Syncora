import { useEffect, useRef, useState } from 'react';
import { getStreamTicket, wsUrl } from '../../api/realtime';
import { useLiveEvents } from '../../hooks/useRealtime';
import { actorName, describeActivity } from '../../utils/activity';
import { timeAgo } from '../../utils/format';
import Badge from '../common/Badge';

const MAX = 15;
const SHOWN = (type) => ['task.', 'comment.', 'attachment.', 'github.', 'board.', 'member.'].some((p) => type.startsWith(p)) && type !== 'task.reordered';

/**
 * Live activity for one team over its own WebSocket (RFC 6455, /api/realtime/ws).
 * If the socket can't open (for example on Vercel, which has no WebSockets), it falls back
 * to the app's Server-Sent Events stream, so the feed keeps working either way.
 */
export default function LiveFeed({ teamId }) {
  const [items, setItems] = useState([]);
  const [transport, setTransport] = useState('connecting');
  const wsOk = useRef(false);

  const add = (event) => {
    if (event.team !== teamId || !event.type || !SHOWN(event.type)) return;
    setItems((list) => (list.some((x) => x.id === event.id) ? list : [event, ...list].slice(0, MAX)));
  };

  useEffect(() => {
    let ws;
    let pinger;
    let retry;
    let stopped = false;
    let failures = 0;

    const open = async () => {
      try {
        const res = await getStreamTicket();
        if (stopped) return;
        ws = new WebSocket(wsUrl(res.data.ticket));
      } catch {
        return giveUp();
      }
      const timer = setTimeout(() => ws.readyState !== WebSocket.OPEN && ws.close(), 5000);
      ws.onmessage = (msg) => {
        let event;
        try {
          event = JSON.parse(msg.data);
        } catch {
          return;
        }
        if (event.type === 'ready') {
          clearTimeout(timer);
          failures = 0;
          wsOk.current = true;
          setTransport('websocket');
          clearInterval(pinger);
          pinger = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ type: 'ping' })), 25000);
          return;
        }
        if (event.type !== 'pong') add(event);
      };
      ws.onclose = () => {
        clearTimeout(timer);
        clearInterval(pinger);
        wsOk.current = false;
        if (stopped) return;
        failures += 1;
        if (failures >= 3) return giveUp();
        setTransport('connecting');
        retry = setTimeout(open, 1000 * failures); // a new ticket each time: the old one has expired
      };
    };
    const giveUp = () => {
      wsOk.current = false;
      if (!stopped) setTransport('sse');
    };

    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      clearInterval(pinger);
      if (ws) ws.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teamId]);

  // Fallback: the shared SSE stream, used only while the socket is down
  useLiveEvents((event) => {
    if (!wsOk.current) add(event);
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>Newest first, as it happens</span>
        <Badge tone={transport === 'websocket' ? 'green' : transport === 'sse' ? 'sky' : 'slate'} pill>
          {transport === 'websocket' ? 'WebSocket' : transport === 'sse' ? 'SSE fallback' : 'Connecting'}
        </Badge>
      </div>
      {items.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">Waiting for activity. Move a task or run the GitHub demo to see it here.</p>
      ) : (
        <ul className="divide-y divide-slate-100">
          {items.map((e) => (
            <li key={e.id} className="flex items-baseline justify-between gap-3 py-2 text-sm">
              <span className="min-w-0 text-slate-700">
                <span className="font-medium text-slate-900">{actorName({ ...e, action: e.type })}</span> {describeActivity({ action: e.type, meta: e.meta })}
              </span>
              <span className="shrink-0 text-xs text-slate-400">{timeAgo(e.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
