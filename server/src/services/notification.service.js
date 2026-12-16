const mongoose = require('mongoose');
const { Notification, User } = require('../models');
const AppError = require('../utils/AppError');
const logger = require('../utils/logger');
const realtime = require('../realtime/bus');
const { parsePagination, buildMeta } = require('../utils/pagination');

const ACTOR = { path: 'actor', select: 'name avatarUrl' };
const BOARD = { path: 'board', select: 'name color' };

const unique = (ids) => [...new Set(ids.filter(Boolean).map(String))];

/**
 * Create one notification per recipient and push each one live to its owner.
 * The person who acted is never notified about their own action.
 * Like the activity log, a failure here must never fail the user's request.
 */
async function notify({ recipients, type, team, board, task, actor, title = '', excerpt = '' }) {
  const ids = unique(recipients).filter((id) => id !== String(actor));
  if (!ids.length) return [];
  try {
    const docs = await Notification.insertMany(
      ids.map((user) => ({ user, team, board, task, actor, type, title, excerpt: excerpt.slice(0, 120) }))
    );
    const who = await User.findById(actor).select('name avatarUrl').lean();
    docs.forEach((d) => {
      const notification = { ...d.toObject(), actor: who };
      delete notification.__v;
      // personal event: only this user's open tabs receive it
      realtime.publish({ type: 'notification', user: d.user, team, board, task, actor: who, notification });
    });
    return docs;
  } catch (err) {
    logger.warn('notify failed', { type, err: err.message });
    return [];
  }
}

async function list(userId, query) {
  const pg = parsePagination(query);
  const filter = { user: userId };
  if (query.unread === 'true') filter.read = false;
  const [items, total, unreadCount] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).skip(pg.skip).limit(pg.limit).populate([ACTOR, BOARD]).lean(),
    Notification.countDocuments(filter),
    Notification.countDocuments({ user: userId, read: false }),
  ]);
  return { items, meta: { ...buildMeta(pg, total), unreadCount } };
}

async function markRead(userId, id) {
  if (!mongoose.isValidObjectId(id)) throw new AppError('Invalid notification id', 400, 'INVALID_ID');
  // ownership is part of the filter: someone else's notification is simply "not found"
  const n = await Notification.findOneAndUpdate({ _id: id, user: userId }, { read: true }, { new: true })
    .populate([ACTOR, BOARD])
    .lean();
  if (!n) throw new AppError('Notification not found', 404, 'NOT_FOUND');
  realtime.publish({ type: 'notifications.read', user: userId, meta: { ids: [String(n._id)] } }); // sync other tabs
  return n;
}

async function markAllRead(userId) {
  const res = await Notification.updateMany({ user: userId, read: false }, { read: true });
  realtime.publish({ type: 'notifications.read', user: userId, meta: { all: true } });
  return { updated: res.modifiedCount };
}

module.exports = { notify, list, markRead, markAllRead };
