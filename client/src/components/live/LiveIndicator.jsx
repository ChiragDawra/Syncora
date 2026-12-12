import { useRealtimeStatus } from '../../hooks/useRealtime';

const LOOK = {
  live: { dot: 'bg-emerald-500', text: 'Live', title: 'Changes from teammates appear instantly' },
  connecting: { dot: 'bg-amber-400', text: 'Connecting', title: 'Opening the live connection' },
  reconnecting: { dot: 'bg-amber-400', text: 'Reconnecting', title: 'Connection dropped, trying again' },
  off: { dot: 'bg-slate-300', text: 'Offline', title: 'Live updates are off' },
};

// Small "Live" pill: shows whether the Server-Sent Events connection is open
export default function LiveIndicator({ className = '' }) {
  const status = useRealtimeStatus();
  const look = LOOK[status] || LOOK.off;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 ${className}`} title={look.title} role="status" aria-live="polite">
      <span className="relative flex h-2 w-2">
        {status === 'live' && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />}
        <span className={`relative inline-flex h-2 w-2 rounded-full ${look.dot}`} />
      </span>
      {look.text}
    </span>
  );
}
