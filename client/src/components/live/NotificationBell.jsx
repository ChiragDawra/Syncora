import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import useNotifications from '../../hooks/useNotifications';
import { VERBS } from '../../context/NotificationContext';
import { timeAgo } from '../../utils/format';
import Avatar from '../common/Avatar';
import Icon from '../common/Icon';
import Spinner from '../common/Spinner';

// Bell with unread count; the panel lists the latest notifications. Clicking one opens the task.
export default function NotificationBell({ align = 'left', className = '' }) {
  const { items, unread, loading, error, markRead, markAllRead, reload } = useNotifications();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const openItem = (n) => {
    if (!n.read) markRead(n._id);
    setOpen(false);
    const boardId = n.board?._id || n.board;
    if (boardId && n.task) navigate(`/boards/${boardId}/tasks/${n.task}`);
    else if (boardId) navigate(`/boards/${boardId}`);
  };

  return (
    <div ref={ref} className={`relative ${className}`}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-white hover:text-ink"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
      >
        <Icon name="bell" className="h-[18px] w-[18px]" />
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-semibold leading-none text-white">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          className={`absolute top-full z-50 mt-2 w-[min(22rem,calc(100vw-1rem))] overflow-hidden rounded-xl border border-line bg-white shadow-dialog ${align === 'right' ? 'right-0' : 'left-0'}`}
          role="dialog"
          aria-label="Notifications"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5">
            <span className="text-sm font-semibold text-ink">Notifications</span>
            {unread > 0 && (
              <button type="button" onClick={markAllRead} className="text-xs font-medium text-indigo-600 hover:underline">
                Mark all read
              </button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {loading && (
              <div className="flex justify-center py-8">
                <Spinner />
              </div>
            )}
            {!loading && error && (
              <p className="px-4 py-6 text-center text-sm text-slate-500">
                Could not load notifications.{' '}
                <button type="button" onClick={reload} className="font-medium text-indigo-600 hover:underline">
                  Try again
                </button>
              </p>
            )}
            {!loading && !error && items.length === 0 && (
              <p className="px-4 py-8 text-center text-sm text-slate-500">You are all caught up. Assignments and @mentions show up here.</p>
            )}
            {!loading &&
              items.map((n) => (
                <button
                  key={n._id}
                  type="button"
                  onClick={() => openItem(n)}
                  className={`flex w-full items-start gap-3 border-b border-line px-4 py-3 text-left last:border-0 hover:bg-sunken ${n.read ? '' : 'bg-indigo-50/50'}`}
                >
                  <Avatar user={n.actor} size="sm" className="mt-0.5" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] text-ink">
                      <span className="font-medium">{n.actor?.name || 'Someone'}</span> {VERBS[n.type] || 'updated'} <span className="font-medium">&quot;{n.title}&quot;</span>
                    </span>
                    {n.excerpt && <span className="mt-0.5 block truncate text-xs text-slate-500">{n.excerpt}</span>}
                    <span className="mt-0.5 block text-[11px] text-slate-400">
                      {n.board?.name ? `${n.board.name} · ` : ''}
                      {timeAgo(n.createdAt)}
                    </span>
                  </span>
                  {!n.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-indigo-500" aria-label="Unread" />}
                </button>
              ))}
          </div>
        </div>
      )}
    </div>
  );
}
