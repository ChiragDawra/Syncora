const { Activity, User } = require('../models');
const logger = require('../utils/logger');
const realtime = require('../realtime/bus');
const { parsePagination, buildMeta } = require('../utils/pagination');

// Name and avatar of the person who acted, for live toasts ("Bhumika moved ... to Done")
async function actorSummary(actorId, meta = {}) {
  // a change GitHub made, with no team member linked to that GitHub username
  if (!actorId) return { _id: null, name: meta.githubLogin ? `${meta.githubLogin} (GitHub)` : 'GitHub' };
  try {
    const u = await User.findById(actorId).select('name avatarUrl').lean();
    return u ? { _id: String(u._id), name: u.name, avatarUrl: u.avatarUrl } : { _id: String(actorId) };
  } catch {
    return { _id: String(actorId) };
  }
}

// Record an action, then broadcast it live to the team (one hook covers every write that is logged).
// A logging failure must never fail the user's request, so errors are swallowed.
async function log({ team, board, task, actor, action, meta = {} }) {
  try {
    await Activity.create({ team, board, task, actor: actor || null, action, meta });
  } catch (err) {
    logger.warn('activity log failed', { action, err: err.message });
  }
  realtime.publish({ type: action, team, board, task, actor: await actorSummary(actor, meta), meta });
}

// Live-only event for changes that are not worth an activity entry (reordering, comment edits)
async function broadcast({ team, board, task, actor, type, meta = {} }) {
  realtime.publish({ type, team, board, task, actor: await actorSummary(actor, meta), meta });
}

async function listForTeam(teamId, query) {
  const pg = parsePagination(query);
  const filter = { team: teamId };
  const [items, total] = await Promise.all([
    Activity.find(filter)
      .sort({ createdAt: -1 })
      .skip(pg.skip)
      .limit(pg.limit)
      .populate('actor', 'name avatarUrl')
      .populate('task', 'title')
      .populate('board', 'name')
      .lean(),
    Activity.countDocuments(filter),
  ]);
  return { items, meta: buildMeta(pg, total) };
}

module.exports = { log, broadcast, listForTeam };
