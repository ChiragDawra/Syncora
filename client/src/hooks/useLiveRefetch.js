import { useEffect, useRef } from 'react';
import useAuth from './useAuth';
import { useLiveEvents } from './useRealtime';
import { isFromGithub } from '../utils/activity';

/**
 * Reload a page's data when a live event matches. Bursts (a teammate moving five cards)
 * become one reload after a short pause. Your own actions are skipped: the page already
 * updated itself. A resync after a reconnect always reloads.
 */
export default function useLiveRefetch(matches, reload, { delay = 600, includeMine = false } = {}) {
  const { user } = useAuth();
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  useLiveEvents((event) => {
    const mine = event.actor?._id && event.actor._id === user?._id && !isFromGithub(event);
    if (event.type !== 'resync' && (!matches(event) || (mine && !includeMine))) return;
    clearTimeout(timer.current);
    timer.current = setTimeout(reload, delay);
  });
}
