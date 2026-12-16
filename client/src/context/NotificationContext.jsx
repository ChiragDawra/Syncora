import { createContext, useCallback, useEffect, useMemo, useReducer } from 'react';
import toast from 'react-hot-toast';
import { listNotifications, markAllNotificationsRead, markNotificationRead } from '../api/notifications';
import { useLiveEvents } from '../hooks/useRealtime';
import Icon from '../components/common/Icon';

export const NotificationContext = createContext(null);

const initial = { items: [], unread: 0, loading: true, error: null };

// useReducer: the bell's list and unread count change from REST calls and from live events
function reducer(state, action) {
  switch (action.type) {
    case 'LOADED':
      return { items: action.items, unread: action.unread, loading: false, error: null };
    case 'FAILED':
      return { ...state, loading: false, error: action.error };
    case 'RECEIVED':
      if (state.items.some((n) => n._id === action.notification._id)) return state;
      return { ...state, items: [action.notification, ...state.items].slice(0, 30), unread: state.unread + 1 };
    case 'READ': {
      const ids = new Set(action.ids);
      const newlyRead = state.items.filter((n) => ids.has(n._id) && !n.read).length;
      return { ...state, items: state.items.map((n) => (ids.has(n._id) ? { ...n, read: true } : n)), unread: Math.max(0, state.unread - newlyRead) };
    }
    case 'ALL_READ':
      return { ...state, items: state.items.map((n) => ({ ...n, read: true })), unread: 0 };
    default:
      return state;
  }
}

export const VERBS = {
  'task.assigned': 'assigned you',
  'comment.mention': 'mentioned you on',
  'comment.added': 'commented on',
  'task.completed': 'finished',
};

export function NotificationProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, initial);

  const load = useCallback(async () => {
    try {
      const res = await listNotifications({ limit: 20 });
      dispatch({ type: 'LOADED', items: res.data, unread: res.meta?.unreadCount ?? 0 });
    } catch (error) {
      dispatch({ type: 'FAILED', error });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useLiveEvents((event) => {
    if (event.type === 'notification') {
      const n = event.notification;
      dispatch({ type: 'RECEIVED', notification: n });
      toast(`${n.actor?.name || 'Someone'} ${VERBS[n.type] || 'updated'} "${n.title}"`, { icon: <Icon name="bell" className="h-4 w-4 text-indigo-600" /> });
    } else if (event.type === 'notifications.read') {
      if (event.meta?.all) dispatch({ type: 'ALL_READ' });
      else dispatch({ type: 'READ', ids: event.meta?.ids || [] });
    } else if (event.type === 'resync') {
      load();
    }
  });

  const markRead = useCallback(async (id) => {
    dispatch({ type: 'READ', ids: [id] }); // optimistic; the server confirms over the stream too
    try {
      await markNotificationRead(id);
    } catch {
      load();
    }
  }, [load]);

  const markAllRead = useCallback(async () => {
    dispatch({ type: 'ALL_READ' });
    try {
      await markAllNotificationsRead();
    } catch (err) {
      toast.error(err.message);
      load();
    }
  }, [load]);

  const value = useMemo(() => ({ ...state, markRead, markAllRead, reload: load }), [state, markRead, markAllRead, load]);
  return <NotificationContext.Provider value={value}>{children}</NotificationContext.Provider>;
}
